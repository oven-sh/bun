// A text that the body of a bundle evaluates reads a variable of the function around the bundle.
(function () {
  var modules = {
    1: function (module, exports) {
      exports.make = function () {
        return eval("(function () { return count; })");
      };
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
  let count = process.argv.length;
  console.log(load(1).make()());
})();
module.exports = {};
