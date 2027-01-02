// Random records that change between the times that the engine reads them. Takes a seed and a count.
const { ServerResponse } = require("node:http");
let seed = +process.argv[2];
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[random(list.length)];
const count = +process.argv[3];

const KEYS = [
  "a",
  "b",
  "A",
  "x-y",
  "é",
  "あ",
  "",
  "0",
  "7",
  "1a",
  "status",
  "statusText",
  "headers",
  "type",
  "toString",
  "constructor",
  "stack",
  "length",
  "content-type",
];
const symbol = Symbol("s");
const key = () => (random(4) ? pick(KEYS) : "k" + random(40));
function value() {
  switch (random(14)) {
    case 0:
      return pick([undefined, null, true, false]);
    case 1:
      return pick([0.5, -0, NaN, 2 ** 40]);
    case 2:
      return 200 + random(5);
    case 3:
      return "ab".repeat(random(3000)) + random(9);
    case 4:
      return random(4) ? "é" + random(9) : "あ";
    case 5:
      return random(3) ? { a: "inner" } : random(2) ? ["one", "two"] : BigInt(random(9));
    default:
      return random(2) ? "v" + random(100) : "constant";
  }
}
class Options {
  a = "field";
  get type() {
    return "inherited";
  }
}
function make() {
  switch (random(9)) {
    case 0:
      return {};
    case 1:
      return { a: value(), b: value() };
    case 2:
      return { "content-type": "text/plain", "x-y": random(9) };
    case 3:
      return { [key()]: value(), [key()]: value() };
    case 4:
      return { status: 200 + random(4), headers: { a: value() } };
    case 5:
      return JSON.parse('{"b":"1","' + key() + '":2}');
    case 6:
      return new Options();
    case 7:
      return {
        b: "1",
        get c() {
          return "read " + random(1000);
        },
      };
    default:
      return { ...{ b: "2", type: "a/b" }, statusText: "Fine" };
  }
}
function change(o) {
  switch (random(16)) {
    case 0:
      return delete o.b;
    case 1:
      return delete o.a;
    case 2:
      return (o.a = value());
    case 3:
      return random(4) || (o[symbol] = "1");
    case 4:
      return random(4) || Object.freeze(o);
    case 6:
      return random(4) || Array.from({ length: 40 }, (_, n) => (o["k" + n] = "many"));
    case 7:
      return (o.headers = make());
    case 8:
    case 9:
      return (o[key()] = value());
  }
}
const show = response => [response.status, response.statusText, [...response.headers]].join();
function read(o) {
  switch (random(11)) {
    case 0:
      return [...new Headers(o)];
    case 1:
      return show(new Response("text", o));
    case 2:
      return show(new Response(new Uint8Array(1), { status: 201, headers: o }));
    case 3:
      return show(Response.json({ n: 1 }, o));
    case 4:
      return show(Response.json([], { headers: o }));
    case 5:
      return [...new Request("http://a/", { method: "PUT", headers: o }).headers];
    case 6:
      return new File([], "name", o).type;
    case 7:
      return new ServerResponse({ method: "GET" }).writeHead(200, o)._header.replace(/Date: .*/, "");
    case 8:
      return Bun.deepMatch(pick(kept), o);
    case 9:
      return Bun.YAML.stringify(o);
    default:
      return [Bun.deepEquals(o, pick(kept)), Bun.inspect(o)];
  }
}
function attempt(f, o) {
  try {
    return f(o);
  } catch (error) {
    return error.name;
  }
}
const kept = Array.from({ length: 4 }, make);
for (let n = 0; n < count; n++) {
  const o = random(3) ? pick(kept) : (kept[random(4)] = make());
  attempt(change, o);
  const text = String(attempt(read, o));
  console.log(n, text.length < 200 ? text : Bun.hash(text).toString(16));
}
