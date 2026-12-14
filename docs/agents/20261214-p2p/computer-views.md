# The sidebar lists each mod's computer views, with badges

Ask: anyhost's sidebar lists each mod's computer views, with badges, from `cmod/UI` `views` at `computer:<mod>`.

What the person gets:
- A row per view in the sidebar, such as claude-inbox's Inbox, with a count beside it when the view has something waiting.
- A press of the row opens the view where the app draws views.
- This holds whichever harness runs the agents and whichever app shows them, because everything goes through cmod.

## Precedent: VS Code's view containers and view badges, copied whole

VS Code's Activity Bar lists each extension's view containers. A view sets `badge = { value, tooltip }` (`TreeView.badge`, `WebviewView.badge`), and the Activity Bar shows the number on the view's icon. A press runs the view's `<id>.focus` command, and the workbench opens the view where views live. The Activity Bar draws no view itself.

```text
VS Code                                   anyhost + cmod
├── extension view (TreeView/Webview)  -> a mod's computer view (cmod/ComputerViews)
├── view.badge = { value, tooltip }    -> ComputerView.badge(count | null)      (the inbox's ask, cmod ask 1)
├── Activity Bar: icon + badge per     -> anyhost sidebar: a row + badge per view
│   container, draws no view
├── `<view>.focus` command             -> cmod/UI open('computer:<mod>', { mod, id })  (cmod ask 2)
└── the workbench opens the view       -> the app that draws views opens it: cmod's Herdr dock
                                          (cmod herdr/cmod/main.js), the browser app, the Sidebar
```

Departure:
- The rows sit in anyhost's sidebar, not in an icon bar. <- anyhost's sidebar is the one list the person keeps open (T3 Code's sidebar, `herdr/anyhost/Precedent.md`).

## One renderer

anyhost draws no view. cmod's Herdr dock (`herdr/cmod/main.js` in cmod) stays the one element-data renderer, and anyhost only lists rows and badges and asks cmod to open a view. This is the answer Jarvis set earlier: a second renderer in the pane is not accepted.

## What exists today, read from cmod's code

| Need | Today in cmod |
|---|---|
| List a mod's computer views | `cmod/UI` `views('computer:<mod>')` answers `{ mod, id, title }[]` (`core/src/runtime/interfaces.ts:1821`) |
| Know which mods have computer views | `$/providers { interface: 'cmod/ComputerViews' }` (cmod's Herdr panel does it, `herdr/cmod/panel.js:160`) |
| Hear a change | `cmod/UI` `Change { session: 'computer:<mod>', part: 'views' }` (`interfaces.ts:2049`) |
| A badge | none. `ComputerViewInit` holds `id`, `title` and `render` only (docs ui.md) |
| Open a view from another program | none. `cmod/UI` `open` at `computer:<mod>` answers `null` and tells nothing (`interfaces.ts:1829`) |

## Asks to cmod, after acceptance

1. **A view's badge.** This is the inbox's ask, the one shape: `ComputerViewInit.badge` and `ComputerView.badge(count | null)`, told as a `cmod/ComputerViews` `Change`, as VS Code's `TreeView.badge`. anyhost's one extra need is to read each view's current badge from `cmod/UI` `views` at `computer:<mod>`.
2. **Open a computer view.** `cmod/UI` `open('computer:<mod>', { mod, id })` tells `Open` to every app, and the app that draws views opens it, as VS Code's `<view>.focus`.

Both are general. Neither names anyhost.

## anyhost's part

1. serve lists the mods with `cmod/ComputerViews` and each one's `views('computer:<mod>')`.
   - It lists again on `cmod/Providers` `Change` for that interface and on `cmod/UI` `Change` at `computer:<mod>`.
   - It patches the shell model the pane reads (`serveShell`), as it does for sessions.
2. The pane draws a "Views" section of rows from the `UI` table's tokens: the title, and a `Badge` when the count is above 0. A press posts `/views/open`, and serve calls `cmod/UI` `open`.
3. It reaches every machine: cmod lists each device's providers, so a view of another machine lists under that machine's name.

## Red tests

- "the sidebar lists each mod's computer view with its badge, and a badge change reaches it at once": stand-in cmod answers one `cmod/ComputerViews` provider and a view with badge 3, then tells `Change` with badge 4.
- "pressing a view's row asks cmod to open that view": the stand-in records `cmod/UI open('computer:claude-inbox', { mod: 'claude-inbox', id: 'inbox' })`.

## Built only after

Jarvis's acceptance, and cmod shipping asks 1 and 2. anyhost slices that need a cmod change wait for cmod's accepted design.
