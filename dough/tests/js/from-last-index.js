// Sticky patterns, from all places in a text.
const sources = ["^a+()", "()", "a*()b", "(?:()a|b)", "(a*)(b*)()$", "'(?:[^'\\\\]|\\\\.)*'", "a(?:\\\\.|[^\\\\b])*b", "'([^'\\\\]*(?:\\\\.[^'\\\\]*)*)'", "(?:[ab]+|\\\\[^])+", "(?:a|\\\\.)*[a\\\\]*x", "(?:a|\\\\.)*$", "(?:a|\\\\.)*\\b", "[^]*(?!a)", "[^]+", "[^b]*b", "[^ab]+", "[^\\n]*\\n", "[ \\t]*(.*)\\n", "a*([ab]*)c", "(\\s+)|([a-z]+)|(\\d+(?:\\.\\d+)?)|('[^']*')|(.)", "(['\\\"])(.*?)\\1", "b(?=.*c)", "(?:in|let|x1|ab|bc|aa|12|3\\.|c |é)", "a{0,260}", "a{1,256}b?", "[ab]{2}c?[ab]", "(a)(b) (a)", "\\d\\d\\.\\d", "let x(\\d) = ", "instanceof i <= é", "a{9}", "[^b]{3}(?=b)", "a+\\b", "\\w+\\B", "(?:let|in)\\b", " \\b", "a(?=b)", "a(?!b)", "a+(?=b|$)", "a+(?!b|$)", "(?=a)", "(?!a)", "\\w+(?=\\s|$)", "^ {0,3}(a{1,6})(?=\\s|b|$)(.*)(?:\\n+|$)", "(?:\\n+|$)", "[^\\n]*(?:\\n|$)", "(?:a|$|b|c)", "(?:$|a)", "\\s*(.*)$", "^(\\w+)\\s*(.*)$", "^(\\w+)\\s*(.+)$", "b$", "(a)(b)$", "(?:ab|bc)$", "a+$", "\\s+$", " (\\w+)$", "=[^=]*$", "b(a*)$", "([ab])c? (a+)$", "\\d{2}", "[a-c]{3}", "[ab]{4}|c", "^$", "$", "^", "(^a)", "^(?:a|b)+", "(a)\\1", "(?<=a)b", "(x)?$", "a$|b", "(?:a*|b)?", "(?:|b)?", "(a*)?", "(?:a*|b*)c", "(a)?(b)?c", "(?:(a)|(b))(c)?", "^(a+)(b*)", "^(?:(a)|b)", "^(\\d+)(?:\\.(\\d+))?", "(a(b)?)+", "(?:(a)|b){2}", "[ \\t]", "[;,]|\\/(?=\\/)", "\\d+", "[^a]", "[^a]+b?", "\\s+x?", "'[^']*'", "(?<n>a+)", "a|b", "ab|c", "[a-c]{2}", "\\s*", "[ \\t]+", "[a-z_$][\\w$]*", "\\d+(?:\\.\\d+)?", "\\d+(?:\\.\\d+)?x", "let", "=", "[;,()]", "let|const|if", "in|instanceof|i", "<=|>=|==|[<>=]", "(\\w+) = (\\d+)", "\\/\\/[^\\n]*", "(?:|a)", "(?:a|)", "(?:|a)b", "(?:a*|b)c", "a*a", "a*ab", "a+?", "a*?b", "(?:ab)??", "(?:ab)?a", "(?:ab)?", "(?:ab|a)b", "(?:a|ab)b?", "(?:a|ab)(?:b|)", "a{2,3}a?", "a{2}", "[a-z]+[a-z0-9]*", "[a-z]*$", "(?:a|ab)$", "a*$", "", "^a", "\\bin\\b", "(?=a)a", "(a)|(b)", "(a)?(b)?", "A+", ".", ".*", "[^]*", "\\p{L}+", "(?:a(?:b|bc)?)?c?", "é+", "\\u{1f600}|a"];
const texts = ["", "a", "aab", "ab abb abc bc aaa", "let x1 = 12.5x; in instanceof i <= é", "12. 3.4 // c\n a", "a".repeat(300) + "b", "éé a", "'a\\'b' \\x '\\", "a\\\nb a\\ax \"ab\" \0b", "aĀab", "😀a", ("-" + "let ab = 7".repeat(9)).slice(1), "x".repeat(40) + "ab"];
const kinds = {
  test: "re.lastIndex = at; const found = re.test(s); return found + ':' + re.lastIndex;",
  exec: "re.lastIndex = at; const m = re.exec(s); return (m ? m.index + m[0].slice(0, 9) + m[0].length + m.length + m[1] + (m.input === s) : m) + ':' + re.lastIndex;",
  kept: "re.lastIndex = at; const m = (keep.it = re.exec(s)); return m === null ? 'none' : Object.keys(m) + m.join().length;",
  groups: "re.lastIndex = at; const m = re.exec(s); if (m === null) return '-' + re.lastIndex; return [m[2], m[0].length, m[1], m[3], m[1] === undefined, m.groups === undefined, m.index].join('|').slice(0, 99);",
  apart: "re.lastIndex = at; const [all, a, b = 'd'] = re.exec(s) || ['none']; return all.length + ':' + a + b;",
  sure: "re.lastIndex = at; try { return re.exec(s)[0].length + ':' + re.lastIndex; } catch (e) { return e.name + re.lastIndex; }",
  late: "re.lastIndex = at; const m = re.exec(s); if (!m) return ''; /(x)(y)?/.exec('-x'); 'a-b'.replace(/(-)/, ''); return '' + m[1] + m[0].length + (at === 7 ? JSON.stringify(m).length + Object.keys(m) : '');",
  match: "re.lastIndex = at; const m = s.match(re); return m ? m.length + m[0].slice(0, 9) + m[1] + m.index + re.lastIndex : 'none' + re.lastIndex;",
  cut: "re.lastIndex = 0; const m = re.exec(s.slice(at)); return '' + (m && m.index + m[0].slice(0, 9) + m[1] + re.lastIndex) + re.test(s.slice(1, at + 20)) + re.lastIndex;",
  all: "let m, n = 0, r = ''; re.lastIndex = at; while ((m = re.exec(s)) !== null && ++n < 4) r += m.index + m[0].slice(0, 3) + m[1]; return r + m?.length + re.lastIndex;",
  search: "re.lastIndex = at; return s.search(re) + ':' + s.slice(at).search(re) + re.lastIndex;",
  drop: "re.lastIndex = at; return s.replace(re, '').slice(0, 60) + re.lastIndex + s.slice(at).replace(re, '<>').slice(0, 60);",
  put: "re.lastIndex = at; return s.slice(at).replace(re, '[$1|$&]').slice(0, 60) + s.replace(re, '$2$1').slice(0, 60) + s.replace(re, '$$$0$').length + s.replace(re, '$10$`').length;",
  orOne: "re.lastIndex = at; return '' + (re.exec(s) || [])[1] + (s.slice(at).match(re) ?? [])[0]?.length + re.lastIndex;",
  orSome: "re.lastIndex = at; const [, a, b = at, , c] = re.exec(s) || []; const [d, ...more] = re.exec(s) || []; return '' + a + b + c + d?.length + more.length;",
  handed: "re.lastIndex = at; const find = t => re.exec(t), m = find(s); if (!m) return 'no' + re.lastIndex; const [, a, b] = m; return '' + a + b + m.index;",
  left: "re.lastIndex = at; const m = re.exec(s); if (!m) return ''; const n = (at === 3 ? '2' : at) * 2 + (at === 5 ? 0.5 : 0); return n + m.join().slice(0, 40) + m.index + (m.input === s);",
  any: "const it = at & 1 ? re : keep.other || (keep.other = /(a)|(b)(c)?/g); it.lastIndex = at; const m = it.exec(s); if (!m) return '' + it.lastIndex; const n = (at === 9 ? '2' : at) * 2; return n + m[0].slice(0, 9) + m[1] + m[3] + m[4] + m.index + it.lastIndex + (at > 20 ? m.length : '');",
  dropped: "re.lastIndex = at; re.exec(s); s.match(re); return '' + re.lastIndex;",
  changed: "re.lastIndex = at; const m = re.exec(s); if (!m) return ''; const was = m[1]; for (let i = 0; i < 2; i++) { m[1] = m[1] + i; m.index++; } return was + m[1] + m.index + m.length;",
  made: "const it = new RegExp(re.source, re.flags), x = new RegExp('a|(b)', 'g'); it.lastIndex = x.lastIndex = at; let bad = ''; try { new RegExp(at === 4 ? '(' : 'a', at === 6 ? 'gg' : ''); } catch (e) { bad = e.name; } return '' + it.test(s) + it.lastIndex + x.exec(s)?.[1] + x.lastIndex + new RegExp('\\n/').source + new RegExp('').test(s) + bad;",
  once: "const m = LITERAL.exec(s.slice(at)); let n = 0; for (const it = LITERAL; n < 3 && it.test(s); ) n++; return '' + LITERAL.test(s) + (m ? m.index + m[0].slice(0, 9) + m[1] : '') + n + s.match(LITERAL)?.length;",
  on: "let n = 0; re.lastIndex = at; while (re.test(s) && ++n < 5); return n + ':' + re.lastIndex;",
};
const isThorough = process.argv[2] === "all";
let turn = 0, made = 0;
for (const flags of ["", "y", "gy", "g", "iy", "gi", "uy", "gu", "sy", "my", "gm", "dy"]) {
  for (const source of sources) {
    let re;
    try { re = new RegExp(source, flags); } catch { continue; }
    let sum = 0;
    const note = r => { for (let k = 0; k < r.length && k < 200; k++) sum = (sum * 31 + r.charCodeAt(k)) % 1000000007; };
    for (const [k, body] of Object.values(kinds).entries()) {
      if (isThorough ? flags.length > 1 && k % 4 !== 0 : (k + turn++) % (flags.length > 1 ? 60 : 13) !== 0) continue;
      for (const group of [texts.slice(1, 10).concat(""), texts.slice(10).reverse()]) {
        new Function("re", "keep", "note", "group", `const f = (s, at) => { ${body.replaceAll("LITERAL", () => String(re))} };
          for (const s of group) {
            for (let at = -1; at <= Math.min(s.length, 40) + 3; at++) note(f(s, at > 41 ? s.length + 42 - at : at) + ":" + RegExp.lastMatch.length + RegExp.$1.length + RegExp.$2.length + RegExp.leftContext.length);
          }
          for (const at of [1.5, "1", 2 ** 31]) note(f(group[1], at)); // ${made++}`)(re, {}, note, group);
      }
    }
    console.log(flags, source, sum);
  }
}
const long = "a".repeat(66000) + "b";
for (const source of ["a+", "a*b", "[a-z]*$", "a{2,}", "[^a]", "b+"]) {
  for (const flags of ["y", "g"]) {
    const it = new RegExp(source, flags), f = new Function("re", "return (s, at) => { re.lastIndex = at; return re.test(s) + ':' + re.lastIndex; }; // " + made++)(it);
    let last = "";
    for (let i = 0; i < 60; i++) last = f(long, 65990) + f(long, i < 57 ? 65000 + i : i);
    console.log(flags, source, last, RegExp.leftContext.length);
  }
}
const re = /a+/y, round = () => { let s = ""; for (let i = 0; i < 400; i++) { re.lastIndex = i & 1; s = [re.test("baab"), re.lastIndex].join(); } return s; };
console.log(round()); re.compile("b|aa?", "y"); console.log(round()); re.compile("a", "g"); console.log(round()); re.compile("a", "y"); RegExp.input = "set"; console.log(round(), RegExp.input);
re.exec = () => null; console.log(round()); delete re.exec; console.log(round());
Object.defineProperty(re, "lastIndex", { writable: false }); try { console.log(round(), re.test("aa")); } catch (e) { console.log(e.name); }
{
  const it = /(a)(b)?/g, swap = at => void (at === 50 && it.compile("(x)|a", "g"));
  const late = at => { it.lastIndex = 0; const m = it.exec("-ab"); if (!m) return ""; swap(at); return m[1] + m[2] + (at >= 50 ? m.join() : ""); };
  let all = "";
  for (let at = 0; at < 60; at++) all += late(at);
  console.log(all.slice(90));
  const beyond = s => { const m = /(a)/.exec(s); return m ? m[2] : (/(q)/.exec(s) || [])[1]; };
  for (let i = 0; i < 60; i++) all = beyond("a") + beyond("b");
  Array.prototype[1] = "one"; Array.prototype[2] = "two";
  console.log(all, beyond("a"), beyond("b"));
  delete Array.prototype[1]; delete Array.prototype[2];
}
