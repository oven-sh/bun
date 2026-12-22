// A program that runs for a while: JSON of many documents, and what is no JSON.
interface Doc {
  id: number;
  title: string;
  tags: string[];
  nested: { list: (number | null)[]; map: Record<string, unknown> };
  at?: Date;
  big?: bigint;
}
const make = (i: number): Doc => ({
  id: i,
  title: `title "${i}"   é`,
  tags: Array.from({ length: i % 5 }, (_, k) => "t" + k),
  nested: { list: [i, i / 3, null, -0], map: { ["k" + (i % 7)]: { deep: [i, [i]] }, undef: undefined } },
  ...(i % 10 ? {} : { at: new Date(i * 1e7) }),
});
let total = 0,
  sum = 0;
for (let round = 0; round < 12; round++) {
  const docs = Array.from({ length: 800 }, (_, i) => make(i + round));
  const text = JSON.stringify(docs);
  total += text.length;
  const back = JSON.parse(text, (k, v) => (k === "at" ? new Date(v) : v)) as Doc[];
  for (const d of back) sum += d.id + d.tags.length + d.nested.list.length + (d.at ? d.at.getTime() % 7 : 0);
}
console.log(total, sum);
console.log(
  JSON.stringify(make(10), null, 2).split("\n").length,
  JSON.stringify(make(3), ["id", "nested", "list"]),
  JSON.stringify({ toJSON: (k: string) => "key " + k }),
  JSON.stringify([undefined, () => 1, Symbol("s"), NaN, Infinity, new Map([[1, 2]]), new Set([1])]),
);
for (const bad of ["{", "[1,]", '{"a":1,}', "nul", "'a'", '"\u0001"', "01", ""])
  try {
    JSON.parse(bad);
    console.log("fine", bad);
  } catch (e) {
    console.log((e as Error).name, (e as Error).message.length > 5);
  }
try {
  JSON.stringify({ n: 1n });
} catch (e) {
  console.log((e as Error).message);
}
const cyc: any = { a: [] };
cyc.a.push(cyc);
try {
  JSON.stringify(cyc);
} catch (e) {
  console.log((e as Error).name);
}
console.log(JSON.stringify(JSON.parse('{"__proto__":{"x":1},"a":1,"a":2}')));
