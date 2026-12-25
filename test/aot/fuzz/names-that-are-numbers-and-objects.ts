// A few layouts have the same names, and a name is an integer in one and an object in another, so each keeps slots of its own form.
// Their objects meet in some places and not in others, where they are read, written, copied and listed.
import type { Random } from "./random.ts";

/** A value and its type, in which `$` is the type that has the field. */
const values = [
  ["n & 3", "Flags"],
  ["before", "$ | null"],
  ["[n]", "number[] | undefined"],
  ["n | 0", "number"],
  ["n & 1 ? n & 3 : undefined", "Flags | undefined"],
  ['"s" + n', "string"],
  ["n & 1 ? box : null", "Date | null"],
  ["n / 2", "number"],
];

/** `#` is a name, and `o` and `p` are objects. */
const uses = [
  "see(o.#);",
  "see(o?.#?.#);",
  "for (let i = 0; i < 20; i++) sum += typeof (i & 1 ? o : p).# === 'number' ? 1 : 2;",
  "for (let at = o; typeof at === 'object' && at && sum++ % 9; at = at.#) see(at.#);",
  "{ const { #: taken, ...rest } = o; see(taken); Object.values(rest).forEach(see); }",
  "see({ ...o }.#);",
  "see({ ...o, #: 1 }.#); see({ #: box, ...p }.#);",
  "see(Object.assign({}, o).#);",
  "for (const key in o) see(o[key]);",
  "see(o[keys[sum & 1]]);",
  "see(o.# === p.#);",
  "see(JSON.stringify(o, (key, value) => (key ? see(value) : value)));",
  "see(structuredClone(o).#);",
  "o.# = o.#;",
  "if (typeof o.# === 'number') o.#++;",
  "if (sum % 7 === 0) o.# = undefined;",
  "if (sum % 7 === 0) o.# = p.#;",
  "if (sum % 7 === 0) delete o.#;",
  "o.added = 1;",
];

export function generate(random: Random): string {
  const keys = random.sample(["left", "right", "key", "item"], random.between(2, 4));
  const count = random.between(2, 4);
  const makers = Array.from({ length: count }, (_, id) => {
    const own = [...(random.chance(0.2) ? random.shuffled(keys) : keys), ...(random.chance(0.3) ? [`own${id}`] : [])];
    const fields = own.map(key => [
      key,
      ...(key === keys[0] && id < 2 ? values[id * random.between(1, 2)] : random.pick(values)),
    ]);
    const declared = fields.map(([key, , type]) => `${key}: ${type.replace("$", `Made${id}`)};`).join(" ");
    const stores = fields.map(([key, value]) => `this.${key} = ${value};`).join(" ");
    const literal = `interface Made${id} { ${declared} }\nconst make${id} = (n: any, before: any): Made${id} => ({ ${fields.map(([key, value]) => `${key}: ${value}`)} });`;
    const construct = `const make${id} = (n: any, before: any) => new Made${id}(n, before);`;
    return `${random.pick([literal, literal, `class Made${id} { ${declared} constructor(n, before) { ${stores} } }\n${construct}`, `function Made${id}(n, before) { ${stores} }\n${construct}`])}
const all${id} = [];
for (let n = 0, before = null; n < 12; n++) all${id}.push((before = make${id}(n, before)));`;
  });
  const users = Array.from({ length: random.between(1, 4) }, (_, id) => {
    const one = () => `all${random.below(count)}[n]`;
    const some = () => random.pick([one(), one(), `n & 1 ? ${one()} : ${one()}`, `[${one()}, ${one()}, ${one()}][n % 3]`, `new Map([[0, ${one()}], [1, ${one()}]]).get(n & 1)`]); // prettier-ignore
    const body = random.sample(uses, random.between(1, 3)).map(use => use.replaceAll("#", random.pick(keys)));
    return `function use${id}(o: Named, p: any) {
  ${body.join(" ")}
}
for (let n = 0; n < 12; n++) use${id}(${some()}, ${some()});
console.log(sum);`;
  });
  // Only where some stores are out of sight does a slot go by its declared type.
  const change = () =>
    `all[${random.below(count)}][${random.below(12)}].${random.pick(keys)} = ${random.pick(["1", "0.5", "undefined", "'text'", "all[0][0]"])};`;
  const unseen = `new Function("all", "${change()} ${change()}")([${makers.map((_, id) => `all${id}`)}]);`;
  const text = `const enum Flags { None = 0, First = 1 << 0, Second = 1 << 1 }
interface Named { ${keys.map(key => `${key}: ${random.pick(["Flags", "number", "Named | null", "any"])}`)} }
const keys = ${JSON.stringify(keys)}, box = new Date(0), ids = new Map();
let sum = 0;
function see(value: any) {
  const text = typeof value + (value && typeof value === "object" ? ids.get(value) ?? ids.set(value, ids.size).size : value);
  for (const letter of text) sum = (sum * 31 + letter.charCodeAt(0)) & 0xffffff;
}
${makers.join("\n")}
${random.shuffled([...users, unseen]).join("\n")}
${makers.map((_, id) => `for (const o of all${id}) ${keys.map(key => `see(o.${key})`)};`).join("\n")}
console.log(sum);
`;
  // Under `@ts-nocheck` no slot would go by its declared type.
  return text.replace(/^(?=.)/gm, "// @ts-ignore\n");
}
