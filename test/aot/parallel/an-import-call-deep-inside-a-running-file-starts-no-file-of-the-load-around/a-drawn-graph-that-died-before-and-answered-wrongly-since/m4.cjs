const r8 = require("./m8.mjs");
(globalThis.waits ??= []).push(
  import("./m7.cjs").then(names => "m4>" + Object.keys(names).sort().slice(0, 3).join("+")),
);
module.exports = { t4: "m4(" + [r8.t8].join() + ")" };
