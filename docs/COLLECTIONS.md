# Collections & environments

## Workspaces

A workspace is an isolated set of collections and environments. Switching
workspaces swaps the tree, the environment list and the GitHub sync target.
They are listed in `workspaces.json`; the contents live in `settings.json`
under one key per workspace.

Use them to keep unrelated projects apart, or the same project across
different backends.

## The tree

Three node types:

- **Folder** — groups requests. Also the unit the Collection Runner and the
  load test execute as a flow, in tree order.
- **Request** — HTTP or gRPC.
- **Example** — a saved response attached to a request. Postman keeps these in
  `item.response[]`; DevFlow stores them as child nodes of the request so the
  whole tree machinery (rename, duplicate, drag, delete) works on them for
  free, and converts on import/export.

### What is not on GitHub yet

The last column of every row is about sync. An amber dot on a collection means
it has something to push; inside it, **N** marks an item created since the last
sync and **M** one that was modified (edited, moved or reordered). A closed
folder with any of them inside gets a hollow dot. The
**Changed** chip above the tree shows only those, with the folders leading to
them; it is there only while something is pending. A collection that was never
pushed is listed whole.

Folders show how many requests they hold — *found / total* while a filter is on.

### Search and keyboard

The filter ignores case and accents: `cotacao` finds `Cotação`. **Enter** opens
the first matching request; **↓** moves into the tree.

With the focus on the tree:

- **Alt+↑ / Alt+↓** move the current item among its siblings.
- **Ctrl+Z** undoes the last tree action: create, import, rename, duplicate,
  paste, move, number, delete, star, markers or docs. The history covers the last 50 actions of the
  workspace and lasts until the app closes. A created or pasted item that was
  edited afterwards is kept, so the edit is not lost.
- **Ctrl+Shift+Z / Ctrl+Y** redo what was undone, until a new tree action.
- **Ctrl+D** duplicates the selection, or the current item. The copies end up
  selected.
- **Shift+Home / Shift+End / Shift+PageUp / Shift+PageDown** select from the
  current item up to there.

Dropping a folder on the empty space below the tree moves it to the end, as a
collection.

### Context menu

Right-click any node:

| Action | Notes |
|---|---|
| Run / Send | Request only |
| **Load Test** | Request or folder. A folder runs as a flow. |
| Duplicate | Copies the subtree with fresh ids, right below the original. Names stay the same; the copy gets the focus, which tells the two apart. |
| Move up / Move down | Reorders among siblings. Order is content here: the runner executes in tree order. |
| Move out of folder | Lifts the node one level up |
| Rename, Delete, Copy, Paste | |
| Star | Marks the item and adds it to the Favorites list, without changing the order. Local only — stars never go to GitHub, and a pull restores them. |

### Saving

The **Save** button has a dropdown next to it with **Save to all with this
name** — it writes the current editor content into *every* request with the
same name across the tree, after showing you the full list of targets.

A plain save only ever touches the request you have open; it is keyed by id,
not by name.

## Environments and variables

An environment is a named list of `key` / `value` pairs, each one enabled or
disabled. Reference them anywhere with `{{key}}`: URL, headers, body, auth
fields, path params.

### Which value wins

If the same key appears twice in one environment, **the first enabled entry
wins**. Reads and writes use the same rule (`src/lib/envMap.ts`) — they used
to disagree, which produced the symptom of "I edited the variable and it still
used the old value".

A disabled entry is invisible to resolution, but it is still stored and still
syncs, so it survives as a parked alternative.

### Where a variable can be set

- By hand, in the environment panel
- By a script: `pm.environment.set('token', value)`
- By an OAuth 2.0 token step, into the variable the *Access Token* field names

Inside the Collection Runner and the load test, each run and each virtual user
works on its own copy, so nothing leaks between them.

### Editing without leaving the runner

The Collection Runner panel shows the variables a request actually used, and
lets you edit them there and re-run — without closing the panel to go find the
environment.

## Path parameters

A URL segment written `:name` becomes a path parameter with its own field.
They are stored separately from the URL, so renaming the segment does not lose
the value.

## Importing

| Source | How |
|---|---|
| **Postman collection** (v2.1) | Import from the sidebar. Folders, requests, scripts, auth, saved examples and path variables all come across. |
| **Postman environment** | Same importer; it detects `_postman_variable_scope`. |
| **OpenAPI** (2.0 and 3.x) | Builds a folder per tag with a request per operation. Resolves `$ref`, `allOf` and recursive schemas to generate example bodies. |
| **cURL** | Paste a command; it becomes a request. |

Importing an obfuscated environment exported by an older DevFlow build still
works — values prefixed `OBFv1$` are decoded, anything else passes through.

## Hard-coded credentials

**Settings → Security → Hard-coded credentials → Scan workspace** walks the
tree looking for tokens, keys and passwords written straight into a request
instead of `{{a variable}}`.

It splits them in two, because the right action differs:

- **Expired** — a JWT whose `exp` is in the past. It cannot work any more, so
  it only produces a confusing 401 for whoever opens the request next. One
  button clears all of them.
- **Still live** — a credential that may still authenticate. Each gets an
  *extract* button: the value moves into the active environment under a
  suggested name, and the request keeps `{{thatName}}`.

The real value never appears in the list — only the first and last characters
and the length. Extraction reads it from the tree at the moment you click, so
it stays inside the app.

An existing variable with the same name is never overwritten: the value there
may be the right one, and replacing it silently would break whatever uses it.

### What does not count

A value containing any `{{...}}` is skipped, including `Bearer {{token}}` —
that is the correct way to write the header, and flagging it made 2,352 false
positives on a real workspace. Values shorter than eight characters are
skipped too.

For OAuth 2.0 the fields are an explicit list — `clientSecret`,
`accessToken`, `refreshToken`, `password`. `tokenName` is a label and
`authUrl` and `accessTokenUrl` are addresses; matching them by name produced
249 false findings out of 332. `clientId` identifies the application rather
than authorising it, so it is left out as well.

Saved examples are skipped: their credential is a copy of the request's, and
listing both would double the list without adding anywhere to fix it.

The fix is local, like every save — pushing stays an explicit action.

## Exporting

Right-click a collection → **Export**. The output is **Postman Collection
v2.1**, and an environment exports from its panel in Postman's environment
format.

### What is verified

The collection export validates against the official
`schema.postman.com/json/collection/v2.1.0` schema. Headers use `disabled`
rather than `enabled`, examples use `_postman_previewlanguage`, scripts are
`event[].script.exec` line arrays, raw JSON bodies carry
`options.raw.language`, and bearer / basic / API key / OAuth 2.0 all export
with their fields.

Environment export matches Postman's format: `values[]` with
`key`/`value`/`type`/`enabled`, plus `_postman_variable_scope`,
`_postman_exported_at` and `_postman_exported_using`. The `color` field is a
DevFlow extension that Postman ignores.

### How URLs are built

Postman rebuilds a URL from its **parts** — `protocol`, `host`, `port`,
`path`, `query` — and ignores `raw` entirely: `Url.update()` only parses a
string, and given an object it reads the parts. So the parts are what
actually travels.

DevFlow derives all of them from the raw URL on every export
(`src/lib/postmanUrl.ts`), which is why they cannot drift apart. Variables
are respected: `{{base.url}}` stays one host label instead of being split at
the dot, and `{{host}}:{{port}}` keeps its port.

This used to prefer the host and path stored at import time, which editing a
URL never updated. On one real 8,279-request data set that exported 296
requests (3.6%) pointing at a different endpoint than the app showed, 108
silently downgraded from https to http, and 113 missing their port. All three
now measure zero on the same data.

### Known gaps

These are measured, not theoretical.

**`disabledDefaultHeaders` has no equivalent** in the v2.1 format. If you
switched a default header off, Postman will still send its own.

**gRPC requests are excluded.** The v2.1 format has no gRPC. They are left out
rather than exported as broken HTTP.
