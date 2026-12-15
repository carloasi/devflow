# Collection Runner

Runs a folder as an ordered flow: every request in it, in tree order, sharing
one environment copy so each step can hand data to the next.

## Opening it

Right-click a folder in the tree → **Run**. The panel opens over the app.

It is a **non-modal** window on purpose: the rest of the app stays live, so you
can keep the Claude panel open beside it, or go look at a request while a run
is finished on screen. Drag it by the header, double-click the header to
recentre. It closes only on the **X** or **Esc** — a click outside is almost
always "let me look at something else", not "throw this away".

## Options

| Option | What it does |
|---|---|
| **Environment** | Which environment seeds the run. Each run gets its own copy. |
| **Iterations** | Run the whole flow N times. |
| **Delay** | Milliseconds to wait between requests. |
| **Stop** | Interrupts the run; what already ran is kept. |

## Running one flow per row of a table

Pick a **Data** file — CSV or JSON — and the flow runs once per row, with
each column available as a `{{variable}}`. Iterations then follows the row
count; one case per row is the whole point, and a separate number would only
produce combinations nobody asked for.

```csv
cenario;documento;tipoDocumento;esperado
passport válido;AB123456;PASSPORT;200
CPF válido;12345678901;CPF;200
"CPF inválido, com máscara";123.456.789-01;CPF;400
```

The request bodies then use `{{documento}}` and `{{tipoDocumento}}`, and the
assertions `{{esperado}}` — one flow covering every case, instead of one
duplicated session per case.

**Each row starts from a clean environment**: the base environment plus that
row, with the row winning. What a script wrote during row 1 does not leak
into row 2, so a case passing because of the previous one cannot happen. The
chain still flows *within* a row, which is what token steps need.

**The report names the row, not its number.** The first column is taken as
the scenario name, so results read `Pagamento · CPF inválido, com máscara`
instead of `#3`.

### Format notes

The CSV parser is written for real spreadsheets: it detects `,`, `;` or tab
from the header, handles quoted fields with commas, escaped quotes and line
breaks inside a cell, strips the Excel BOM, and accepts CRLF. A naive split
does not fail on those — it shifts the columns silently, and the run executes
with the wrong data.

JSON takes an array of objects. Numbers become strings and nested objects
become JSON, since environment values are text.

## What each step shows

Click a row to expand it:

- **Response body** — the real response, not a summary
- **Request payload and URL** — what was actually sent, after variable
  resolution
- **The variables it used** — editable right there, so you can fix a value and
  re-run without hunting for the environment panel
- **Assertions** — each `pm.test` with its result

Variable references render as chips. Click one to edit it.

## What counts as a failure

The assertion decides, not the status code (`runVerdict.ts`).

- A request that returns **400 with a passing assertion is a pass**. If the
  test says `pm.expect(pm.response.code).to.equal(400)`, that is the expected
  behaviour of a negative test case, and the runner reports it as such.
- A **network error is a failure** even if some test happened to pass — a
  connection that never completed cannot be covered up by an assertion that
  ran on nothing.

## Token steps

A request with **OAuth 2.0** auth and an **empty URL** is not broken — it is
how the app stores an OAuth2 configuration. The runner treats it as *get a
token*, not *send a request*:

- it reuses the token already in the variable while more than **5 minutes** of
  validity remain
- it opens the login window only when a refresh is actually needed
- the token goes into that run's environment copy, so later steps find it

Without this the flow would stop at the first token step with "empty URL".

## Reading the last run again

The run is saved per collection (`runner-history.json`), so **closing the panel
does not lose it**. Reopen the runner and the last result is there, with bodies
and assertions.

Storage is budgeted rather than unbounded (`runHistory.ts`): bodies are capped
at 2 MB each and the whole record at 20 MB, degrading in steps — first large
bodies, then all bodies, then older entries — so one enormous run cannot
displace everything else.

The MCP tool `get_last_run` reads the same record. That is how the Claude agent
can answer "what broke in that run?" without asking you to run it again — a
request executed by the runner does not open a tab, so `get_response` would not
find it.

## Comparing two environments

**Run again in…**, below a finished run, sends the same steps (same data rows,
same order) to another environment and opens **Compare**: status, each test, the
response body field by field, and time.

- The second run is always **isolated**: it starts from the variables saved in
  that environment only, has its own cookie jar (`RunCookieJarState` in
  `lib.rs`), and saves nothing except the token of a token step. Neither the
  environment selected in the app nor the one chosen in the runner changes.
- It always asks first, because steps that create data create it again. An
  environment whose name looks like production needs a second confirmation
  (`src/lib/productionEnv.ts`).
- Generated ids, secrets and environment addresses differ in every run. They are
  listed apart as "values that always change" and do not count. The same goes
  for a time that only follows when each run happened (`createdAt`,
  `expiresAt`): the gap between the two values has to match the gap between the
  two runs, so two different departure times do count. A field that disappears,
  becomes null or changes type always counts.
- A step that failed the same way in both is reported as **failed in both**, not
  as equal. Different error messages count as a difference.
- **Ignore** on a field leaves it out from then on, in that step or in the whole
  folder (`data[*].createdAt` covers every item of the list). The choice is kept
  per request on this computer (`runnerOptions.ts`) and can be undone in the same
  place.
- Lists of objects are matched by the field that identifies each item (`id`,
  `code`, `name`…), so an extra item does not make the rest look different.
  Without such a field they are matched by position.
- Of the response headers, only `content-type`, `cache-control` and `location`
  count. What was **sent** (URL and body) is shown to explain a difference, and
  does not count as one.
- A step that did not run on both sides, or a body of which only part was kept,
  is never reported as equal.

**Run and compare…**, next to **Run**, picks both environments before anything is
sent: the first runs like **Run** (and becomes the environment chosen in the
runner) but with no cookies from before, so both sides start even; then the second runs as above. **Stop** during the first cancels
both. A failure in the first does not stop the second.

With **Compare** open, **Reports → HTML report** exports the comparison instead of the run
(`src/lib/runCompareHtml.ts`), with the same secrets hidden.

From the agent: `run_collection` with `compareWithLastRun: true` and the other
`environment` does what **Run again in…** does (sending only the steps that ran
the first time), and `get_last_run` with
`comparison: true` reads the last comparison, whoever made it.

The rules live in `runPairCompare.ts` and `src/lib/jsonDiff.ts`. The reference
run is stored next to the last run under its own key, and is only used while the
last run is the one compared with it.

## Layout

The top bar keeps what changes from run to run: the data file, the **Environment**, **Check variables**, **Run and compare…** and **Run**. Iterations, Delay, Stop on failure, Retry (with PUT too) and Isolated are under **Options**; the button shows how many are off their defaults (`Options · 2`) and its tooltip names them. While a run goes, a bar under it shows `Running 4 of 12 · Pay` and the percentage.

The filters count each kind: **All**, **Failures**, **Passed** and **Skipped** (Skipped only when a step was skipped). **F** still switches between All and Failures. Each step shows its HTTP status as a badge: green for success, amber for an error status the tests expect, red for a failure.

By default the step you open shows **beside the list**, so opening one does not push the others down; ↑↓ move to the next step and the detail follows. The detail has tabs — **Tests**, **Request / Response**, **Scripts**, **Vars** and **Logs**, only the ones the step has. A failed step opens on Tests (the reason is there), any other on Request / Response, which fills the whole panel: side by side when it is wide, one above the other when it is narrow. **Request · Both · Response**, at the right of the tabs, shows only one of them, and side by side the divider between them changes the width of each column (double-click for the default); both choices are remembered. The tab you pick stays as you move between steps. The panel button next to **Variables** switches to opening steps inside the list, as before; the choice is remembered (`devflow_runner_layout`). The checklist before a run and the comparison of two runs use the full width.

Clicking a `{{variable}}` in the URL or in the Payload opens the same variable popover as in the request: its value (in the Runner's environment or another one), the history, and the list to swap it for another variable. Enter or clicking away saves, Esc discards. Swapping it in the Payload changes only the Runner's copy, not the saved request.

The window resizes from any edge or corner, and the button in the header maximizes it. With the detail beside the list, drag the divider between them (or focus it and use ←/→) to give the list more or less room. Double-click an edge or the divider to go back to the default. Both sizes are remembered (`devflow_runner_size`, `devflow_runner_split`).

**Pause** holds the run after the request in flight ends, so it can take a moment: the button turns into **Pausing…** and the strip says which step it waits for and for how long. **Keep running** there gives up on the pause; **Stop** cancels the request now. Asked during the last step of the first run of a comparison, the pause holds before the second one starts.

**Run again** runs the steps on screen again at once — after **Rerun failed**, only the flows that were redone; the **Run** button on top runs the selected steps. **Edit steps** goes back to the checklist, and what was on screen stays as the reference for what changed. Only **Edit steps** is offered when the result cannot be repeated as it was: a comparison, a paused run, a stored run that was cut to fit, or rows of a data file that is not loaded.

Opening a step in the checklist lists the variables it uses, by the same rule as **Check variables**; the ones only its scripts read are marked `script`. In a JSON data file, a row without one of the columns uses the environment value: loading the file warns about those rows, and Check variables reports the column when the environment does not have it either.

With several flows, the checklist has one header per flow, with a box that selects or clears the whole flow. In the results, each group header shows the flow and the case (the row of the data file, or the iteration).

A `setNextRequest` that cannot be followed (no step with that exact name in the flow, or more than 200 jumps) fails the step that asked for it and stops its flow, with **Stop on failure** on or off; the cleanup steps still run.

**Find a step** looks at the name, flow, case, method, status (`422` or `4xx`) and URL; with several words, all must match.

If Claude runs the same folder by MCP while the Runner is open, a strip offers to load that newer run. Until then, changing the run on screen (removing or sending a step, Discard) leaves the newer one stored.

gRPC requests do not run in the Runner yet: in the checklist they are cleared and marked **not run here**.

When a run ends with a failure and no step is open beside the list, the first failed one opens, on its Tests tab. In a comparison, **Open in Results** on an open step shows the whole step of the second run (request, variables, logs); going back to Compare keeps the steps open. Esc closes the open step first, then the Runner.

## Exporting results

The footer has the run timeline on top: every step where it started and how long it took, one colour per request (red when it failed). Pointing at it names the step, clicking goes to it. The dot next to each step's bar changes its colour (stored per request; **Automatic** goes back). A binary response (PDF, ZIP, image) shows as `[binary — application/pdf, 34 KB]` in the row and the comparison; the scripts still get the body as before.

**Retry** redoes a step only after a network or gateway failure. A POST or PATCH is redone only when it never reached the server. A PUT is redone after a timeout or a 502/503/504 too, unless **PUT too** is turned off — for APIs that create records with PUT. **Stop send** on a resent step stops at once, also during the wait between attempts.

Pausing the second run of a comparison keeps the link to the first: reopened later, it comes back as the comparison, in its own environment. Below it, the score on the left and the actions on the right; the three report formats (HTML report, JSON export, JUnit XML) are under **Reports**.

**JUnit XML**, which is the format CI systems read natively — GitHub Actions,
GitLab, Jenkins, Azure DevOps. Without it, a run inside a pipeline can only say
"passed" or "failed" in text, and nobody sees which assertion broke without
opening the log.

The generator (`src/lib/junitReport.ts`) is a pure module with its own tests,
including that the XML stays well-formed when a response body contains `<`,
`&` or a control byte.

## Running it from the agent

`run_collection` goes through the same path as the button — same variable
resolution, same auth, same scripts. See [Claude agent](CLAUDE_AGENT.md).
