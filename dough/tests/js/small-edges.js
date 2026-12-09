const crypto = require("crypto"), fs = require("fs"), os = require("os"), vm = require("vm"), { AsyncLocalStorage } = require("async_hooks");
const tried = f => { try { return f(); } catch (e) { return e.name + " " + e.code + " " + e.message; } };

const untagged = { [Symbol.toStringTag]: "" };
for (let i = 0; i < 3; i++) console.log(String(untagged), Number(untagged), Object.prototype.toString.call(untagged));

for (const how of ["stopPropagation", "stopImmediatePropagation"]) {
  const target = new EventTarget(), heard = [];
  target.addEventListener("x", () => heard.push("bubble"));
  target.addEventListener("x", e => (heard.push("capture"), e[how]()), true);
  target.dispatchEvent(new Event("x"));
  const stopped = new Event("x");
  stopped[how]();
  target.dispatchEvent(stopped);
  console.log(how, heard.join());
}
for (const result of [false, true, 0, undefined]) {
  const { signal } = new AbortController(), other = new EventTarget();
  signal.onabort = () => result;
  other.addEventListener("x", () => result);
  console.log(result, signal.dispatchEvent(new Event("abort", { cancelable: true })), signal.dispatchEvent(new Event("abort")), other.dispatchEvent(new Event("x", { cancelable: true })));
}

const buffer = Buffer.alloc(4);
console.log(tried(() => buffer.write("a", "utf8", "utf8")), tried(() => buffer.write("a", "utf8", 1, "utf8")), buffer.write("61", 1, "hex", "utf8"));
console.log(buffer.lastIndexOf("", -0), tried(() => buffer.fill(1n)), tried(() => Buffer.alloc(1, 1n)));
console.log(tried(() => require("querystring").stringify({ "a\ud800": [] })));
console.log(Bun.inspect.table(["a\ud800b", "abc"]));

for (const given of [[], [undefined], [true]]) console.log(crypto.createCipheriv("aes-128-ecb", Buffer.alloc(16), null).setAutoPadding(...given).final().length);
const gcm = crypto.createCipheriv("aes-128-gcm", Buffer.alloc(16), Buffer.alloc(12));
gcm.update("");
gcm.setAAD(Buffer.from("a"));
console.log(gcm.update("b", "utf8", "hex"), gcm.final("hex"), gcm.getAuthTag().toString("hex"));
for (const p of [11, 15, 23, 29, 37, 59]) console.log(p, [2, 3, 5, 59].map(g => tried(() => crypto.createDiffieHellman(Buffer.of(p), g).verifyError)).join());
const group = crypto.createDiffieHellman(Buffer.from("ffffffffffffffc5", "hex"), 2);
for (const secret of ["", "01", "ffffffffffffffc4", "7fffffffffffffe2"]) console.log(tried(() => group.setPrivateKey(secret, "hex").computeSecret(Buffer.of(2), null, "hex")));
console.log(tried(() => crypto.timingSafeEqual("a", buffer)), tried(() => crypto.hkdfSync("sha1", "k", 1, "", 1)));

for (const above of [null, {}, null, () => {}]) {
  const name = ["__pro", "to__"].join("");
  process.env[name] = above;
  console.log(typeof process.env[name], Object.getPrototypeOf(process.env) === Object.prototype);
}
console.log(tried(() => process.kill(2 ** 22 + 5, 999)), new Blob([null]).size, tried(() => new Headers().set("accept", "€")));

for (const text of ["-5", "-2020-01-01", "-000005/1/1", "0001-01-01 00:00", "Jan 1 0050", "013", "1/2/0100", "Jan 1 -2020"]) console.log(text, Date.parse(text + " UTC"));
console.log(tried(() => Iterator.zip({})), tried(() => Iterator.zipKeyed(1)), tried(() => Iterator.zip([], { mode: 1 })), tried(() => JSON.rawJSON("1,2")));
Promise.all().catch(e => console.log(e.message));
console.log(tried(() => require("child_process").execSync("true", { uid: -1 })), tried(() => new vm.Script("", { lineOffset: 2 ** 31 })));
console.log(tried(() => vm.compileFunction("//# sourceURL=named.js\nreturn new Error().stack.split('\\n')[1]")()));

console.log(Bun.pathToFileURL("//a//b/.").href, tried(() => new Bun.Cookie("")));

const context = vm.createContext({});
vm.runInContext("var k = 3; Object.defineProperty(this, 'k', { value: 8 })", context);
delete context.k;
console.log(vm.runInContext("k", context));

const place = fs.mkdtempSync(os.tmpdir() + "/edges");
fs.writeFileSync(place + "/a", "é€", "buffer");
console.log(fs.readFileSync(place + "/a", "hex"), tried(() => fs.renameSync("", "a")));
fs.mkdirSync(place + "/d");
fs.symlinkSync("loop", place + "/d/loop");

(async () => {
  await fs.promises.readdir(place + "//d/..", { recursive: true }).catch(e => console.log(e.code, e.path.slice(place.length)));
  fs.rmSync(place, { recursive: true });

  const passed = new vm.SourceTextModule("export { a as default } from 'x'", { identifier: "passed" }), x = new vm.SourceTextModule("export const a = 1");
  await new vm.SourceTextModule("import { a } from 'passed'").link(name => ({ passed, x })[name]).catch(e => console.log(e.message));

  const sources = {
    failed: () => ({ start: c => c.error("E") }),
    fails: () => ({ pull: c => c.error("E") }),
    direct: () => ({ type: "direct", pull() { throw "D"; } }),
    unreadable: () => ({ type: "direct", pull: c => (c.write("x"), c.close()) }),
  };
  for (const name in sources) {
    for (const how of ["text", "bytes", "json"]) {
      const stream = new ReadableStream(sources[name]());
      console.log(name, how, await stream[how]().then(String, e => e.name ?? e), stream.locked);
    }
  }

  const ways = {
    readdir: f => fs.readdir("/", f),
    random: f => crypto.randomBytes(8, f),
    derived: f => crypto.pbkdf2("a", "b", 1, 8, "sha1", f),
    read: f => fs.createReadStream(__filename).once("data", f),
    fetched: f => { const server = Bun.serve({ port: 0, fetch: () => new Response("a") }); fetch(server.url).then(() => (f(), server.stop(true))); },
    worker: f => (new Worker("data:text/javascript,postMessage(1)").onmessage = f),
  };
  for (const name in ways) {
    const order = [];
    await new Promise(done => ways[name](() => {
      setTimeout(() => done(order.push("timeout")), 0);
      setImmediate(() => order.push("immediate"));
      Bun.sleepSync(2);
    }));
    console.log(name, order.join());
  }

  const storage = new AsyncLocalStorage(), waits = setInterval(() => {}, 1000);
  storage.run("outer", () => (AbortSignal.timeout(1).onabort = () => (console.log(storage.getStore()), clearInterval(waits))));
})();

{
  const { HTTPParser } = process.binding("http_parser");
  for (const text of ["Content-Length: 18446744073709551615\r\n\r\n", "Content-Length: 18446744073709551616\r\n", "Transfer-Encoding: chunked,", "Transfer-Encoding: chunked\r\n\r\nffffffffffffffff\r\n", "Transfer-Encoding: chunked\r\n\r\nffffffffffffffff0", "a: b\r\n".repeat(31) + "c:", "a: b\r\nc: d\r\n".repeat(20) + "e:"]) {
    const parser = new HTTPParser(), seen = [];
    parser.initialize(HTTPParser.REQUEST, {});
    parser.maxHeaderPairs = 80;
    parser[HTTPParser.kOnHeaders] = fields => void seen.push(fields.length);
    const result = parser.execute(Buffer.from("POST / HTTP/1.1\r\n" + text));
    console.log(result.code ?? result, result.reason, result.bytesParsed, seen);
    parser.close();
  }
  const natives = process.binding("natives");
  console.log(Object.keys(natives).length, Object.getPrototypeOf(natives), natives.ws, natives.fs, [1.5, -0, 0, 2 ** 31].map(process.binding("uv").errname));
  const sites = f => {
    const before = Error.prepareStackTrace;
    Error.prepareStackTrace = (e, all) => all;
    const all = f();
    Error.prepareStackTrace = before;
    return all.slice(0, 2).map(site => [site.getFunction()?.name, site.getFunctionName(), site.isToplevel(), String(site).replace(/[\d:]+|\/.*\//g, "")].join());
  };
  const sloppy = text => sites((0, eval)(`(function outer() { ${text} })`));
  console.log(sloppy("return { get p() { return new Error().stack } }.p"), sloppy("class A { v = new Error().stack } return new A().v"), sloppy("return eval('new Error().stack')"));
  console.log(sloppy("function f() { return new Error().stack } f.displayName = 'shown'; return f()"));
}

{
  const { spawnSync } = require("node:child_process"), { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
  const folder = mkdtempSync(require("node:os").tmpdir() + "/ends-");
  const before = `const post = () => { const m = new MessageChannel(); m.port1.onmessage = () => (m.port1.close(), console.log("message")); m.port2.postMessage(0); };\n`;
  for (const text of [
    "post(); throw 1",
    "post(); Promise.reject(1)",
    "process.on('uncaughtException', () => console.log('caught')); post(); throw 1",
    "process.on('exit', () => { throw Object.assign(new Error('a'), { more: 1 }) })",
    "process.on('exit', () => { throw 2 }); process.on('exit', () => console.log('next')); Promise.reject(1)",
    "process.on('exit', () => { throw 2 }); process.on('exit', () => console.log('next')); throw 1",
    "process.on('uncaughtException', () => { throw [1] }); throw 1",
    "process.setUncaughtExceptionCaptureCallback(() => { throw 'a' }); throw 1",
    "setTimeout(() => { throw Object.assign(new Error('a'), { message: 5 }) })",
    "console.log(Object.defineProperty(new Error('a'), 'message', { get() { throw 1 } }))",
  ]) {
    for (const file of ["a.cjs", "a.mjs"]) {
      writeFileSync(folder + "/" + file, before + text);
      const { status, stdout, stderr } = spawnSync(process.execPath, [file], { cwd: folder });
      console.log(status, JSON.stringify(`${stdout}|${stderr}`.replaceAll(folder, "").replace(/^\d \| .*\n|\+\w+ .*/gm, "").replace(/ +/g, " ")));
    }
  }
  rmSync(folder, { recursive: true });
  for (const options of [{ cmd: ["true"], stdout: 999 }, { cmd: ["true"], argv0: "z", stdout: 999 }, { cmd: ["a\0"] }]) {
    try {
      Bun.spawnSync(options);
    } catch (e) {
      console.log(e.message, e.path);
    }
  }
  const { subtle } = crypto, told = promise => promise.then(key => JSON.stringify(key.algorithm), e => e.message).then(console.log);
  told(subtle.importKey("raw", new Uint8Array(1), { name: "HMAC", hash: "SHA-1" }, true, ["sign"]));
  told(subtle.importKey("raw", new Uint8Array(1), { name: "HMAC", hash: "SHA-1", length: 0 }, true, ["encrypt"]));
  told(subtle.importKey("raw", new Uint8Array(1), "HKDF", true, ["sign"]));
  told(subtle.importKey("jwk", { kty: "oct", k: "AA", alg: "HS256" }, { name: "HMAC", hash: "SHA3-256" }, true, ["sign"]));
  told(subtle.generateKey({ name: "RSA-PSS" }, true, []));
  told(subtle.generateKey({ name: "RSA-PSS", hash: "none", modulusLength: 1 }, true, []));
}
