# show-me: the system explainer

Companion to [`SKILL.md`](SKILL.md). Read this when the job is a decision: "why do we have X / is X worth keeping / what does X cost us", or "how does X work end to end" for the asker. A page for colleagues is [`explainer-page.md`](explainer-page.md).

The reader finishes able to answer four questions without opening another file:

1. **Why does this exist?** The problem it solves, for which users, and what they had before.
2. **How does it work?** The moving parts, where each one lives, and one call or one run end to end.
3. **What does it cost to keep?** Workflows and executions, data storage, API spend, secrets, human steps, and how often it breaks.
4. **What should we do with it?** What breaks, and who notices, if a part stops; what a cheaper shape would be; and the author's recommendation.

Write for both readers named in `SKILL.md`: the decider and the next LLM.

---

## Step 1: Restate the question as the decision behind it

Write one sentence before researching. For example: "should we keep the n8n pipeline or fold it into the Next.js app" becomes "who uses it, what it costs us in n8n executions, LLM tokens and upkeep, how fresh its data is, and what breaks if we retire it."

That sentence chooses what you research and becomes the **first bullet of "The answer"**. If the user clearly has a narrower question (only "where does it run?"), answer it in a sketch and stop.

## Step 2: Gather evidence before you draw

This repo's own rule applies: **evidence, not confidence**. `.claude/plans/matmissionen.md` is the desired state and the design record; the knowledge docs are the current picture. Both are `DOC` until you re-run what they record. Keep `path:line` or the command for every fact.

**Source map:** `SKILL.md`, "Read first".

**Rules while gathering:**

- **Read recent and open PRs** for every part you describe. A teammate's open PR may be changing it right now; say so if one is.
- **Planned ≠ built.** The Matmissionen plan is marked "Discovery / grilling". `n8n/workflows/` may be empty, Data Tables may not exist in the n8n cloud instance, and the MCP endpoint may still be a blocker (plan §6). Mark "it runs like this" as `RAN` only when a read-only check showed it: MCP `list`/`get`, a Data Table query, or a workflow execution log. **Never mutate the n8n instance to check something** (no create/update/delete, no test execution that writes); cluster and cloud mutations are confirm-first.
- **A check you can't run is `UNVERIFIED`, with its reason.** Some reads are out of reach: the n8n cloud MCP/API needs its credentials, and a Gemini extraction run costs money and needs an API key. Write what would settle the question and who can run it. Don't upgrade the fact from a doc.
- **Code wins over docs, and the contradiction is a finding.** Describe what the code does. List the contradiction under "Open questions", naming both places. The repo rule "leave the docs truer" then applies: offer to fix the stale fact at its home in its own commit.
- **"Habit is not a reason."** The "why" comes from plan §9 (open decisions), the decisions recorded in `Knowledge/*.md`, PR bodies or a spec. "The pipeline does it this way" is not a why. With no recorded reason, write `UNVERIFIED` and leave the question open.
- **Users come from evidence.** Usable evidence:
  - the product brief in `Knowledge/project.md` and the plan's §1;
  - the target spreadsheet in `Matmissionen Sample Documents/` (the columns are the work someone does today);
  - the sample invoices, which show what a person currently reads and retypes;
  - n8n execution logs, when the workflows exist.

  Don't invent personas. If a workflow has no executions and no user names it, that is the finding.
- **Delegate wide reading, then verify it.** Read the part at the centre of the question yourself. For wide sweeps (every validation code, every sample document, bulk Multica reads), send an `Explore`-style agent with the restated question, the relevant source-map rows, and this instruction: "Return facts as one-line claims, each with `path:line` or the command you ran, and list what you didn't check." **A delegated claim counts only after you have opened its cite or re-run its command.** Until then, tag it `UNVERIFIED (subagent)`.
- **Park the rabbit holes.** A side question that doesn't change the answer goes into "Open questions", with who could answer it.

## Step 3: Write it

Aim for about three screens. Push detail into tables, and cut whatever the decider won't act on, or move it to "Open questions".

Four sections are **always present**, even when their cells are `UNVERIFIED`: **The answer**, **Who depends on it**, **The parts and where they live**, and **What it costs to keep**. Drop any other section that has nothing true to say.

```text
# How <the thing> works, and why we keep it
> One line: date of the read, what was read (branch, commit), what was checked live.
> Evidence tags: DOC path:line · RAN <date> · INFERRED · UNVERIFIED

## The answer                  <- 4 to 6 bullets: first the restated decision from Step 1,
                                   then what it is, who it serves, how it runs, what it costs
                                   to keep, and the biggest risk, each with its evidence word
## Who depends on it           <- user stories (below)
## The parts and where they live   <- diagram 1, context
## One call or one run, end to end <- diagram 2, a sequence
## What can go wrong           <- table: failure · guard or signal · loud or silent;
                                   diagram 3 only when the guards branch into each other
## Where state lives           <- table: what · where · who writes · source of truth
## What it costs to keep       <- the ledger (below)
## Why this shape, and what to do  <- two labelled parts (below)
## Open questions              <- each with who or what would answer it
## Sources                     <- files at a commit, PRs, commands run, with dates
```

### Who depends on it: user stories

| As a … | I want … | so that … | Touchpoint | Evidence |
|---|---|---|---|---|
| <role, in a source's words> | <what they need from it> | <the outcome it buys them> | <where they meet it> | <evidence word and cite> |

- The row is a placeholder; fill it only from sources.
- Write one row for each **human** role that relies on the thing or keeps it running. Examples: the Matmissionen staff who read invoices today, the person who corrects flagged rows, the person who adds a document type, and the operator who holds the n8n and LLM keys.
- Machines (the n8n scheduler, the webhook, the MCP client) aren't users; they go in the ledger.

### What it costs to keep: the ledger

| Moving part | Lives in | Runs when | Secrets (n8n credentials, `.env`) | Human step | If it stops: who notices, how fast |
|---|---|---|---|---|---|

Include only the parts this system actually has. The parts it can have:
- the n8n cloud instance and its plan limits (executions, active workflows);
- each workflow: `01-document-intake`, `02-stats-dashboard`, the optional review and document-type workflows;
- the n8n Data Tables (`documents`, `shipments`, `document_types`);
- the LLM provider and its key (vision extraction), plus the per-document token cost;
- the n8n instance-level MCP server, or the alternative HTTP MCP endpoint;
- the form trigger and the dashboard webhook;
- the tests and eval fixtures;
- Intric's cached tool list, where an assistant binds these tools.

"How fast" is `UNVERIFIED` unless you found an alert or a check that fires for this part. Nothing in the repo currently alerts on failed executions; check whether n8n's own error workflow would, and when nothing would, say so plainly.

Below the table, give the cost in the decider's units and show the arithmetic (`INFERRED`): executions per document batch, tokens per document, the human minutes saved per invoice, and the secrets to rotate. Then 2 or 3 bullets:
- **how often it breaks**: count fix PRs on the relevant folders over a stated window, the Multica tickets that name it, and its open `backlog`/open-question items, or write `UNVERIFIED`;
- the silent failure and the single points of failure;
- what upstream changes break it: an n8n MCP or Data Table API change, an LLM model or schema change, a vendor PDF layout change.

### Why this shape, and what to do

Two labelled parts, so evidence and opinion can't blur:

- **Documented decisions.** Each one with its meaning, then its locator: "one vision LLM call per document, not OCR plus a separate LLM (plan §4.1)". The plan's §9 records the open decisions; PRs often record a decision but not the alternatives, so write "alternatives: UNVERIFIED, not recorded".
- **Recommendation (author's read).** Keep, simplify, move or retire, in 2 to 4 bullets. For each option, say what it saves, what it breaks and which checked facts above it rests on. It's an opinion, labelled as one.

### Diagrams: three zoom levels, no repeats

| Diagram | Shape | One node is | Must show | Must not show |
|---|---|---|---|---|
| 1. Context | `flowchart LR`, one `subgraph` per place things live (GitHub · n8n cloud · the LLM provider · the Matmissionen samples · the browser · Multica); people as stadium nodes such as `STAFF([Matmissionen staff])` | a component a person would name: a workflow, a Data Table, a form, an assistant | who triggers what, and which arrow crosses a network or trust boundary | functions, flags, files |
| 2. One call or one run | `sequenceDiagram`, participants named by role | a participant | the order, the handoffs, where a human acts | every retry branch |
| 3. Failure (optional) | `stateDiagram-v2` | a state | how the guards branch, and which outcome is silent | the happy path again |

- Each diagram shows something the one above it can't.
- Use the repo's three status colours (see "Picking the shape" in `SKILL.md`) only when health is part of the answer.
- Name each part by where it lives and what it does ("the extraction workflow in n8n"). Don't use layer numbers.

### As a page

When the decider wants a page, the markdown in `scratch/<task>/` stays the source and the page renders it, adding no facts. Make the context diagram the page's main picture, a custom SVG of the real route through the places things live, and put the headline finding in the title; the other diagrams can stay Mermaid (`<pre class="mermaid">` renders). Keep the evidence visible: the date of the read, the evidence word on every claim, decisions apart from your recommendation, and the open questions. Save the HTML at `.claude/explainers/<topic>/<topic>.html`. The publishing rules in `SKILL.md` apply.

## Step 4: Check before delivering

- [ ] The first screen answers the restated question, including the cost to keep, the biggest risk and the direction of the recommendation.
- [ ] The evidence legend is in the header, and every claim the answer or the recommendation rests on has its tag.
- [ ] Every part in the diagrams appears in the ledger or the state table, and the reverse.
- [ ] Every human role has a user-story row with evidence, or is marked `UNVERIFIED`.
- [ ] No ID stands alone. Grep the draft for `\bMUL-[0-9]+\b`, `#[0-9]`, and hex or UUID strings, and put the meaning beside each hit.
- [ ] "None" or "never" appears only where you read or ran it (`DOC`/`RAN`). Where you didn't look, it says `UNVERIFIED`.
- [ ] Mermaid labels are single-line with no HTML, every `subgraph` has its `end`, and there are no hard wraps.
- [ ] Every claim you took from a subagent and rest the answer on has had its cite opened.
- [ ] Nothing was mutated to check it.
- [ ] The explainer lives in `scratch/` or in chat. Lasting facts go back to their homes (see "Where the output goes" in `SKILL.md`).
- [ ] Optional for a long explainer: `/peer-review` the draft and ask "what would a decider still have to look up?" The draft leaves the machine, so remove supplier names, sample-document contents and tenant IDs first.

---

## Worked shape: "how does an uploaded invoice become an Excel row and a dashboard number, and what keeps that path alive"

This is the Matmissionen path the skill is adopted to explain. Treat every box as something to check against the plan and the live n8n instance, not as a given.

```mermaid
flowchart LR
  STAFF([Matmissionen staff]) -->|uploads PDF| FORM[Intake form trigger]
  subgraph N8N["n8n cloud"]
    FORM --> CLS[Classify document type]
    CLS --> EXT[Vision LLM extraction]
    EXT --> VAL[Deterministic validation]
    VAL --> DEDUP{Dedup lookup}
    DEDUP -->|duplicate| DOCS[documents table]
    DEDUP -->|new| DOCS
    DOCS --> SPLIT[Split out shipments]
    SPLIT --> SHIP[shipments table]
    DASH[Stats webhook] --> AGG[Aggregate Code node]
    AGG --> HTML[HTML dashboard]
  end
  subgraph LLM["LLM provider"]
    GEM[Gemini vision]
  end
  subgraph REPO["This repo"]
    PLAN[Matmissionen plan]
    SEED[Data Table schemas]
  end
  subgraph TRACK["Multica"]
    TICK[Tickets]
  end
  EXT -->|image + schema| GEM
  PLAN -->|defines| FORM
  SEED -->|defines| DOCS
  TICK -->|tracks gaps| PLAN
  STAFF -->|opens| HTML
```

The MCP setup (plan §6) is the hand that builds this path; it is a separate boundary, not part of the document flow. If the MCP blocker is still open, draw it as an amber node in the context diagram and say who must clear it.

**One run, end to end.**

```mermaid
sequenceDiagram
  actor S as Matmissionen staff
  participant F as Form trigger
  participant W as 01-document-intake
  participant L as LLM provider
  participant D as Data Tables
  participant H as Stats webhook
  S->>F: upload PDF + optional type hint
  F->>W: file, hash, mime
  W->>W: classify type (config, LLM only if no hint)
  W->>L: image + strict JSON Schema
  L-->>W: shipments + confidence + evidence
  W->>W: normalize + validate (Code node)
  W->>D: dedup lookup, insert documents
  W->>D: insert shipments
  W-->>S: summary or plain-language flags
  S->>H: GET /matmissionen/stats
  H->>D: read all documents + shipments
  H-->>S: HTML dashboard or JSON
```

**What can go wrong.**

| Failure | Guard or signal | Loud or silent |
|---|---|---|
| LLM invents a value | strict schema, `null` for unknown, evidence per field | silent unless the validator checks it |
| Totals don't reconcile | `LINE_SUM_MISMATCH`, tolerance 0.05 | loud in the flags list |
| VAT cannot be determined | `VAT_MISSING`, `VAT_AMBIGUOUS` | loud in the flags list |
| Same document uploaded twice | `DUPLICATE_DOCUMENT` on `sourceHash` | silent if dedup is skipped |
| Workflow crashes before the insert | error branch writes `status=failed` | silent unless someone opens the Data Table or n8n's error log |
| Dashboard shows stale numbers | dashboard reads on request | silent; no freshness badge |

**Questions a good explainer of this path answers.** Each is something to check, not a given:
- Is the n8n MCP server connected, or is the HTTP endpoint (plan §6) the working path?
- Do the Data Tables exist, and do their columns match the plan's §3 schemas and `n8n/data-tables/` seeds?
- Which LLM provider and model are configured, and what does one document cost?
- Does the validator run as a Code node with no model call, as the plan requires?
- Is there an on-error path that writes `status=failed`, or does a failed execution vanish?
- What does the dashboard count, and does it exclude duplicates and zero-value pallet lines?
- What would retiring the pipeline restore, and for whom — how many rows and minutes per month?
