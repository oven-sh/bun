// What is native in Bun does not call the functions that a program has put into JSON.
import { validateHeaderName } from "node:http";
import { checkpoint } from "../system/common.js";

const results = [];
for (const name of ["parse", "stringify"]) JSON[name] = () => (results.push("called " + name), "0");

checkpoint();
const text = '{"a":[1]}';
const server = Bun.serve({ unix: "json.sock", fetch: async request => Response.json([await request.json()]) });
await Bun.write("data.json", text);
for (const use of [
  () => Response.json({ a: [1] }).text(),
  () => new Response(text).json(),
  () => new Blob([text]).json(),
  () => new Blob([Buffer.from("\ufeff" + text, "utf16le")]).json(),
  () => new ReadableStream({ start: source => (source.enqueue(text), source.close()) }).json(),
  () => Bun.file("data.json").json(),
  async () => (await fetch("http://localhost/", { unix: "json.sock", method: "POST", body: text })).json(),
  () => Bun.JSONL.parse(`${text}\n2\n`),
  () => Bun.JSONL.parse('{\n"a": 1}\n2\n'),
  () => Bun.JSONC.parse(text),
  () => Bun.JSON5.parse(text),
  () => Bun.YAML.parse("a: [1]"),
  () => Bun.TOML.parse("a = [1]"),
  () => [1, 2].map(minimumFractionDigits => (1).toLocaleString("de", { minimumFractionDigits })),
  () => validateHeaderName("a b"),
  () => JSON.rawJSON("nothing"),
])
  try {
    results.push(await use());
  } catch (error) {
    results.push(error.message);
  }

// Nor does an inherited toJSON make two destinations or two formats look the same.
const other = Bun.serve({ unix: "other.sock", fetch: () => new Response("other") });
Object.defineProperty(Object.prototype, "toJSON", { value: () => 0, configurable: true });
for (const unix of ["json.sock", "other.sock"])
  results.push(await (await fetch("http://localhost/", { unix, method: "POST", body: text })).text());
for (const minimumFractionDigits of [3, 4]) results.push((1).toLocaleString("de", { minimumFractionDigits }));
delete Object.prototype.toJSON;

// Nor do the methods of arrays.
const { join } = Array.prototype;
Array.prototype.join = function (separator) {
  return separator === undefined ? "same" : join.call(this, separator);
};
for (const unix of ["json.sock", "other.sock"])
  results.push(await (await fetch("http://localhost/", { unix, method: "POST", body: text })).text());
Array.prototype.join = join;

await Promise.all([server.stop(true), other.stop(true)]);
for (const result of results) console.log(result);
