// Results that the engine gives away, promises of the engine, and values that may be the engine's in a loop.

import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { createCipheriv } from "node:crypto";

const log = (name, ...values) => console.log(name, JSON.stringify(values));
const slowly = text =>
  new Response(
    new ReadableStream({
      pull: controller =>
        Bun.sleep(1).then(() => (controller.enqueue(new TextEncoder().encode(text)), controller.close())),
    }),
  );
async function bodies(respond) {
  const deep = "[".repeat(40) + "]".repeat(40);
  for (const text of [
    "1",
    '"é古"',
    "null",
    "[]",
    "{}",
    deep,
    '{"b":[1.5,{"":"x"}],"__proto__":{"1":2,"a":3},"then":1}',
    "{",
  ])
    log(
      "json",
      await respond(text)
        .json()
        .catch(error => error.message),
    );
  const promise = respond('{"zero":-0,"list":[3,1,2]}').json();
  (await promise).list.sort().push(4);
  const same = await promise.then(x => x);
  log("same", same === (await promise), { ...same }, 1 / same.zero < 0, await Response.json(same).text());
  console.log(same, promise instanceof Promise);
  for (const text of ["", "abcdefgh"]) {
    const [bytes, buffer] = [await respond(text).bytes(), await respond(text).arrayBuffer()];
    if (text) new DataView(buffer).setUint16(1, 0x4142);
    log("bytes", bytes.constructor.name, [...bytes], buffer.byteLength, await new Blob([buffer, bytes]).text());
  }
}
async function order() {
  const seen = [];
  const promises = [new Response("1").json(), new Response("2").text(), Promise.resolve(3), new Blob(["4"]).text()];
  const all = promises.map(async promise => seen.push(await promise, await promise));
  for (let i = 0; i < 3; i++) (await 0, seen.push("tick"));
  log("order", await Promise.all(all), seen);
}
function rows() {
  const db = new Database();
  db.run("create table t (a, b); insert into t values (1, 'x'), (2.5, x'0102'), (null, 9007199254740993)");
  log("rows", db.query("select * from t").all(), db.query("select * from t where a > ?").values(1));
  log("row", db.query("select 1, a from t").get(), db.query("select a, a from t where a = ?").get(7));
  log("big", String(db.prepare("select b from t where a is null").safeIntegers(true).get().b));
}
function formats() {
  const [tree, aliased] = ["a: [1]\nb: [1]", "a: &x [1]\nb: *x"].map(text => Bun.YAML.parse(text));
  log(
    "formats",
    tree,
    tree.a === tree.b,
    aliased,
    aliased.a === aliased.b,
    Bun.YAML.parse("null"),
    Bun.TOML.parse("[a]\nb = 1"),
  );
  log("packed", Bun.gunzipSync(Bun.gzipSync("ab")), Bun.zstdDecompressSync(Bun.zstdCompressSync("ab")));
}
function loops() {
  const cipher = createCipheriv("aes-128-cbc", Buffer.alloc(16), Buffer.alloc(16));
  log("buffers", cipher.update("a".repeat(20)), cipher.final("hex"), execFileSync("echo", ["a"]));
  const bytes = Bun.allocUnsafe(100).fill(7);
  let sum = 0;
  for (const byte of bytes) ((sum += byte), bytes.fill(sum, 99));
  log(
    "elements",
    sum,
    bytes.length,
    [-1, -0, 0.5, 99, 100, 2 ** 32, NaN, "1", "length"].map(key => bytes[key]),
  );
  const values = [1, -2.5, "3", 4n, null, undefined, true, bytes.subarray(0, 1)].map(x => Bun.peek(x));
  const operators = [
    (a, b) => a + b,
    (a, b) => a * b,
    (a, b) => a >>> b,
    (a, b) => a < b,
    a => -a,
    a => +a,
    a => ++a,
    a => ~a,
  ];
  for (const f of operators)
    for (const a of values)
      log(
        "operator",
        values.map(b => {
          try {
            return typeof f(a, b) + f(a, b);
          } catch (error) {
            return error.name;
          }
        }),
      );
}
if (process.argv[3] === "wild") {
  for (const respond of [text => new Response(text), text => new Blob([text]), slowly]) await bodies(respond);
  (await order(), rows(), formats(), loops());
}
