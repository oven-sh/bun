// Code from the disk wraps built-ins and puts them back, which must leave what static code has as it is.
delete globalThis.early;
for (let n = 0; n < 20; n++) globalThis.early = n;
Object.defineProperty(globalThis, "early", { get: () => 1 });
const run = require(process.argv[2]);
const [fs, channels] = [require("node:fs"), require("node:diagnostics_channel")];
const { log } = console;
const wrap = (holder, keys) =>
  run(`for (const key of "${keys}".split(" ")) {
    const o = ${holder}, f = o[key];
    o[key] = function (...args) { return f.apply(this, args) };
  }`);

log("deleted", run("delete globalThis.early"), globalThis.early);
const { stdout } = process;
run("process.stdout.on('x', () => {}); process.stderr.isTTY = true");
log("kept", process.stdout === stdout, process.stderr.isTTY);
log("one stream", process.stdout.listenerCount("x"), run("process.stdout") === process.stdout);
log("last match", run("/(a)(b)/.test('ab'); require('path').join(RegExp.$1, RegExp.$2)"));
log(run("f => { /(c)/.test('c'); process.hrtime(); console.mark = 1; f(); return RegExp.$1 }")(() => {}));

const earlier = [setTimeout(log, 1, "fired"), setTimeout(log, 1, "fired")];
wrap("globalThis", "setTimeout setImmediate");
clearTimeout(+setTimeout(log, 1, "fired"));
clearImmediate(setImmediate(log, "fired"));
wrap("globalThis", "clearTimeout");
(clearTimeout(earlier[0]), clearTimeout(+earlier[1]), clearTimeout(+setTimeout(log, 1, "fired")));
log("cleared", earlier[0]._destroyed);

process.on("x", log);
wrap("process", "removeListener");
log("heard", process.removeListener("x", log).emit("x"));

wrap("require('diagnostics_channel')", "channel subscribe");
channels.subscribe("a", log);
channels.channel("a").publish("published");

wrap("require('fs')", "createReadStream statSync");
log("classes", fs.statSync(".") instanceof fs.Stats, fs.createReadStream("run.cjs").destroy() instanceof fs.ReadStream);

const swap = run("x => { const fs = require('fs'), old = fs.mark; fs.mark = x; return () => void (fs.mark = old) }");
for (const own of ["first", "second"]) {
  fs.mark = own;
  const restore = swap("for a while");
  log(fs.mark, restore(), fs.mark);
  swap("for good");
}
run("Reflect.mark = process.versions.mark = 1");
Reflect.mark = 2;
log("added", run("Reflect.mark"), process.versions.mark);

Array.prototype.mark = 1;
run("delete Array.prototype.mark");
run("Array.prototype.mark = 2");
Array.prototype.mark = 3;
log("added again", run("[].mark"), delete Array.prototype.mark);

const url = require("node:url");
process.noDeprecation = true;
wrap("require('url')", "parse");
log("parsed", url.parse("/a") instanceof url.Url);

const querystring = require("node:querystring");
run(`const [o, { prototype }] = [require("querystring"), require("url").Url];
prototype.text = prototype.format;
o.original = o.stringify;
o.stringify = function (x) {
  return this.original(x) + "!";
};`);
log("original beside it", url.parse("/a").text(), querystring.stringify({ a: 1 }), typeof querystring.original);

for (let n = 0; n < 40; n++) globalThis.busy = n;
const putBack = run(`const d = Object.getOwnPropertyDescriptor(globalThis, "busy");
  Object.defineProperty(globalThis, "busy", { get: () => "getter" });
  () => void Object.defineProperty(globalThis, "busy", d)`);
globalThis.busy = "ignored";
log(globalThis.busy, putBack(), globalThis.busy);

run("Object.defineProperty(globalThis, 'guarded', { get: () => 1, set: x => console.log('setter', x) })");
globalThis.guarded = 2;
Object.defineProperty(fs, "guarded", { get: () => 1, configurable: true });
run("require('fs').guarded = 2");
log("getters", globalThis.guarded, fs.guarded);

log(Error.isError(log), run("Error.isError = () => 'polyfill'; 0"), Error.isError(log));

run("require('events').captureRejections = true");
log("captures", require("node:events").captureRejections);
const { Utf8Stream } = fs;
run("require('fs').Utf8Stream; 0");
log("only read", fs.Utf8Stream === Utf8Stream);

Object.defineProperty(require("node:readline"), "Interface", { get: () => null.fails });
run("try { require('readline').Interface.mark = 1 } catch {} process.env.LATER = 'told'");
log(process.env.LATER);

(async () => {
  const handles = [await fs.promises.open("variables")];
  wrap("require('fs').promises", "open");
  handles.push(await fs.promises.open("variables"));
  log(await fs.promises.readFile(handles[1], "utf8"));
  wrap("require('fs').promises", "readFile");
  log(await fs.promises.readFile(handles[0], "utf8"));
  for (const handle of handles) await handle.close();
  setTimeout(log, 2, "end");
})();
