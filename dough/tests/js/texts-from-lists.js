// Texts that are taken from a list, or from what is in one, and chosen by.
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const made = text => [...text].reduce((all, it) => all + it, "");
for (const count of [3, 6, 20, 60, 200]) {
  const names = Array.from({ length: count }, (_, i) => "n" + (i * 7919).toString(36) + (i % 5 ? "" : "€"));
  const cases = names.map((it, i) => `case "${it}": s += ${i}; break;`).join(" ") + ` case "${names[1]}": s += "again"; break; case "": s += "none"; break; default: s += "?";`;
  const table = Object.fromEntries(names.map((it, i) => [it, i]));
  for (const [way, wrap] of [["a[i]", x => x], ["a[i].op", op => ({ at: 1, op })], ["a[i].op", op => (op?.length & 1 ? { op } : { at: 1, op })]]) {
    for (const use of [`switch (${way}) { ${cases} }`, `s += table[${way}];`, `s += ${way} === "${names[2]}" ? 1 : ${way} === "12" ? 2 : 0;`, `const x = ${way}; s += x + typeof x;`]) {
      const all = [], run = new Function("a", "table", `/* ${++serial} */ let s = ""; for (let i = 0; i < a.length; i++) { ${use} s += ","; } return s;`);
      const kept = [...names, "other", "", "12", "x".repeat(40)].map(made).map(wrap);
      for (let r = 0; r < 24; r++) {
        if (r === 12) kept[1] = wrap(made(names[2])), kept.push(wrap(made(names[0])));
        if (r === 16) kept[2] = wrap(12), (kept[0] = wrap(new String(names[0]))), kept.push(wrap(undefined));
        if (r === 20) Object.freeze(kept).forEach(Object.freeze);
        all.push(run(r % 7 === 6 ? names.map(made).map(wrap) : kept, table));
      }
      console.log(count, way, use.slice(0, 20), hash(all.join()), hash(JSON.stringify(kept)));
    }
  }
}
