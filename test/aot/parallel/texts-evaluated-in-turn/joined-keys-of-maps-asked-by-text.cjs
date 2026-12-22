// Text evaluated at run time asks Maps and Sets of the program for keys that it joins, cuts and spells: short and long ropes, ropes of ropes, pieces of other strings, narrow and wide, present, absent and behind changes.
const hidden = t => [t, "0"][process.argv.length > 90 ? 1 : 0],
  F = (...a) => new Function(...a.slice(0, -1), hidden(a[a.length - 1]));
const lines = [];
const text = v =>
  v === null
    ? "null"
    : typeof v === "function"
      ? "function"
      : typeof v === "object"
        ? "{" + Object.keys(v).join() + "}"
        : Object.is(v, -0)
          ? "-0"
          : typeof v === "string"
            ? JSON.stringify(v)
            : String(v);
const show = (name, v) => lines.push(name + ": " + (typeof v === "string" ? v : text(v)));
const few = new Map([
  ["key0", 0],
  ["key1", "one"],
  ["key12", null],
  ["a", 1],
  ["ab", 2],
  ["abc", 3],
  ["", "empty"],
  ["été", "latin"],
  ["ключ", "wide"],
  ["a key that is longer than any rope that is joined on the stack", "long"],
  ["exactly thirty-two characters ..", 32],
  ["exactly thirty-three characters ..", 33],
]);
const words = new Set(["key0", "key1", "abc", "", "кл", "exactly thirty-two characters .."]);
const made = new Map(),
  madeSet = new Set(),
  wide = new Map(),
  byNumber = new Map([
    [1, "one"],
    ["1", "text one"],
    ["key1", "k"],
  ]);
for (let i = 0; i < 40; i++) {
  made.set("key" + i, i);
  madeSet.add("w" + i);
  wide.set("к" + i, i);
}
for (let i = 0; i < 300; i++) made.set("n" + i + "x", "v" + i);
const maps = { few, made, wide, byNumber, words, madeSet };
const forms = {
  "two parts": F("m", "a", "b", "const k = a + b; return [m.get ? m.get(k) : 0, m.has(k), m.has(a + b)];"),
  "three parts": F(
    "m",
    "a",
    "b",
    "const c = b.slice(0, 1), d = b.slice(1); return [m.get ? m.get(a + c + d) : 0, m.has(a + c + d)];",
  ),
  template: F("m", "a", "b", "return [m.get ? m.get(`${a}${b}`) : 0, m.has(`${a}${b}`)];"),
  "a rope of ropes": F(
    "m",
    "a",
    "b",
    "let k = ''; for (const c of a) k += c; for (const c of b) k += c; return [m.get ? m.get(k) : 0, m.has(k), k.length];",
  ),
  "a piece": F(
    "m",
    "a",
    "b",
    "const t = '<' + a + b + '>', k = t.slice(1, -1); return [m.get ? m.get(k) : 0, m.has(k), m.has(k)];",
  ),
  "a piece of a long text": F(
    "m",
    "a",
    "b",
    "const t = 'some text in front of it ' + a + b + ' and some behind it'; t.length; const k = t.substring(25, 25 + (a + b).length); return [m.get ? m.get(k) : 0, m.has(k)];",
  ),
  "a piece of a wide text": F(
    "m",
    "a",
    "b",
    "const t = 'дд' + a + b + 'д', k = t.slice(2, -1); return [m.get ? m.get(k) : 0, m.has(k)];",
  ),
  "a rope of a piece": F(
    "m",
    "a",
    "b",
    "const t = 'xx' + a + 'yy', k = t.slice(2, -2) + b; return [m.get ? m.get(k) : 0, m.has(k)];",
  ),
  replaced: F("m", "a", "b", "const k = (a + '-' + b).replace('-', ''); return [m.get ? m.get(k) : 0, m.has(k)];"),
  "read before": F(
    "m",
    "a",
    "b",
    "const k = a + b; const n = k.charCodeAt(0); return [m.get ? m.get(k) : 0, m.has(k), n === n];",
  ),
  concatenated: F("m", "a", "b", "const k = a.concat(b); return [m.get ? m.get(k) : 0, m.has(k)];"),
  "number behind": F(
    "m",
    "a",
    "b",
    "const k = a + (b === '' || isNaN(b) ? b : +b); return [m.get ? m.get(k) : 0, m.has(k)];",
  ),
};
const pairs = [
  ["key", "0"],
  ["key", "1"],
  ["key", "12"],
  ["key", "39"],
  ["key", "40"],
  ["ke", "y0"],
  ["", "a"],
  ["a", ""],
  ["", ""],
  ["a", "b"],
  ["ab", "c"],
  ["a", "bc"],
  ["é", "té"],
  ["к", "люч"],
  ["к", "л"],
  ["к", "5"],
  ["a key that is longer than any rope ", "that is joined on the stack"],
  ["exactly thirty-two ", "characters .."],
  ["exactly thirty-three ", "characters .."],
  ["n", "17x"],
  ["n29", "9x"],
  ["w", "3"],
  ["w3", "9"],
  ["1", ""],
  ["", "1"],
  ["zz", "zz"],
  ["absent key that is rather long and ", "has no match anywhere at all"],
];
const round = name => {
  for (const [form, f] of Object.entries(forms))
    for (const [of, m] of Object.entries(maps)) {
      const s = [];
      let wrong = 0;
      for (const [a, b] of pairs) {
        let r;
        for (let i = 0; i < 4; i++) r = f(m, a, b);
        const k = a + b;
        if (!Object.is(r[0], m.get ? m.get(k) : 0) || r[1] !== m.has(k)) wrong++;
        if (r[1]) s.push(k.slice(0, 9) + "=" + text(r[0]));
      }
      show(name + " " + of + " " + form, wrong + " " + s.join(" "));
    }
};
round("as made");
few.set("key1", "changed");
few.delete("ab");
few.set("new key", 1);
made.delete("key12");
made.set("key40", "forty");
words.delete("abc");
words.add("zzzz");
wide.set("кл", "added");
madeSet.clear();
round("changed");
{
  const f = F(
    "m",
    "n",
    "let s = 0; for (let i = 0; i < n; i++) { const k = 'key' + (i % 50); if (m.has(k)) s += m.get(k) === undefined ? 1 : 2; s += m.get('n' + i + 'x') === 'v' + i ? 3 : 0; } return s;",
  );
  show("in a loop", f(made, 400));
  const parse = F(
      "t",
      "m",
      "let s = 0, b = 0; for (let i = 0; i <= t.length; i++) if (i === t.length || t[i] === ' ') { s += (m.get(t.slice(b, i)) ?? 0); b = i + 1; } return s;",
    ),
    counts = new Map([
      ["the", 1],
      ["quick", 2],
      ["brown", 3],
      ["fox", 4],
    ]);
  show("words of a text", parse("the quick brown fox jumps over the lazy dog the end", counts));
  let t = 0;
  for (let k = 0; k < 2000; k++) {
    t += f(made, 8);
    if (k % 700 === 699 && typeof Bun === "object") Bun.gc(true);
  }
  show("behind collections", t);
}
{
  const f = F(
      "m",
      "a",
      "m.set(a + '!', 1); return [m.get(a + '!'), m.has(a + '!'), m.delete(a + '!'), m.has(a + '!')];",
    ),
    s = [];
  for (let i = 0; i < 30; i++) s.push(f(few, "k" + i).join(""));
  show("set and deleted", [...new Set(s)].join() + few.size);
}
console.log(lines.join("\n"));
