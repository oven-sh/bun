// A time limit that the build has not foreseen is heeded or refused, but not ignored.
const scripts = process.getBuiltinModule("mv".slice(0, process.argv.length).split("").reverse().join(""));

let isDone = false;
globalThis.spin = () => {
  for (const end = Date.now() + 5000; Date.now() < end;);
  isDone = true;
};
const context = scripts.createContext({ spin });
const run = (where, ...args) => scripts["runIn" + where](...args);
for (const start of [
  (code, options) => run("Context", code, context, options),
  (code, options) => run("NewContext", code, { spin }, options),
  (code, options) => run("ThisContext", code, options),
  async (code, options) => {
    const module = new scripts.SourceTextModule(code, { context });
    await module.link(() => {});
    await module.evaluate(options);
  },
])
  try {
    console.log(await start("1", {}), await start("2", { breakOnSigint: true }));
    await start("spin()", { timeout: 200 });
  } catch (error) {
    console.log(/timed out|can only set a timeout/.test(error.message), isDone);
  }
