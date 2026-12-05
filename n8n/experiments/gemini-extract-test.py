import base64, json, os, urllib.request, urllib.error

# ARCHIVAL BASELINE ONLY.
# This script uses gemini-3.5-flash via the legacy generateContent API. That
# model is deprecated. For any current Gemini work use gemini-4-hydrogen and
# the Interactions API:
#   https://aistudio.google.com/docs/models/gemini-4-hydrogen.md
#   https://raw.githubusercontent.com/google-gemini/gemini-skills/main/skills/gemini-api-dev/SKILL.md
# The primary extractor is n8n/experiments/academia-extract-test.py (DeepSeek).

env = {}
for line in open(".env.local"):
    line = line.strip()
    if "=" in line and not line.startswith("#"):
        k, v = line.split("=", 1)
        env[k] = v
KEY = env["GOOGLE_GENERATIVE_AI_API_KEY"]
MODEL = "gemini-3.5-flash"
URL = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"

S = {"type": "string", "nullable": True}
N = {"type": "number", "nullable": True}

shipment = {
    "type": "object",
    "properties": {
        "shipmentId": S,
        "shipmentDate": S,
        "company": S,
        "fromCity": S,
        "fromCitySource": {"type": "string", "enum": ["explicit", "reference", "missing"]},
        "toCity": S,
        "toCitySource": {"type": "string", "enum": ["explicit", "reference", "missing"]},
        "bookedAt": S,
        "haulageContractor": S,
        "pallets": N,
        "grossWeightKg": N,
        "haulingWeightKg": N,
        "printedTotal": N,
        "printedTotalSource": {"type": "string", "enum": ["printed", "computed_from_lines", "missing"]},
        "pricePrinted": N,
        "vatRate": N,
        "vatAmount": N,
        "priceExVat": N,
        "priceIncVat": N,
        "priceBasis": {"type": "string", "enum": ["ex_vat", "inc_vat", "ambiguous", "unknown"]},
        "reference": S,
        "service": S,
        "temperature": S,
        "volumeM3": N,
        "co2Kg": N,
        "confidence": {"type": "number"},
        "evidence": {
            "type": "object",
            "properties": {
                "date": S, "fromTo": S, "pallets": S, "weights": S, "price": S, "reference": S
            }
        }
    },
    "required": ["shipmentId", "shipmentDate", "company", "fromCity", "fromCitySource",
                 "toCity", "toCitySource", "bookedAt", "haulageContractor", "pallets",
                 "grossWeightKg", "haulingWeightKg", "printedTotal", "printedTotalSource",
                 "pricePrinted", "vatRate", "vatAmount", "priceExVat", "priceIncVat",
                 "priceBasis", "reference", "service", "temperature", "volumeM3", "co2Kg",
                 "confidence", "evidence"]
}

warning = {
    "type": "object",
    "properties": {"code": {"type": "string"}, "field": S, "message": {"type": "string"}, "evidence": S},
    "required": ["code", "message"]
}

schema = {
    "type": "object",
    "properties": {
        "documentType": {"type": "string", "enum": ["transport_invoice", "energy_bill", "unknown"]},
        "issuer": S,
        "invoiceNumber": S,
        "invoiceDate": S,
        "currency": S,
        "customer": S,
        "printedTotalExVat": N,
        "printedTotalIncVat": N,
        "vatRate": N,
        "shipments": {"type": "array", "items": shipment},
        "documentConfidence": {"type": "number"},
        "warnings": {"type": "array", "items": warning}
    },
    "required": ["documentType", "issuer", "invoiceNumber", "invoiceDate", "currency",
                 "customer", "printedTotalExVat", "printedTotalIncVat", "vatRate",
                 "shipments", "documentConfidence", "warnings"]
}

PROMPT = """You are a document extraction engine for Matmissionen, a Swedish food-rescue logistics operation. Read the attached document in any layout (Swedish or English) and return JSON matching the schema.

Core rule: extract only what is printed. Do not compute or infer totals, VAT, prices, weights or dates. If something is not printed, return null and add a warning. Downstream code will compute sums and validate.

Shipments:
- Extract every transport shipment/order block exactly once. A shipment is a transport from an origin to a destination on a date, usually identified by an order number, fraktdelsnr, sändningsnummer, or a "Frakt ..." line.
- Do NOT create shipments for ancillary charge lines (Engångspall, Drivmedelstillägg, Gotlandssubvention, Bokningsavgift, Felaktig transportinstruktion). If an ancillary line contributes to a shipment total, include it in that total; do not make it a separate shipment.
- Pallets: count transported pallets from "Frakt N Pall", "Antal kolli", "PALL", "HÖGPALL". Exclude "Engångspall".
- Gross weight is "Brutto kg" / "Vikt". Hauling/chargeable weight is "Fraktgr. kg" / "Fraktdragande vikt". Do not confuse them. If only one is printed, fill that one and leave the other null.
- printedTotal = the printed shipment total ("Summa", "Belopp", "TOTAL"). If the shipment total is cut off or not printed, set printedTotal null and printedTotalSource "missing"; do not compute it. If you truly must derive it from printed line amounts, set printedTotalSource "computed_from_lines" and add a warning. Otherwise printedTotalSource "printed".
- pricePrinted = the main printed price/line total for the transport line, if different from printedTotal.

VAT:
- If the document explicitly states prices exclude VAT (exkl. moms) or includes VAT (inkl. moms), set priceBasis accordingly and fill priceExVat / priceIncVat only when derivable from printed values.
- If a VAT rate is printed and one price is printed, but no VAT amount, and the printed total equals the price: set priceBasis "ambiguous", priceExVat null, priceIncVat null. Add a warning.
- If no VAT information is printed at all: set priceBasis "unknown", put the printed shipment total in priceExVat, leave priceIncVat null. Add a warning.

Dates:
- ISO YYYY-MM-DD. Swedish dates like 261027 mean 2026-10-27. If a date is missing, null.

Cities:
- Company = sender (Från/Avsändare). Ignore colored annotation labels (e.g. red "Supplier A"/"Supplier C"); they are not part of the document.
- fromCity / toCity = printed city names. Strip "Stadsmission", "Matmissionen", "Matcentralen" suffixes.
- If fromCity is missing but the reference contains "Mm <City> <date>", use that city and set fromCitySource "reference". Otherwise "explicit" or "missing".
- Do not infer a city from a customer name (e.g. do not use Stockholm from "Stockholms Stadsmission").
- bookedAt = the carrier/company issuing the invoice, only if printed. haulageContractor = explicit hauler name (e.g. Hauler A/B/C), only if printed. Do not guess a haulier from the issuer.
- issuer = the company issuing the invoice, only if printed.

Every shipment needs confidence 0-1 and evidence with short verbatim quotes. Add document warnings for anything ambiguous or missing. Return raw JSON only, no markdown."""


def call(path):
    img = base64.b64encode(open(path, "rb").read()).decode()
    body = {
        "contents": [{"parts": [{"text": PROMPT}, {"inline_data": {"mime_type": "image/png", "data": img}}]}],
        "generationConfig": {"responseMimeType": "application/json", "responseSchema": schema, "temperature": 0}
    }
    req = urllib.request.Request(URL, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "x-goog-api-key": KEY},
                                 method="POST")
    with urllib.request.urlopen(req, timeout=180) as r:
        data = json.loads(r.read())
    return json.loads(data["candidates"][0]["content"]["parts"][0]["text"])


if __name__ == "__main__":
    os.makedirs(".tmp/out2", exist_ok=True)
    for i, name in enumerate(["Invoice example 1.png", "Invoice example 2.png", "Invoice example 3.png"], 1):
        print("=" * 30, name)
        out = call(f"Matmissionen Sample Documents/{name}")
        with open(f".tmp/out2/invoice-{i}.json", "w") as f:
            json.dump(out, f, indent=2, ensure_ascii=False)
        print("issuer:", out.get("issuer"), "| invoice:", out.get("invoiceNumber"),
              "| date:", out.get("invoiceDate"), "| ships:", len(out.get("shipments", [])),
              "| printed totals:", out.get("printedTotalExVat"), out.get("printedTotalIncVat"))
        for s in out.get("shipments", []):
            print(" -", s.get("shipmentDate"), s.get("company"), "|", s.get("fromCity"), f"({s.get('fromCitySource')})",
                  "->", s.get("toCity"), "| pallets", s.get("pallets"),
                  "| gross", s.get("grossWeightKg"), "| haul", s.get("haulingWeightKg"),
                  "| printed", s.get("printedTotal"), s.get("printedTotalSource"),
                  "| ex/inc", s.get("priceExVat"), s.get("priceIncVat"), s.get("priceBasis"),
                  "| hauler", s.get("haulageContractor"), "| ref", s.get("reference"))
        for w in out.get("warnings", []):
            print("   WARN", w.get("code"), "-", w.get("message")[:180])
