const r8 = require("./m8.cjs");
const { t9 } = require("./m9.mjs");
(globalThis.waits ??= []).push(
  import("./m8.cjs").then(names => "m6>" + Object.keys(names).sort().slice(0, 3).join("+")),
);
exports.t6 = "m6(" + [r8.t8, t9].join() + ")";
