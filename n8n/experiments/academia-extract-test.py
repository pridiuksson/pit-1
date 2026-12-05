"""Feasibility harness: extract the Matmissionen transport-invoice contract with
DeepSeek V4.1 Flash on Academic Cloud (OpenAI-compatible endpoint).

Run: python3 n8n/experiments/academia-extract-test.py
"""

import base64
import json
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request

BASE_URL = "https://chat-ai.academiccloud.de/v1"
MODEL = "deepseek-v4.1-flash-1017"

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ENV_PATH = os.path.join(ROOT, ".env.local")
DOC_DIR = os.path.join(ROOT, "Matmissionen Sample Documents")
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results")

S = {"type": ["string", "null"]}
N = {"type": ["number", "null"]}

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
            },
        },
    },
    "required": [
        "shipmentId", "shipmentDate", "company", "fromCity", "fromCitySource",
        "toCity", "toCitySource", "bookedAt", "haulageContractor", "pallets",
        "grossWeightKg", "haulingWeightKg", "printedTotal", "printedTotalSource",
        "pricePrinted", "vatRate", "vatAmount", "priceExVat", "priceIncVat",
        "priceBasis", "reference", "service", "temperature", "volumeM3", "co2Kg",
        "confidence", "evidence",
    ],
}

warning = {
    "type": "object",
    "properties": {"code": {"type": "string"}, "field": S, "message": {"type": "string"}, "evidence": S},
    "required": ["code", "message"],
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
        "warnings": {"type": "array", "items": warning},
    },
    "required": [
        "documentType", "issuer", "invoiceNumber", "invoiceDate", "currency",
        "customer", "printedTotalExVat", "printedTotalIncVat", "vatRate",
        "shipments", "documentConfidence", "warnings",
    ],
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
- Company = the customer/ordering party (Kund / Avsändare / Från), not the delivery site. Ignore colored annotation labels (e.g. red "Supplier A"/"Supplier C"); they are not part of the document and must never populate company, issuer, bookedAt, reference, or any other field.
- Do not use a delivery-site name (e.g. "Örebro Stadsmission" next to the delivery address) as company. Use the printed customer/ordering party (e.g. "Stockholms Stadsmission"). Never invent or combine a city with Stadsmission/Matmissionen/Matcentralen; if no customer/sender name is printed, set company null.
- fromCity / toCity = printed city names. Strip "Stadsmission", "Matmissionen", "Matcentralen" suffixes.
- If fromCity is missing but the reference contains "Mm <City> <date>", use that city and set fromCitySource "reference". Otherwise "explicit" or "missing".
- Do not infer a city from a customer name (e.g. do not use Stockholm from "Stockholms Stadsmission").
- bookedAt = the carrier/company issuing the invoice, only if printed. haulageContractor = explicit hauler name (e.g. Hauler A/B/C), only if printed. Do not guess a haulier from the issuer.
- issuer = the company issuing the invoice, only if printed.

Every shipment needs confidence 0-1 and evidence with short verbatim quotes. Add document warnings for anything ambiguous or missing.

Return one JSON object matching this schema exactly, with every required key present. Use null for missing values. No markdown fences, no commentary:
""" + json.dumps(schema)


def load_key():
    env = {}
    with open(ENV_PATH) as fh:
        for line in fh:
            line = line.strip()
            if "=" in line and not line.startswith("#"):
                key, value = line.split("=", 1)
                env[key] = value
    return env["ACADEMIA_KEY"]


def strip_fences(text):
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text
        if text.endswith("```"):
            text = text.rsplit("```", 1)[0]
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start:end + 1]
    return text.strip()


def image_size(path):
    out = subprocess.check_output(
        ["sips", "-g", "pixelWidth", "-g", "pixelHeight", path], text=True
    )
    size = {}
    for line in out.splitlines():
        if ":" in line:
            key, value = line.split(":", 1)
            if value.strip().isdigit():
                size[key.strip()] = int(value.strip())
    return size["pixelWidth"], size["pixelHeight"]


def upscale_2x(path):
    """The endpoint downscales images to a small token budget. A 2x upscale
    raises the effective resolution enough to read multi-line pallet/weight
    rows that are otherwise merged (verified on Invoice example 2)."""
    width, _ = image_size(path)
    out = tempfile.NamedTemporaryFile(suffix=".png", delete=False).name
    subprocess.check_call(
        ["sips", "--resampleWidth", str(width * 2), path, "--out", out],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return out


def left_crop(path, fraction=0.62):
    """Second image for the dense left columns (dates, sender, receiver,
    order numbers, kolli/weights). Fixes small-text misreads such as
    VÄSTERVIK -> Västerås on Invoice example 2."""
    width, height = image_size(path)
    out = tempfile.NamedTemporaryFile(suffix=".png", delete=False).name
    subprocess.check_call(
        ["sips", "-c", str(height), str(round(width * fraction)),
         "--cropOffset", "0", "0", path, "--out", out],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return out


def call(api_key, path):
    prepared = upscale_2x(path)
    cropped = left_crop(prepared)
    try:
        images = []
        for candidate in (prepared, cropped):
            with open(candidate, "rb") as fh:
                images.append(base64.b64encode(fh.read()).decode())
    finally:
        os.unlink(prepared)
        os.unlink(cropped)
    content = [
        {
            "type": "text",
            "text": PROMPT
            + "\n\nThe two images show the same document: the first is the full page, "
            "the second is a zoomed left-column crop. Use the crop to resolve small text.",
        }
    ] + [
        {"type": "image_url", "image_url": {"url": "data:image/png;base64," + img}}
        for img in images
    ]
    body = {
        "model": MODEL,
        "messages": [{"role": "user", "content": content}],
        "response_format": {"type": "json_object"},
        "temperature": 0,
        "max_tokens": 8192,
        # This model emits a long reasoning trace by default. For extraction we
        # want the token budget spent on the JSON answer.
        "chat_template_kwargs": {"enable_thinking": False},
    }
    req = urllib.request.Request(
        BASE_URL + "/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + api_key},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=300) as resp:
        data = json.loads(resp.read())
    message = data["choices"][0]["message"]
    content = message.get("content")
    if content is None:
        raise RuntimeError("empty content; finish_reason=%s reasoning=%r" % (
            data["choices"][0].get("finish_reason"), (message.get("reasoning") or "")[-500:]))
    usage = data.get("usage", {})
    return json.loads(strip_fences(content)), usage


if __name__ == "__main__":
    api_key = load_key()
    os.makedirs(OUT_DIR, exist_ok=True)
    names = sys.argv[1:] or [
        "Invoice example 1.png",
        "Invoice example 2.png",
        "Invoice example 3.png",
    ]
    for index, name in enumerate(names, 1):
        print("=" * 30, name)
        out, usage = call(api_key, os.path.join(DOC_DIR, name))
        target = os.path.join(OUT_DIR, f"invoice-{index}.academia.json")
        with open(target, "w") as fh:
            json.dump(out, fh, indent=2, ensure_ascii=False)
        print("usage:", usage)
        print(
            "issuer:", out.get("issuer"),
            "| invoice:", out.get("invoiceNumber"),
            "| date:", out.get("invoiceDate"),
            "| ships:", len(out.get("shipments", [])),
            "| printed totals:", out.get("printedTotalExVat"), out.get("printedTotalIncVat"),
        )
        for s in out.get("shipments", []):
            print(
                " -", s.get("shipmentDate"), s.get("company"), "|",
                s.get("fromCity"), f"({s.get('fromCitySource')})", "->", s.get("toCity"),
                "| pallets", s.get("pallets"),
                "| gross", s.get("grossWeightKg"), "| haul", s.get("haulingWeightKg"),
                "| printed", s.get("printedTotal"), s.get("printedTotalSource"),
                "| ex/inc", s.get("priceExVat"), s.get("priceIncVat"), s.get("priceBasis"),
                "| hauler", s.get("haulageContractor"), "| ref", s.get("reference"),
            )
        for w in out.get("warnings", []):
            print("   WARN", w.get("code"), "-", (w.get("message") or "")[:180])
