const r6 = require("./m6.mjs");
(globalThis.waits ??= []).push(
  import("node:os").then(names => "m5>" + Object.keys(names).sort().slice(0, 3).join("+")),
);
exports.t5 = "m5(" + [r6.t6].join() + ")";
