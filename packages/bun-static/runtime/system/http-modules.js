// The modules named node:_http_*, which have the classes of node:http.
// Spelled: _http_

/** The engine only compares the hooks of these classes once it has node:http. */
const ofServers = (id, load) => () => ($leavesHttpClasses() ? ($inEngine("node:http"), $inEngine(id)) : load());
$provideLazily("node:_http_agent", () => require("node/_http_agent"));
$provideLazily("node:_http_client", () => require("node/_http_client"));
$provideLazily(
  "node:_http_incoming",
  ofServers("node:_http_incoming", () => require("node/_http_incoming")),
);
$provideLazily(
  "node:_http_outgoing",
  ofServers("node:_http_outgoing", () => require("node/_http_outgoing")),
);
$provideLazily(
  "node:_http_server",
  ofServers("node:_http_server", () => require("node/_http_server")),
);
