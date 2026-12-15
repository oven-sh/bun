process.on("uncaughtException", error => console.log(error.name));
const h = require("./h.cjs");
const k = h.w(require("./k.cjs"));
console.log(k.name);
