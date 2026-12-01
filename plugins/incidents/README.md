# incidents

A [Headlamp](https://headlamp.dev/) plugin that shows the diagnoses made by the
read-only `headlamp-agent` service. It adds an **Incidents** sidebar entry. It
is read-only.

## What it shows

- `/incidents`: a table of diagnoses, newest first, with time, alert name,
  severity (critical red, warning amber, any other severity grey), status (queued, running,
  done, failed), likely cause (or the error), confidence, source and whether the
  alert is resolved. It refreshes every 15 seconds and lists every diagnosis (it reads all pages).
  Click a row to open it. The filters (status, severity, search, open only) and the selection are
  query strings (`?status=failed&severity=critical&q=disk&resolved=1&sel=<id>,<id>`). A change replaces the
  history entry, so Back leaves the page and the URL alone shows the same view.
  The table scrolls inside the page. Its header, the filters and the selection bar stay fixed.
  A card at the top holds the setting **Automatic investigations** (a switch, on by default). It is
  stored on the agent, so it holds for everyone. It shows what the setting does, who changed it last
  and when ("by alice" when the name came from the Headlamp session, "(claimed)" when it did not, "via
  Headlamp" when no name is known), and an error with a retry when the agent cannot answer. Off means the agent starts no
  investigation by itself. Incidents still open and notify, with the status `skipped` ("Not
  investigated") and an **Investigate** button that starts one by hand (the same rerun route).
  The plugin writes with `POST /api/settings/automatic-investigations`. Before it writes, it asks the
  cluster who the user is (`SelfSubjectReview`) and sends the name. The switch stays enabled and keeps
  keyboard focus while it saves, and a status line announces the result.
  A failed row has a "Run again" button. It calls
  `POST /api/diagnoses/<id>/rerun` on the agent, stays disabled while the request runs
  and shows an error under the button. The same button is in the `incidents.list`
  dashboard widget and on the incident page of a failed diagnosis.
- **Chat about several incidents**: each row has a checkbox, and the header checkbox selects every
  shown row. Space toggles the focused row, Shift+click and Shift+Space select a range, and Escape
  clears the selection. The bar shows "N selected" with **Clear** and **Select all shown**. **Chat
  about N incidents** makes ONE chat thread: the agent gets the alert, summary, likely cause, fixes
  and evidence of every selected incident. A chat holds at most 20 incidents. The thread opens at
  `/incidents/chat/<id>` (pushed to history). It shows under each linked incident on the incident
  page ("Chats about this incident") and in the chat list with its number of incidents. A chat about
  one incident works as before.
- `/incidents/:id`: the full diagnosis. The report is not built in React: the
  diagnosis carries an [A2UI v1.0](https://a2ui.org/specification/v1.0-a2ui/)
  surface and the plugin renders it. The page polls every 5 seconds while the
  diagnosis is queued or running.

## Chat

There is one chat, the **Chat** tab (`/incidents/chat/<id>`). Incident chats and the storage
investigation both open in it. The chat id is a path segment and is pushed to history. Filters are
query strings and replace the history entry.

- **Thread.** The thinking section shows what the agent said between tool calls. It is open while the
  turn runs and closes when it ends (a click overrides it). Each tool call is a card with its status,
  the question it answers and its duration (live while it runs). A card opens to the arguments and the
  result. A working indicator with the elapsed time shows while the agent has nothing to say yet. The
  answer is revealed smoothly, and an answer from the history shows at once. Under each answer: the
  model, the identity, the tokens in and out, the cost (only when the agent knows a price), the time
  and the number of tool calls, with a button that copies the answer.
- **Composer.** The model and identity picker and a context meter (tokens in the context against the
  window of the model) sit in its footer. While a turn runs the send button becomes a stop button. Stop
  calls `POST /api/chats/<id>/cancel`, and the agent aborts the model call in flight.
- **Motion.** Only transform, opacity and height move, on an ease without overshoot. With
  `prefers-reduced-motion` every panel opens at full height at once, the answer shows whole and no
  loop runs. Cards, the thinking row and the picker work with the keyboard. The look follows the free
  design and motion rules of [Arc](https://uiarc.dev) and the Headlamp theme, in the dark and the
  light theme.
- **Live updates.** The page reads the chat every second while a turn runs. The agent writes each step,
  the thinking and the usage as they happen. There is no event stream: the Kubernetes service proxy does
  not stream, and the agent does not stream model tokens.
- **Model picker.** It has the layout of the T3 Code picker: a rail with Favourites and one icon for
  each identity, then a search box and one list of models. An identity is a gateway app of the agent:
  the pool, or one pinned account. When a provider has several identities, each icon has a badge with
  the initials of its identity, and the tooltip names both. A pick sends the model and its identity
  (`identity`, the route id) with the chat request, and the agent answers from that identity or refuses.
  With no pick the agent applies its default order and falls back by usage.
- **Chats drawer on a phone.** The list opens as a modal above the Headlamp app bar, with its own
  header and a close button. Its first item is fully visible and the list scrolls inside it.
- **Storage investigation.** The first entry of the chat list is the storage investigation (when
  storage incidents are on). Its thread is the storage transcript, with the A2UI results. The drive
  context is the query `?drive=<id>`, and a notification names the open item with `&question=<id>` or
  `&finding=<id>`. Below the thread sit the questions of the drive, the cleanup plan with its approval
  card and the receipts. The quick buttons send the three investigations (consumers, capacity,
  eligibility). The storage agent answers from evidence, so the picker does not show here. The
  **Storage** tab keeps the drive overview and the drive pages, and links to the chat. The old links
  (`/incidents/storage/chat/<id>` and the drive question and finding pages) redirect to the chat.
  The storage notification templates are `…/incidents/chat/{chatId}?drive={driveId}&question={id}` and
  `…&finding={id}`.

## Agents

When `GET /api/launches/config` answers `enabled: true`, the diagnosis page has a
**Run with an agent** section. It is hidden when launching is off.

- **Run with an agent**: a button on each suggested fix. A fix that cites the
  `dns_placement_plan` fact (or is about DNS while a plan exists) gets a
  prominent button. The dialog holds the purpose (filled in), the project
  (keys from the agent settings) and a read-only, collapsible preview of the
  brief. **Request** stores a request. It starts nothing.
- **Approval card**: it shows the exact stored brief, open by default in a scrollable
  block, with the line "This is the exact brief the agent gets." **Approve and
  launch** (off until the brief has loaded) starts the agent. **Reject** ends the
  request. One operator may approve their own request. The card says so. The
  card shows on the diagnosis page and on the launch page. A request that nobody
  decides expires after 24 hours. The page then shows **Expired**.
- The dialog sends the fix as its index in the diagnosis. The server builds the
  brief. The plugin cannot send its own brief text.
- `/incidents/launches`: the **Agents** list, newest first, with status pills.
  The status filter is the query string `?status=running`. A change of the filter
  replaces the history entry, so Back leaves the page.
- `/incidents/launches/<id>`: the launch. The header has a status pill (pending
  approval, launching, running, waiting, completed, failed, rejected or
  cancelled, each with a colour and an icon) and the elapsed time. Below it a
  vertical timeline shows the runs and their steps with live timers. A step is
  an expandable card (title, status, time, detail) for a command, a tool call or
  a file change. When the agent service cannot read T3, the pill shows **Tracking lost,
  retrying** and the page keeps polling. The agent's latest reply is rendered as Markdown. A box sends a
  follow-up message. A link opens the thread in T3 Code when the agent settings
  have a `threadUrlTemplate`. The page reads the launch every 1.5 seconds while
  it is launching, running or waiting, and stops when it is final.

The item identity is a path segment. Filters are query strings.

## Dashboard widgets

The plugin adds two widgets to the [Dashboards](../dashboards/README.md) plugin, through its
cross-plugin contract (`src/dashboardsContract.ts` is a copy of `plugins/dashboards/src/contract.ts`).
Both fetch when the dashboard refresh signal changes, call `reportRefreshed`, and never refetch on a
layout change. The Incidents pages are unchanged.

| Type | Config | What it shows |
| --- | --- | --- |
| `incidents.list` | `{ status: 'all' \| 'queued' \| 'running' \| 'done' \| 'failed' \| 'skipped', severity: 'all' \| 'critical' \| 'warning' \| 'other', openOnly: boolean }` | A summary (counts by severity and status) that stays at the top. The list below it scrolls on its own, so the last card can always be reached. |
| `incidents.chat` | `{}` | The incident agent chat, with the same model picker and backend as the chat page. The message list scrolls and the input stays at the bottom. |

- The list widget reads every diagnosis page by page (`limit` and `offset`, with the `total` that the agent
  reports), so the summary counts the real total and never the first page only.
- The summary counts the rows that the filters leave. The summary shows each severity that is not
  `critical` or `warning` by its own name (for example `info`, or `unrated` for none), never as one
  "other" count. The `other` filter value (shown as "Info, none and unrated") matches all of them. `openOnly` (on by default) hides the diagnoses whose alert is resolved, so the counts match the alert chips. The Incidents page has a "Show resolved" box (`?resolved=1`). A link with `?open=1` shows the default view.
- When a dashboard has both widgets, a click on a list row selects that incident for the chat
  (the alert name link still opens the incident page). A second click on the same row clears it.
  The chat then talks about that incident (`diagnosisId`). Each incident keeps its own chat while the
  dashboard stays open. Without a selection, the chat is a general chat about the cluster and the
  open incidents, with a hint above it.
- **Chat about a group.** With a chat widget on the page, each group header has a "Chat about this
  group" button (a chat bubble at the right). It selects the whole group for the chat. The rest of
  the header still opens and closes the group. The selected group has the same outline as a selected
  row, and the button shows as pressed. The chat header chip then reads, for example,
  `About group: KubePodCrashLooping · 12 incidents · worst critical · open only`. A second click on
  the button, or the chip's close button, clears it. Selecting a row clears a group selection, and
  selecting a group clears a row selection. The suggested prompts change to ones for a group ("What do
  these incidents have in common?", "Is this one root cause?").
- **The group is what the list shows.** It holds the incidents of that alert name after the widget
  filters. With "Hide resolved" on (the default) the group holds open incidents only, and the chip says
  `open only`. With it off, resolved incidents are in the group too. The chat keeps one thread for each
  group and view, so a new fire does not empty a chat that is running.
- **What the agent receives for a group** (`src/groupChat.ts`, `groupChatRequest`). The chat uses the
  multi-incident request of the Incidents page, `POST /api/chats`, with one more field for large groups:
  - The newest 10 incidents go as `diagnosisIds`. The agent puts the same detail for each of them in the
    prompt as for a single incident (alert, summary, likely cause, fixes, evidence), with one shared size
    budget.
  - The next 500 incidents, newest first, go as `summaryIds`. The agent puts one short line for each of
    them (id, severity, status, time, namespace, pod, node, cause) in the prompt, in a fixed budget of
    characters. Lines that do not fit are counted, not cut in half.
  - A group of more than 510 incidents sends `groupOmitted` with the number left out. The prompt tells
    the agent how many incidents the operator chose in total, and that it can read a full diagnosis with
    its tools.
  - `groupName` names the group. The agent keeps all of these with the chat.
- **The selection is in the URL** as path segments after the tab, so a link reproduces the view and Back
  and Forward undo a selection (each selection is one history entry):
  `/dashboards/<name>/<tab>/incident/<diagnosis id>` and `/dashboards/<name>/<tab>/group/<alert name>`.
  The Dashboards plugin keeps these segments opaque and gives them to the widgets as `focus` and
  `setFocus` (see its README). A link to an incident or group that the view does not hold shows no
  selection. With an older Dashboards plugin that gives no `focus`, the two widgets keep the selection in
  memory and the URL stays unchanged.
- Without a chat widget on the dashboard, a row click opens the incident page.
- Both widgets come from this one bundle, so they share a small in-memory store
  (`src/selection.ts`). The list widget turns the URL focus into a selection and publishes it there.

## Notifications

The sidebar entry **Notifications** (`/incidents/notifications`) turns push notifications on for
this device. It is a subscription of its own, with its own service worker (`sw.js`, served at
`/plugins/incidents/sw.js`) and its own key from the agent. It does not change the Alerting plugin.
By default, the worker aggregates open notifications under one `incident` tag: one incident shows
the Headlamp logo badge (`badge.png`), and two or more show a stacked badge (`badge-stack.png`)
with a summary of recent incidents (`aggregate.js`, from `shared/push`). When a TWA app enables
TWA mode with `{ type: 'headlamp-twa-mode', enabled: true }`, the worker posts each push with a
unique tag and no badge so Android groups them natively.

- **Diagnosis ready** sends the alert name, its severity and the likely cause. A tap opens the
  incident. A filter limits it to Critical, Warning and Other (default: Critical and Warning).
- **Chat answers** sends the start of the answer when you asked a question and then left the page.
  Nothing is sent while the chat is visible (Page Visibility).
- Each switch saves at once. **Disable on this device** deletes the subscription.
- On iPhone and iPad, notifications work only from an app added to the Home Screen. The page says so.
- A notification opens a path on this site, so it never leaves the site.

## Settings

Set them on the plugin settings page, or deploy
`/plugins/incidents/defaults.json` next to `main.js`. Blank fields fall back to
the deployment default, then the built-in default.

| Key | Default | Meaning |
| --- | --- | --- |
| `namespace` | `headlamp-agent` | Namespace of the agent Service |
| `serviceName` | `headlamp-agent` | Name of the agent Service |
| `servicePort` | `80` | Service port (number or name) |

Requests go through the Kubernetes API service proxy, for example
`/api/v1/namespaces/headlamp-agent/services/headlamp-agent:80/proxy/api/diagnoses`.

## RBAC

The signed-in user needs `get` on `services/proxy` for the agent Service. To
request, approve, reject or message an agent, the user also needs `create` on it
(the same right the chat needs):

```yaml
rules:
  - apiGroups: [""]
    resources: ["services/proxy"]
    resourceNames: ["headlamp-agent:80"]
    verbs: ["get", "create"]
```

## A2UI renderer

`src/a2ui/` is a small renderer for the A2UI v1.0 basic catalog that does not
depend on the incidents code, so other plugins can copy it.

- Messages: `createSurface`, `updateComponents` (merged by id),
  `updateDataModel` (JSON Pointer `path`, default `/`, `null` deletes) and
  `deleteSurface`. Messages with another `version` are ignored with a visible
  warning.
- Layout: an adjacency list rendered from the component `root`. `child` is one
  id; `children` is a list of ids or a template `{ path, componentId }` repeated
  per array item, where relative paths (no leading `/`) resolve against the item.
  Depth is capped at 50; missing ids show a note.
- Dynamic values: literals or `{ "@path": "/pointer" }`. The only function call
  supported is `openUrl` in a Button action.
- Components: Text (simple Markdown: headings, bold, italic, code, line breaks,
  bullets; no HTML, no images, links as plain text), Row, Column, List, Card,
  Divider, Icon, Tabs, Button (`openUrl` with http(s) URLs opens a new tab on the plugin's own pages; any
  other action is disabled), Image (https only) and a grey note for unknown
  components. Nothing uses `dangerouslySetInnerHTML`.

## Development

```sh
npm ci
npm run tsc && npm run lint && npm test && npm run build
```
