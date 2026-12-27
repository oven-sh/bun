import { peak } from "./peak.mjs";

// What the engine has parsed.
const scaled = count => Math.ceil(count * process.argv[3]);
function bodyWithKeys(count, valueAt, keyAt = n => "_" + n.toString(36)) {
  const bytes = Buffer.alloc(40 * count);
  let at = bytes.write("{");
  for (let n = 0; n < count; n++) at += bytes.write(`"${keyAt(n)}":${valueAt(n)},`, at);
  return new Response(bytes.subarray(0, at + bytes.write('"é€":1,"__proto__":2}', at)));
}
const cases = {
  async keys() {
    const record = await bodyWithKeys(scaled(2.3e6), n => n % 10).json();
    const copy = { ...record };
    return [record._z, copy._10, copy["é€"], Object.hasOwn(copy, "__proto__")];
  },
  async indices() {
    const values = Object.values(await bodyWithKeys(scaled(3e6), n => n % 10, String).json());
    return [values.length, values[17], values.at(-1)];
  },
  async members() {
    const inner = await bodyWithKeys(100 + scaled(1e5), n => (n % 3 ? `"a${n % 50}"` : `[{"b":${n}}]`)).text();
    const text = `[${inner.slice(0, -1)},"inner":${inner},"last":{"c":${inner}}},${inner}]`;
    return [JSON.stringify(await new Response(text).json()) === text];
  },
  async records() {
    const [text, all] = [`[${'{"id":12345,"name":"abcdef","tags":[1]},'.repeat(1000)}0]`, []];
    for (let n = scaled(3000); n--;) all.push(await new Response(text).json());
    return [all.length, JSON.stringify(all.at(-1)[999])];
  },
  async yaml() {
    const list = Bun.YAML.parse(`[${"{},".repeat(scaled(2e6))}1]`);
    const aliased = ["[&x {}, [*x]]", "{0: &x [], 1: {0: *x}}", "&x [*x, [*x]]"].map(text => Bun.YAML.parse(text));
    return [list.length, ...aliased.map(o => o[0] === o[1][0])];
  },
};
console.log((await cases[process.argv[2]]()).join(), peak());
