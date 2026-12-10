# Mock workspace

Run `npm ci` and `npm run dev:mock` from the web repository. Open
[the mock workspace](http://127.0.0.1:5187/).

Vite runs the main workspace and its SharedWorker with a local fixture for
the session and workspace WebSocket. Changes are kept in memory until the
mock server restarts. The fixture accepts permission checks and provides
sample data for overview actions and named conversations.

Try [Operations](http://127.0.0.1:5187/nodes/operations),
[Maya Chen](http://127.0.0.1:5187/nodes/maya), or
[Release assistant](http://127.0.0.1:5187/nodes/release-assistant).
The Deployments APP starts with a 🚀 icon. To try editing or resetting it,
select the node's icon in the overview or open **Change icon…** from its tree menu.
