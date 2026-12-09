// From Bun's src/js/internal/cluster/isPrimary by tools/port-node.ts
"use strict";
var child;
function loadChild() {
  if (child !== void 0)
    return child;
  if (child = require("internal/bun/cluster/child"), Bun.isMainThread && process.argv[1] && process.env.NODE_UNIQUE_ID)
    child._setupWorker(), delete process.env.NODE_UNIQUE_ID;
  return child;
}
var clustering = { isPrimary: !0, loadChild };
binding.whenAskedFor(() => void (clustering.isPrimary = !Object.prototype.hasOwnProperty.call(process.env, "NODE_UNIQUE_ID")));
var in_default = clustering;
module.exports = in_default;
