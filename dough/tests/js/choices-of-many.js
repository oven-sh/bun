// Patterns that are a choice of many, before and after they have been compiled again
let seed = 11;
const r = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0), (seed >>> 8) % n), out = [], hash = (h, s) => { for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const words = "if in of do as for let new try var get set else case this void with from null true enum async await break catch class const false super throw while yield delete export import return static switch typeof default extends finally continue debugger function".split(" ");
const odd = ["(?:^|[^g])news(?!x)", "(?<! cu)bots?(?:\\b|_)", "@[a-z][\\w-]+\\.", "\\(\\)", "\\b\\d{3}\\b", "^<", "^ab+", "x$", "q(?=u)", "[é\\u0100]z", "a?b?cd", "(k)\\1", "z{2,}", "\\s\\s+y", "w.w", "[^\\w\\s]{2}!", "\\ud83d\\ude00", "j", "(?:m|nn)o+p", "$^", "e\\b"];
const bits = [...words, " ", " ", " ", "\n", "news", "gnews", "bot", " cubot", "bots_", "@a-b.", "()", "123", "1234", "<", "abb", "x", "qu", "q", "éz", "cd", "acd", "kk", "zzz", "  y", "w-w", "##!", "j", "mop", "nnoop", "E", "IF", "Class", "_", "."];
const ends = ["", "", "", "Āz", "😀", "\ud83d", " x", "i", "if", "d"];
const text = n => Array.from({ length: n }, () => bits[r(bits.length)]).join(r(3) ? "" : " ") + ends[r(ends.length)];
const around = [s => s, s => `\\b(?:${s})\\b`, s => `(${s})`, s => `(^|[^.])\\b(?:${s})`, s => ` (?:${s})`, s => `(?:${s})(?=\\s)`, s => `(?<![\\w$])(?:${s})`, s => `(?:${s})+`, s => `[(.]?(?:${s})`, s => `ab(?:${s})|c(?:${s})`];
for (let k = 0; k < 150; k++) {
  const parts = Array.from({ length: 6 + r(40) }, () => (r(5) === 0 && k % 3 ? odd[r(odd.length)] : words[r(words.length)])).filter((p, i, all) => !p.includes("\\1") || (k % 10 === 0 && all.slice(0, i).every(q => !q.includes("(k)"))));
  const source = around[k % 10](parts.join("|")), flags = ["", "i", "g", "m", "gi", "u", "y", "gu", "s", "gm", "iu"][r(11)], p = new RegExp(source, flags), long = k & 1 ? "" : text(900);
  let h = 0;
  const all = s => { p.lastIndex = 0; const m = p.exec(s); h = hash(h, m ? m.index + m.join() : "-"); p.lastIndex = r(s.length + 1); h = hash(h, p.test(s) + "" + p.lastIndex + s.search(p) + s.replace(p, "[$&]").length + s.split(p, 5) + s.match(p)?.length); };
  if (long) all(long);
  for (let i = 0; i < 120; i++) all(text(r(9)));
  out.push(k + " " + flags + " " + h);
}
const written = { test: s => /if|do|new|try|var|else|case|this|void|while|yield|class/.test(s), exec: s => /\b(in|of|as|for|let|get|set|with|from|null|true|enum)\b/.exec(s)?.index, all: s => s.replace(/async|await|break|catch|const|false|super|throw|q(?=u)|\d{3}/g, "-").length,
  fold: s => /news|bots?|kk|zzz|mop|class|if|e\b/i.test(s), here: s => /if|do|new|try|var|else|case|this|void|(\s+)/y.exec(s)?.[0], match: s => s.match(/delete|export|import|return|static|switch|typeof|j|Āz/g)?.length };
for (const [name, f] of Object.entries(written)) { let h = 0; for (let i = 0; i < 3000; i++) h = hash(h, String(f(text(i < 2990 ? r(4) : 300)))); out.push(name + " " + h); }
console.log(out.join("\n"));
