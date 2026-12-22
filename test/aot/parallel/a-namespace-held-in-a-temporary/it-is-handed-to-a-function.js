var a;
const env = (a = process) === null || a === void 0 ? void 0 : a.env;
function use(o) {
  return typeof o.kill;
}
console.log(use(a));
