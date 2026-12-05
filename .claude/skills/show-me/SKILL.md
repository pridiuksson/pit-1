---
name: show-me
description: "Explain how a system works with diagrams at the right zoom level instead of a wall of prose. Three outputs: a sketch in chat; an interactive page that gives colleagues, a team or leadership the mental model of how the pieces fit; and a decision explainer (why we have X, who uses it, what it costs to keep, keep or retire). Use it whenever someone asks to draw, diagram or visualize something; asks how something works or flows end to end (the Matmissionen document pipeline, an invoice from upload to Excel column, the extraction and routing chain); asks 'why do we have X', 'what does X cost us' or 'is X worth keeping'; wants an overview or a page explaining a system to people; or wants a prose-heavy spec section turned into a diagram, even when no diagram is named."
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Grep
  - Glob
  - Agent
argument-hint: "<what to explain or draw> (blank: infers from the current conversation)"
---

# Show me

Make a system understandable to the people who work around it, and to the person who has to decide about it. There are three readers:

- **Colleagues who need the mental model.** Each owns one area and can't see how the areas connect, which an agent that reads every file sees at once.
- **The decider.** The person who owns scope and cost: which workflows to build, keep, simplify or retire. They can read the code but have no time to rebuild the system from it, so they need the why, the how and what it costs to keep.
- **The next LLM.** A later session that reads the output as context. It needs self-contained text: what a thing is, stated where it's used, not just an ID or a link.

## Pick the job

| The ask looks like | Job | Read |
|---|---|---|
| "draw / diagram / show me X": one flow, one boundary or one tradeoff | **Sketch**: the smallest view that answers it, with short callouts | "Picking the shape" |
| "explain X to the team / the client / colleagues", "make a page about X", an overview of how several parts fit | **Explainer page**: one interactive page, principle-first, grown in slices on one link | [`explainer-page.md`](explainer-page.md) |
| "why do we have X", "is workflow X worth keeping", "what does the Matmissionen pipeline cost us", "how does an invoice get from upload to the Excel row" | **System explainer**: a layered answer from the decision down to the mechanism, with evidence on every claim | [`system-explainer.md`](system-explainer.md), then "Picking the shape" |
| a spec or doc section that is a wall of prose | **Doc**: a committed diagram in that section | "Doc deliverable" |

If you're unsure: **other people will look at it** → the explainer page. Otherwise, an answer that crosses **more than one place where things live** (this repo, the n8n cloud instance, the LLM provider, the Multica tracker, the sample documents) or involves **any person** → the system explainer. Else the sketch.

## Rules every output follows

These come from the sister repo's reporting cookbook (`intric-llm-eval`, `Knowledge/Cookbooks/useful-reporting-cookbook.md`), written after reports that went unread.

1. **Answer first.** The first screen answers the actual question in decision language. Everything below it supports that answer.
2. **Tables for flat facts, diagrams for flows, prose only for trade-offs.** A paragraph that mixes a number, a caveat and a history lesson is three bullets.
3. **An ID never carries the meaning on its own.** Multica issues (`MUL-26`) and plan sections key their content by ID. Write the meaning first, then the ID as a locator: "the LLM extraction and routing engine (MUL-26)", never "MUL-26 applies".
4. **Gloss every proper noun at first use** in one clause, e.g. "GLM-OCR (the document OCR API)", "n8n (the workflow automation tool)", "ParadeDB (a Postgres distribution)". A reader who never reaches the end must still be able to parse each sentence.
5. **Tag how each claim a decision rests on was checked**, with the four evidence tags: `DOC` (a file read, with `path:line`), `RAN <date>` (a read-only command that ran), `INFERRED` (a conclusion no command has shown, with the step), `UNVERIFIED` (nobody checked; name the check and who can run it). Something you didn't look at is `UNVERIFIED`, never "none". The explainer page is the exception: it states the design and carries no tags, and what is soft goes in your chat reply, because its reader needs the model, not an audit.
6. **Link, don't redraw.** A second copy of a skill's procedure or the plan's diagram drifts the next time the original changes. Link it and draw a different zoom level: where it sits in the chain, not its internals.

## Read first, don't re-derive

Draw what is true now, not what the conversation remembers. Check the source that owns the topic:

| Part | Where the truth lives |
|---|---|
| Product brief, architecture, extraction pipeline, scoring, phases | `Knowledge/project.md` |
| Interview format and what is being evaluated | `Knowledge/objective.md` |
| Confidence scoring design (four-signal composite, deliverables, eval harness) | `Knowledge/ai-scoring.md` |
| Env vars, API keys, external services | `Knowledge/infra.md` |
| Eval harness: ground truth, metrics, regression detection | `Knowledge/eval.md` |
| Task tracker and issue status | `Knowledge/multica.md` (gitignored, internal) |
| PDF generation | `Knowledge/craftmypdf.md` (gitignored, internal) |
| The Matmissionen plan: sample documents, data model, workflows, validation rules, decisions | `.claude/plans/matmissionen.md` |
| Workflow, skill lifecycle and working style | `CLAUDE.md` |
| How a skill does its job, and its gates | `.claude/skills/<name>/SKILL.md` |
| Built n8n workflow JSON/TS, Data Table schema seeds, MCP probe output | `n8n/workflows/`, `n8n/data-tables/`, `n8n/mcp/` |
| What the sample invoices actually contain; the target Excel | `Matmissionen Sample Documents/`; plan §2 |
| Extraction, routing and scoring behaviour in the Next.js prototype | `src/lib/` (legacy prototype; the skills are the authoritative implementation) |
| Eval fixtures and scripts | `tests/`, `tests/JSONs/` |
| Why it is shaped this way | plan §9 (open decisions), `Knowledge/*.md`, merged PR bodies (`gh pr list --search "<topic>" --state merged`, `gh pr view <n>`), `git log --oneline -- <path>` |

## Picking the shape

Use one shape or several, each next to the short text it supports. A diagram earns its place only when topology or ordering is the point: boxes with no edges between them are a list, so make it a table, and a diagram that restates a table beside it is redundant.

- **Mermaid `flowchart`** for topology, data paths and boundaries. Status colours are semantic and the class names fit the topic: green is fine as it is, red is broken or dead, amber means a person must act or it isn't built yet. So an auto-posted invoice is green, a `needs_review` one is amber (a person must act), and a failed extraction is red. Never colour "not built yet" red.

  ```mermaid
  flowchart LR
    A["done / healthy"]
    B["broken / dead"]
    C["not built yet"]
    classDef fixed fill:#0f5132,stroke:#0f5132,color:#fff
    classDef broken fill:#58151c,stroke:#58151c,color:#fff
    classDef todo fill:#664d03,stroke:#664d03,color:#fff
    class A fixed
    class B broken
    class C todo
  ```

  Labels are one line of plain text, with no `<br/>` or HTML; a label that needs two lines goes in a callout beside the diagram. Callouts hold what a box can't: a flag code, a tolerance, the provider's response shape.
- **Mermaid `sequenceDiagram`** for an ordered sequence with gates: the document intake path, a Multica ticket's pick → groom → dispatch → work → close. Mark which actor holds each step (agent, human, n8n, the LLM provider); that is usually the fact the prose was struggling to convey.
- **A small `flowchart` with two end nodes** for a fork with two behaviours (`status="auto_post"` posts; `status="needs_review"` waits for a person).
- **A table** for a capability matrix: validation codes by severity, fields by document type. It renders and diffs better than Mermaid.
- **A shallow file tree** for the repo or n8n layout, or which files a change touches.
- **`diff`** when the point is what changes in a shape that already exists.
- **Pseudocode or a call tree** for control flow inside one workflow, script or Code node.
- **A custom SVG in a page** for one diagram too dense for Mermaid (a multi-axis comparison, overlapping timelines). Use the `artifact-diagramming` skill if the session has it.

## Where the output goes

| Output | Where |
|---|---|
| A sketch or explainer that answers a chat question | inline (the default) |
| A system explainer longer than about two screens | `scratch/<task>/explainer.md` (gitignored), with a summary inline |
| An explainer page | a self-contained HTML file at `.claude/explainers/<topic>/<topic>.html` |
| A fact the explainer found stale | its one home, as listed in "Read first"; offer the fix, make it on the user's yes |
| An open problem it found | a ticket via `@ticket` (see `Knowledge/multica.md`), or the "Open questions" section of `.claude/plans/matmissionen.md` |
| A skill's or workflow's deferred work it found | that skill's `SKILL.md` / `assets/`, or the plan's open questions |

Never commit a markdown explainer as a standalone doc: it becomes a second home for facts that already have one, and it drifts. An explainer page's HTML is the exception. It is the home of its own dated counts and nothing else, and is committed when the user asks.

**Publishing any page:** publish when the user asks for a page or names other readers, otherwise offer it in one line. Use whatever publish/artifact tool the session has; if it has none, write the self-contained HTML file and hand over its path. Before the first publish of a topic:

- Strip what a wider audience must not see (the customer's samples or supplier names, tenant ids, internal hosts, credentials), and name a colleague only with the user's yes. Sharing with the whole organisation is one click, and the page outlives the context it was written for.
- Look at the render before calling it done. If a browser tool is available, screenshot each tab in light and dark mode, and at phone width; otherwise say the render is unchecked and name the diagram most likely to overlap. Hand-placed SVG labels collide in ways no tag check catches, and a page once went through 13 versions unseen.
- Republish to the same URL so the link people hold keeps working. Pass `url` whenever the file path differs from the first publish.

## Doc deliverable

- **In conversation** a diagram is disposable, and Mermaid renders inline.
- **When the ask is to improve a doc,** convert the wall-of-prose section to Mermaid committed in the Markdown. Keep the prose that carries the nuance (the why, exact numbers, the root-cause story) and don't rewrite the rest. If it lands next to unrelated work, give it its own `docs:` commit.
- **When the fact originates in a sister repo** (for example `intric-mcp-collection-repo` or `intric-wizard-agent`), link it and fix it there, not by copying a second version into this repo.

## Provenance

Adopted from the sister repo `intric-mcp-collection-repo` at `.claude/skills/show-me` (December 2026), then retargeted to this repo's knowledge base and tooling. The sketch half is adapted from [humanlayer/skills' `show-me`](https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md). The output rules come from the `intric-llm-eval` reporting cookbook. The system explainer mirrors `intric-wizard-agent`'s `show-me`. The explainer page comes from corrections made while building the "Intric Software Factory" page (November 2026).
