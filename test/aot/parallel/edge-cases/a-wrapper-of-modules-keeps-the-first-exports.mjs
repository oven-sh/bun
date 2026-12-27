var wrap = (cb, mod, done, kept) => () =>
  done
    ? kept
    : (mod || (cb((mod = { exports: {} }).exports, mod), (kept = mod.exports), (done = true)), mod.exports);
var later;
var load = wrap((exports, module) => {
  module.exports = { a: 1 };
  later = () => {
    module.exports = { a: 2 };
  };
});
load();
later();
console.log(load().a);
