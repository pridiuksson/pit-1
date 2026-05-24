---
name: eval
description: "Run the self-improving eval harness: generate test PDFs, score them through @score-invoice, compare to ground truth, reflect on failures, and output improvement suggestions. Observer-only — never modifies the skills it evaluates."
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Grep
argument-hint: "[--skip-gen] [--regenerate] [--no-cache] [--json] [--scenario <id>]"
---

# Eval — Self-Improving Eval Harness

Run the generate → score → reflect loop to measure and improve `@score-invoice` accuracy. The eval is **observer-only** — it outputs metrics and improvement suggestions but never modifies the skills it evaluates.

## What This Skill Does

Given a golden dataset of 12 test scenarios:
1. **Generate** targeted PDF invoices via CraftMyPDF (or use existing files)
2. **Score** each PDF through the full `@score-invoice` pipeline (GLM-OCR → LLM extraction → deterministic routing)
3. **Compare** actual results to expected ground truth (field values, confidence, routing action, reasons)
4. **Reflect** on failures — categorize patterns and generate improvement suggestions
5. **Report** metrics, failures, and actionable suggestions

## Architecture

```
GOLDEN_DATASET (12 scenarios)
   │
   ├─ Generate PDFs (CraftMyPDF API, cached in tests/PDFs/eval_*)
   │
   ▼
GLM-OCR (with file-hash-based caching)
   │
   ▼
glm-5-turbo routing (ALWAYS fresh — this is what we evaluate)
   │
   ▼
Compare to ground truth
   ├─ Field extraction accuracy (per-field matchers)
   ├─ Confidence calibration (soft metric)
   ├─ Routing accuracy (action + reasons)
   └─ Reflect → improvement suggestions
```

## Skill Structure

```
.claude/skills/eval/
├── SKILL.md              ← You are here. Agent instructions.
├── assets/
│   └── scenarios.md      ← Human-readable test scenario catalog
├── lib/
│   ├── types.ts          ← EvalScenario, EvalResult, EvalFailure, ReflectSuggestion
│   ├── dataset.ts        ← GOLDEN_DATASET (12 scenarios with ground truth)
│   ├── matchers.ts       ← Field comparison (normalized, numeric, exact, fuzzy)
│   ├── harness.ts        ← Core runner: generate → OCR → route → compare → aggregate
│   └── reflect.ts        ← Failure analysis → structured improvement suggestions
└── scripts/
    └── eval-run.ts       ← CLI runner with human-readable and JSON output
```

## Process

### Step 1: Validate Prerequisites

1. **API key**: Check `GLM_API_KEY` is set:
   ```bash
   grep -q 'GLM_API_KEY=' .env.local && echo "OK" || echo "MISSING"
   ```

2. **CraftMyPDF key** (only needed for PDF generation):
   ```bash
   grep -q 'CRAFTMYPDF=' .env.local && echo "OK" || echo "MISSING (use --skip-gen)"
   ```

### Step 2: Run the Eval

```bash
source .env.local; export GLM_API_KEY; npx tsx .claude/skills/eval/scripts/eval-run.ts [<flags>]
```

**Set `cd` to `"Pit 1"`** when calling the terminal tool.

**Flags**:
| Flag | Meaning |
|------|---------|
| (default) | Generate missing PDFs, use OCR cache, human-readable output |
| `--skip-gen` | Skip PDF generation, use existing files |
| `--regenerate` | Force regenerate all PDFs |
| `--no-cache` | Skip OCR cache, always run fresh GLM-OCR |
| `--json` | Machine-readable JSON output |

**Timeout**: 12 scenarios × (OCR ~15s + routing ~15s) = ~6 minutes worst case. Set `timeout_ms` to at least `600000`. With OCR cache, subsequent runs take ~3 minutes.

### Step 3: Interpret Results

The output has five sections:

1. **Metrics** — Four key numbers:
   - **Field accuracy**: Did we extract the right values? (0–100%)
   - **Confidence accuracy**: Did the LLM assign the right confidence? (0–100%, soft metric)
   - **Routing accuracy**: Did we route correctly? (0–100%, primary gate)
   - **Auto_post accuracy**: Did the happy-path scenarios auto_post? (0–100%, critical)

2. **Per-Field Accuracy** — Visual bar chart showing which fields are reliable

3. **Scenario Results** — Table showing each scenario's pass/fail status

4. **Failures** — Detailed per-failure breakdown with expected vs actual

5. **Improvement Suggestions** — Structured recommendations from the reflect module

### Step 4: Act on Results

**The eval is observer-only.** It does not modify `@score-invoice`. After reviewing the results:

| Diagnosis | Action |
|-----------|--------|
| `providerId` extraction failing | Update the extraction prompt in `score-invoice/lib/routing.ts` — add examples showing NPIs in company names and footers |
| Routing accuracy high, auto_post accuracy low | The NPI extraction is failing. Focus on prompt improvements first |
| Routing accuracy low | Check routing rules in `score-invoice/lib/routing.ts` `applyRoutingRules()` |
| Confidence accuracy low | Adjust confidence instructions in the extraction prompt |
| Pipeline errors | Check API keys, rate limits, PDF validity |

**How to apply improvements:**
1. Read the eval suggestions
2. Modify `@score-invoice` code (prompt, rules, registry)
3. Re-run eval: `npx tsx .claude/skills/eval/scripts/eval-run.ts --skip-gen` (reuse cached PDFs)
4. Compare metrics — did the change improve accuracy?
5. Iterate

### Step 5: Ground Truth Maintenance

After the first eval run, actual results may differ from expected. This is expected — the ground truth in `lib/dataset.ts` is our best guess.

**When to update ground truth:**
- The pipeline produces a DIFFERENT but EQUALLY VALID result (e.g., LLM extracts "Metro Health Clinic" instead of "Metro Health")
- The routing action is correct but the reason wording differs
- After intentionally improving extraction (ground truth should match the improved behavior)

**When NOT to update ground truth:**
- The pipeline produces WRONG results — fix the pipeline, don't lower the bar
- Confidence mismatches on soft-confidence scenarios — these are expected to be non-deterministic

## Usage Examples

| User Says | What You Do |
|-----------|------------|
| "run eval" | Run full eval with default flags |
| "how accurate is the pipeline?" | Run eval and present the metrics table |
| "what's failing?" | Run eval and explain the failures section |
| "run eval but skip generating PDFs" | Run with `--skip-gen` flag |
| "refresh the eval PDFs" | Run with `--regenerate` flag |
| "give me eval results as JSON" | Run with `--json` flag |
| "how can we improve score-invoice?" | Run eval and present the improvement suggestions |

## Key Design Decisions

1. **Observer-only**: The eval never writes to `@score-invoice`. Suggestions are output, not applied.
2. **OCR caching**: OCR results are cached by file content hash in `eval/cache/`. Same PDF = same OCR. Regenerating a PDF invalidates the cache.
3. **Always-fresh routing**: The LLM routing call is never cached — that's what we're evaluating.
4. **Soft confidence**: Most scenarios mark confidence as soft. The LLM's confidence assignment is non-deterministic.
5. **Smoke tests**: The horrible template scenario only asserts routing action, not field values.
6. **Committed PDFs**: Generated PDFs should be committed to `tests/PDFs/` for reproducibility.

## Gotchas

1. **First run is slow** — 12 PDF generations + 12 OCR calls + 12 routing calls ≈ 10 minutes. Subsequent runs with cache ≈ 3 minutes.
2. **Auto_post scenarios are provisional** — The LLM may not extract NPIs from free text on first try. Run the eval, check results, then decide whether to adjust the prompt or the ground truth.
3. **Non-deterministic LLM** — Same PDF may produce slightly different field values or confidence across runs. The eval accounts for this with fuzzy matchers and soft confidence.
4. **Exit code**: 0 = all routing correct, 1 = any routing failure, 2 = fatal error. Exit code 1 is NOT a crash — it means the eval found a routing mismatch.
5. **CRAFTMYPDF required for generation** — If the env var is missing, use `--skip-gen` to work with existing PDFs.
