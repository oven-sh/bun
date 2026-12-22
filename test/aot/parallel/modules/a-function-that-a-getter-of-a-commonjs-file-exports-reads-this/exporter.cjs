Object.defineProperty(exports, "c", {
  enumerable: true,
  get: function () {
    return c;
  },
});
Object.defineProperty(exports, "d", { enumerable: true, get: () => d });
exports.p = () => 1;
function c() {
  return this.p();
}
function d() {
  return Object.keys(this).join();
}
