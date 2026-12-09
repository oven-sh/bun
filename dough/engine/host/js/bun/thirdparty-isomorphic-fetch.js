// From Bun's src/js/thirdparty/isomorphic-fetch by tools/port-node.ts
"use strict";
var bunFetch = Bun.fetch, fetch = (...args) => bunFetch(...args);
fetch.default = fetch;
fetch.fetch = fetch;
var in_default = fetch;
module.exports = in_default;
