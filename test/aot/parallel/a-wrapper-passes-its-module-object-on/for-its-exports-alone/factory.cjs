(function (global, factory) {
  factory(module, require("./plain.cjs"));
  module.exports = unwrap(module);
  function unwrap(m) {
    return "default" in m.exports ? m.exports.default : m.exports;
  }
})(this, function (module, plain) {
  module.exports = { default: { name: "factory", read: () => plain.read(), bump: () => plain.count++ } };
});
