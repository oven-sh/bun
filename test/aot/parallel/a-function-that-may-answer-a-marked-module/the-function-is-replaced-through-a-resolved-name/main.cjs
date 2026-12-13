Object.assign(require(require.resolve("./h.cjs")), { w: () => ({ name: "replaced" }) });
const h = require("./h.cjs");
const k = h.w(require("./k.cjs"));
console.log(k.name);
