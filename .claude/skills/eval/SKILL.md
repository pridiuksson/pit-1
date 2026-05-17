---
name: eval
description: "Run eval harness to measure AI insight quality against labeled golden examples."
allowed-tools:
  - Bash
  - Read
  - Grep
argument-hint: "[--model <id>] [--dataset poc|paying|churn|all] [--capture]"
---

# Eval

Run the eval harness to measure AI insight quality. Configurable model, dataset, and capture options.

## Arguments

Parse $ARGUMENTS for flags:
- `--model <id>` — Model ID from ANALYST_MODELS registry (default: EVAL_MODEL env var, or glm-5.1)
- `--dataset poc|paying|churn|all` — Pipeline(s) to evaluate (default: all)
- `--capture` — Save raw LLM output to eval-seed/captures/<modelId>/
- `--format slim|full` — Prompt format (default: slim, matching nightly CI)

## Step 1: Validate

1. Check model exists in ANALYST_MODELS: `grep '<modelId>' src/lib/ai-models.ts`
2. Check required API key is set in environment:
   - Gemini models: `GOOGLE_GENERATIVE_AI_API_KEY`
   - GLM models: `GLM_API_KEY`
3. If key missing, warn and stop.

## Step 2: Run Eval

```bash
cd steep-dashboard && npx tsx scripts/eval-insights.ts --dataset <dataset> --model <model> --format slim [--capture]
```

## Step 3: Check Regression

```bash
cd steep-dashboard && npx tsx scripts/check-eval-regression.ts --model <model> --format slim --threshold -0.10
```

## Step 4: Report

Parse output for scores. Present as a summary table:

| Pipeline | Overall | Signal | Summary | Cohort | Length | Coverage | Failures |
|----------|---------|--------|---------|--------|--------|----------|----------|
| poc      | 0.823   | 0.900  | 0.750   | 1.000  | 1.000  | 0.500    | 0        |
| paying   | 0.712   | 0.750  | 0.650   | 0.833  | 1.000  | 0.625    | 1        |
| churn    | 0.650   | 0.500  | 0.700   | 0.667  | 1.000  | 0.333    | 2        |

If regression detected: highlight which metrics regressed and by how much.
