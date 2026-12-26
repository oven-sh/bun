// Each patch first looks whether it has been made. Other code must not find it half made.
const fs = require("node:fs");
const net = require("node:net");
const { Database } = require("bun:sqlite");
const [file, name, when] = process.argv.slice(2);
const run = text =>
  require(file)(`const fs = require("fs"), net = require("net"), { Database } = require("bun:sqlite"); ${text}`);
const PATCHES = {
  markFirst: [
    () => ((fs.mark = true), (fs.statSync = () => "patched"), fs.statSync("/")),
    `if (!fs.mark) fs.mark = true, fs.statSync = () => "patched"; fs.statSync("/")`,
  ],
  markLast: [
    () => ((fs.statSync = () => "patched"), (fs[Symbol.for("mark")] = true), fs.statSync("/")),
    `if (!fs[Symbol.for("mark")]) fs.statSync = () => "patched"; fs.statSync("/")`,
  ],
  markOfModule: [
    () => ((net.mark = true), (net.Socket.prototype.address = () => "patched"), new net.Socket().address()),
    `if (!net.mark) net.Socket.prototype.address = () => "patched"; new net.Socket().address()`,
  ],
  original: [
    () => ((fs.first = fs.statSync), (fs.statSync = () => "patched"), fs.statSync("/")),
    `(fs.first ??= fs.statSync)("/") instanceof fs.Stats && "patched"`,
  ],
  method: [
    () => {
      Database.prototype.first = Database.prototype.prepare;
      Database.prototype.one = function () {
        return this.first("select 'patched' as x").get().x;
      };
      return new Database().one();
    },
    `const { prototype } = Database;
    if (!prototype.one) prototype.first = prototype.prepare, prototype.one = function () { return this.first("select 'patched' as x").get().x; };
    new Database().one()`,
  ],
};
if (when === "late") run("");
if (name === "open") {
  // The engine's streams wait for an event of that method, unless it is their own.
  fs.WriteStream.prototype.open = () => {};
  run("fs.createWriteStream('written').end('patched patched', () => console.log(fs.readFileSync('written', 'utf8')))");
} else if (file === "module") {
  Math.hypot = () => 1;
  process.removeAllListeners("warning");
  new (require("node:vm").SourceTextModule)("Math.hypot()");
} else if (name) {
  console.log(PATCHES[name][0](), run(PATCHES[name][1]));
  if (name === "method") new Database().one();
} else {
  Math.hypot = () => 1;
  new (require("node:vm").Script)("/* bun:jsc */ Math.hypot()" + process.argv.slice(9)).runInThisContext();
}
