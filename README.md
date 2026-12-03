# pappai-web

The workspace panel and interactive terminal for [pappai](https://github.com/flinbein/pappai). Select a node to see its ID and documentation at `/nodes/:id`. Each entry shows its feature type and description. Use the arrow to expand its children, or select its name to open the feature at `/nodes/:id/features/:name`. Existing `/methods/:name` links redirect to the feature. Request methods show a call form. Methods advertising terminal or pipe support open a terminal launcher with a schema-validated input. On a phone, breadcrumbs switch columns in place and preserve the current form while you navigate between panes. Reload or use Back to return to the pane selected for that history entry. Files open in the controller's file browser.

Opening an event subscribes to new deliveries for that node and event. The log stops at 1,000 entries. Select **Refresh** to clear the log and start a new subscription. Leaving the page ends the subscription.

The panel saves method arguments and unsent chat messages in the current tab's session storage. Drafts survive navigation and reload. Method arguments remain available after a call. Drafts expire a week after their last edit and are removed when the panel finds that their node or method is gone.

The second column also offers controls for the system interfaces advertised by this node. For example, a supported `$.lifecycle` version supplies Start and Stop, and `$.children` supplies creation forms. The controller checks each call against the current permissions. A service with an unfamiliar version can still be explored through its documentation and generic method forms.

Right-click a node row or open its **⋯** menu for available lifecycle, creation and management actions. **Move to…**, **Clone to…** and **Add to team…** list eligible destinations. You can also drag a row onto a destination to move it. Hold Ctrl when dropping to clone or Ctrl+Shift to add an explicit team member. The row shows the action while you drag. **Delete…** asks for confirmation. If the controller cannot confirm an executor stopped, the dialog offers **Force delete** as a separate action. The tree reports any pending runner cleanup after deletion.

Memberships appear as nodes under the receiving TEAM. **Add to team…** and Ctrl+Shift while dropping on a TEAM create a stopped membership. Edit the membership's permissions and start it to enable delegation if the target permits membership. Expand the membership to reveal a link to a target visible in the tree. Open the link to reveal and select the target in its actual location. Stop or delete the membership from its own node.

Create a USER by name. Open **Recovery email** on that USER to set or remove a recovery address when permitted. On the sign-in page, use a passkey, register a passkey with a one-time code, or request a recovery email. A recovery email can contain separate registration links for multiple accounts.

Open **File access** above **Call method** to delegate caller files for that invocation. Choose **read**, **write** or **create** beside a suggested workspace path, or select **Add path** to enter an absolute path manually. Suggestions follow the arguments in **Form** and **JSON**. Selected grants stay editable when arguments change. A path ending in `/` grants directory access including descendants and displays a folder icon. Other paths grant access to one file and display a file icon.

Select an APP to see its status, last issue, lifecycle controls, runner configuration and authorization profile. Open **Manifest** and choose **From file**, **Custom JSON** or an installed runner template. A file source follows the chosen server file. Browse directories visible to the signed-in USER or enter an absolute path. The APP needs its own file access. Form templates offer **Preview JSON** and **Apply**. Editing a field clears the preview. CLI templates open a terminal launcher. Applying to a running APP asks for confirmation.

**Options** shows how many declared values block startup. Edit values, clear an override or restore a manifest default, then choose **Save changes** to apply the edits together. Stored secrets stay hidden. Select a USER and open **Terminal environment** to manage variables for newly launched shell terminals. An empty value is saved as an empty string. Use **Remove** to delete a variable.

For pipe methods, use a file as standard input or save standard output to a file. Standard error stays on screen. With keyboard input, Ctrl+D closes stdin. Where a file picker is available, the shared worker streams the result to the chosen file. Other browsers use an ordinary download.

Open `/terminal` and use **+** to launch a command (default `/bin/sh -i`). Enter the command and its arguments on one line, or choose **Edit as rows** to enter each word separately. Single and double quotes group words, backslash escapes characters, and empty quoted words represent empty arguments. **Environment** accepts a name and value per row. Each terminal tab owns one WebSocket and PTY. Tabs show the program title. The status icon pulses briefly on a change and stays still with reduced motion enabled. Hover over it for the launch state or exit code. A startup error appears in the tab in place of the terminal. Navigating between tabs and workspace panes preserves running programs and scrollback. A program that exits leaves its output available until its terminal tab is removed. Browser windows in the same login session share one panel connection and a terminal catalog through a SharedWorker. Other windows display a scaled, diagonally shaded preview. Selecting a terminal by tab, horizontal scroll or two-finger swipe takes control of that terminal. Returning to a window takes control of its displayed terminal after a short pause. Clicking another tab or **+** as you return leaves the previous terminal with its current owner. If the diagonally shaded preview is still visible, the first key or click activates it and is consumed. The next input reaches the program. Closing one window keeps terminals running in the others. Signing out ends the shared sessions.

Choose a terminal theme when launching a tab or change it live with the palette button. Swipe between tabs and the launch form with two fingers. Use Ctrl+Shift+C to copy a selection or open a selectable scrollback snapshot. The package includes 12 local palettes and their [source notices](public/terminal-theme-notices.txt).

For a new TEAM, **Node permissions** previews the default rules for managing descendants and creating immediate children. Leave **Team folder** empty to use the controller's default. Enter a folder to include a file write rule, or choose **Custom rules** to edit the JSON. An explicit `[]` gives the TEAM an empty rule list. **No restrictions** sets local rules to `null` and is also available under **Edit permissions** for an existing node. Review the JSON and submit the form to apply it. An APP needs an unrestricted permission path to the workspace to act as an administrator.

Generated forms show a selector for `anyOf` and `oneOf` alternatives, including alternatives inside objects and arrays. The selector uses schema titles or labels derived from the alternatives, such as a fixed `type` value, with numbered options when a label cannot distinguish them. Switching alternatives keeps each draft while the form is open. Existing values open in the first matching form alternative for `anyOf` or the unique match for `oneOf`. A JSON editor is available when a value cannot be shown as fields. The complete input schema is checked when you submit the form.

Generated forms also follow local `$ref` links, such as `#/$defs/address`. This works for fields, array items and schema alternatives. External or unresolved references use a JSON editor. Recursive sections can be added as needed.

Objects with `dependentRequired` or `not` can use the generated form. The input schema checks these constraints when you submit it.

## Agent chat

Selecting a node with compatible send and history methods opens its chat. Send a message using **Send message** or Ctrl+Enter (Cmd+Enter on macOS). When the agent accepts a message, the panel clears its draft. An accepted message with a message ID shows **Queued** in the sending pane until that ID appears in shared history. Agents that omit the ID show a brief **Queued** notice. Assistant replies support Markdown, including a **Copy code** button on code blocks. Links to paths under `/workspace` open through the authenticated file browser. Expand an event to read its payload. Use a fenced `mermaid` block in an agent reply to show a flowchart, state, sequence, class, ER, or XY diagram. If rendering fails, the chat shows the source and its copy button.

Use `![Blue die](/workspace/dice.png)` in an assistant reply to show a workspace image inline. The panel loads the image as it approaches the viewport using the viewer's file permissions. If the file is unavailable or the image source points outside the workspace, the chat displays its description.

The chat opens on the newest page. **Load older messages** preserves your place. While reading earlier messages, select **New messages** to jump to newly arrived replies. Advertised history events update the conversation. The conversation shows **Thinking** after the newest message and offers **Cancel** when the agent supports interruption. When the agent is stopped, the message field gives way to its status and **Start** action. Select the context meter below the message field to see token counts and request compaction when available.

## CLI methods

Select an advertised CLI in **Documentation**, or use a PROFILE shortcut in **Actions**. Open **+** to read the CLI documentation and input schema in the launch form. Selecting a running terminal gives its output the full pane. The launch form shows the target node and method. Enter arguments, set environment variables and choose a theme. The browser checks the method’s JSON Schema and marks invalid fields before opening a terminal. A method that accepts no arguments or environment needs only a theme and **Run**.

The method page shows its own sessions and a **+** tab for another launch. Reloading either the method page or the global terminal page restores its selected tab and opens its group. If the tab has been removed or its shared session has ended, the page opens **+**. The global **Terminal** tool groups these sessions by node and method alongside ordinary shell tabs. Open a group to switch between its sessions. The star is green while a session is running, yellow while starting, red after a failure, and gray when all sessions closed successfully or disconnected. The group label shows the method followed by the node name. Its color follows the open group's tabs. Select the label to collapse the group. Collapsing the selected terminal’s group selects **+**. Swiping skips collapsed groups. Groups slide open and closed. Closing a tab slides the remaining tabs into place. Both transitions respect the system’s reduced motion setting. The global **+** always opens a shell launch form. Closing a starting or running terminal, or a group containing one, asks for confirmation.

## Runner installation

Select **Manage runners** on the workspace node to open `/nodes/~/runners`. The separate **Documentation** entry for `$.runners.add` opens its JSON call form. Choose an npm package specification or a Git repository with an optional ref. The installation name is editable. For an existing executable, choose **Custom path** and enter its absolute entrypoint under `/run/pappai/private/runners/<name>/`. The directory supplies the name.

The embedded terminal streams preparation output. You can navigate within the workspace and reopen **Manage runners** to see progress. A successful preparation registers the reported entrypoint. If registration fails, **Retry registration** reuses that entrypoint. Reloading the browser or signing out closes the terminal.

To update, select an existing installation in the same form. Its saved package or repository appears when available. **Update runner** prepares the release and restarts the runner using its new entrypoint. **Roll back** restarts it with the previous entrypoint when one is available. After registration or restart, the panel refreshes workspace help. For a runner that advertises `getVersion`, **Check CLI status** opens that method’s call form.

## Development

Use Node.js 24 LTS or later. Run `npm ci`, then `npm run dev`. For local development, start the controller on port 3000 with `PAPPAI_ORIGIN=http://localhost:5173`, then open `http://localhost:5173`. Vite forwards the API and terminal WebSocket to the controller. Use a separate development database for passkeys registered on localhost.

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

The hook owns its subscription ID. It removes the listener on unmount and restores it on reconnect while the component is active. Changing the callback or passing an equivalent filter keeps the registration. `onSubscribed` is optional and runs after each successful registration. Use it to refresh data that may have changed while disconnected.

Registration is queued synchronously in a layout effect. A `call` from a passive effect in the same mount follows the subscription on the wire, even while the socket is opening. Disconnecting rejects interrupted calls. The panel refreshes its tree through `discover`; manual refresh also works when the USER can discover nodes but lacks permission for their events.

## Distribution

GitHub Actions builds and checks the interface on pull requests. Each push to master produces an npm archive and publishes it as `@flinbein/pappai-web`. The archive contains the compiled `dist` directory. Its assets use URLs containing the package version so old tabs can continue to use their own release.

The GitHub-hosted `publish.yml` workflow uses npm trusted publishing. Configure GitHub owner `flinbein`, repository `pappai-web`, workflow `publish.yml` and direct publishing on the npm package. The workflow run number offsets the patch version in package.json. A rerun reuses its version and compares the archive integrity when the version already exists. The first package can be created by publishing the tested workflow archive under the scope owner's npm login.

The controller ships with a pinned interface and supports installing a separate release while it is running. See [serving and updating the web interface](https://github.com/flinbein/pappai/blob/master/docs/dev/web-interface.md).
