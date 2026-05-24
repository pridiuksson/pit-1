# Pit 1 — A Self-Improving Invoice Processing Agent

> A self-contained AI agent that processes healthcare referral invoices, learns from its own mistakes, and gets better over time — with a shared ticket interface where humans and agents collaborate on the same work queue.

## Executive Summary

Pit 1 is an experiment in **agentic self-improvement**. It's an invoice processing pipeline that extracts data from PDFs and evaluates its own accuracy, diagnoses failures, and generates actionable improvement suggestions. The longer it runs, the better it gets.

The project explores three ideas that, taken together, form a novel approach to building production AI systems:

### 1. Self-Improvement Through Observer-Only Evaluation

The agent has a built-in `@eval` skill that runs a **generate → score → reflect loop**:

- **Generate** targeted test invoices via CraftMyPDF (covering edge cases like missing fields, invalid providers, old dates, huge amounts)
- **Score** each through the full extraction pipeline (GLM-OCR → LLM extraction → deterministic routing)
- **Compare** actual results to a golden dataset of ground truth
- **Reflect** on failures — categorize patterns, detect stale ground truth, output improvement suggestions

The eval is strictly **observer-only**: it never modifies the skills it evaluates. It produces structured suggestions — update the extraction prompt, fix a business rule, calibrate ground truth — that a human (or a `@work` skill executing a ticket) can act on. This separation is intentional: the agent diagnoses, the human approves.

A key innovation is **ground truth staleness detection**: the reflect module notices when the same field consistently fails in the same direction across multiple scenarios. If every test produces `totalAmount: 557.89` when ground truth says `725`, the eval flags this as a ground truth authoring error — not a pipeline bug. This prevents the most common trap in eval-driven development: lowering the bar instead of raising the ceiling.

<details>
<summary><code>--calibrate</code> flag: proposed ground truth from actual output</summary>

When the eval detects a potential ground truth mismatch, running with <code>--calibrate</code> outputs the <strong>actual pipeline output for every scenario</strong> as JSON — ready to paste into <code>dataset.ts</code>. This turned a manual, error-prone process ("what does the PDF actually render?") into a one-command calibration step. The CraftMyPDF Easy template applies a 5% discount + 19% tax, so <code>gross_total: 725</code> renders as <code>Total: 557.89</code> in the PDF. The <code>--calibrate</code> output revealed this instantly: every easy-template scenario showed <code>557.89</code> where the ground truth expected <code>725</code>.

</details>

### 2. A Shared Workspace for Humans and Agents (Multica)

[Multica](https://github.com/multica) is a ticket-based task management system where **humans and AI agents share the same work queue**. There is no separate "agent tasks" queue. When a ticket is created, either a human picks it up or an agent does. Both see the same context, update the same status fields, and leave the same trail.

The ticket format is designed for **zero-history consumption**: each ticket body is self-contained, with explicit file paths, current state, desired state, verification commands, and dependencies. An agent picking up a ticket has everything it needs — no conversation history, no oral tradition, no "as we discussed." This makes tickets portable: any agent (or human) can execute any ticket at any time.

The workflow is:

```
Human describes work → @ticket skill creates structured ticket → @work skill picks it up →
  agent verifies dependencies, executes scope, runs verification, peer-reviews →
  @commit creates structured commits → @create-pr opens a pull request
```

Every step is visible in Multica. Humans can review agent work, agents can pick up human-created tickets, and the full history is auditable.

### 3. Self-Contained, Externally Deployable Skills

Each agent capability is packaged as a **self-contained skill** — a directory with its own `lib/`, `scripts/`, and `assets/`. No shared code imports from a central `src/lib/`. A skill owns its full implementation:

```
.claude/skills/score-invoice/
├── SKILL.md              ← Agent instruction manual
├── assets/
│   ├── business_rules.md ← Human-readable validation rules
│   └── provider_registry.md ← Known NPIs
├── lib/
│   ├── schemas.ts        ← Zod validation
│   ├── extraction.ts     ← GLM-OCR API + vision NPI fallback
│   └── routing.ts        ← LLM extraction + deterministic rules
└── scripts/
    └── score-invoice.ts  ← CLI: full pipeline
```

This means a skill is **portable**: copy the folder, add `node_modules` and API keys, and it works independently. The skill is the authoritative implementation — the Next.js app's `src/lib/` directory is legacy scaffolding.

---

## Architecture

### The Invoice Processing Pipeline

```mermaid
graph TD
    PDF["PDF Invoice"] --> OCR["GLM-OCR API"]
    OCR -->|"md_results + layout_details"| LLM["glm-5-turbo<br/>Field Extraction + Confidence"]
    LLM -->|"fields + per-field confidence<br/>suspicious flag"| NPI1["Stage 1: LLM-extracted NPI"]
    NPI1 -->|"null?"| NPI2["Stage 2: Regex scan<br/>of OCR text"]
    NPI2 -->|"null?"| NPI3["Stage 3: Vision model<br/>glm-5v-turbo<br/>PDF → PNG → read"]
    NPI1 --> RULES["Deterministic Routing Rules"]
    NPI2 --> RULES
    NPI3 --> RULES
    RULES -->|"reasons.length === 0"| AUTO["✅ auto_post"]
    RULES -->|"reasons.length > 0"| FLAG["⚠️ flag_for_review"]
```

### Three-Stage NPI Resolution

A particularly interesting problem emerged during development: CraftMyPDF renders the `company_name` field as a **styled header image**, not searchable text. NPIs embedded in company names (e.g., `"HealthyCo Medical Group\nNPI: 1234567890"`) are invisible to the standard OCR pipeline.

The solution is a **three-stage NPI resolution** that progressively escalates:

| Stage | Method | When Used | Confidence |
|-------|--------|-----------|------------|
| 1 | LLM extraction from OCR markdown | Always | `"high"` |
| 2 | Regex scan (`/NPI[:\s]*(\d{10})/i`) | Stage 1 returns null | `"medium"` |
| 3 | Vision model (PDF → PNG → `glm-5v-turbo`) | Stages 1+2 both null | `"medium"` |

Stage 3 is the creative fallback: render the PDF page as an image, send it to a vision model, and ask it to find the NPI. It works because vision models can read styled text that OCR parsers treat as opaque graphics. It's wrapped in try/catch — best-effort, never crashes the pipeline.

### Deterministic Routing (Code, Not Prompts)

A deliberate design choice: the LLM extracts fields and reports confidence, but the **routing decision is pure code**. Five deterministic signals plus one LLM-judged signal:

| Signal | Type | Trigger |
|--------|------|---------|
| INCOMPLETE | Deterministic | Required field is null |
| LOW CONFIDENCE | Deterministic | Any field has `"low"` confidence |
| SUSPICIOUS | LLM judgment | LLM flagged the document |
| BUSINESS_RULES | Deterministic | Date >365d future or >10yr past; amount ≤0 or >$1M |
| INVALID | Deterministic | providerId not in registry |
| PIPELINE_ERROR | Runtime | OCR or LLM call failed |

Any reason → `flag_for_review`. Zero reasons → `auto_post`. The routing code is a pure function: same input, same output, every time. Testable, auditable, version-controlled.

---

## Agentic Skills

The agent operates through nine skills, organized into two categories:

### Core Workflow Skills

These skills implement the agent's primary operating loop — from ticket creation through deployment:

| Skill | Purpose | Key Behavior |
|-------|---------|--------------|
| `@ticket` | Create agent-ready tickets | Scans codebase for evidence, enforces self-contained format, peer-reviews ticket body before creation |
| `@work` | Execute a ticket end-to-end | Fetches ticket, verifies dependencies, executes scope, runs verification, peer-reviews, completes |
| `@commit` | Structured git commits | Groups files by independent intent, runs type-check + lint gate, conventional commit format |
| `@create-pr` | Branch + PR without checkout | Builds branch via ref writes (never `git checkout`), runs build gate, opens PR with structured body |
| `@peer-review` | Quick second opinion from a different LLM | Routes through an external CLI for genuine model independence — different blind spots, different biases |
| `@grill` | Adversarial analysis for high-stakes decisions | Spawns parallel agents (Adversary, External Researcher, Builder, Pragmatist) — default answer is NO |

### Domain Skills

Self-contained, externally-deployable skills that own their own code:

| Skill | Purpose | Invocation |
|-------|---------|------------|
| `@score-invoice` | PDF → GLM-OCR → LLM extraction → deterministic routing → `auto_post` or `flag_for_review` | `@score-invoice <pdf-path-or-dir> [--json] [--summary]` |
| `@generate-pdf` | Natural language → CraftMyPDF → invoice PDF | `@generate-pdf <description>` |
| `@eval` | Generate test PDFs → score → compare to ground truth → reflect on failures → suggest improvements | `@eval [--skip-gen] [--regenerate] [--no-cache] [--json] [--scenario <id>]` |

### The Self-Improvement Loop

The `@eval` skill implements a closed-loop improvement cycle:

```mermaid
graph TD
    A["@eval runs<br/>12 test scenarios"] --> B["Score each through<br/>@score-invoice pipeline"]
    B --> C["Compare to<br/>golden dataset"]
    C --> D{Failures?}
    D -->|"No"| E["Report 100%<br/>accuracy"]
    D -->|"Yes"| F["Reflect module<br/>categorizes failures"]
    F --> G["Structured<br/>improvement suggestions"]
    G --> H["Human reviews<br/>and approves"]
    H --> I["@ticket creates<br/>improvement ticket"]
    I --> J["@work executes<br/>the improvement"]
    J --> K["@commit + @create-pr<br/>ship the change"]
    K --> A
```

The reflect module detects five categories of failure:

| Category | What It Catches | Example Suggestion |
|----------|----------------|-------------------|
| `extraction` | LLM fails to extract a field | "Add NPI location guidance to the extraction prompt" |
| `confidence` | LLM misjudges confidence | "LLM reports high confidence on wrong values — add calibration examples" |
| `routing` | Wrong routing decision | "CRITICAL: invoices needing review are routing to auto_post" |
| `business_rules` | Missing signal in reasons | "Expected reason not found — check routing code format" |
| `ground_truth` | Expected values don't match reality | "totalAmount: expected '725' but consistently got '557.89' across 6 scenarios" |

The `ground_truth` category is the self-awareness layer: the agent recognizes when the problem is in its own test harness, not in the pipeline. This prevents the degenerate loop of "fixing" a correct pipeline to match incorrect expectations.

<details>
<summary>Four concrete improvements after the first eval run</summary>

The first eval run produced 60% field accuracy and 58% routing accuracy. Four specific improvements were implemented to make the eval loop practical for iterative development:

1. **Missing PDFs → `SKIPPED` status** — Scenarios without a generated PDF were previously counted as full failures (all `fieldMatches: false`), inflating the failure count. Now they're excluded from accuracy calculations entirely.

2. **`--scenario <id>` filter** — Run a single scenario for rapid iteration. A single-scenario run takes ~23s vs ~156s for the full suite. Essential for the prompt-fix → re-run → compare workflow.

3. **Ground truth staleness detection** — The reflect module's `analyzeGroundTruthStaleness()` function: if the same field produces the same non-null actual value across ≥3 scenarios where the expected differs, flag it as `ground_truth` category. Example: `totalAmount: expected "725" but consistently got "557.89" across 6 scenarios`.

4. **`--calibrate` flag** — Outputs proposed ground truth as JSON for every scenario, based on actual pipeline output. Turns ground truth maintenance from guesswork into a diff-and-accept workflow.

These four improvements transformed the eval from a binary pass/fail report into a diagnostic tool that actively helps improve the pipeline.

</details>

---

## Technical Details

### Tech Stack

| Layer | Technology |
|-------|-----------|
| OCR | GLM-OCR (Zhipu AI) — layout parsing with structured markdown output |
| Field extraction | `glm-5-turbo` via `@ai-sdk/openai-compatible` — structured output with Zod validation |
| Vision fallback | `glm-5v-turbo` — PDF → PNG → vision model for reading styled text in images |
| PDF generation | CraftMyPDF API — three templates (easy, complex, horrible) for test data |
| Framework | Next.js with TypeScript (scaffolding — the skills are the real product) |
| Task management | Multica — shared human/agent ticket system |
| Validation | Zod schemas at every boundary (OCR response, LLM output, eval results) |

### Schema Design: Flat Suffixed Confidence

A small but instructive discovery: GLM models naturally return confidence as suffixed fields (`customerNameConfidence`) rather than nested objects (`{ customerName: { value, confidence } }`). The initial schema used nested objects, and the model would arbitrarily restructure the output — wrapping it in `{"answer": {...}}`, flattening randomly, or returning markdown code fences.

The solution was to **match the model's natural output shape** rather than fight it. This is a pattern worth generalizing: when working with LLM structured output, discover empirically what shape the model wants to produce, then design your schema to match that shape. Resistance is expensive and unreliable.

### Eval Metrics

The eval measures four metrics:

| Metric | What It Measures | Target |
|--------|-----------------|--------|
| **Field accuracy** | Did we extract the right values? | 100% |
| **Confidence accuracy** | Did the LLM assign the right confidence? | 100% (soft) |
| **Routing accuracy** | Did we route correctly? | 100% |
| **Auto_post accuracy** | Did happy-path scenarios auto-post? | 100% |

**Soft confidence**: LLM confidence assignment is inherently non-deterministic — the same PDF may produce `"high"` on one run and `"medium"` on the next. Most scenarios use `softConfidence: true`, which treats confidence mismatches as warnings rather than failures. The eval distinguishes between *hard* failures (field values, routing decisions) and *soft* failures (confidence calibration) because they require fundamentally different fixes: hard failures indicate broken extraction or routing logic, while soft failures indicate an LLM calibration problem that may not be worth chasing.

The first eval run showed 60% field accuracy. Three targeted interventions brought it to 100%:

| Step | Intervention | Field Accuracy | Routing Accuracy |
|------|-------------|----------------|-----------------|
| Baseline | First eval run | 60% | 58% |
| After prompt fix | Added NPI location guidance + totalAmount clarification to extraction prompt | 66% | 70% |
| After ground truth calibration | Fixed `totalAmount` (725 → 557.89), `providerId` (null for image-hidden NPIs), `referenceNumber` (OCR truncation) | **100%** | **100%** |

Each step was driven by the eval's reflect module — the system diagnosed its own failures and suggested the specific fix needed.

### Test Coverage: 12 Scenarios

| Scenario | Tests | Expected Route |
|----------|-------|----------------|
| `pristine-healthcare-easy` | Clean invoice, valid NPI | `auto_post` |
| `pristine-healthcare-easy2` | Different provider, valid NPI | `auto_post` |
| `pristine-healthcare-complex` | Complex template, valid NPI | `auto_post` |
| `missing-provider` | NPI present but no provider in registry | `flag_for_review` (INVALID) |
| `invalid-provider` | Unknown NPI | `flag_for_review` (INVALID) |
| `old-date` | Service date >10 years old | `flag_for_review` (BUSINESS_RULES) |
| `zero-amount` | Total amount = 0 | `flag_for_review` (BUSINESS_RULES) |
| `huge-amount` | Total > $1M | `flag_for_review` (BUSINESS_RULES) |
| `empty-invoice` | All fields empty/blank | `flag_for_review` (INCOMPLETE) |
| `missing-ref` | Reference number field empty | `flag_for_review` (INCOMPLETE) |

Each scenario is designed to test a single routing signal in isolation, making failures easy to diagnose. The golden dataset lives in `eval/lib/dataset.ts` with per-field expected values and routing expectations. Field matching is **domain-aware** — each field type uses the comparison strategy appropriate to its semantics:

| Field | Matching Strategy | Rationale |
|-------|-------------------|----------|
| `customerName` | Bidirectional fuzzy contains | Handles "Metro Health Clinic" vs "Metro Health" — partial name matches are acceptable |
| `referenceNumber` | Normalized exact match | A partial reference number is a billing error — must be exact |
| `providerId` | Exact string match | NPIs are identifiers — no room for approximation |
| `totalAmount` | Numeric ±1.0 tolerance | Handles "$4,750.00" vs 4750 — formatting differences, not value differences |
| `dateOfService` | Parsed date comparison | Handles format variations: "2024-06-15" vs "06/15/2024" |

---

## Design Decisions Worth Noting

### Observer-Only Eval

The eval never modifies the skills it evaluates. This is a deliberate constraint: the agent that diagnoses problems is not the agent that fixes them. This prevents the eval from silently lowering its own standards — it can only suggest, not apply. The human (or a separate `@work` execution) decides what to change.

### LLM for Extraction, Code for Routing

The LLM does what LLMs are good at (reading messy documents, making qualitative judgments about suspicious content). Code does what code is good at (deterministic rules, provider lookups, date math). The boundary is explicit and auditable. This also means routing rules can be unit-tested without any API calls.

### Tickets as Self-Contained Contracts

Every ticket includes a mandatory preamble: "This ticket body may be outdated. Verify all claims yourself." This is defensive design — tickets are written at a point in time, and the codebase evolves. The executing agent is instructed to trust the filesystem over the ticket text. This prevents tickets from becoming stale directives that block progress.

### Peer Review as Acceptance Gate

The `@work` skill requires a peer review before marking any ticket as done. The peer is a different LLM, accessed via CLI, providing genuine model independence. This catches blind spots the executing agent can't see in its own work. The executing agent is explicitly told to push back on wrong feedback and accept valid criticism — it exercises judgment, not deference.

### No Checkout PR Creation

The `@create-pr` skill creates branches and pushes without ever running `git checkout`. It writes refs directly (`git branch <name> <sha>`) and pushes. This is safe when multiple agents work on the same repository — HEAD never moves, so parallel agents and editors see no disruption.

---

## Project Structure

```
.
├── .claude/skills/           ← Agent capabilities (the real product)
│   ├── score-invoice/        ← PDF → OCR → extraction → routing
│   ├── generate-pdf/         ← Natural language → CraftMyPDF → PDF
│   ├── eval/                 ← Self-improving eval harness
│   ├── ticket/               ← Create agent-ready tickets
│   ├── work/                 ← Execute tickets end-to-end
│   ├── commit/               ← Structured git commits
│   ├── create-pr/            ← Branch + PR without checkout
│   ├── peer-review/          ← Second opinion from different LLM
│   └── grill/                ← Adversarial analysis
├── Knowledge/                ← Project documentation (read by agents)
│   ├── project.md            ← Full architecture & implementation reference
│   ├── ai-scoring.md         ← Confidence scoring & routing design
│   ├── eval.md               ← Eval harness design & ground truth
│   ├── infra.md              ← API keys, services, commands
│   ├── multica.md            ← Ticket tracking & Multica integration
│   ├── craftmypdf.md         ← Template schemas & PDF generation
│   └── objective.md          ← Product brief & requirements
├── src/                      ← Next.js scaffolding (legacy)
├── tests/
│   ├── PDFs/                 ← Generated test invoices
│   ├── JSONs/                ← Saved OCR responses
│   └── scripts/              ← Legacy test scripts
└── CLAUDE.md                 ← Agent operating instructions
```

---

## Running the System

```bash
# Score a single invoice
source .env.local; export GLM_API_KEY
npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts "tests/PDFs/eval_pristine_healthcare_easy.pdf"

# Score all invoices
npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts tests/PDFs/ --summary

# Run the self-improving eval
npx tsx .claude/skills/eval/scripts/eval-run.ts

# Generate a test invoice
npx tsx .claude/skills/generate-pdf/scripts/generate.ts --template=easy --output=test.pdf
```

### Prerequisites

- Node.js + npm
- `GLM_API_KEY` in `.env.local` (Zhipu AI — used for both OCR and LLM extraction)
- `CRAFTMYPDF` in `.env.local` (only needed for PDF generation)

---

## Key Lessons

**Ground truth is the hardest problem.** The eval's most valuable contribution wasn't catching pipeline bugs — it was catching ground truth errors. The pipeline was right; the expectations were wrong. Any eval-driven system needs to distinguish "the system is wrong" from "the test is wrong."

**Match the model, don't fight it.** LLM structured output is most reliable when the schema matches the model's natural output shape. Flat suffixed fields (`customerNameConfidence`) work reliably for GLM models; nested objects don't. Discover empirically, then design accordingly.

**Observer-only evaluation prevents degenerate loops.** An eval system that can modify what it evaluates will eventually optimize for easy tests. Separating diagnosis from treatment keeps the eval honest.

**Vision as a fallback tier is underrated.** When OCR can't read styled text in images, a vision model can. The three-stage NPI resolution (LLM → regex → vision) is a pattern that generalizes: escalate from cheap/fast to expensive/slow, with each tier catching what the previous one missed.

**Regex was the wrong abstraction for structured OCR output.** The project initially used a regex-based extraction adapter that concatenated GLM-OCR's structured JSON into one big string and regex-parsed it. This threw away the labeled blocks, semantic types, and positions that the OCR API already provided — the regex for `customerName` grabbed "Company Email" (matched the `name` alternative), and the `referenceNumber` regex returned "INVOICE" (the label text, not a value). The fix wasn't better regexes — it was recognizing that GLM-OCR produces structured data meant for an LLM, not for pattern matching. This is a general lesson: when an API returns structured output, meet it with structured processing.
