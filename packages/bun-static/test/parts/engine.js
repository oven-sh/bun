// What static code and the engine have to agree on.

import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { writeFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import vm from "node:vm";
import threads from "node:worker_threads";

// It warns when it is loaded.
if (process.argv[9]) console.log(require("node:_tls_common"));

const namesOnStack = () => new Error().stack.match(/(?<=at )(new )?\w+(?= \()/g).join();
console.log(new Error().stack.includes(import.meta.file), process.argv[1] === import.meta.path);
const show = () => void console.log(namesOnStack());
for (const name of "forEach some every find findIndex findLast findLastIndex map filter reduce".split(" "))
  [1][name](show, 0);
new Promise(show);

const shadowing = Object.assign([1], { find: 2 });
for (const key in shadowing) console.log(key, delete shadowing.find);
const inherit = (sum, x, _, list) => (Object.setPrototypeOf(list, [0, 10]), sum + x);
console.log([1, , 2].reduce(inherit, 0));
const { buffer } = new Uint8Array(4);
console.log([(buffer.transfer(), new TextDecoder().decode(buffer))]);
console.log(isDeepStrictEqual({}, Object.defineProperty({}, "constructor", { value: Map })));

const watched = Object.defineProperty({}, "names", { get: namesOnStack });
console.log(
  vm.runInNewContext("(function inner(o) { const { names } = o; return names; })")(watched).includes("inner"),
);
console.log(Bun.main === import.meta.path);

const [storage, steps] = [new AsyncLocalStorage(), channel("steps")];
steps.bindStore(storage);
function scopes() {
  const seen = [steps.runStores("run", () => storage.getStore()), storage.getStore()];
  const scope = steps.withStoreScope("scope");
  seen.push(storage.getStore(), scope[Symbol.dispose](), storage.getStore());
  console.log(seen.join());
}
(scopes(), storage.run("outer", scopes));

for (let n = 0; n < 9; n++) {
  process.env.STEP = n;
  if (n === 5) threads.SHARE_ENV.toString();
  console.log(+process.env.STEP);
}

const path = tmpdir() + "/bun-static-served-" + process.pid;
writeFileSync(path, "0123456789");
const answer = async request => new Response(request.body ? (await request.formData()).get("a") : Bun.file(path));
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: answer });
for (const range of ["", "2-4", "7-", "-2", "-20", "8-99", "10-", "4-2", "1-2,4-5"]) {
  const response = await fetch(server.url, { headers: { range: "bytes=" + range } });
  const facts = ["content-length", "content-range"].map(name => response.headers.get(name));
  console.log(response.status, ...facts, await response.text());
}
const socket = net.connect(server.port, "127.0.0.1");
socket.write("POST / HTTP/1.0\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 6\r\n\r\na=form");
console.log((await Array.fromAsync(socket)).join("").slice(-4));
(server.stop(true), rmSync(path));
