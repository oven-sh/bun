// Patterns in machine code, and random ones for the interpreter. Each line is a digest of many results.

let seed = process.argv.length + 7 * +(process.argv[2] ?? 0);
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % n;
const pick = list => list[below(list.length)];
const ATOMS =
  "a b c ab abc abcab / . . [^a] [^/b] [ab] [^] \\w \\s \\S \\0 \\x01 \\x7f é ÿ я [яё-ѓї日] [ё-ѓїљ-ќ] \\n".split(" ");
const COUNTS = ["", "", "", "", "*", "+", "?", "*?", "+?", "{2}", "{1,3}"];
// No repetition is inside of another, so that no search reaches a limit.
function source(depth, repeats) {
  let out = "";
  for (let n = 1 + below(depth ? 2 : 3); n > 0; n--) {
    const [kind, count] = [below(depth < 2 ? 11 : 6), repeats ? "" : pick(COUNTS)];
    if (kind < 5) out += pick(ATOMS) + count;
    else if (kind < 6) out += pick(["^", "$", "\\b", "\\B"]);
    else if (kind < 8) out += pick(["(?=", "(?!", "(?!", "(?<=", "(?<!"]) + source(depth + 1, repeats) + ")";
    else if (kind < 10) out += pick(["(", "(?:"]) + source(depth + 1, repeats || !!count) + ")" + count;
    else out += pick(["(?:[^ab]|a.)", "(?:ab|[^a])", "(?:(?!(?:^|/)a).)"]) + count;
  }
  return below(4) || repeats ? out : out + "|" + source(depth + 1, repeats);
}
const UNITS = [..."aabbc/ \n\0\x01\x7féÿ", "abc", "c".repeat(15), "c".repeat(37), "я", "ї", "日", "\u2028", "😀"];
function digest(pattern) {
  let hash = 0;
  for (let round = 0; round < 500; round++) {
    let s = "";
    for (let n = below(10), count = UNITS.length - 5 * below(2); n > 0; n--) s += UNITS[below(count)];
    pattern.lastIndex = s.includes("😀") ? 0 : below(3);
    const match = pattern.exec(s);
    const result = match ? match.index + JSON.stringify(match) : "";
    if (process.argv[3] === pattern.source) console.log(round, JSON.stringify(s), result);
    for (let n = 0; n <= result.length; n++) hash = (Math.imul(hash, 31) + (result.charCodeAt(n) | 0)) | 0;
  }
  console.log(pattern.source, pattern.flags, hash);
}

for (const pattern of [
  /a(?:[^ab]|b.)*a/,
  /(?:ab|[^a])+/,
  /a[^]*?bc/,
  /^(?:(?!(?:^|\/)a).)*?$/,
  /\p{L}+/u,
  /.*c/u,
  /(?<![ab])c(?!ab|c)/,
  /(?=(a|ab)c)\w+/,
  /(?!(?=.*b)a)\S\S/,
  /cccca|abc\wя|ÿÿ/,
  /[ё-ѓїљ-ќ]\s/,
  // These came from the generator above.
  /\x01?(?:a(?:ab[яё-ѓї日]))+abc/i,
  /([ё-ѓїљ-ќ]*?)(?:ab|[^a])/,
  /\0+?.+(?:(?:$))+?/y,
  /(?:ab|[^a])+?\w(?:[^ab]|a.)?|\B|\b\n+|.{2}[яё-ѓї日]/y,
  /(?=(?:[ab])*(?:[^ab]|a.))b(é.)*?/u,
  /$|[ё-ѓїљ-ќ]*?\x01*/s,
  /(?:я*?ÿ{2})(?:ab|[^a]){1,3}(?<!(\w\b){1,3})/u,
  /(?:(?:cabc))*\x01.+|(?:ab|[^a])*?/m,
  /é(?:(?!(?:^|\/)a).)*?[^a]/y,
  /я*?((?:[^ab]|a.)*)/s,
  /[ab]+?[^/b]+(?!(?<=\x01{2}é|\b|b))/g,
  /(?<=abcab+(a*)|ab+?[^]?|abc)(?!$[^/b]{2})/i,
  /(?:[^/b])*?(?<!..+?)é/y,
  /(?<=(?<!\B))\0{2}/g,
  /(?!(\s){2}(\x01[^]){1,3}|é{1,3}|c*?é{2})[^a]^|ÿ*/g,
  /.{2}(?:\s*)(?<!(?:(?!(?:^|\/)a).)*(?![ё-ѓїљ-ќ]*))/u,
  /(\x7f)+(?<!c*(?:[^]{2}abcab?))/m,
  /[^a]{1,3}a*(\/*?(\w){1,3})/u,
  /(?!.?(?:ab|[^a])*)\/+/i,
  /(?<!(?<![ё-ѓїљ-ќ])|^)abcab/,
  /(?:(?!(?:^|\/)a).)+?(?![^/b]*?)\n|(?<=.?|[ab]|я*?)[^a]*?/m,
  /abcab{1,3}(?:(?!(?:^|\/)a).){1,3}|(я){2}$|abé+/s,
  /(?=(?:[^ab]|a.)\n)(?!(abcab\0){2}(?<=.)|\n+)/m,
  /((?:(?!(?:^|\/)a).)(\n))+?a{2}(?:.[ab])*/g,
  /[ё-ѓїљ-ќ][^/b]*?abcab+/u,
  /(?:[^ab]|a.)+?[ё-ѓїљ-ќ]?/m,
  /\x7f(?:[^/b]+)(?!\w*?)/y,
  /\x7f*?|abcab?\x7f+/u,
  /я+?|[ё-ѓїљ-ќ]{2}ab/,
  /\w{1,3}(?<=(?:.{1,3}\S))(?:[^ab]|a.){2}/,
  /[^]*(?!\s[^/b]*?)\b/s,
  /(?!(?=\b))|(?<=я|[ё-ѓїљ-ќ]abc*?).+?|^/u,
  /\x7f{1,3}(?:(abc))*|(.)+?([^])?|abcab*abcab+/,
  /^.?|(?:[ab]\x01)*?(?:яя)+?/g,
  /(?:(?<![ab]{1,3}|éя+))a{2}ÿ{1,3}/s,
  /$(\n)+?é|(?![ё-ѓїљ-ќ])a?/g,
  /ÿ(?!(c\b)+?c)(?:[^/b]*)/g,
  /(?!я[яё-ѓї日])([^/b]){2}/y,
  /(?=(?=^|[яё-ѓї日])[ё-ѓїљ-ќ])/g,
  /abcababcab((?![^]ab)(?:(?!(?:^|\/)a).))?/,
  /$(?:[^ab]|a.)+?(?<=.)/y,
  /(?<=(?:ab|[^a])+(?<!\x01+?)|ab{1,3})[^]+/y,
  /\0(?<=(\wb{1,3})(?<![^a]{2}|\B\b))/m,
  /\s{2}|\x7f{1,3}(?:\x7fc)*|\x7f/i,
  /\n{1,3}(?!(?:abc$)*)(?:ab|[^a]){2}|ÿ+?/,
  /(?:(?:\x01\B)ÿ)+?\x01{1,3}^/u,
  /\S+[^a]*(?!(?!\/))/i,
  /(?:é)(.){1,3}(?<![^a]+?$|.+\0+?)/,
  /(?<=(^abcab)(\n)+?|[^/b]*ÿ+|\n+?)\x01/m,
  /(\S)+?((?:\b)(?=[^a][^a]))*(?:ab|[^a]){2}/,
  /(?:(\w\w)[ab]){1,3}|(?!\n*?|a|ÿ\S)|\b[^a]{1,3}|\x7f*b?|é/u,
  /[^a]+?[^a]|[ab]{2}(?:[^ab]|a.){2}/i,
  /[яё-ѓї日](?!$|\bÿ?|abc{1,3}\/)/u,
  /.?(?:abc([яё-ѓї日]+?|[^]ÿ*?|abcab*\x01+?))/m,
  /[^]+?((?!c?)(?:ab|[^a]))\B/m,
  /ÿ+((?:ab|[^a]))+?/,
  /(?:ab|[^a])[ab]?(?!.(?:(?!(?:^|\/)a).)?)/m,
  /\s((ab\w))*?^|abcab{1,3}abc*?/,
  /.*?[^/b](?!(?:я+a)[ab]+)/s,
  /\b|(?!\x01)(я.)+/y,
  /\w+?(?:ab|[^a])(?:ab|[^a])*/,
  /ÿ*a*?(?!\n*.*?)|(\/)+|[яё-ѓї日]+|[ё-ѓїљ-ќ]?/g,
  /(abc+(?:c)?)é(?!(?:abca)*?)/g,
  /\x7f?((?:[^]я))(?:(?:\w\S))*/m,
  /ab+?|(\w{2}\w+?)/y,
  /(?:[ё-ѓїљ-ќ]b)*?\w\b|[ё-ѓїљ-ќ]?ÿ{2}|я+?/i,
  /(?<=abcab*|\0{1,3}é{1,3})^[ё-ѓїљ-ќ]?/i,
  /(?:(?!(?:^|\/)a).)+(?:[^ab]|a.)/s,
  /(?<=(?:$é)+(?<=\/)|a*)(?:(?![яё-ѓї日]\x7f)(?!.\0))+?/i,
  /.*?(?:(?![^])(?:ab|[^a]))?\S*?/i,
  /a+(?:(?=c[ё-ѓїљ-ќ])[^])+/y,
  /(?!b{2})(?:(?:ab|[^a])*?abc|\/[ab]|abcab{1,3}[яё-ѓї日])[ab]*/,
  /(?:(?:ab)*?ab*?)я/u,
  /[яё-ѓї日]*(.+?[^]*)/s,
  /\B(?!(?=[ё-ѓїљ-ќ]+|.{1,3}))/g,
  /\B|(?:[^ab]|a.)(?<=\b)/,
  /(?:(?!(?:^|\/)a).)(?:[^ab]|a.){2}/,
  /(?<=\/(?!.\w)|abc+|$^|\/|c{2}\s)|\b(?!\0\0+|[^a]b|\x01*?)|./m,
  /(([ab]\n){2}|[^]{2}\s)(?!(\S))c/g,
  /abcab{1,3}((?!\x7f?)(?=ab))/,
  /(?=(?:\s){1,3}я)(\/|\w$)\x7f*|(?:a)+é?|\b/s,
  /\/*?(?!(?=[ab])abcab*?)[ab]/,
  /(?=(?!ÿ.))|(?<=\/\/)/,
  /я{2}(?:(?=c[ab]))?abc/,
  /((?!$)b)+?(?!(?<=[ё-ѓїљ-ќ]{2}ab)).+/m,
  /(?:[ё-ѓїљ-ќ]*?(?<=ÿ[ё-ѓїљ-ќ]*|abc))|[^a]*/,
  /[ab]*?(?:(?!(?:^|\/)a).){1,3}|я/s,
  /(?:(?:(?!(?:^|\/)a).)(?:[^ab]|a.){2})(?<=(?:(?!(?:^|\/)a).)abc)/g,
  /\s+abcab{1,3}(?:(?!(?:^|\/)a).)?|(?:\0)/i,
  /\0*\x7f+(?=.?(é){2})/y,
  /a+|[ё-ѓїљ-ќ]*?|ÿ*\/+/u,
  /(\B\n)+(?:(?!(?:^|\/)a).)?[ab]|([яё-ѓї日])+/m,
  /((?:$))+[яё-ѓї日]ab?/y,
  /(?:(?:(?!(?:^|\/)a).))+?\bc?/m,
  /(?:\s)*?[^/b]*|\b|\0{1,3}\w/y,
  /\s+?(?<=[ab]+b+?)((?=é{1,3})\n*)|(?:.|é.+)\/*?/u,
  /(?:ab|[^a])*?\x7f{1,3}c{1,3}|[яё-ѓї日]{1,3}/,
  /[ё-ѓїљ-ќ](.){2}(\B\n)*?/i,
  /(?<=(?:a)*|\w+?|.)ab{1,3}(b|[^a])/g,
  /(?:(?=[^a]{1,3}é+?|[ё-ѓїљ-ќ]*?)[^/b])(?<=c+)|é?/g,
])
  digest(pattern);
for (let n = 0; n < 250; n++) digest(new RegExp(source(0, false), pick(["", "", "g", "y", "m", "i", "s", "u"])));
