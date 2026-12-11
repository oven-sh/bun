// An element in the body of a bundle calls a factory that the function around the bundle declares.
/** @jsxRuntime classic */
/** @jsx h */
(() => {
  var modules = {
    1: () => {
      console.log(<b />);
    },
  };
  var cache = {};
  function load(id) {
    var cached = cache[id];
    if (cached !== undefined) return cached.exports;
    var module = (cache[id] = { exports: {} });
    modules[id](module, module.exports, load);
    return module.exports;
  }
  const h = tag => `<${tag}>`;
  load(1);
})();
