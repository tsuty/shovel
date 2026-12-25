# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

**shovel（シャベル）** is an Electron + React + TypeScript desktop chat application that lets a
user drive an AI coding agent (e.g. Claude Code) running inside a **Docker Sandboxes** (`sbx`)
container, from a GUI on the host, using the **Agent Client Protocol (ACP)**.

Design goal: keep the agent's execution, file edits, and tool calls isolated inside the sandbox,
while running a lightweight GUI on the host — so that even non-engineers can watch/drive an agent
without risking their local machine. All project documentation is written in **Japanese**.

**Current status: broad first implementation. The ACP connection path has been confirmed working
against a real sandbox** (a user created a project and exchanged prompts/responses with a live
agent through it) — `src/main/acp/` is no longer purely theoretical, though it has only been
exercised on the happy path so far (not, e.g., permission-card flows, mode/config-option
switching, or the auth-required error path added after that check). Everything under `src/` —
scaffold (Electron + electron-vite + React + TypeScript + Tailwind), main-process domain layer
(sbx CLI wrapper, path translation, project persistence, ACP connection/translation, filer,
one-shot command execution, sign-in status check/guidance),
the IPC contract, and the renderer (Project Manager window with all three creation flows plus a
per-project details/diagnostics dialog (including a "network" section listing this sandbox's pending
approvals from `sbx policy approval ls --json` (global list, filtered by `sandbox_name`), with Allow
(confirm first → `respond --option allow`) / Ignore (`Project.ignoredNetworkHosts` + `respond --option dismiss`);
DNS SRV lookups (`_https._tcp.…`) folded away; `sbx policy log` blocks that an allow rule can't fix are listed
reason-only, also folded; with an `sbx` lacking `approval` it falls back to the older log-based list + `sbx policy allow`, with
already-allowed hosts filtered out by re-implementing the policy pattern syntax in `src/main/domain/networkPolicy.ts`.
A Header badge (`NetworkApprovalBadge.tsx`) counts pending approvals (excluding ignored/DNS), polled on focus, turn end
and every 15s while focused, and opens the details dialog — decisions.md N-2-8 + 改訂 2026-12-04); main window with tabs (right-click menu: close / close
other files / close all files — the bulk actions never close chat or history tabs, decisions.md
G-1-12; drag to reorder via pointer events — tab *contents* render in open order, not display order,
so reordering never moves their DOM (an iframe would reload); open tabs are saved per project in
`electron-store` `openTabs` and reopened next time — session tabs as un-resumed history tabs, missing
files/records silently dropped — then a new chat opens at the far right, decisions.md G-1-17), transcript rendering (per-message
copy, clickable tool-call locations/diffs, clickable attachment chips, code-block copy buttons and shiki highlighting of fenced code blocks (finalized blocks only),
a slash-command
autocomplete dropdown driven by `available_commands_update`, a dedicated live-thinking strip above
the composer that streaming `agent_thought_chunk`s render into (finalizes into the usual `Thinking`
collapsible once the block closes), a floating "jump to latest" button + a "back to turn start"
link per turn, and an expand/collapse caret on tool-call rows that have non-diff `content` (e.g.
`search`/`fetch`/`other` kinds) that preserves the clicked row's on-screen position across the
toggle), permission cards (their diff summary is opened via the same tool-call-row "view diff"
link, not a duplicate affordance on the card), question cards for agent `elicitation/create` requests (form mode only; Send/Don't answer/Abort =
accept/decline/cancel; messages/descriptions/previews render as Markdown via `QuestionMarkdown` with links and images made inert (`Markdown`'s `inertLinks`); a request with any field the card can't draw is refused with `-32602`; answers
are re-validated in main via `src/shared/elicitationForm.ts`; pending questions *and* permission cards are
cancelled on turn stop/end, ↻, tab close and disconnect; not kept in snapshots — decisions.md A-1c; the
`AskUserQuestion` tool-call row instead expands to the formatted questions/options via `ToolCallPayload.ask`,
extracted in `translate.ts` by input shape and, unlike `rawInput`, kept in snapshots), a CodeMirror 6 prompt input (Markdown colours via the same shiki decorations as `TextFileEditor`; `promptEditor.ts`, no line numbers/search panel — Cmd/Ctrl+F there still opens `FindBar`) with a "preview" toggle (action-bar button just left of Send — not among the ACP-driven selectors — no keyboard shortcut, Esc back) that renders the draft with the transcript's own `Markdown` settings in place of the editor (kept alive hidden for undo; decisions.md G-1-23), Mode/Model selectors plus a token-usage readout
(shown only once `usage_update` has been received), a sign-in dialog, file tree (create
folder/Markdown file, rename, delete, move via drag & drop, and clipboard copy/paste, all from the
right-click menu — including on empty space for root-level creation/paste — plus copy-in from the
OS file manager by paste or drop (always a copy, never a move; `readClipboardFilePaths` reads
Electron 44's `text/uri-list` clipboard format (+ `x-special/gnome-copied-files` on Linux), drops use `webUtils.getPathForFile`), a manual refresh button, a
file search over names *and* contents with one query (🔎 in the Filer header, or a folder's right-click "search in this folder";
`FileSearchDialog.tsx` shows "file names" and "contents" sections and remembers its query/scope/results per project across closes; host-side
`src/main/domain/fileSearch.ts` matches file names (not folder names) in the same walk, skips `.`-prefixed folders and `node_modules`,
and reads no binaries/non-UTF-8 files for contents;
clicking a content result opens the file and jumps to the match via `openFile(relPath, at)` → `FileReveal`,
`revealMatch.ts`, decisions.md N-3-11 改訂 2026-10-19), and
"Open in Finder/Explorer" for folders; `.git` is always hidden, the old toggle is gone; files open
on double-click or Enter — single click/arrow keys only select, folders still toggle on single
click (decisions.md N-3-4); a right-click "open with default app" for files was deliberately
rejected because `shell.openPath` can execute agent-written scripts on the host) plus an "open with application ▸" submenu listing apps the user
registered in the settings dialog's "applications" category (`OpenWithAppsSection.tsx`, editing swaps the list for `OpenWithAppEditor.tsx` in place — no nested dialog; app-wide `AppSettings.openWithApps`):
each has a path (absolute, `.app` on macOS → `open -a`, or a bare name looked up on PATH), one-argument-per-line args where
`$target`/`${target}` becomes the absolute host path (`$$` = `$`, any other `$name` refuses to save), file and/or folder
targets, and case-insensitive `*`/`?` file-name globs (empty = all files; folders are never filtered). Main builds the
command from the app id (`openWithService.ts`, pure parts in `src/shared/openWith.ts`), spawns it `shell: false` + detached
with Electron/AppImage variables stripped (`externalAppEnv.ts`); `.bat`/`.cmd` can't be registered. No confirmation dialog —
what gets registered is the user's call (decisions.md N-3-16) with a
read-only syntax-highlighted viewer (every file view — including binaries and too-large CSVs — has a bottom status bar whose left end is the
project-relative path, click to copy; the autosave time sits on the right; file tabs' tooltips are the path too —
`FileStatusBar.tsx`, decisions.md N-3-13) (images previewed in-app — zoom/fit/drag-pan via the same `ZoomableView` as Mermaid, starting at fit-to-view — with a size + width×height status
bar — `—` for SVGs without absolute `width`/`height`, since Chromium reports 300×150 for those. Non-SVG images get an "注釈を付ける" button (top-left) that opens `ImageAnnotator.tsx`, a dialog for drawing
rectangles (rounded corners)/ellipses/arrows (solid/dashed/dotted lines)/text/mosaic regions plus one crop region (select-move, resize via corner/edge handles or arrow end handles, recolor, undo/redo, text via an overlaid
`textarea` for IME; mosaic = per-block average over the original image, computed once with `pixelate`; crop is only a
dimmed-outside overlay until save) as SVG over the image, then re-drawn on a Canvas and saved as a *new* `<name>-annotated.png` next to the original via `fs:saveAnnotatedImage`
(never overwrites; annotations are burned in and not re-editable; geometry/history in `annotation.ts`, unit-tested;
decisions.md N-3-15). Editable text files all
open in one `TextFileEditor` (formerly `MarkdownEditor`; decisions.md N-3-1 再改訂, extension check in
`src/shared/fileKinds.ts`): Markdown, Mermaid and HTML get split/source/preview (Mermaid's preview is the diagram, debounced, with zoom/fit/drag-pan via `MermaidViewer` (on `ZoomableView`) — also used by the ```` ```mermaid ```` popup, which can be maximized; print view keeps the static `MermaidDiagram`, decisions.md N-3-2b「大きい図の表示」; HTML renders in a script-less `sandbox="allow-popups"` srcdoc iframe — `HtmlPreview.tsx`, links go out via `<base target="_blank">` → `setWindowOpenHandler`),
JSON/YAML (and plain `.txt`, uncoloured) get a highlighted "表示" view by default plus an "編集" toggle (`usesViewEditModes`);
CSV/TSV use the same toggle with "表示" as a read-only virtualized table (`CsvTable.tsx`: PapaParse + TanStack Table/Virtual, sort via the header's ▲▼ icon,
column resize, spreadsheet-style cell selection (click/drag/Shift/Cmd/arrows, row number/header for whole rows/columns; multi-range copy follows Excel's same-rows-or-same-columns rule — `cellSelection.ts`, unit-tested) copied as TSV by Cmd/Ctrl+C or right-click; the table is `user-select: none`; a per-file "見出しの行数" number input (0–10, default 1; the first N rows stay pinned, excluded from sorting) and a per-file "折り返して全文を表示" checkbox (default off; measured row heights via `measureElement`, `estimateRowLines` for unrendered rows) in `localStorage`; files over 10MB only offer "open with default app";
row-number cells must not be `position: sticky` — that crashed the renderer on ~200k rows; decisions.md N-3-12). The editing
surface is CodeMirror 6, driven directly via `EditorView` (no React wrapper; `src/renderer/main-window/codeEditor.ts`,
decisions.md N-3-1 改訂 2026-10-17): syntax colours come from shiki (`shikiHighlight.ts` turns `codeToTokens` into
decorations, so 表示/編集 look identical — no CodeMirror language packages), `indentWithTab`, line numbers on every
kind (Markdown also wraps), rectangular selection (Alt-drag; needs `allowMultipleSelections` + `drawSelection`),
trailing-whitespace highlighting, code folding for Markdown (headings + fenced code blocks)/HTML (elements + comments)/JSON/YAML
(our own `foldService` ranges in `foldRanges.ts`, recomputed 300ms after typing — still no language packages), external reloads applied as a minimal
non-undoable change, and the view kept alive (hidden) in preview/"表示" modes so undo history survives mode switches.
Cmd/Ctrl+F goes to CodeMirror's search panel when a file tab shows source (registered via `editorSearch.ts`) or
focus is inside an editor, otherwise to `FindBar`, which never searches `.cm-editor` content. A clickable
"JSON の書式に誤り（N 行目 M 列目）" status-bar entry remains (`src/renderer/main-window/textEditing.ts`). The Filer's
creation items live under a "新規ファイル ▸" submenu (Markdown / Text / Mermaid / HTML / JSON / YAML; JSON starts as `{}`, Mermaid
with a starter template); other binaries show an
"open with default app" button rather than opening automatically; text views and the Markdown
editor have a status bar with size/encoding/line ending (plus the last autosave time in the editor) — writes preserve the file's original
line ending, BOM and encoding — Shift_JIS is written back as CP932 via `iconv-lite`, and a character it can't encode blocks the
autosave with a clickable status-bar entry (`WriteTextResult`) instead of being replaced; files that are neither UTF-8 nor
Shift_JIS are view-only, see decisions.md N-3-2), a Markdown outline (headings from the same remark plugins as the
preview via `markdownOutline.ts`; clicking one moves both the visible source and the preview — the preview's headings carry
`data-source-line`; a left pane when the editor body is ≥600px wide, else a dropdown (same rule inside a split-view pane); the pane's width and
the split view's source/preview divider are mouse-draggable, and neither they nor the pane's open state are persisted;
decisions.md N-3-14)
and a **split view** modeled on JetBrains editor splitting (decisions.md G-1-19, revised 2026-10-31; it replaced the
old "attach an editor beside a chat" G-1-9): the tab area is 1–4 side-by-side panes, each with its own tab bar ("+"
opens a chat in that pane), its own active tab, and a focused pane (last interacted; top border on its tab bar). Tab
right-click "split and move right" halves that pane and moves the tab into a new pane on its right (disabled when the
pane has one tab or there are 4 panes); tabs drag between panes' tab bars; an emptied pane collapses and gives its
width to its neighbor. Filer/history/bookmarks open into the focused pane, and anything already open is just brought
to front. Cmd/Ctrl+digits and ←/→ count only the focused pane's tabs. Pane layout, widths and active tabs are saved
per tab (`SavedTab.pane`). Pure logic lives in `src/renderer/main-window/paneLayout.ts` (unit-tested); the tab area is
a CSS grid (row 1 tab bars, row 2 contents) and tab contents stay in mount order and are only placed by grid column,
so moving a tab across panes never moves its DOM (no iframe/webview reload); Cmd/Ctrl+F targets the focused pane; the editor toolbar collapses to icons below 640px. **Browser tabs** (decisions.md G-1-20,
`BrowserView.tsx`): an Electron `<webview>` created imperatively (not by React) with back/forward/reload, an address bar
(`addressToUrl` in `src/shared/browserUrl.ts`: scheme added for domain-like input, else Google search), ☆ bookmark toggle,
open-externally and an in-tab find bar (`findInPage`); not counted toward the tab limit, restored by URL. Main
(`src/main/windows/browserGuest.ts`) forces every guest to no preload / no Node / sandbox / the app-wide
`persist:shovel-browser` partition (cookies shared by all projects, kept across restarts), allows only http(s) plus
`shovel-file://<projectId>/<relPath>` (project-folder HTML served by `localPageProtocol.ts`, below), denies all
permission requests (each denied request is reported to the tab via `browser:permissionDenied`, shown as a
dismissable bar with "open externally"; permission *checks* are not reported), turns popups into new browser tabs, and forwards the guest's Cmd/Ctrl+F, focus and mouse-down to the
host (`browser:findRequested` / `browser:focused`) since guest input never reaches the host window. The page's right-click
(and its edit menu) ends with "open developer tools" for the guest (`openDevTools({ mode: 'detach' })`). The page's
right-click also has "auto refresh ▸" (off / 1·3·5·10·30·60 s; any page; the renderer runs the timer, main only keeps the
value for the menu's check mark; shown as a "⟳ Ns" toolbar pill that stops it and a coloured `refresh-cw` tab icon; not saved). A toolbar "⋮" (`ellipsis-vertical`, `browser:openPageMenu`) pops up the page-wide part of that menu
(auto refresh, page URL/screenshot hand-offs, developer tools) built by the same main-side functions, for pages that
`preventDefault()` their own `contextmenu` (e.g. Miro boards) so Electron's `context-menu` never fires.
**Project HTML in the browser** (decisions.md G-1-22): the Filer's right-click on `.html`/`.htm` and the HTML editor's toolbar
"open in browser" open `shovel-file://<projectId>/<relPath>` (typing it in the address bar works too; no bookmarks).
`src/main/windows/localPageProtocol.ts` serves only files inside that project's folder (symlinks resolved, directory →
`index.html`, `no-store`), and a `webRequest.onBeforeRequest` guard only lets through requests from that project's window
that are either main-frame loads or come from a frame of the same `shovel-file` origin — web pages can't embed/fetch
project files (Electron 45 sends no `Sec-Fetch-Site` for custom schemes, so don't rely on it). A CSP blocks external
connections by default; a toolbar toggle (`globe-lock`/amber `globe`) allows them **per project, in memory only** (same
origin across tabs makes per-tab meaningless). It's a guardrail, not a boundary (navigation and WebRTC aren't covered). "Open externally" on such a page
(`.html`/`.htm` only, checked in main too) shows a native warning dialog, then hands the `file:` URL to `shell.openExternal`.
The scheme's privileges are registered together with `app://` in `registerRendererScheme` (one call only). The page's right-click
also hands things to a chat (quote the selection / paste the link or page URL into the composer — never sent
automatically — or save a visible-area `capturePage()` PNG to `.shovel/screenshots/` and attach it — directly, or after annotating it in `ImageAnnotator` ("保存して添付" attaches the `-annotated.png`; the raw capture stays saved)); each item has a
submenu listing every connected chat (left pane first, "（表示中）" on visible ones, a disabled "no open chats" row when
none), and picking a hidden chat brings it to front and focuses its composer. The renderer pushes that list to main via
`browser:setChatTargets` (decisions.md G-1-20「チャットへ渡す項目」, `src/shared/chatDraft.ts`). The Filer's "add to
context ▸" uses the same chat list submenu and the same bring-to-front + focus behavior. Bookmarks are
per project folder (`electron-store` `bookmarksByHostPath`, keyed by `hostPathKey(hostPath)` so they survive deleting and re-creating the project; the old per-project-id `bookmarks` is migrated on first access — `bookmarkService.ts`), managed from a "browser" sidebar panel
(`BrowserPanel.tsx`/`BookmarkDialog.tsx`). The browser runs on the host, outside the sandbox, and the agent can't drive
it. Playwright's synthetic mouse/keys don't reach a `<webview>` guest — use real X input (`xdotool` + a window manager
such as openbox under Xvfb) when testing it. A command-execution drawer (terminal-styled surface, resizable/persisted height, per-entry history delete, and a
per-run "TTY" toggle that swaps the output for an `@xterm/xterm` terminal backed by a PTY created inside the sandbox by
`src/main/sbx/ptyWrapper.ts` — needs `python3` there, decisions.md N-4「TTY モード」), a
session-history panel backed by local snapshots with rename/delete, a per-tab refresh action
(↻, reuses the connection and sends a fresh `session/new`; the previous session's Model — never Mode or the rest — is passed as an initial `configOptions` value when the agent advertises `sessionCapabilities.options`, decisions.md A-1k), Cmd/Ctrl+0-9 tab-switching shortcuts, a Cmd/Ctrl+F find bar
(`FindBar.tsx`: searches the visible text of the tab area via the CSS Custom Highlight API, not `webContents.findInPage()` —
that matched the find box's own text and stole its focus, decisions.md N-1-a), a "connecting" tab shown immediately on "+" that lists
each connect step (sign-in check → sandbox liveness → Node.js install, only when `npx` is missing — newer `sbx` images ship
without node/npm, so `src/main/domain/nodeRuntime.ts` runs `sudo apt-get install -y nodejs-24 npm` via `sbx exec`, decisions.md N-2-5c →
adapter start/`initialize` → `session/new`)
with the command being run and elapsed time, swapped in place for the session tab on success
(flows.md §3 接続中タブ; progress via `session:openProgress`),
chat tab icon states (`tabAttention.ts`, decisions.md G-1-4: the robot icon spins during a turn, on every tab, and stops while
awaiting the user; on a tab not in front of its pane it blinks after a turn ends until brought to front, and blinks with a small
badge while a permission/question is pending, again if left unanswered). Updates an agent streams *after* its
`session/prompt` response (work resumed when a background task finishes) also count as work: `AfterTurnTracker`
(`src/main/acp/afterTurn.ts`) spins the icon via an `afterTurn` event and, after 1s without such updates (or before the
next prompt), re-renders open answers/thoughts as Markdown *without closing them* (`settleOpenBlocks`; a continuation of
the same message gets `blockReopen` and is appended below as plain text, so a pause inside a code fence never splits a
block), saves the snapshot and triggers the Filer reload; closing a tab or ↻
also finalizes open blocks before saving, so a streaming answer is no longer lost (decisions.md A-1h, open-issues.md V-27), context-attachment
chips (Filer "add to context" → sent as `resource_link` content blocks — path only, the agent
reads the file itself inside the sandbox (decisions.md G-1-5a); rendered on the USER transcript
block, and restored as chips from `session/load` replay, where claude-agent-acp echoes them back
as `[@name](file://…)` mentions; optional auto-attach-last-opened-file setting), resizable + persisted-width
sidebar panels, and a settings dialog (changes broadcast to every open window; a fixed-size dialog with a left category list — general / display / chat / applications / command line tool — label-left/control-right rows, `SettingsDialog.tsx`, decisions.md G-1-24) for language/theme/transcript
font size (drives `text-transcript*` sizes in the transcript and history views)/file-view font
size (`editorFontSize` → `text-editor*`: viewer, Markdown editor source+preview, diff view)/editor and
preview font families (`editorFontFamily` — monospace only, grouped into "CJK = exactly 2× Latin" first vs. other monospace, CodeMirror/表示/viewer/CSV table/diff — and
`previewFontFamily` — Markdown preview incl. code blocks + print view; select-only, no free input, listed via
`queryLocalFonts()` with an installed-presets fallback in `localFonts.ts`; CSS prepends the chosen font to the
default stack via `.editor-font`/`.editor-font-table`/`.preview-font`, decisions.md G-1-13 改訂 2026-11-16)/send key (Enter vs Cmd/Ctrl+Enter,
prompt input only)/default diff layout (side-by-side vs unified, `diffLayout`)/"show plan usage" (`showPlanUsage`, off by default: a Header gauge left of the sandbox status showing Claude subscription session/week usage from `claude -p /usage` run in an already-running sandbox — never starts a stopped one — parsed by regex in `src/shared/planUsage.ts`, one account-wide state in `src/main/domain/planUsageService.ts` broadcast to all windows, refreshed hourly while focused, on turn end/window focus if ≥10 min old, or manually from its popover; decisions.md G-1-21)/"keep awake while chats are working" (`keepAwakeDuringTurns`, on by default: `powerSaveBlocker` `prevent-app-suspension` while any chat turn — incl. waiting on permission/question cards — or `afterTurn` work runs; command-drawer runs don't count. A Header coffee-cup `KeepAwakeIndicator.tsx` also turns it on manually for 30m/1h/3h/6h/until off, shown as "until HH:MM"; not saved. One app-wide reason set in `src/main/domain/keepAwakeService.ts`, fed from `sessionManager.ts`, broadcast via `keepAwake:changed`; decisions.md G-1-25)), and a Markdown/HTML "印刷用表示" (print view — for HTML it just shows the sandboxed preview, and "印刷…" prints the page alone from a hidden JavaScript-disabled window on an in-memory `shovel-html-print` session served via `shovel-print://` with a no-network CSP, `src/main/windows/htmlPrint.ts`; for Markdown: a separate
`print-preview.html` window per file that embeds ```` ```mermaid ```` as diagrams — the one exception to "Mermaid code blocks
only render in the popup" — always light theme, print button disabled until every diagram/highlight has rendered
(`renderTracker.ts`), then the OS print dialog via `webContents.print`; PDF is left to the OS, decisions.md N-3-10) — type-checks, lints, and
builds cleanly, and the packaged app has been smoke-tested (boots, no renderer exceptions) under
Xvfb.

**Smartphone access on the same LAN** (decisions.md G-1-26, flows.md §11): an app-wide `node:http` server in main
(`src/main/remote/`, off by default) serves `remote.html` (a separate renderer entry, `src/renderer/remote/`) to a phone
browser. Started from a Header smartphone icon in every window (incl. the Project Manager, `RemoteIndicator.tsx`) on a
user-chosen interface address (never `0.0.0.0`); paired by scanning a QR code (`/pair#<token>`, 5 min, one-time, `uqr`)
and approving a native dialog; one device, `HttpOnly`/`SameSite=Strict` cookie, `Host`/`Origin` checks; plain HTTP by
decision. The phone lists projects (openable = has a connected chat), shows that window's chat tabs (PC titles/order via
the `browser:setChatTargets` list) with the PC's own `Transcript` component, and can send prompts, stop turns and answer
permission/question cards — no history, new chats or Mode/Model. main keeps a per-tab `TranscriptState` (the reducer moved
to `src/shared/transcriptState.ts`) and sends it whole on each SSE connect; a `turnRunning` transcript event makes the PC
show phone-started turns as running, and a prompt during a running turn is refused. Stops (and drops the pairing) on a
network change (interface address, default gateway IP/MAC via `route`/`arp`/`ip`, `networkWatch.ts`), sleep, 1 h without
phone requests, or quit — not on screen lock, and it doesn't keep the PC awake. Verified here only against a fake `sbx`
with an Electron window standing in for the phone (open-issues.md V-33).

**Projects without a sandbox** (decisions.md G-3-6): `Project = SandboxProject | LocalProject` (`kind: 'local'`; no `kind` =
sandbox, so old data needs no migration). Created from flows 1/2 by picking "(no sandbox)" in the agent dropdown
(`projects:createLocal`), or from the CLI when no sandbox matches / `sbx` is unavailable. Their window (`local=1` in the
URL) has only the Filer, editors and browser — no chat/history/command drawer/"+"/status/plan usage, no "add to context";
the browser's right-click offers "save screenshot (and annotate)" instead of chat hand-offs. `sbx` isn't called at all when
only local projects exist. sbx/ACP code looks projects up via `projectsStore.findSandbox`. There is no converting a
project between kinds — delete and re-create it (deleting a project also deletes its local session records; a missing
sandbox is instead replaced in place, keeping the project id, via `recreateSandbox` — decisions.md N-2-2c); a folder can be registered as only one project (G-3-5, enforced in
`projectService.ts`'s `assertNotRegistered`), and bookmarks are keyed by folder so they survive that.

A **command line tool** `shovel [path]` (decisions.md G-3-4, flows.md §2-5) opens a project from a terminal: the
script (`resources/cli/shovel.sh` / `shovel.cmd`, version baked into `out/cli/` by `scripts/cliScripts.ts`) just starts
the app with `--shovel-cli [-- <path>]` (detached) and exits; `--help`/`--version` are answered by the script alone.
The app reads that from its own argv (`src/main/domain/cliCommand.ts`) and, when already running, the second process
hands it over via `requestSingleInstanceLock`'s `additionalData` (never `second-instance`'s argv); `cliOpenService.ts`
opens the project whose `hostPath` matches (realpath-aware), else registers the sandbox whose `workspaces[0]` matches
(flow 3's path; 0 matches or `sbx` unavailable → asks "open without a sandbox / cancel", never `sbx create`; several → native choice dialog). Installing it is a
settings-dialog-only button (`CliInstallSection.tsx` → `cliInstallService.ts`): macOS symlinks
`/usr/local/bin/shovel` (osascript admin prompt on `EACCES`), Linux symlinks `~/.local/bin/shovel` (AppImage writes a
script copy with `$APPIMAGE` baked in; deb packages own `/usr/bin/shovel` via our copies of electron-builder's
after-install/remove templates in `resources/linux/`, guarded by `scripts/checkDebTemplates.cjs` at `beforePack`),
Windows adds `<install>\bin` to the user PATH via `resources/windows/windows-path.ps1` (the NSIS include uses the same
script, system PATH for per-machine installs). Not available in `pnpm dev` (`app.isPackaged`); test from `pnpm run pack`.

This dev sandbox does have a display available (Xvfb) and has been used for real interactive
testing (mouse clicks, screenshots, DOM/clipboard assertions via Playwright's `_electron` API and
CDP attach) — it does not have `sbx`, so ACP/agent flows still can't be exercised end-to-end here;
that verification happens on the user's machine. The restore/backup paths *have* been exercised
here against a fake `sbx` on `PATH` (a small Node script that answers liveness/auth checks and
speaks minimal ACP over stdio with a scripted `session/load` replay) — useful again for anything
that touches `connection.ts`, but it proves protocol handling only, not real agent behavior. Don't assume something is broken just because it
can't be exercised from here; don't assume it works beyond what's actually been run, either.

Known, deliberate scope-narrowings worth knowing about before extending this code:
- Session history can now be genuinely resumed (`session/load` / `session/resume`), not just
  replayed read-only. The SDK's high-level `ActiveSession` only wraps `session/new`, so restored
  sessions run on a hand-rolled update queue (`ManualSession` in `src/main/acp/connection.ts`) fed
  by an explicit `onNotification(session_update, …)` handler — safe because the SDK's internal
  router returns `Handled.no` and lets the notification through to it. Restore follows
  decisions.md C-1/C-2 "Local Record First" (`load` preferred over `resume`): a non-empty local
  snapshot is drawn immediately and `session/load`'s replay is *not* drawn — it is compared by
  `agent_message` `messageId` (`compareByMessageId`/`reconcileReplay`), and only on a mismatch is
  the local file moved to `{id}.json.{ms}.backup` and the display replaced (plus a `notice`
  transcript line). The comparison is guarded by a `restoreEpoch` counter (new turn / ↻ / close
  discard it). Backups can be soft-deleted by the user from the history panel's right-click
  (one backup, or all of a session's) → `{id}.json.{backupMs}.deleted-backup` (`deletedBackup`
  kind, shown under "show deleted"; open Read Only tabs of them are closed —
  `softDeleteBackups` in `snapshot.ts`, decisions.md C-4 「バックアップの手動削除」).
  Snapshots carry `acpSessionId` and per-AGENT-entry `messageId`. The **tab id**
  (`sessionId`, event routing) and the **snapshot id** (`{id}.json`) are separate:
  they start equal, but ↻ closes the current record and starts a new snapshot id, so a refreshed
  tab never overwrites its previous conversation (`OpenedSession.snapshotId`, `TabInfo.snapshotId`;
  rename and history filtering key off the snapshot id). Resuming a snapshot writes back to that
  snapshot's id, and reuses it as the tab id unless a live tab already holds it. Agents supporting neither method surface
  `RESTORE_UNSUPPORTED` and the history stays read-only. Session delete is a soft delete
  (`.deleted`, backups renamed along with it; C-5); backups/deleted records open as Read Only
  `history` tabs (`readOnlyKind`) and are searchable via the 🔎 in the history panel (C-6,
  `src/main/domain/localSearch.ts`). Neither backups nor deleted records are ever pruned.
- A record the agent has forgotten can't be resumed, but "start from this record" (history + Read Only tabs) writes it as
  Markdown to `.shovel/handoff/` (own `*` `.gitignore`; messages, compaction summaries and question answers in full, tool calls as one
  line, no thoughts/diffs/output) and opens a new chat with it attached and a draft prompt — never sent automatically. The new
  record links back via `SessionSnapshot.continuedFrom` (`src/shared/handoff.ts`, `handoffService.ts`, decisions.md C-7).
- The history list is the **union of `session/list` and local snapshots** (decisions.md C-1/C-2
  補遺, `listHistory` in `sessionManager.ts`), matched by `acpSessionId`, with a per-row state
  (`both` / `localOnly` / `agentOnly` / `unknown` when `session/list` couldn't be fetched).
  `session/list` and `session/delete` borrow any live tab's connection in the project; with no
  live tab the state is `unknown`. Open tabs and soft-deleted sessions (`.deleted` files'
  `acpSessionId` act as tombstones) are excluded. Deletion sends `session/delete` when possible
  and soft-deletes locally either way. Agent-only rows open a content-less `HistoryView`
  (no connection until Resume → `resumeAgentSession`), and can only be renamed/deleted when `session/set_title` / `session/delete`
  is available. Renaming saves the local override first, then sends `session/set_title` when a live tab's agent
  supports it (failure is only logged; a normalized title in the response is adopted — `sessionRename.ts`, decisions.md A-1j). Pristine-session `session/delete` is deliberately
  not implemented (`claude-agent-acp` doesn't list unprompted sessions).
- Transcript events emitted before a tab's `SessionView` subscribes (snapshot seed, live replay,
  early `available_commands_update`) are buffered twice: in main (`pendingEvents` in
  `sessionManager.ts`, until `openAcpSession` returns — dropped if it fails) and in the renderer
  (`src/renderer/main-window/sessionEvents.ts`, until the view subscribes).
- External-change detection for the Markdown editor uses light polling (every few seconds) rather
  than a file watcher — `chokidar` was deliberately not added (open-issues.md V-8 leaves file
  watching undecided; polling avoids the dependency without deciding it either way).
- `shiki`'s default bundle pulls in every language's chunk at build time (each still loads lazily
  at runtime, so this is a packaged-app-size concern, not a behavior bug).
- The sidebar's "not exclusive, stack left to right" panel behavior is approximated with a fixed
  panel order rather than click order. Panel widths now persist (ui.md §3's "サイズは記憶される"),
  and so does the command-execution drawer's height.
- The "auto-attach active file" setting seeds a new tab's attachment chip with whatever file was
  last opened in the Filer at tab-creation time — it isn't a live "whatever file is focused right
  now" binding, since there's no single always-current "active file" concept across the tab model.
- `TranscriptAction` (`openFile`/`openDiff`/`openAttachment`/`copyBlock`/`copyText`/
  `openUrl`/`ready`) is handled inside the renderer; only `permission` actually crosses the
  main⇔renderer IPC boundary. See
  architecture.md §5 for the full per-action breakdown and `sessionManager.ts`'s
  `dispatchTranscriptAction` for the (permanently unreached) rest of the switch.
- The Diff viewer (`src/renderer/shared/components/DiffView.tsx` + `src/shared/diff.ts`) is
  hand-written — no diff dependency was added. It renders either side-by-side (default; long lines
  wrap, removes/adds in a change block paired top-to-bottom 1:1 via `toSplitRows`) or unified (both
  line-number gutters, no wrap); the default comes from the `diffLayout` setting and the modal's
  toggle only overrides it while that modal is open. Paired remove/add lines get word-level
  highlights in both layouts (`withInlineChanges`, `Intl.Segmenter` words so Japanese works, skipped
  for dissimilar lines) — decisions.md N-3-8 (revised 2026-10-07). Its only input now is a tool call's own before/after text
  (`TextDiffView`, LCS-computed, far context collapsed to `… N lines`) — the LCS falls back to a
  whole-block replace past ~4M cells so a huge file can't hang the renderer. It used to also render
  the "changes" sidebar's cumulative `git diff` via a second component (`UnifiedDiffView`); that
  path was removed along with the sidebar itself (see the bullet below).
- **The "changes" sidebar (cumulative `git diff` + restore-to-HEAD) has been removed entirely**
  (decisions.md A-3-8), along with the "git init on project creation" checkbox that only existed to
  back it — `gitInit` is gone from `CreateNewDirRequest`/`CreateExistingDirRequest` and
  `projectService.ts` no longer runs `git init`. Rationale: shovel doesn't want to assume a single
  use case. In the "brainstorming/spec-drafting with the agent" use case, a restore feature is a
  liability (an easy way to accidentally wipe notes/decisions that were never meant to be
  reverted); in the "investigate an existing codebase" use case, the project is normally already
  under the user's own git anyway, so shovel's own restore UI added little. The per-tool-call diff
  view in the transcript (`TextDiffView`/`DiffModal`, still present) is unaffected — it shows what
  the agent just did, not a revertible cumulative state. Safety model is 3 layers now, not 4
  (architecture.md §6): isolation → prevention (permission cards) → policy (ACP Mode). No recovery
  layer. `sbx exec ... git ...` no longer appears anywhere in `src/main/`.
- GFM task lists (`- [ ] option`) render as remark-gfm's read-only checkboxes everywhere, agent
  replies included. Extracting them into an interactive checklist + Send (`choices` /
  `submitChoices`) was removed (decisions.md N-1-b): agents mostly use task lists to show a state,
  and questions that expect an answer arrive as elicitation question cards.

Read `docs/design/open-issues.md` before extending any of this — it lists which design questions
are resolved vs. still open. Verify all of the above against `git log` / the working tree for
what has since changed, since this note is a snapshot.

## Documentation map (read in this order)

| File | Contents |
| :--- | :--- |
| `docs/design/README.md` | Index + design principles + terminology — **start here** |
| `docs/design/architecture.md` | Process layout, ACP connection, path translation, IPC, safety model, tech stack |
| `docs/design/data-model.md` | Project / agent table / Session / persistence / transcript protocol shapes |
| `docs/design/flows.md` | Step-by-step flows: startup, project creation, connect, turn execution, permissions, session restore, commands, deletion |
| `docs/design/ui.md` | Window/tab/sidebar/transcript/screen layouts |
| `docs/design/decisions.md` | **Decision log** — why things are the way they are, including rejected alternatives. Check this before re-litigating a design choice |
| `docs/design/open-issues.md` | Unresolved/unverified items (labelled V-N for things needing hands-on verification, and lettered items for undiscussed topics) |
| `docs/ACP_SUPPORT.md` | Which ACP v1 methods / capabilities / `session/update` variants / content types shovel supports, and known deviations from the spec — update it whenever ACP handling or the SDK changes |

`docs/DEVELOPMENT.md` is the environment setup guide and lists the build/lint/typecheck/test
commands (`pnpm typecheck`, `pnpm lint`, `pnpm test`). Unit tests live under `test/` (Vitest) and
cover pure logic only; run all three after changes.

## Development environment

- Supported dev OS: **macOS and Linux only** (the app itself targets Windows/macOS, but dev-env
  setup is not documented for Windows).
- Node.js `>=22`, pnpm `>=9` (see `package.json` engines, `.node-version`).
- Tool version management via [mise](https://mise.jdx.dev/) is **recommended but not required**
  (`mise.toml` pins `node = "22"`, `pnpm = "latest"`). Non-mise users can use Volta/nvm/Corepack
  against `.node-version` and `package.json#engines` instead.

```bash
mise trust && mise install   # if using mise
pnpm install                 # once the app has real dependencies
sbx diagnose                 # verify Docker Sandboxes CLI prerequisites
```

`sbx` (Docker Sandboxes CLI) is a hard runtime dependency of the app itself — it is not installed
by this repo's setup steps; the user installs it separately per Docker's docs.

## Architecture (once implemented)

- **Electron, single main process** owns everything OS-facing: the ACP client
  (`@agentclientprotocol/sdk`), spawning/managing `sbx` CLI subprocesses, filesystem access,
  persistence, and logging. shovel does not run `git` itself anywhere (the "changes"
  sidebar / restore feature that used to be the only caller was removed — decisions.md A-3-8);
  if the agent runs git inside the sandbox on its own, that's between the agent and the sandbox.
- **1 window = 1 project = 1 sandbox.** **1 tab = 1 ACP session = 1 `sbx exec` child process**,
  capped at 10 tabs.
- Agent connection: `sbx exec -i "<sandbox>" npx -y <acp-package>@<version>`, argv-based spawn
  (`shell: false`) — never build a shell command string. The version is always explicit (a bare
  package name makes `npx` reuse its stale cache): `Project.acpVersion` (recorded from
  `initialize`'s `agentInfo.version`) → the latest version cached from the ACP registry (fetched
  when the Project Manager opens) → `latest`. When a newer registry version exists, the project
  window asks "update / keep" before opening its first tab (decisions.md N-2-5b,
  `src/main/domain/acpVersionService.ts`). Old adapter versions (~700MB each) are pruned from the sandbox's
  `~/.npm/_npx` after each successful connect, and a "reinstall adapter" action (project details, or the
  connect error when the native binary is missing) wipes them all plus `_cacache` (decisions.md N-2-5d,
  `src/main/domain/acpCacheService.ts`, scripts in `src/shared/acpCache.ts`). Only `stdout` is fed to the JSON-RPC
  parser; `stderr` is captured separately for logs (mixing them breaks parsing because `npx`
  writes progress to stderr). Line splitting must accept both `\n` and `\r\n`.
- ACP v1 only, and the file/terminal client capabilities (`fs.readTextFile`, `fs.writeTextFile`,
  `terminal`) are reported as `false` — the agent always reads/writes files itself inside the sandbox.
  What is advertised: `elicitation: { form: {} }` (question cards for
  `elicitation/create` form mode — how claude-agent-acp delivers Claude Code's `AskUserQuestion`,
  which it disables entirely without that capability; URL mode is not advertised and gets `-32602`;
  `src/main/acp/elicitation.ts`, `ElicitationCard.tsx`, decisions.md A-1c), and
  `session: { configOptions: { boolean: {} }, notices: {}, compaction: {} }` (boolean options as checkboxes,
  `notice` as a live-only one-line transcript entry, compactions as one folded entry per `compactionId`
  kept in snapshots as a `COMPACTION` entry — decisions.md A-1d, which also covers per-turn `plan`
  replacement, `session/close` on ↻/tab close and `$/cancel_request` on timed-out requests).
  Images in agent replies / tool-call results are shown (PNG/JPEG/GIF/WebP ≤5 MiB, sniffed from the bytes in
  `src/main/acp/images.ts`, click to zoom via `TranscriptImages.tsx`), never stored in snapshots (only `mimeType`,
  restored as `[image <mime>]`); prompts never send `image` — images are attached as `resource_link` like any
  file (decisions.md A-1e). A non-`end_turn` `stopReason` adds a one-line entry at the end of the turn,
  kept in snapshots as a `SYSTEM` entry's `stopReason` (A-1f). A per-project appended system prompt
  (`SandboxProject.systemPrompt`, edited in the project details dialog's `SystemPromptSection`) goes out as
  `systemPrompt: { mode: 'append' }` on `session/new` (incl. ↻) only when the agent advertises
  `sessionCapabilities.systemPrompt` (else a `systemPromptUnsupported` notice); `override` is never sent. The value sent is
  recorded in the snapshot (`SessionSnapshot.systemPrompt`) and re-sent on `session/load`/`resume` instead of the
  project's current value (A-1i). `docs/ACP_SUPPORT.md` is the per-feature status. The file/terminal `false` is
  the load-bearing assumption behind the safety model (§6 of `architecture.md`): shovel never
  intermediates file operations, so there is no enforcement point to bypass.
- Renderer: React + Tailwind + shadcn/ui, `react-markdown` + `remark-gfm` + `remark-gemoji`
  (`:shortcode:` emoji) for Markdown (no `rehype-raw` — raw HTML in Markdown is shown as text; the
  one exception is `<details>`/`<summary>`, turned into elements by our own `remarkDetails` plugin,
  only in Markdown *file* views (editor preview / print view, `allowDetails`), never in the
  transcript — decisions.md D-5 追記), `shiki` for syntax highlighting,
  `react-arborist` for the file tree. preload uses `contextBridge` only — never expose Node APIs
  directly to renderer (`contextIsolation: true`, `nodeIntegration: false`).
  Built renderer pages load from `app://renderer/...` (served by main from `out/renderer` via
  `fs`, `src/main/windows/rendererProtocol.ts`), not `file://` — Electron 44's `file://` loader
  fails many concurrent dynamic imports, which broke shiki/Mermaid chunks (decisions.md F-1b).
- Path translation: every `Project` stores both `hostPath` and `sandboxPath`; `sandboxPath` is
  **measured** right after sandbox creation via `sbx exec <name> pwd`, never assumed from a
  hard-coded mount convention (macOS mounts are identity; Windows uses MSYS-style `/c/...` paths).
  All translation logic must live in one place.
- Safety model is layered, not a single mechanism: ① sandbox isolation (automatic, hard boundary)
  → ② permission-request cards from `session/request_permission` (automatic) → ③ ACP session Mode
  chosen by the user (policy). There is deliberately **no "read-only" mode** in the product —
  half-guarantees are treated as worse than no guarantee. A 4th layer (④ git-based recovery: a
  "changes" sidebar with cumulative diff + restore-to-HEAD) existed earlier but was removed
  (decisions.md A-3-8) — shovel doesn't want to assume every project is either disposable-if-wrong
  or already under the user's own git, so it stopped offering a built-in undo for agent edits.
  Likewise, shovel deliberately does **not** lock the Filer/Markdown editor to read-only while a
  turn is running (decisions.md N-5) — with up to 10 tabs running turns concurrently in the same
  project, "locked while any turn is active" would mean almost-always-locked, which conflicts with
  the app's core "investigate something else in another tab" use case. Conflicts are instead
  resolved with autosave + a `<name>.conflict-<timestamp>.<ext>` copy, never a lock or dialog.

## Conventions and constraints to preserve

- **Specs live in Markdown, not in code comments.** Behavior specs, design rationale, and
  references like `decisions.md N-x-y` belong in `docs/design/*.md`. Code comments are limited to
  explaining what the code does and describing variables, constants, and fields.
- **Right-click on editable fields shows the native OS edit menu** (spelling suggestions, undo/cut/copy/paste…),
  installed for every window in `createSecureWindow` via `editContextMenu.ts` (decisions.md G-1-16). Non-editable
  places keep their own React menus.
- **Tooltips: just write `title`.** Native tooltips are never shown — `TooltipLayer` (mounted once
  per window in each `main.tsx`) moves `title` to `data-tip` on hover and draws its own popup
  (decisions.md G-1-15). For an ⓘ-only hint use `InfoTip`. Don't add per-component tooltip code.
- **`dependencies` = only what main/preload `require` at runtime** (`@agentclientprotocol/sdk`,
  `zod`, `ignore`, `iconv-lite`). Renderer libraries and anything main should bundle (e.g. ESM-only
  `electron-store`) go in `devDependencies` — electron-builder ships every `dependencies` entry
  in `app.asar`, and renderer code is already bundled into `out/renderer` (docs/DEVELOPMENT.md).
- **Zero native modules.** Do not add `node-pty`, `better-sqlite3`, or anything requiring
  per-OS/per-arch native builds — this is a deliberate constraint to keep code-signing and
  distribution simple (see `decisions.md` F-2b). Terminal needs are met via `sbx exec -i`
  (no TTY), a "TTY mode" that creates the PTY *inside the sandbox* (a base64-embedded
  `python3` `pty.fork()` wrapper; host side stays plain pipes, rendered with pure-JS
  `@xterm/xterm` — decisions.md N-4「TTY モード」), plus handing off to the OS terminal;
  persistence uses `electron-store` (JSON).
- **Secrets live in the sandbox, not the host.** Agent credentials go through `sbx secret`; never
  write them into this repo, `.env`, or host-side config.
- **Never assume the host has git or any specific agent installed.** Minimizing host
  prerequisites is a core design principle — don't write dev code that silently requires them.
- Destructive-feeling operations should be recoverable/visible, not silent: file deletion goes
  through `shell.trashItem()` (OS trash), not `fs.rm`; edit conflicts produce a conflict copy
  rather than overwriting; `git clean` is not used programmatically.
- Do not introduce libraries already rejected in `decisions.md` (Vercel AI SDK,
  `@ai-sdk/harness-acp`, Monaco, `node-pty`, `better-sqlite3`,
  memfs+unionfs) without re-reading why they were rejected first. CodeMirror 6 was rejected
  too but has since been adopted for the editing surface of `TextFileEditor` (decisions.md
  N-3-1 「改訂（2026-10-17）」) — the set of editable file types is unchanged — and for the prompt
  input (G-1-23).
