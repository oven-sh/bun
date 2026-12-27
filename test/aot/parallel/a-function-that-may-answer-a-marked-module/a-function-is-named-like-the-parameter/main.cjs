function w(m) {
  if (m && m.__esModule) return m;
  return { name: "own" };
  function m() {}
}
const k = w(require("./k.cjs"));
console.log(k.name);
