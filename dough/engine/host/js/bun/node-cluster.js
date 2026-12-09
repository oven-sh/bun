// From Bun's src/js/node/cluster by tools/port-node.ts
"use strict";
var { isPrimary, loadChild } = require("internal/bun/cluster/isPrimary"), cluster = isPrimary ? require("internal/bun/cluster/primary") : loadChild(), { isMainThread: _isMainThread } = Bun, in_default = cluster;
module.exports = in_default;
