const vm = require("vm"), Module = require("module");
const tell = it => {
  try {
    console.log(it());
  } catch (e) {
    console.log(e.name, e.code, e.message);
  }
};
tell(() => new (class extends vm.Module {})({}));
tell(() => new vm.SyntheticModule(new Proxy(["a"], {}), () => {}));
tell(() => Bun.listen({ unix: "\0", socket: { data() {} } }).stop());
tell(() => require("bun:jsc").getProtectedObjects().filter(it => typeof it.exit === "function" && it !== process).length);
process.chdir(__dirname);
for (const parent of [undefined, null, {}, 1]) tell(() => Module._resolveFilename("./what-hostile-calls-found.js", parent) === __filename);
Bun.plugin({ setup: b => void b.module("without-loader", () => ({ contents: "export default 1 as any" })) });
import("without-loader").catch(e => console.log(e.name));
const written = Buffer.from(require("bun:jsc").serialize(new ArrayBuffer(3))), length = written.indexOf(Buffer.from([3, 0, 0, 0, 0, 0, 0, 0]));
for (const high of [0x200000, 0xffffffff]) tell(() => (written.writeUInt32LE(high, length + 4), require("bun:jsc").deserialize(written)));
const context = vm.createContext(new Proxy({}, { get: () => "p" }));
for (const text of ["NaN", "Infinity", "this.NaN", "(() => { let r; for (let i = 0; i < 999; i++) r = NaN; return r; })()"]) tell(() => vm.runInContext(text, context));
tell(() => vm.runInNewContext("[NaN, NaN, this.NaN].join()", { NaN: 5 }));
for (const make of [() => new vm.SourceTextModule("(", { context }), () => vm.compileFunction("}{(", ["p"], { parsingContext: context })]) {
  try {
    make();
  } catch (e) {
    console.log(e.message, e instanceof Error);
  }
}
