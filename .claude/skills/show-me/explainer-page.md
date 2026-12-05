# show-me: the explainer page

For a page that gives colleagues the mental model of a system. There is no checked-in example in this repo; the worked example lives in the sister repo `intric-mcp-collection-repo` at `.claude/specs/software-factory/factory.html`. Read it if it is available, copy its `<style>` and `<script>`, replace the content, and keep its tokens. Otherwise build a plain self-contained HTML file: one stylesheet, Mermaid from a CDN only if the page will have network access, tabs in vanilla JS.

## What the page says

- **The design, in present tense.** The system moves towards its design every day, so a goal that is becoming true is stated as true. The page carries no evidence tags, caveats or "not yet" asides; one footer line says the page describes how the system is designed to work. Anything soft (a floor, a framing the evidence disagrees with, a reason you inferred) goes in your chat reply, for the user to decide.
- **Drawn from the source that shapes the behaviour.** For example, the intake workflow is the plan's §4.1 steps with each node's real name, not "upload, extract, check". If a box would read the same in any company's slide deck, it is too abstract.
- **Every principle gets a "seen in" cell** naming the real case where it showed.
- **Show a check that said no:** a validation rule that flagged a sample invoice, or an extraction that returned `null` where a value was expected. It proves the checks exist better than any success number.
- **The staff's first-person voice** when the argument is about their constraints: what they can't see in a PDF, what they currently retype, what they must never have guessed.

## Scoping: one round

Ask who opens the page; that sets the vocabulary and what gets stripped. Ask which cases to follow (propose real ones that differ on one axis, such as which supplier or which failure mode) and whether the customer may be named. Name any word in the ask that could mean two pictures ("the pipeline": the n8n workflow, or the whole intake-to-dashboard path). Delivery is not a question: slice 1, then the rest on the same link.

## Numbers

When the page argues for value, count real things against a baseline and show a before and after. The sample spreadsheet already gives one: **36 rows, 147 pallets, 92,090 kg hauling weight, 90,994.46 SEK ex VAT, 113,743.07 SEK incl VAT** for September 2026, typed by hand today. Pair it with the work the pipeline removes (rows typed, documents read) and say which parts are a floor with "+".

- Count variants a user sees as one thing as one row; aggregate rows that carry supplier names.
- A count you could read only in part is a floor with "+".
- The footer says how each count was made (rows in the sample Excel, documents in the sample folder).
- If the n8n workflows are not built yet, do not present a projected count as measured. Label it as the target, or leave it out of the headline.

## Shape

The default order is: headline claim, then the impact numbers in tabs (the tab order is the argument), the map, the cases, the closer looks, the facts and figures, and the footer. Drop any block the topic lacks.

- **Tabs, never stacked sections,** for the closer looks and for the figures. The figures go last, holding whatever is true but has no place in the story.
- **The same case, told twice:** as a user story in the cases (events a colleague would notice), then as a technical flow in a closer look (mechanisms). The repetition is intended.
- **The map:** route chips in the users' own words ("I have a new invoice") light up one path. No panel shows in the default state; every box opens one.

## Visuals worth copying

| Claim | Pattern | Tab in a page |
|---|---|---|
| a loop of named steps | a snake of boxes, each carrying its workflow or Code-node name, and a loop-back edge labelled with what it carries | "The intake path" |
| a decision that escalates | the checks cheapest first, each "yes" exit at the side, and dashed climb arrows labelled with their trigger. It shows the validation as routine | "How a document is judged" |
| who does what | three columns: the person, the pipeline, and what the rules refuse (the third actor people forget) | "One invoice, end to end" |
| two designs compared | items side by side with a middle column naming what each really is; a strip table with the constraint between the two sides; a 2×2 with the rejected design in its own cell. Fold the prose behind `<details>` | "n8n vs. in-app" |

## Publish

The HTML at `.claude/explainers/<topic>/<topic>.html` is the only source; put its URL on line 2 (`<!-- artifact: … -->`) once it has one. The publishing rules in `SKILL.md` (privacy, a look at the render, one URL) apply. The page is the home of its own dated counts and nothing else; any other fact it shows is fixed at its home first. Publish slice 1 (the claim, the numbers, the map and one case) early. The reply carries the link, the soft facts and at most three questions, each with your recommendation.
