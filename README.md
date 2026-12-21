# pappai-web

The workspace panel and interactive terminal for [pappai](https://github.com/flinbein/pappai) v2. The controller serves the built `dist` directory from the site root (`paths.web`); `/console` serves the debug console page.

## Signing in and choosing an identity

Sign in with a passkey. Without one, open **Email me a sign-in link**. The link opens `/enroll`, where you create a passkey on that device; the page then sends you to sign in with it. The same link recovers an account that lost its passkeys. A link to confirm a new email address opens `/confirm-email`.

An account acts through its USER nodes. Each tab picks who it acts as: the identity it used before, then the last one chosen in this browser, then the only USER; otherwise the panel asks. The account menu at the bottom left lists your USERs and, under each, the leases it holds. An inactive lease is grey and shows why (`suspended`, `lessor stopped`, `lessor unavailable`). Owners also see **Act as owner…**, which confirms a passkey again: the menu turns red and shows the time left. The controller extends an owner session on activity; when it lapses the tab returns to its usual identity and says so in a banner. An owner can choose **Act as this node** in a node's tree menu. An owner session is never restored after a reload.

## Workspace

The tree shows the nodes your identity may discover. Right-click a row (or press and hold it on a touch screen) for its menu: **Hide**/**Show**, **Rename…**, **Change icon…**, **Delete…**, **Start**/**Stop** for APPs and leases, **New team**, **New app**, **New user** on the workspace and TEAMs, and **New lease** on APPs and USERs. Items you are not allowed to use are disabled; the controller checks every call anyway. Select a node and right-click another to **Move here**, **Copy here** or **Add as member**, or drag a row onto a TEAM (Ctrl copies, Ctrl+Shift adds a member).

Creation dialogs offer the templates of the controller's spec: Full access, Local administration (TEAMs only: the panel creates the home directory first), Read-only and Isolated. A USER needs an account: enter its ID, or an email address to find it (tick **Create an account for this email** to create one; no email is sent).

The overview of a node shows its icon, name, type, ID and description. Select the icon to change it and the pencil to rename the node or edit its description. Rows summarize the node's settings and open their editors in the third column. Every editor saves the whole setting with the version it read: when someone else changed it meanwhile, saving is refused and the editor offers **Reload**, which discards your edits.

- **Permissions**: the rules in a generated form or as JSON, or **No restrictions**.
- **Files**: **Settings** lists the received keys with Read & Write, Read-only, None or Default, the Default row and the node's own keys (source, path, mode, exclusions), with the controller's warnings; **Access** shows the resulting access by path and, on selection, where it comes from. Rules the form cannot express are edited as JSON.
- **Environment**: the node's own variables (write `{{env.NAME}}` for the parent's value and `{{key:NAME}}` for the root of an open key; ⊘ unsets, the bin icon inherits again), **Inherit** and the inherited variables.
- **Limits**, **Members** (search by name), **Memberships**, **Secrets** of an APP, **Lease** (holders, processes, delegation, expiry, suspend and revoke; only changed fields are sent) and **Application** (status, public HTTP address, the manifest as a form or JSON).

**Methods** lists the node's system methods grouped by interface and, for an APP, the features of its contract. A method opens a form generated from its input schema; an event opens a live log of up to 1,000 deliveries.

The account menu opens **Account** (email change by link, passkeys, sessions, your users) and, for owners and USERs allowed to, **Accounts**: search by email, an account's card with **Send sign-in link**, owner flag, email change, revocation and deletion with confirmation, and **New account**.

Open **Terminals** in the sidebar to start a shell as the tab's identity. Terminals live in the shared worker: they survive a reload and can be watched from other tabs with the same identity. Methods with a terminal or streams are not available yet.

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
