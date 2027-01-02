exports.probe = function () {
  var outer = "outer",
    keys = "variable";
  var o = {
    inner: 1,
    self() {
      return this === o;
    },
  };
  with (o)
    with ([1, 2]) {
      inner += length;
      var declared = [self(), typeof inner, typeof absent, { outer, inner }, keys];
      outer = "assigned";
    }
  var refusing = new Proxy({}, { set: () => false, deleteProperty: () => false });
  refusing.a = refusing[o] = undefined = Math.PI = 3;
  leaked = 1;
  var list = (function (a) {
    return [arguments, () => a];
  })(1);
  list[0][0] = 2;
  return JSON.stringify([
    declared,
    outer,
    delete refusing.a,
    globalThis.leaked,
    delete leaked,
    list[1](),
    typeof list[0].callee,
  ]);
};
exports.early = (function () {
  return typeof this + require("./marked.cjs").default;
})();
