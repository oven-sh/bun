// Names, extensions and types that are not ASCII where the engine ignores case.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

const é = function () { return this.length; }, holder = { é, éSlice: [].slice, 名slice: [].slice };
function counts() { return é.call(arguments) + holder.é.call(arguments, 1); }
function cuts() { return holder.éSlice.call(arguments, 1).length + holder.名slice.call(arguments).length; }
console.log(counts(1, 2), cuts(1, 2, 3));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "names-"));
const write = (name, text) => (fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }), fs.writeFileSync(path.join(dir, name), text));
write("node_modules/some/package.json", JSON.stringify({ name: "some", exports: { "./*": "./lib/*.js", "./x": "./lib/é.js" } }));
write("node_modules/some/lib/é.js", "module.exports = 5;");
write("tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@a/*": ["src/é*"] } } }));
write("src/éb.js", "module.exports = 6;");
write("c.é", "module.exports = 7;");
write("d.json", '{ "a": 8 }');
write(
  "main.cjs",
  `const tried = name => { try { return require(name); } catch (e) { return e.code; } };
   exports.found = ["some/é", "some/x", "@a/b", "./c.é", "some/é%2Fx", "some/é/../é"].map(tried);
   exports.later = Promise.all([import("./d.json", { with: { type: "é" } }), import("./c.é")]);`,
);
const { found, later } = require(path.join(dir, "main.cjs"));
console.log(found.join());
later.then(([data, other]) => console.log(data.default.a, typeof other.default)).finally(() => fs.rmSync(dir, { recursive: true }));
