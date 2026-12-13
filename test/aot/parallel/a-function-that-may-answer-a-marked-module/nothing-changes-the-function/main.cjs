function own(m) {
  return m && m.__esModule ? m : { default: m };
}
const h = require("./h.cjs");
const k = h.w(require("./k.cjs"));
const j = own(require("./k.cjs"));
console.log(k.name, j.name, k === j);
