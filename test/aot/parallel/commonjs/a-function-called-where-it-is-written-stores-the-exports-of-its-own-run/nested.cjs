(() => {
  (function () {
    module.exports = {
      run: ++globalThis.nestedRuns,
      find: (function () {
        return () => module;
      })(),
    };
    exports.lost = true;
    for (const name of ["a", "b"])
      (() => {
        module.exports[name] = name + module.exports.run;
      })();
  })();
  globalThis.found.push(module.exports, module.exports.find);
  if (globalThis.nestedRuns < 3) throw new Error("run " + globalThis.nestedRuns);
})();
(async function () {
  await 0;
  module.exports.later = globalThis.nestedRuns;
})();
