{
  let seed = 7;
  const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n, pick = all => all[below(all.length)];
  const atoms = ["a", "b", "A", "1", "-", " ", ".", "\\d", "\\w", "\\s", "\\W", "[a-c]", "[^a]", "[^]", "[]", "\\n", "\\xe9", "[\\xc0-\\xff]", "\\u017f", "k", "\\b", "\\B", "^", "$", "\\."];
  const times = ["", "", "", "", "*", "+", "?", "*?", "+?", "{2}", "{1,3}", "{2,}", "{0}"], asserts = /^(\\b|\\B|\^|\$)$/;
  const term = depth => {
    const how = below(depth > 1 ? 6 : 9);
    if (how < 6) { const it = pick(atoms); return asserts.test(it) ? it : it + pick(times); }
    const all = Array.from({ length: 1 + below(3) }, () => Array.from({ length: below(3) + (how === 6 ? 1 : 0) }, () => term(depth + 1)).join(""));
    return pick(["(", "(?:", "(?:"]) + all.join("|") + ")" + pick(times);
  };
  const letters = ["a", "b", "c", "A", "K", "k", "s", "1", "2", "-", " ", ".", "\n", "\r", "_", "\xe9", "\xc9", "\xff", "\xb5"];
  const texts = ["", ...Array.from({ length: 40 }, () => Array.from({ length: below(7) }, () => pick(letters)).join("")), "ab\u2028a", "\u017f", "\u212a1", "0123456789abcdef0123456789abcdefghij".slice(9, 30)];
  let h = 0;
  for (let n = 0; n < 160; n++) {
    const re = new RegExp(pick(["", "", "^"]) + term(0) + term(0) + pick(["", "", "$"]), pick(["", "", "i", "m", "s", "u", "iu", "im"]));
    const count = new Function("re", "texts", "let h = 0; for (let k = 0; k < 6; k++) for (const s of texts) h = (h * 3 + re.test(s)) | 0; return h;");
    h = (h * 31 + count(re, texts)) | 0;
  }
  console.log("made up", h);
}
{
  const texts = ["12", "x12y", "", "/usr/lib", "ab ab", "2024-01-02", "a@b.c", "\u00e9t\u00e9", "\u4e00a1", "foo.js", "1".repeat(32), "1".repeat(33), "0123456789abcdef0123456789abcdefghij".slice(9, 30)], moving = /a/, sticky = /b/y, all = /\d/g;
  const tests = [
    s => /^\d+$/.test(s) + RegExp.lastMatch + RegExp.input,
    s => /(\d)(\d)/.test(s) + RegExp.$2 + RegExp.leftContext + "|" + RegExp.rightContext,
    s => /b\b/.test(s) + RegExp["$`"] + /^x/.test(s) + RegExp["$&"],
    s => { const one = /\.(\w+)$/.test(s); RegExp.input = "set"; const other = /a/.test(s); return one + RegExp.input + other + RegExp.lastParen; },
    s => /^\d{4}-\d\d-\d\d$/.test(s) + "" + /^[^@]+@[^@]+\.\w+$/.test(s) + /(?=a)\w/.test(s) + /(a)b \1/.test(s),
    (s, i) => { if (i === 200) moving.compile("\\d", "g"); if (i === 250) moving.compile("o+"); return moving.test(s) + "" + moving.lastIndex; },
    s => sticky.test(s) + "" + sticky.lastIndex + all.test(s) + all.lastIndex,
    (s, i) => [/a/, /^\//, /\d$/g, /[^\x00-\x7f]/][i & 3].test(s) + RegExp.lastMatch,
    s => /a/.test(s) + s.search(/\d/) + /b/.exec(s)?.index,
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of tests) for (const c of String(f(texts[i % 13], i))) h = (h * 31 + c.charCodeAt(0)) | 0;
  console.log("what is left of a match", h);
}
