// A bracket keeps a defined key apart from a keyword. Its value has none.
// Flags: --define=APP.port=config.port --define=APP.index=0 --define=APP.math=Math
// Reference: bun build --compile
// @ts-nocheck
const cases = [
  function (config) { return(APP).port },
  function (config) { return typeof(APP as any).port },
  function (config) { return APP["port"]in config },
  function (config) { return APP["port"]!in config },
  function (config) { return APP["index"]in config },
  function (config) { return APP["index"]!in config },
  function (config) { return APP["math"]instanceof Object },
];
const make = () => ({ port: 80, 0: "zero" });
for (const f of cases) console.log(f(make()), new Function("return " + f)()(make()));
