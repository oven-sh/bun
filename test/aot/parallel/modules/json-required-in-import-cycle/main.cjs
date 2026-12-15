// early.cjs and app.mjs form a cycle, so the engine's own loader loads the graph. It fetches early.cjs and list.json, then runs early.cjs, and only then makes the module of list.json.
// Until then a require() of list.json parses the file itself. It returns the value, as it does once the module is made.
require("./app.mjs");
