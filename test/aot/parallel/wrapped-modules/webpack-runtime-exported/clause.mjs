var modules = {
  1: (module, exports) => {
    let count = 0;
    exports.next = () => ++count;
  },
  2: (module, exports) => {
    exports.name = "two";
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
console.log(load(1).next());
export { load };
