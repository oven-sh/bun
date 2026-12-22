var F = (async function () {
  function G(n) {
    this.a = n;
  }
  G.prototype.m = function () {};
  return G;
})();
let k = 0;
Object.defineProperty(F, "prototype", {
  get() {
    k++;
    return {};
  },
});
function mk() {
  return Object.create(F.prototype);
}
mk();
console.log(k);
mk();
