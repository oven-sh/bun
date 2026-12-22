globalThis.madeUpKind = (function () {
  return this === undefined ? "strict" : "sloppy";
})();
