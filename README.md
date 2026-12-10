# pappai-web

The workspace panel and interactive terminal for [pappai](https://github.com/flinbein/pappai). Select a node to see its ID and documentation at `/nodes/:id`. Each entry shows its feature type and description. Use the arrow to expand its children, or select its name to open the feature at `/nodes/:id/features/:name`. Existing `/methods/:name` links redirect to the feature. Request methods show a call form. Methods advertising terminal or pipe support open a terminal launcher with a schema-validated input. On a phone, breadcrumbs switch columns in place and preserve the current form while you navigate between panes. Reload or use Back to return to the pane selected for that history entry. Open **Files** in the sidebar to browse authorized folders and download files. The controller's file browser remains available at `/files/`.

Opening an event subscribes to new deliveries for that node and event. The log stops at 1,000 entries. Select **Refresh** to clear the log and start a new subscription. Leaving the page ends the subscription.

The panel saves method arguments and unsent chat messages in the current tab's session storage. Drafts survive navigation and reload. Method arguments remain available after a call. Drafts expire a week after their last edit and are removed when the panel finds that their node or method is gone.

The second column shows the selected node's identity and actions for its advertised system interfaces. Nodes with a lifecycle show their status and available controls in one compact group. The Workspace tree marks the status with a small symbol beside the node's type icon. An active node has a filled circle, a stopping node has an outlined circle, a stopped node has an outlined square, and an error has a cross. On desktop, the third column remains in place when no detail is open. Creation buttons open a dialog. **Children** and **Clients** open tables with links to visible nodes. **Get memberships** lists active membership links and shows their receiving teams when those teams appear in the workspace tree. The count beside **Permissions** describes stored rules on the selected node. The controller checks each call against the current permissions. A service with an unfamiliar version can still be explored in **Features**.

The overview displays placeholders while it loads the node's contract. Once the actions appear, each summary updates as its own data arrives. **Unavailable** indicates that a value could not be read. To rename a supported node, hover over its name and select the pencil, focus **Rename node** with the keyboard, or press and hold the name on a touch screen. The tree menu opens the same rename dialog.

If you have permission to change a node's icon, select it in the overview or choose **Change icon…** from the tree menu. Enter one emoji, check the preview and select **Save**. **Use default icon** restores the built-in type icon. Lifecycle markers remain visible beside custom icons.

Open the account menu and choose **Light**, **Dark** or **System**. The browser remembers the setting. **System** follows changes to the device's appearance. JSON editors follow the interface theme. Terminals retain their own palette.

Drag the sidebar's right edge to resize it on desktop. The browser remembers the width. Below 150 pixels, the sidebar shows the selected workspace node and its ancestors in a vertical path. Click the Workspace icon to restore the default width, or select a node in the path to open it and restore the width. With the divider focused, use Left and Right Arrow to resize.

Right-click a node row or open its **⋯** menu for available lifecycle, creation and management actions. **Move to…**, **Clone to…** and **Add to team…** list eligible destinations. You can also drag a row onto a destination to move it. Hold Ctrl when dropping to clone or Ctrl+Shift to add an explicit team member. The row shows the action while you drag. **Delete…** asks for confirmation. If the controller cannot confirm an executor stopped, the dialog offers **Force delete** as a separate action. The tree reports any pending runner cleanup after deletion.

Memberships appear as nodes under the receiving TEAM. **Add to team…** and Ctrl+Shift while dropping on a TEAM create a stopped membership. Edit the membership's permissions and start it to enable delegation if the target permits membership. Expand the membership to reveal a link to a target visible in the tree. Open the link to reveal and select the target in its actual location. Stop or delete the membership from its own node.

Enter an email address when creating a USER. Open **Email** on that USER to set or remove the recovery address when permitted. On the sign-in page, use a passkey, register a passkey with a one-time code, or request a recovery email. A recovery email can contain separate registration links for multiple accounts.

Open **File access** above **Call method** to delegate caller files for that invocation. Choose **read**, **write** or **create** beside a suggested workspace path, or select **Add path** to enter an absolute path manually. Suggestions follow the arguments in **Form** and **JSON**. Selected grants stay editable when arguments change. A path ending in `/` grants directory access including descendants and displays a folder icon. Other paths grant access to one file and display a file icon.

Select an APP to see its status, lifecycle controls and authorization profile. **Executors** shows the runner's latest snapshot with **Running executors**, **Slots** and **Work queue** where available. Select **Refresh executor data** for a fresh snapshot. If the runner provides no snapshot, the panel shows **Executor data unavailable**.

Open **Configuration** to choose a runner, profile, manifest or options. For the manifest, choose **From file**, **Custom JSON** or an installed runner template. Each top-level manifest key names a configuration with runner-defined `settings` and optional `options`. To inspect an installed runner's settings schema, open the APP's `$.app.manifest.getSettingsSchema` in **Features**. A file source follows the chosen server file. Browse directories visible to the signed-in USER or enter an absolute path. The APP needs its own file access. Form templates offer **Preview JSON** and **Apply**. Editing a field clears the preview. CLI templates open a terminal launcher. Applying to a running APP asks for confirmation.

Open **Options** directly from the APP overview or through **Configuration**. The overview shows the option count or how many values block startup. Edit values, clear an override or restore a manifest default, then choose **Save changes** to apply the edits together. Stored secrets stay hidden. Select a USER and open **Terminal environment** to manage variables for newly launched shell terminals. An empty value is saved as an empty string. Use **Remove** to delete a variable.

For pipe methods, use a file as standard input or save standard output to a file. Standard error stays on screen. With keyboard input, Ctrl+D closes stdin. Where a file picker is available, the shared worker streams the result to the chosen file. Other browsers use an ordinary download.

Open **Terminals** in the sidebar and select **+** to launch a shell command. A terminal opens over the workspace content. **Hide** returns to the current page and preserves the running session. Selecting a workspace node also hides the terminal. Selecting the current node keeps its URL and the open form. Changing sidebar tabs leaves the terminal visible. If the worker still has the session, reloading restores an open terminal. The `/terminal` route opens the workspace with the terminal launcher selected.

Choose a theme when launching a terminal or change it with the palette button. The terminal screen and its header use that theme. Sidebar rows and CLI forms use workspace styles. On a phone, swipe right with two fingers or press the back arrow to show the terminal tree. Swipe left to hide the terminal and return to the previous page. Fullscreen hides the header. The fullscreen control in the terminal tools, a three-finger tap, and Ctrl+Shift+Enter can exit fullscreen. Use Ctrl+Shift+C to copy a selection or open a selectable scrollback snapshot. The package includes 12 local palettes and their [source notices](public/terminal-theme-notices.txt).

For a new TEAM, **Node permissions** previews the default rules for managing descendants and creating immediate children. Leave **Team folder** empty to use the controller's default. Enter a folder to include a file write rule, or choose **Custom rules** to edit the JSON. An explicit `[]` gives the TEAM an empty rule list. **No restrictions** sets local rules to `null` and is also available under **Edit permissions** for an existing node. Review the JSON and submit the form to apply it. An APP needs an unrestricted permission path to the workspace to act as an administrator.

Generated forms show a selector for `anyOf` and `oneOf` alternatives, including alternatives inside objects and arrays. The selector uses schema titles or labels derived from the alternatives, such as a fixed `type` value, with numbered options when a label cannot distinguish them. Switching alternatives keeps each draft while the form is open. Existing values open in the first matching form alternative for `anyOf` or the unique match for `oneOf`. A JSON editor is available when a value cannot be shown as fields. The complete input schema is checked when you submit the form.

Generated forms also follow local `$ref` links, such as `#/$defs/address`. This works for fields, array items and schema alternatives. External or unresolved references use a JSON editor. Recursive sections can be added as needed.

Objects with `dependentRequired` or `not` can use the generated form. The input schema checks these constraints when you submit it.

## Agent chat

Use **Open chat** for the selected session on an APP with compatible `agent.session.*` methods. **Manage sessions** lists named sessions and provides details, reset and deletion where the contract supports them. The panel opens the last existing chat used by this account on the APP, or the sole available chat. A shared URL opens its named session directly. **New chat** opens a draft chat whose first accepted message creates the session. Drafts are stored per session.

With compatible model methods, the composer shows the selected session's saved model and reasoning effort. Select the summary to edit the settings this session permits. **Unknown** marks settings the agent has yet to record. A draft chat can show and edit its settings after the first message creates the session.

Send a message using **Send message** or Ctrl+Enter (Cmd+Enter on macOS). When the agent accepts a message, the panel clears its draft. An accepted message with a message ID shows **Queued** in the sending pane until that ID appears in shared history. Agents that omit the ID show a brief **Queued** notice. Assistant replies support Markdown, including a **Copy code** button on code blocks. Links to paths under `/workspace` open through the authenticated file browser. Expand an event to read its payload. Use a fenced `mermaid` block in an agent reply to show a flowchart, state, sequence, class, ER, or XY diagram. If rendering fails, the chat shows the source and its copy button.

Use `![Blue die](/workspace/dice.png)` in an assistant reply to show a workspace image inline. The panel loads the image as it approaches the viewport using the viewer's file permissions. If the file is unavailable or the image source points outside the workspace, the chat displays its description.

The chat opens on the newest page. **Load older messages** preserves your place. While reading earlier messages, select **New messages** to jump to newly arrived replies. Advertised history events update the conversation. The conversation shows **Thinking** after the newest message and offers **Cancel** when the agent supports interruption. When the agent is stopped, the message field gives way to its status and **Start** action. Select the context meter below the message field to see token counts and request compaction when available.

## CLI methods

The terminal makes HTTP and HTTPS URLs in its output clickable and displays live iTerm2 and SIXEL images. Interactive terminals advertise SIXEL in their primary device attributes (DA1), so a SIXEL-enabled `viu` can display an image with `viu /workspace/image.png`. Shared terminal snapshots restore text history. Inline image decoding requires the workspace content security policy to allow WebAssembly.

Select a CLI in **Features**. Complete the form and select **Run**. Method terminals appear in the sidebar tree, grouped by node and method. The method form lists its existing sessions with controls to open them in Picture-in-Picture or close them. The sidebar **+** always opens the shell launcher. Closing a running terminal or its group asks for confirmation.

Use **⧉** in the header or terminal tree on a desktop browser with Document Picture-in-Picture. The floating terminal uses the full space inside the browser's PiP frame and keeps the workspace available. Reopening that terminal in the workspace or taking control from another browser window closes its PiP. Use the browser's return button to reopen the same session in the workspace when Chrome focuses the tab before closing PiP. Closing the floating window keeps the session available in the terminal tree. Open and folded branches of **Workspace**, **Files**, and **Terminals** are remembered on reload. Initially only the Workspace root is expanded.

## Runner installation

Select **Manage runners** on the workspace node to open `/nodes/~/runners`. The separate **Documentation** entry for `$.runners.add` opens its JSON call form. Choose an npm package specification or a Git repository with an optional ref. The installation name is editable. For an existing executable, choose **Custom path** and enter its absolute entrypoint under `/run/pappai/private/runners/<name>/`. The directory supplies the name.

The embedded terminal streams preparation output. You can navigate within the workspace and reopen **Manage runners** to see progress. A successful preparation registers the reported entrypoint. If registration fails, **Retry registration** reuses that entrypoint. Reloading the browser or signing out closes the terminal.

To update, select an existing installation in the same form. Its saved package or repository appears when available. **Update runner** prepares the release and restarts the runner using its new entrypoint. **Roll back** restarts it with the previous entrypoint when one is available. After registration or restart, the panel refreshes workspace help. For a runner that advertises `getVersion`, **Check CLI status** opens that method’s call form.

## Development

Use Node.js 24 LTS or later. Run `npm ci`, then `npm run dev`. For local development, start the controller on port 3000 with `PAPPAI_ORIGIN=http://localhost:5173`, then open `http://localhost:5173`. Vite forwards the API and terminal WebSocket to the controller. Use a separate development database for passkeys registered on localhost.

Run `npm run dev:mock` and open `http://127.0.0.1:5187/nodes/operations` to try the workspace against loopback-only demo data. Restart the mock server to restore the initial nodes and sessions.

The supported browsers are current desktop Chrome and Chrome for Android. Build with `npm run build` and verify the resulting release with `npm test`. TypeScript checks and Vite 8 compile both HTML entry points. The terminal uses xterm.js.

## Panel subscriptions

The signed-in panel uses one `/api/ws/web` connection for RPC and event subscriptions. Components can register a listener with the following hook:

```tsx
usePappaiEvent(
  { node: appId, events: '$.lifecycle.statusChanged' },
  event => updateStatus(event.data),
  { disabled: !appId, onSubscribed: reloadStatus },
);
```

The hook owns its subscription ID. It removes the listener on unmount and restores it on reconnect while the component is active. Changing the callback or passing an equivalent filter keeps the registration. `onSubscribed` is optional and runs after each successful registration. For the overview, reconnect starts a new read after registration is sent.

Registration is queued synchronously in a layout effect. A `call` from a passive effect in the same mount follows the subscription on the wire, even while the socket is opening. The subscription call does not need to be acknowledged before making the initial read: WebSocket ordering preserves the subscription-before-call order. The acknowledgement marks the subscription active; it does not mean the underlying data changed. Disconnecting rejects interrupted calls. The panel refreshes its tree through `discover`; manual refresh also works when the USER can discover nodes but lacks permission for their events.

## Distribution

GitHub Actions builds and checks the interface on pull requests. Each push to master produces an npm archive and publishes it as `@flinbein/pappai-web`. The archive contains the compiled `dist` directory. Its assets use URLs containing the package version so old tabs can continue to use their own release.

The GitHub-hosted `publish.yml` workflow uses npm trusted publishing. Configure GitHub owner `flinbein`, repository `pappai-web`, workflow `publish.yml` and direct publishing on the npm package. The workflow run number offsets the patch version in package.json. A rerun reuses its version and compares the archive integrity when the version already exists. The first package can be created by publishing the tested workflow archive under the scope owner's npm login.

The controller ships with a pinned interface and supports installing a separate release while it is running. See [serving and updating the web interface](https://github.com/flinbein/pappai/blob/master/docs/dev/web-interface.md).
