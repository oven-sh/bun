// The body of a bundle reads a global and a variable that a direct eval at the top of the file declares.
eval(atob("dmFyIGFuc3dlciA9IDQy"));
(() => {
  var modules = {
    1: function () {
      console.log(answer);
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
  load(1);
})();
module.exports = {};
