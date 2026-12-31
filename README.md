# pappai-web

The workspace panel and interactive terminal for [pappai](https://github.com/flinbein/pappai) v2. The controller serves the built `dist` directory from the site root (`paths.web`); `/console` serves the debug console page.

## Signing in and choosing an identity

Sign in with a passkey (the controller may refuse for a few minutes after too many attempts from your address; the page says so). Without one, open **Email me a sign-in link**. The link opens `/enroll`, where you create a passkey on that device; the page then sends you to sign in with it. The same link recovers an account that lost its passkeys. A link to confirm a new email address opens `/confirm-email`.

An account acts through its USER nodes. Each tab picks who it acts as: the identity it used before, then the last one chosen in this browser, then the only USER; otherwise the panel asks. The account menu at the bottom left lists your USERs and, under each, the leases it holds. A stopped USER, or one in error, is grey and cannot be chosen; so are the leases it holds. When the tab's own USER is stopped, the tab returns to the chooser and says so. An inactive lease is grey and shows why (`suspended`, `lessor stopped`, `lessor unavailable`). Owners also see **Act as owner…**, which confirms a passkey again: the menu turns red and shows the time left. The controller extends an owner session on activity; when it lapses the tab returns to its usual identity and says so in a banner. An owner can choose **Act as this node** in a node's tree menu. An owner session is never restored after a reload.

## Workspace

The tree shows the nodes your identity may discover. Right-click a row (or press and hold it on a touch screen) for its menu: **Hide**/**Show**, **Rename…**, **Change icon…**, **Delete…**, **Start**/**Stop** for APPs, USERs and leases, **New team**, **New app**, **New user** on the workspace and TEAMs, and **New lease** on APPs and USERs. Items you are not allowed to use are disabled; the controller checks every call anyway. Select a node and right-click another to **Move here**, **Copy here** or **Add as member**, or drag a row onto a TEAM (Ctrl copies, Ctrl+Shift adds a member).

Creation dialogs offer the templates of the controller's spec: Full access, Local administration (TEAMs only: the panel creates the home directory first), Read-only and Isolated. A USER needs an account: enter its ID, or an email address to find it (tick **Create an account for this email** to create one; no email is sent).

The overview of a node shows its icon, name, type, ID and description. Select the icon to change it and the pencil to rename the node or edit its description. Rows summarize the node's settings and open their editors in the third column. Every editor saves the whole setting with the version it read: when someone else changed it meanwhile, saving is refused and the editor offers **Reload**, which discards your edits.

- **Permissions**: the rules in a generated form or as JSON, or **No restrictions**.
- **Files**: **Settings** lists the received keys with Read & Write, Read-only, None or Default, the Default row and the node's own keys (source, path, mode, exclusions), with the controller's warnings; **Access** shows the resulting access by path and, on selection, where it comes from. Rules the form cannot express are edited as JSON.
- **Environment**: the node's own variables (write `{{env.NAME}}` for the parent's value and `{{key:NAME}}` for the root of an open key; ⊘ unsets, the bin icon inherits again), **Inherit** and the inherited variables.
- **Limits**: memory as a number and a unit (B, KiB, MiB, GiB, TiB; rounded to 2 decimals, at least 1 MiB), CPU in cores and a number of processes; an empty field sets no limit at this node. A stored size shows in the largest unit that keeps its exact bytes.
- **Members** (search by name), **Memberships**, **Secrets** of an APP, **Lease** (holders, processes, delegation, expiry, suspend and revoke; only changed fields are sent) and **Application** (status, public HTTP address, the manifest as a form or JSON).

**Features** lists the node's catalog from `help` as one tree: documents (the system interfaces `$.node`, `$.files`, … and an APP's own sections) with their methods and events below, each with its version; read-only methods are marked readonly, and terminal and stream methods have their own icons. A document opens as markdown (images and links naming a path under `/workspace/` open through the file API as the tab's identity); a method opens a form generated from its input schema (calls send the version shown, and a changed method answers "This method changed (now version X). Reload."); an event opens a live log of up to 1,000 deliveries. When a [hint](https://github.com/flinbein/pappai/blob/master/docs/apps.md#schemas-and-hints) of the method is a JSON Schema for a part of the input that the schema leaves open, such as the arguments of an MCP tool, the form has the fields of that part and shows only the required ones; the others are under **Add field**. pappai does not check hints, so what breaks only a hint is a warning and does not stop the call. A hint in another format or with references outside itself stays text under **Documentation**. The catalog reloads when the APP's contract changes.

Accounts are a feature of the workspace node: **Accounts** on the overview of `~` (or in the account menu, for owners and USERs allowed to) opens `/nodes/~/accounts` in the third column: search by email, **New account**, and an account's card (`/nodes/~/accounts/ID`) with **Send sign-in link**, owner flag, email change, revocation and deletion with confirmation. **Your account** (email change by link, passkeys, sessions, your users; changing the email and removing a passkey are confirmed with one of your passkeys first, and an account without passkeys is sent a link to create one) opens from the **Account** row of one of your USERs (`/nodes/USER/account`), from the workspace overview while you act as its owner, and from **Account** in the account menu. The earlier addresses `/accounts` and `/account` redirect there.

**Files** in the sidebar shows what the tab's identity sees. Select items (Shift adds, the check boxes toggle), then use the menu: **Download** (a folder or several items as a zip), **Move to…**, **Copy to…**, **Delete…**, **Rename…**, **New folder…** and **Upload…**. Drag items onto a folder to move them (Ctrl copies); drop files or folders from the computer onto a folder to upload them. Moving, copying, deleting and uploading run as one batch: when items already exist, one dialog asks once for all of them and, where needed, per path (Merge only for a folder over a folder; when the target holds the item itself, as when moving `/a/x/x` to `/a`, only Skip and Keep both, and a general Replace or Merge skips it). The operations bar under the tree shows progress, **Cancel**, the result and **Retry failed**; the folders the batch touched are read again. A reload attaches to a running batch.

Open **Terminals** in the sidebar and press **+** to start a shell as the tab's identity, in its `$HOME` and with the last chosen theme. In **Files**, **Open shell here** starts one in a folder, and **Run** opens a shell beside the program with its command typed but not run, so that you can add arguments; a file dropped on the program, from the tree or from the computer, becomes its input. **Shift+Enter** starts a new line in programs that take several lines, such as Claude Code and Codex; in a shell it is the same as Enter. The commands `upload` and `download` move files between the terminal and the computer: a command that you have just entered opens the file dialog or starts the download at once, any other request waits in a line under the terminal, in every tab that shows it, and marks the terminal in the tree. A program of another node in the terminal, such as an APP whose method you opened, can use them too; its request names the node and always waits for a click. **↻** runs a finished terminal again and, after a question, restarts a running one (Shift skips the question). A shell that fails at once has a button that opens `/bin/sh`. Terminals live in the shared worker: they survive a reload, a shell also survives a lost connection (on a phone, the browser in the background) for up to 30 minutes and shows `reconnecting` meanwhile, can be watched from other tabs with the same identity and opened in Picture-in-Picture. A file or a node dragged from the tree to a terminal, also to one in Picture-in-Picture, pastes its path or ID. **Run as** in the form of a method with a terminal or streams chooses between **Call** (its result appears on the page, as for any method), **Terminal** and **Stdio**, whichever the method allows: a method that requires a stream has no **Call**. A terminal is the first choice where there is one, otherwise a call. On a terminal the method runs on a PTY; with stdio, stdin comes from the keyboard, a local file or a server file and stdout goes to the screen, a download or a server file.

A terminal shows images in SIXEL and in the iTerm2 format, and those of the kitty graphics protocol that a program places with characters (Unicode placeholders, PNG up to 8 MiB). It answers a kitty query only when the query has `U=1`, so a program that places images in another way goes on to use SIXEL. The worker keeps these images, so a tab that opens the terminal later shows them too.

**Picture-in-Picture** (⧉) shows the same terminal in a small window above the others, with its toolbar (Shift twice), themes and requests for files; only fullscreen is missing. Code of the terminal takes `document`, `window` and events from the nodes that it serves (`src/terminal/realm.ts`), because that window has its own.

**File access** under the form of a method whose contract declares `lease` shows what the method expects and lends paths for that one call: choose read, write or create beside a path (create lends the folder that will hold it; a path ending in / includes its contents). The panel sends them as an ephemeral lease whose keys derive from the keys that give you access there; paths in /tmp are lent from your /tmp.

Such a method also has a second button, **Call with your permissions**, or **Run with your permissions** in a terminal. After a question it lends the app everything you may do while the call runs: your files, your rights in pappai and programs that run as you. You need the permission `{"node": "APP", "lease": true}`. The button is not there when the tab acts through a lease or as the owner.

The panel saves method arguments in the tab's session storage for a week.

## Connections

Each identity has one shared worker with one `/api/ws/web?as=ID` socket; tabs acting as the same identity share it and its terminals. The worker restores subscriptions after a reconnect, rejects interrupted calls without replaying them, and asks `/api/auth/identity` whether the identity is still usable when a socket is refused. Components subscribe with:

```tsx
usePappaiEvent(
  { node: appId, events: '$.lifecycle.changed' },
  event => updateStatus(event.data),
  { disabled: !appId, onSubscribed: reloadStatus },
);
```

The hook owns its subscription; it is removed on unmount and restored on reconnect. Registration is queued in a layout effect, so a call from a passive effect of the same mount follows it on the wire.

## Debug console

`/console` gathers the log, tabs and terminals of every workspace tab in this browser from all shared workers over the BroadcastChannel `pappai-debug`. The log and the tab list show the identity (node ID or `~`) of each connection, and the log can be filtered by it. The **RPC** tab runs operations as the identity chosen at the top of the page.

## Development

Use Node.js 24 LTS or later. Run `npm ci`, then `npm run dev`. Start the controller on port 3000 with `origin: http://localhost:5173` in its configuration and open `http://localhost:5173`; Vite forwards the API, the web sockets and the OAuth routes. The supported browsers are current desktop Chrome and Chrome for Android. Build with `npm run build` and check it with `npm test`. The controller repository contains the browser end-to-end suite.

## Distribution

GitHub Actions builds and checks the interface on pull requests. Each push to master produces an npm archive and publishes it as `@flinbein/pappai-web`. The archive contains the compiled `dist` directory. The GitHub-hosted `publish.yml` workflow uses npm trusted publishing (GitHub owner `flinbein`, repository `pappai-web`, workflow `publish.yml`). The workflow run number offsets the patch version in package.json.
