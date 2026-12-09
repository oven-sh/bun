// Patterns that the compiler of patterns rewrites, or looks for in a way of their own
let seed = 7;
const r = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0), (seed >>> 8) % n);
const bits = ["a", "a", "b", "c", " ", " ", "1", "'", '"', "\\", "\n", "ab", "x", ".", "@", "=>", "(", ")", "A", "_", "  \n", "..", "\r\n"];
const ends = ["", "", "", "\u0100", "\u2028a", "\ud83d\ude00'", "\xa0b", "\udc00", "\ud800", "\x01", "\uffff"];
const made = Array.from({ length: 70 }, (_, i) => Array.from({ length: i % 5 ? r(12) : 30 + r(60) }, () => bits[r(bits.length)]).join("") + ends[r(ends.length)]);
const texts = ["", "a", "'", "''", "'a'", "'a\\'b'", `"a'b"`, "ab ab", "ab abc", "url(a)", "url('a)')", `url( "x" )`, "a@b.cc", ".a@b.cc", "a..b@c.dd", "a.b@c.d.ee",
  "aB1aaaaa", "ab1aaaaa", "x  \ny \t", "a => b", "\na\nb", "\ud83d\ude00", "a\udc00", "\udc00", "\ud83d\ude00\udc00", ...made];
const many = "(a)|(b)|(c)|(1)|( )|(')|(x)|(\\.)|(@)|(\\()";
const patterns = [
  /(?!\s)[\w\xa0-\uffff]/, /(?:(?!\s)[$\w\xa0-\uffff])+/, /(?=[ab])[^a]/, /(?!a)(?!b)\w/, /(?!a|b)\w+/, /(?![^])./, /(?!a)a|b/,
  /(["'])(?:\\.|(?!\1)[^\\\n])*\1/, /(["'])(?:(?!\1|\\).|\\[^])*(\1)?/, /(["'])(?:\\(?:\r\n|[^])|(?!\1)[^\\\r\n])*?\1/, /(.)(?!\1)./, /(.)(?!\1)./u, /(a)(?!\1)./i,
  /url\(\s*(['"]?)(.*?)\1\s*\)/, /(a?)b*\1c/, /(a?)(?!\1)b/, /(\w+)\s+\1\b/, /(\w*)\s+\1\b/, /([ab]+)[ a]*\1/, /(\w+)\s+\1/i, /(\S+) \1/u, /(?:(a)|b)\1c/, /\1(a)/,
  /(^|[^\w.])\bab/, /(?:^|'\s*|1 +)\b(?:ab|c)/, /(^|\s*)\b[ab ]/, /(^|[^$\w])[a-z]\w*(?=\s*=>)/, /'?[ab]\w*(?=\s*')/, /\w+(?=\()/, /\w+(?=\s*\()/,
  /(?:^|\n)a/, /(^|\n)[ ]*b/, /(?:^|[\r\n])\w+/m, /^[ \t]*(?=\S)/m, /[ \t]+$/m, /[ \t]+$/, /\s+$/, /a+$|c/, /\w+(?=\n)/, /^(?:a|b)+$/, /^(a*b*)*$/, /^(?=a)$/, /^a?b?c?1? ?'?$/,
  /[\x00-\x08\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?:[^\ud800-\udbff]|^)[\udc00-\udfff]/, /@|.=|..\(/, /@|[^]\udc00/u, /(?:^|.)@|\x01/,
  /.*?[^\\]'/, /[^]*?(?:(?=['\\]|\b_|$)|[^ ](?= {2,}\n))/, /'(.*?[^\\])'/, /[^c]*?\S1/, /.*?(?:.c|')/, /.*?(?:^|x)ab/, /(?:.*?[^a]b)+/, /.*?.\udc00/u,
  /(a)|(ab)|b+|(c)|[a-z]/, /(?:(a)1|\s+|(ab)|\w+|(')|)/, /(?:(a)|[ab]c|(\w)\2|\s|$)+?1/, new RegExp(many), new RegExp(`(?:${many})*?=|`), new RegExp(`${many}|(?:)`, "u"),
  /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9-]*\.)+[A-Z]{2,}$/i, /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)\w{8,}$/, /^(?=.*a)(?!.*b)/, /^(?!$)(?=(.*))a/,
  /^(?=a|$)(?!ab)\w*/, /^(?!a$|b)/m, /^(?=.*1)/s, /a(?=\s|$)/, /a(?!b|$)/, /(?:a(?!b))+c/, /\b(?=a)\w/, /^(?=.*a)|b/, /^(?<!x)(?=.*a)/, /^(?!)/, /^(?=)a/, /^(?![^]*)/,
];
const asks = (re, s) => re.test(s), show = JSON.stringify;
for (const re of patterns) {
  const [all, here] = [new RegExp(re.source, re.flags + "g"), new RegExp(re.source, re.flags + "y")];
  let sum = 0;
  const note = s => { for (let k = 0; k < s.length; k++) sum = (sum * 31 + s.charCodeAt(k)) % 1000000007; };
  for (let k = 0; k < 4200; k++) asks(re, texts[k % 12]);
  const own = new Function("re", "s", `return re.test(s); // ${re}`);
  for (const s of texts) {
    note(show([asks(re, s), RegExp.lastMatch, RegExp.$1, RegExp.rightContext, own(re, s), RegExp.leftContext, re.exec(s), s.search(re)]));
    note(show([s.match(all), RegExp.$2, s.replace(all, "-"), s.replace(all, "<$1$&$9>"), s.replace(all, (...a) => a.length + a[0]), s.split(re), s.split(all, 3)]));
    for (const at of [0, 1, 2, s.length >> 1, s.length - 1, s.length]) note(show([(all.lastIndex = at), all.exec(s), all.lastIndex, (here.lastIndex = at), here.exec(s)]));
    all.lastIndex = here.lastIndex = 0;
  }
  console.log(String(re).slice(0, 60), sum);
}
const long = "a1 b'x.@(".repeat(900);
console.log(long.match(new RegExp(many, "g")).length, RegExp.$9, RegExp.lastMatch, long.replace(new RegExp(many, "g"), "").length, long.split(new RegExp(many)).length);
