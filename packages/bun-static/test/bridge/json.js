// Response.json gets the text of a static value, and does not ask for each member.
const n = process.argv.length;
let calls = 0;
class Row {
  #secret = n;
  id = n;
  get secret() {
    return this.#secret;
  }
}
const cycle = { list: [] };
cycle.list.push(cycle);
const VALUES = [
  { b: n, 2: "é\u{1f600}\ud800", 1: [null, undefined, NaN, -0, 1e21, () => n], c: undefined },
  [new Row(), new Date(n), new Map([[n, n]]), new Uint8Array(n), new Error("e"), /x/, new URL("http://a/b")],
  { toJSON: key => [key, ++calls] },
  { toJSON: () => void calls++ },
  { toJSON: () => JSON.parse("{".repeat(n)) },
  {
    get count() {
      return ++calls;
    },
  },
  { big: BigInt(n) },
  cycle,
  [],
  () => n,
  new Date(n),
  "text",
  undefined,
];
const OPTIONS = [
  null,
  201,
  99,
  { status: 204 },
  { status: 99 },
  { status: 404, statusText: "Gone", headers: { "content-type": "application/problem+json", "x-n": `${n}` } },
  {
    headers: new Headers([
      ["set-cookie", "a"],
      ["set-cookie", "b"],
    ]),
  },
];
async function show(value, options) {
  try {
    const response = Response.json(value, options);
    const { status, statusText, type, url, headers } = response;
    console.log(status, statusText, type, url, JSON.stringify(headers), (await response.clone().blob()).type);
    console.log(await response.text(), calls);
  } catch (error) {
    console.log(error.name, error.message, calls);
  }
}
for (const value of VALUES) await show(value);
for (const options of OPTIONS) await show({ n }, options);
await show(cycle, { status: 99 });
const { stringify } = JSON;
JSON.stringify = value => stringify(value, null, 2);
await show({ n });
JSON.stringify = stringify;

for (const piece of ["abcdefg", "abcdef\u20ac"])
  for (const length of [1018, 1019, 5000, 70001, 2 ** 18 - 6, 300001]) {
    const text = "".padEnd(length + n, piece);
    console.log((await Response.json([text]).text()) === `["${text}"]`);
  }

const rows = Array.from({ length: 2000 }, (_, id) => ({ id, name: `row ${id + n}` }));
function timeOf(respond) {
  let least = Infinity;
  for (let round = 0; round < 20; round++) {
    const start = performance.now();
    respond();
    least = Math.min(least, performance.now() - start);
  }
  return least;
}
console.log(timeOf(() => Response.json(rows)) < 8 * timeOf(() => new Response(JSON.stringify(rows))));
