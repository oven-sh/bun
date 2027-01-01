// A new thread for each synchronous job, started from a top-level await.
import fs from "node:fs";
import zlib from "node:zlib";
import crypto from "node:crypto";
import cp from "node:child_process";
import vm from "node:vm";
import { Database } from "bun:sqlite";
import { DatabaseSync } from "node:sqlite";
import { rounds } from "./lib/shared.ts";

const big = "x".repeat(20000),
  buf = Buffer.from(big),
  file = "small.json";
const tl = new ThreadLocal();
const wasm = new WebAssembly.Module(
  new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 5, 1, 1, 109, 2, 0]),
);
const jobs = {
  nop() {
    return [1].map(x => ({ x }));
  },
  gzip() {
    zlib.gunzipSync(zlib.gzipSync(buf));
  },
  hash() {
    crypto.createHash("sha1").update(buf).digest();
    new Bun.CryptoHasher("sha1").update("a").digest();
    crypto.createCipheriv("aes-128-ctr", buf.subarray(0, 16), buf.subarray(0, 16)).update(buf);
  },
  prepare(i) {
    (tl.value ??= new Database(":memory:")).prepare("select ? as a, " + i).get(big);
  },
  nprepare(i) {
    (tl.value ??= new DatabaseSync(":memory:")).prepare("select ? as a, " + i).get(big);
  },
  dbopen() {
    using d = new Database(":memory:");
    d.query("select 1").get();
  },
  blob() {
    new Blob([buf, "a"]).size;
  },
  response() {
    new Response(buf, { headers: { a: "1" } }).status;
    new Request("http://a/", { method: "POST", body: buf });
  },
  transpile(i) {
    new Bun.Transpiler({ loader: "ts" }).transformSync("let a: number = " + i);
  },
  rewriter() {
    new HTMLRewriter()
      .on("p", {
        element(e) {
          e.setAttribute("a", "1");
        },
      })
      .transform("<p>" + big);
  },
  url(i) {
    new URL("http://a/" + big + i).searchParams.get("a");
    new Headers({ a: big + i });
    new FormData().set("a", big + i);
    new TextDecoder().decode(buf);
  },
  abort() {
    const c = new AbortController();
    c.signal.addEventListener("abort", () => {});
    c.abort();
    new EventTarget().dispatchEvent(new Event("a"));
  },
  spawn() {
    cp.execFileSync("/bin/cat", { input: buf });
  },
  fs() {
    fs.readFileSync(file);
    fs.statSync(file);
    fs.readdirSync("lib", { withFileTypes: true });
    Bun.file(file).size;
    [...new Bun.Glob("*.ts").scanSync("lib")];
  },
  writer() {
    const w = Bun.file("/dev/null").writer();
    w.write(buf);
    w.end();
  },
  timer() {
    clearTimeout(setTimeout(() => {}, 1000));
  },
  vm(i) {
    vm.runInNewContext("a+" + i, { a: 1 });
  },
  fn(i) {
    new Function("return " + i)();
    new RegExp("a" + i + "+").test("aa");
  },
  wasm() {
    new Uint8Array(new WebAssembly.Instance(wasm).exports.m.buffer).fill(1);
  },
  intl(i) {
    new Intl.NumberFormat("de").format(i);
  },
  clone() {
    structuredClone({ buf, big });
  },
  keys(i) {
    const o = {};
    o["k" + i] = 1;
    Symbol.for("s" + i);
    JSON.parse(`{"j${i}":1}`);
  },
  err() {
    try {
      fs.readFileSync("/nope");
    } catch (e) {
      e.stack;
    }
  },
};
for await (const r of rounds()) {
  for (const job of Object.values(jobs)) await new Thread(job, r).asyncJoin();
  for (let i = 0; i < 200; i++) await new Thread(jobs.nop).asyncJoin();
}
