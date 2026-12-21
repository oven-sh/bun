// What a call of the host answers may be an object of any class, unless the table of built-ins says more: then every class of Bun is in the executable, S3 and TLS among them.
// And where an object may have a method under Symbol.for("nodejs.util.inspect.custom"), util.inspect() is in it, which console.log() calls such a method with.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { canTrim } from "../bundler/compile-trim-features";
import { removedAtTheEnd, run } from "./harness/run";
import { alwaysSkipped, test as supported } from "./supported";

const test = canTrim ? supported : alwaysSkipped(supported.skip);

const env = { ...bunEnv, NO_COLOR: "1" };
const anyClass = "Bun.s3, Bun.S3Client and s3: URLs (s3)";
const printer = "node:util, util.inspect and events.getEventListeners";
const buffers = "Buffer";

test.concurrent.each([
  ["structuredClone()", `console.log(typeof structuredClone(process.argv));`, [anyClass, printer]],
  ["node:os", `import { cpus, hostname } from "node:os";\nconsole.log(cpus().length, hostname());`, [anyClass]],
  ["util.inspect()", `import { inspect } from "node:util";\nconsole.log(inspect({ a: 1 }));`, [anyClass]],
  [
    "util.parseArgs()",
    `import { parseArgs } from "node:util";\nconsole.log(typeof parseArgs({ args: [] }));`,
    [anyClass],
  ],
  ["node:fs", `import { readFileSync } from "node:fs";\nconsole.log(readFileSync("x", "utf8"));`, [anyClass, printer]],
  ["process.stdout", `process.stdout.write("x\\n");`, [anyClass, buffers]],
  ["process.stdin", `console.log(process.stdin.isTTY);`, [anyClass, buffers]],
  [`import("bun")`, `const { version } = await import("bun");\nconsole.log(typeof version);`, [anyClass, printer]],
  [
    `import("node:fs")`,
    `const { readFileSync } = await import("node:fs");\nconsole.log(readFileSync("x", "utf8"));`,
    [anyClass, printer],
  ],
  [
    `import("node:fs") that is held`,
    `const load = async () => await import("node:fs");\nlet fs;\nconsole.log((fs ??= await load()).readFileSync("x", "utf8"));`,
    [anyClass, printer],
  ],
  [
    `a promise of import("node:fs") that is kept`,
    `let files;\nconst load = () => (files ??= import("node:fs"));\nconsole.log((await load()).readFileSync("x", "utf8"));`,
    [anyClass, printer],
  ],
  [
    `import("node:fs").then()`,
    `import("node:fs").then(fs => console.log(fs.readFileSync("x", "utf8")));`,
    [anyClass, printer],
  ],
  [
    "Promise.all()",
    `const [fs, path] = await Promise.all([import("node:fs"), import("node:path")]);\nconsole.log(fs.readFileSync(path.join("x", "y"), "utf8"));`,
    [anyClass, printer],
  ],
  [
    "the namespace of node:fs",
    `import * as fs from "node:fs";\nclass Reader { constructor(files) { this.files = files; } }\nconsole.log(new Reader(process.argv[2] ? null : fs).files.readFileSync("x", "utf8"));`,
    [anyClass, printer],
  ],
  [
    `import("bun") that is held`,
    `const bun = await import("bun");\nconsole.log(typeof bun.version);`,
    [anyClass, printer],
  ],
])("%s keeps nothing that it does not need", async (_, program, unused) => {
  using dir = tempDir("aot-what-the-host-answers", { "program.mjs": program });
  const { stderr } = await run(
    [bunExe(), "check", "--aot", "--no-pretty", "--explain=trim", "program.mjs"],
    String(dir),
    env,
  );
  const lines = stderr.split("\n");
  expect(unused.filter(feature => !lines.includes(`aot: trim: removed ${feature}: unused`))).toEqual([]);
});

// Each is a program of its own: what one of them keeps would hide what another lacks.
const programs = {
  "clones": `
import { inspect } from "node:util";
class Own extends Map {}
const given = [new Date(0), /x/g, new Own([[1, new Set([2])]]), new RangeError("r"), new Uint16Array([1]), new DataView(new ArrayBuffer(2)), Object(1n), { a: [undefined, null] }];
for (const value of given) console.log(Object.getPrototypeOf(structuredClone(value)).constructor.name, inspect(structuredClone(value)).split("\\n")[0]);
try { structuredClone(() => {}); } catch (error) { console.log(error.name, error instanceof DOMException); }
`,
  "clones of objects of Bun": `
const bytes = structuredClone(Buffer.from("abc"));
console.log(bytes instanceof Buffer, bytes, await structuredClone(new Blob(["x"])).text(), structuredClone(new File(["y"], "n")).name);
`,
  "node:os": `
import * as os from "node:os";
const { uid, ...user } = os.userInfo();
console.log(typeof uid, Object.keys(user).sort(), Object.keys(os.cpus()[0]).sort(), os.cpus().length === os.cpus().length);
console.log(Object.values(os.networkInterfaces()).flat().map(it => Object.keys(it).sort().join()), typeof os.hostname());
`,
  // It prints one text and names no Buffer, so that the printer of console.log() brings no Buffer for it.
  "os.userInfo() with an encoding": `
import { userInfo } from "node:os";
const { uid, gid, ...texts } = userInfo({ encoding: "buffer" });
const seen = Object.entries(texts).map(([name, text]) => (text === null ? name : [name, text.constructor.name, text.toString("hex"), text.toJSON().data.length === text.length].join(" ")));
console.log([typeof uid, typeof gid, ...seen.sort(), userInfo({ encoding: "hex" }).username === texts.username.toString("hex")].join(", "));
`,
  "MIME types": `
import { MIMEType, MIMEParams } from "node:util";
const type = new MIMEType("text/html; charset=utf-8; a=b");
type.params.set("c", "d");
console.log(String(type), [...type.params], type.params.get("c"), type.params instanceof MIMEParams, JSON.stringify(type), type);
`,
  "parseArgs()": `
import { parseArgs } from "node:util";
console.log(parseArgs({ args: ["-v", "--n", "1", "x"], options: { v: { type: "boolean", short: "v" }, n: { type: "string" }, d: { type: "string", default: "e" } }, allowPositionals: true, tokens: true }));
`,
  "node:fs": `
import { readFileSync, statSync } from "node:fs";
const stats = statSync("program.txt");
console.log(readFileSync("program.txt", "utf8"), stats.mtime instanceof Date, stats.isFile(), Object.keys(stats).length);
console.log(statSync("program.txt", { bigint: true }).size, readFileSync("program.txt"));
`,
  "a method that console.log() calls": `
const named = { [Symbol.for(process.argv[2] ?? "nodejs.util.inspect.custom")](depth, options, inspect) { return "printed " + inspect([1]); } };
process.stdout.write("a ");
console.log(named, [named]);
`,
  "a method whose name evaluated code gives": `
const symbol = new Function("return Symbol.for('nodejs.util.inspect.custom')")();
console.log({ [symbol](depth, options, inspect) { return "printed " + inspect([1]); } });
`,
  "a method that evaluated code lays": `
(0, eval)("console.log({ [Symbol.for('nodejs.util.inspect.custom')](depth, options, inspect) { return 'printed ' + inspect([1]); } })");
`,
  "a class that evaluated code makes": `
const kinds = (0, eval)("[class Own extends Error { get [Symbol.for('nodejs.util.inspect.custom')]() { return () => 'printed'; } }]");
console.error(new kinds[0]("m"));
console.log(structuredClone(new kinds[0]("m")).message, [new kinds[0]()]);
`,
  "a method under a name of the program": `
const object = { one() { return 1; }, [Symbol.for("nodejs.util.inspect.custom")]() { return "printed"; } };
console.log(object[process.argv[2] ?? "one"](), object);
`,
  "a stream that is handed on": `
const show = stream => typeof stream.on + typeof stream[process.argv[2] ?? "write"] + Object.keys(stream).length;
console.log(show(process.stdout) === show(process.stdout), process.stdin.fd);
process.stdout.on("drain", () => {});
`,
  "a stream that is printed": `
const { stdout } = process;
console.log(stdout.fd, String(stdout), Object.prototype.toString.call(process.stdin));
console.log(require("node:util").inspect(stdout).split("\\n")[0], require("node:util").inspect(process.stdin).split("\\n")[0]);
`,
  "import() of a library module": `
import * as path from "node:path";
const order = [];
Promise.resolve().then(() => order.push("job")).then(() => order.push("job")).then(() => order.push("job"));
const { readFileSync, default: files, nothing } = await import("node:fs");
order.push("import");
const again = await import("node:fs");
console.log(order, readFileSync === files.readFileSync, nothing, again.default === files, again === await import("node:fs"));
const lazy = { path: null, get() { return (this.path ??= path); } };
const held = lazy.get();
console.log(held.join("a", "b"), held.default.join("a", "b"), held.then, held.__esModule, held.nothing, held.sep, held === path, path === await import("node:path"));
console.log(held[process.argv[2] ?? "basename"]("/a/b"), Object.keys(held).length === Object.keys(path).length, "join" in held, Object.prototype.toString.call(held));
try { held.join = 1; } catch (error) { console.log(error.constructor.name); }
try { await import(process.argv[2] ?? "node:nothing"); } catch (error) { console.log(error.code); }
const events = await import("node:events");
console.log(events.default === events.EventEmitter, new events.default() instanceof events.EventEmitter, events.once === events.default.once, { ...held }.sep);
files.existsSync = () => "patched";
console.log(again.existsSync("/"), files.existsSync("/"), (await import("node:fs")).default.existsSync("/"));
`,
  "promises of import()": `
const order = [];
let kept;
const load = () => (kept ??= import("node:fs"));
Promise.resolve().then(() => order.push("job")).then(() => order.push("job"));
load().then(fs => order.push(typeof fs.readFileSync));
const [fs, path, again] = await Promise.all([load(), import("node:path"), load()]);
console.log(order, fs === again, load() === kept, path.join("a", "b"), fs[process.argv[2] ?? "existsSync"]("/"), fs.nothing, kept instanceof Promise, kept);
console.log(await import("node:fs").then(({ default: files, existsSync }) => files.existsSync === existsSync));
console.log((await Promise.allSettled([import("node:os"), import(process.argv[2] ?? "node:nothing")])).map(it => it.status + typeof (it.value ?? it.reason)));
console.log(typeof (await Promise.race([import("node:url")])).pathToFileURL, await import("node:events").catch(() => 1).finally(() => {}).then(it => typeof it.once));
const held = { load: import("node:util") };
held.load.extra = 1;
console.log(Object.keys(held.load), (await held.load).format("%s", 1), Object.keys(await held.load).length > 20);
`,
  "objects of the host out of async functions": `
const find = async () => Bun;
const bun = await find();
console.log(typeof bun.version, bun === Bun, typeof (await find()).file);
Bun.then = function (resolve) { resolve(this === Bun ? "thenable" : "other"); };
console.log(await find());
delete Bun.then;
console.log(await find() === Bun);
`,
  "a key that nobody knows on an object of the host": `
const find = async () => Bun;
Bun[process.argv[2] ?? "then"] = resolve => resolve("thenable");
console.log(await find());
`,
  "import() of bun": `
const order = [];
Promise.resolve().then(() => order.push("job"));
const { inspect, default: whole } = await import("bun");
order.push("import");
const bun = await (import("bun"));
const key = process.argv[2] ?? "inspect";
console.log(order, inspect(1), whole === Bun, bun.inspect === inspect, bun[key] === inspect, typeof bun.nothing, "file" in bun);
console.log(await import("bun").then(it => it.version === Bun.version));
`,
};

test.concurrent.each(Object.entries(programs))("%s: trimmed as with Bun", async (_, program) => {
  using dir = tempDir("aot-what-the-host-answers-run", { "program.mjs": program, "program.txt": "text" });
  const directory = String(dir);
  await using _executable = removedAtTheEnd(join(directory, "program"));
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "--trim", "program.mjs", "--outfile", "program"],
    directory,
    env,
  );
  expect(built.stderr).not.toContain("error:");
  const [trimmed, expected] = await Promise.all([
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
    run([bunExe(), "program.mjs"], directory, env),
  ]);
  expect(expected.exitCode).toBe(0);
  expect(trimmed).toEqual(expected);
});
