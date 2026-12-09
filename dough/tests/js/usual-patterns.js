// test of simple patterns, hot, with what is remembered of the match
const sources = String.raw`^\d+$ ^\d*$ ^-?\d+$ ^[a-z]+$ ^[a-zA-Z_$][\w$]*$ ^\s*$ ^\s+ \s \S [A-Z] [A-Z]+ \s*x \s+$ \.js$ \.(js|ts)$ \.(js|mjs)$ ^https?:\/\/ ^\/usr\/[a-l] ^a ^ab ^abc ^abcd ^abcdefgh ^abcdefghijklmnopq a$ ab$ ^$ ^a$ ^a?$ ^a*b ^a*a ^a+ab ^[ab]*b$ ^(a|b)c ^(ab|ac)$ ^(a|ab)c ^(ab)?c ^(ab)?a ^\d+(\.\d+)?$ ^(\d+)-(\d+)$ ^\d{2,3}$ ^\d{3}$ ^\d{2,3}\d ^[0-9a-f]{8}$ ^a{2,}$ ^a{0,2}b ^(?:get|set|put)$ ^(?:get|set|put) ^(js|jsx)$ ^(a*|b)c ^(a?|b?)$ ^. ^.$ ^.*$ ^.+x ^[^a] [^\x00-\x7f] [中] ^中 ^\xe9+$ ^\w+@\w+\.\w+$ ^a+?b ^a*?$ ^(?<n>a)b ^a\b ^(?=a)a ^(a)\1 ^a|b a|b ^(a|) ^(|a)b ^\0 ^[\0-\x20]+$ (a|b)$ [ab]c$ \d\d$ \d+px$ ^\d{0,300}$ ^\d{300} ^x{255}$ ^[\s\S]*$ ^\n ^#!`.split(" ");
const flags = ["", "i", "s", "m", "iu"];
const texts = ["", "a", "b", "c", "ab", "ac", "abc", "aab", "aa", "aaa", "aaab", "abab", "abcd", "abcdefgh", "abcdefghi", "abcdefghijklmnopq", "abcdefghijklmnopqr", "A", "AB", "Abc", "1", "12", "123", "1234", "-1", "--1", "1.5", "1.", ".5", "12-34", "12-", "deadbeef", "DEADBEEF", "deadbeeg", " ", "  ", " a", "a ", "a  ", " x", "\n", "a\n", "\na", "a\nb", "x.js", "x.ts", "x.mjs", "x.jsx", "js", "jsx", ".js", "j", "http://", "https://a", "httpss://", "/usr/bin", "/usr/x", "/usr/", "get", "set", "put", "gets", "pet", "\xe9", "\xe9\xe9", "\xc9", "中", "a中", "ſ", "K", "k", "s", "u@h.c", "u@h", "\0", "\0\0", "10px", "px", "bc", "#!", "x".repeat(255), "1".repeat(64), "1".repeat(65), "1".repeat(300), "a".repeat(63) + "b", "\u{1f600}", "ax", "$a1", "_"];
const fresh = t => t.split("").join(""), kinds = [t => t, fresh, t => fresh(t.slice(0, 1)) + fresh(t.slice(1)), t => ("y".repeat(200) + t + "z").slice(200, -1)];
let lines = 0;
for (const source of sources) for (const flag of flags) {
  let kept; try { kept = new RegExp(source, flag); } catch { continue; }
  const literal = new Function("s", `return /${source}/${flag}.test(s);`), held = new Function("re", "return s => re.test(s)")(kept);
  let h = 0; const add = t => { for (let i = 0; i < t.length; i++) h = (Math.imul(h, 31) + t.charCodeAt(i)) | 0; };
  for (let i = 0; i < 200; i++) literal(texts[i % 40]), held(texts[i % 40]);
  for (const [k, kind] of kinds.entries()) for (const t of texts) for (const f of [literal, held]) {
    if (k === 1) RegExp.input = "set";
    add([f(kind(t)), RegExp.lastMatch, RegExp.leftContext.length, RegExp.rightContext.length, RegExp.$1, RegExp.$2, RegExp.input.length, RegExp.lastParen].join());
  }
  console.log(source, flag, h);
}
{ const re = /^a+$/, f = s => re.test(s), r = []; for (let i = 0; i < 3000; i++) { if (i === 2000) re.compile("^b+$"); if (i === 2500) re.compile("a", "g"); if (i % 500 === 0) r.push(f("aa"), f("bb"), re.lastIndex); else f("aa"); } console.log("compiled", r.join()); }
{ const re = /^a/, f = s => re.test(s), r = []; for (let i = 0; i < 3000; i++) { if (i === 2000) re.lastIndex = { valueOf() { r.push("v"); return 0; } }; if (i === 2002) re.lastIndex = 5; if (i === 2500) re.exec = () => null; const v = f("ab"); if (i % 500 === 0) r.push(v); } console.log("watched", r.join()); }
{ const f = s => /^\d+$/.test(s), r = []; for (let i = 0; i < 3000; i++) { const v = f(i < 2000 ? "12" : i < 2200 ? 12 : i < 2400 ? undefined : i < 2600 ? { toString: () => "7" } : "中"); if (i % 200 === 0) r.push(v); } console.log("kinds", r.join()); }
