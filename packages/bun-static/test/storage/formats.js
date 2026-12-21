import { checkpoint, show } from "./common.js";

const { YAML, TOML, JSON5, JSONC } = Bun;
show(() => [YAML, TOML, JSON5, JSONC]);

// prettier-ignore
const TEXTS = [
  "", " ", "null", "-0", "[1, 2.5e300, 1e-7, 1e999, -1e999, 4294967296, 0.1]", "[", "{} {}", "\ufeff[]", '"\\ud800"',
  '{"b": 1, "1": [true, false, null, {}], "b": "é\\u0000\\n\\"\\\\😀", "__proto__": {"": []}}',
  "{a: NaN, 'b': +Infinity, c: 0x10, /* comment */ d: [.5,],} // comment", '{"a": [1,], // comment\n}',
  "a: &x [1, .nan, -.inf]\nb: *x\n? [k]\n: ~\n2: |\n  text\n", "a: &x {k: 1}\nb: {<<: *x, j: 2}\n---\n- 1", "a: *missing",
  'a = 1\nb.c = "é\\t"\n[t]\nd = [inf, -0.0, 0x1f, {e = true}]\n[[l]]\n"__proto__" = \'\'\'\nx\'\'\'\n[[l]]',
  "a = nan", "a = 1\na = 2", "a = 9007199254740993",
];
for (const format of [YAML, TOML, JSON5, JSONC])
  for (const text of TEXTS.filter(text => format !== JSONC || !text.includes("ud800")))
    for (const input of format === JSONC ? [text] : [text, Buffer.from(text), new TextEncoder().encode(text).buffer])
      show(() => format.parse(input));
const { a, b } = YAML.parse("a: &x [*x]\nb: *x");
show(() => [a === b, a[0] === a]);
checkpoint();

const [list, record, cycle] = [[1], { a: 1 }, { list: [] }];
cycle.list.push(cycle, (cycle.self = cycle));
const characters = Array.from({ length: 170 }, (_, n) => String.fromCharCode(n)).join("");
const spy = o => new Proxy(o, { get: (o, key) => (console.log(`get ${String(key)}`), o[key]) });
// prettier-ignore
const LEAVES = [
  undefined, null, true, 0, -0, 1.5, 2 ** 53, 1e21, NaN, -Infinity, 1n, Symbol(), () => {}, "", "a", "true", "1", "a: b", "é",
  `${characters}\u2028\u2029\ud800😀`, Object(1), Object("a"), Object(false), Object(1n), new Date(10), new Date(0), new Date(NaN),
  new Date(1e15), new Map(), new Uint8Array(1), [], {}, [,], list, list, list, record, record, record, cycle, spy({ a: 1 }), spy([1]),
];
const KEYS = ["a", "b", "root", "item", "value", "item0", "a b", "", "1", "é", "$", "a-b", "a.b"];
let seed = 1;
const pick = list => list[(seed = (seed * 48271) % 2147483647) % list.length];
function anything(depth) {
  const kind = depth && pick([0, 1, 2, 2]);
  if (!kind) return pick(LEAVES);
  const values = Array.from({ length: pick([1, 2, 3]) }, () => anything(depth - 1));
  return kind === 1 ? values : Object.fromEntries(values.map(value => [pick(KEYS), value]));
}
for (const value of [...LEAVES, ...LEAVES.map(a => ({ a })), ...Array.from({ length: 300 }, () => anything(3))]) {
  const space = pick([undefined, 0, 1.9, 2, 20, "\t", "abcdefghijkl", Object(3)]);
  show(...[YAML, TOML, JSON5].map(format => () => format.stringify(value, null, space)));
}
show(...[YAML, TOML, JSON5].map(format => () => format.stringify({}, [])));
// The first two are names in JavaScript, but not in JSON5.
show(() => JSON5.stringify({ "a\u30fb": 1, "\ua7cb": 2, "a\u0301": 3 }));

for (const text of ["", "<a/>", '<a b="é">x<c>1</c><c>&#x1f600;<![CDATA[<]]></c><__proto__/></a>', "<a>€</b>"])
  show(() => Bun.XML.parse(text));

const MARKDOWN =
  "# é\n#b\n\n_a_  ~~b~~ [[c]] $d$\n<i>www.a.org http://a.org a@a.org\n\n    e\n\n- [x] f\n\n|a|\n|-|\n\n<script>";
// prettier-ignore
const FLAGS = [
  "autolinks", "headings", "tables", "strikethrough", "tasklists", "hardSoftBreaks", "wiki_links", "underline", "latexMath",
  "collapseWhitespace", "permissiveAtxHeaders", "noIndentedCodeBlocks", "noHtmlBlocks", "noHtmlSpans", "tagFilter",
];
for (const options of [
  undefined,
  ...FLAGS.flatMap(key => [{ [key]: true }, { [key]: false }]),
  ...["url", "www", "email", "ids", "autolink"].map(key => ({ autolinks: { [key]: 1 }, headings: { [key]: 1 } })),
  { tables: null },
])
  show(() => Bun.markdown.html(MARKDOWN, options));
show(() => [Bun.markdown.html(""), Bun.markdown.html(new Uint8Array([97, 255, 0]))]);
show(() => Bun.JSONC.parse("[1e308, -1.5e21, 1e20, 1e-6, 9e-7, 5e-324, -0]"));
