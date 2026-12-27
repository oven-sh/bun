// Patterns that are used over and over. Takes the name of a case and a number of rounds.
let seed = 1;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[below(list.length)];
const some = (count, make) => Array.from({ length: count }, make);
const word = (length = 3 + below(6)) => some(length, () => pick("abcdefghijklmnop")).join("");
let sum = 0;
function note(result) {
  const text = JSON.stringify(result);
  for (let n = 0; n < text.length; n++) sum = (sum * 31 + text.charCodeAt(n)) | 0;
}

const CASES = {
  // Backtracking reads each of these texts many times.
  ambiguous(rounds) {
    const made = new RegExp("(?<!\\d)(.*?)(\\w+) ?(\\w+)=(?!x)(\\S{1," + (20 + rounds) + "})$", "u");
    for (let n = 0; n < 40 * rounds; n++) {
      const line =
        some(12, () => word()).join(pick([" ", " ", "é", "😀"])) + pick(["=1", "=x", "=a b", "=" + word(60)]);
      note([/^(.*)(.+) (\w*)(?:=1|;)$/.exec(line), made.exec(line), line.replace(/(?:\w+ ?){2}(=|é)/g, "<$1>")]);
    }
  },
  rules(rounds) {
    const words = some(60, () => word());
    const rules = words.map(w => new RegExp("(?:^|/)[^/]*" + w + "|\\b(" + word() + ")\\d", pick(["", "i"])));
    for (let n = 0; n < 40 * rounds; n++) {
      const path = some(8, () => (below(10) ? word() : pick(words).toUpperCase())).join(pick(["/", "/", "→"]));
      note(rules.findIndex(rule => rule.test(path)));
    }
  },
  // Each of these takes the place of one that has died.
  passing(rounds) {
    for (let n = 0; n < 30 * rounds; n++) {
      const end = word(4);
      const pattern = new RegExp("(\\w+)(\\w*)" + end + "$");
      for (let k = 0; k < rounds; k++) note(pattern.exec("abcdefgh" + end + pick(["", "!", "q"])));
    }
  },
  // There is no room for all of them.
  crowded(rounds) {
    const patterns = some(2500, () => new RegExp("(.*)" + word(2) + "(.+)" + word(2)));
    for (let n = 0; n < 4 * rounds; n++) {
      const text = word(20);
      note(patterns.filter(pattern => pattern.test(text)).length);
    }
  },
  // Nearly each character leads to a new state.
  states(rounds) {
    for (let n = 0; n < 200 * rounds; n++)
      note(/([ab]*)a([ab]{15})c/.exec(some(60, () => pick("ab")).join("") + pick("cd")));
  },
  // Backtracking is slow at the lines, but only looks at the end of the file.
  mixed(rounds) {
    const pattern = /(\w{1,8})(\w{0,8})(\w{0,8})\.(png|jpe?g)$/;
    const lines = some(100, () => some(8, () => word()).join("/") + pick([".png", ".gif"]));
    const file = (lines.join(" ") + " ").repeat(4 * rounds) + "a.jpg";
    for (let n = -rounds; n < rounds; n++) {
      for (const line of lines) note(pattern.test(line));
      if (n >= 0) note(pattern.exec(file));
    }
  },
  // An automaton tries both alternatives at once. It would not end if the inner lookaround read the rest of the file each time.
  nested(rounds) {
    const pattern = /^[^@]*$|(\w+)(\w*)(\w*)(?<=\w(?!.*#))\s*@/;
    const lines = some(100, () => some(8, () => word()).join("-"));
    const file = (lines.join(" ") + " ").repeat(4 * rounds);
    for (let n = 0; n < rounds; n++) {
      for (const line of lines) note(pattern.test(line + " @"));
      if (n >= rounds - 3) note(pattern.test(file));
    }
  },
  // Each round keeps a quarter of a megabyte, so old and new patterns meet old and new texts while the heap grows.
  growing(rounds) {
    const [patterns, lines, kept] = [[], [], []];
    for (let n = 0; n < rounds; n++) {
      kept.push(some(32, () => (word(8).repeat(1000) + n).toUpperCase()));
      if (patterns.length <= (8 * n) / rounds)
        patterns.push(new RegExp("(.*)(\\w+)" + word(2) + pick(["(\\w*)$", "(\\p{L}*)$"]), "u"));
      lines.push(some(8, () => word()).join(pick([" ", "→"])));
      for (const line of some(50, () => pick(lines))) note(patterns.map(pattern => pattern.exec(line)));
    }
    note(kept.map(texts => pick(texts).slice(-12)));
  },
  // Making room for such a text may collect.
  ropes(rounds) {
    const made = new RegExp("(.{0,30})(\\w+) (\\w{0," + (20 + rounds) + "})=key");
    const rest = word(40).repeat(500);
    for (let n = 0; n < 40 * rounds; n++) {
      const line = some(8, () => word()).join(pick([" ", "→a "])) + "=key";
      for (const pattern of [/(.{0,30})(\w+) (\w*)=key/, made]) note(pattern.exec(line + rest + n));
    }
  },
  // A search forgets where such a match has started.
  long(rounds) {
    for (let n = 0; n < 10 * rounds; n++) {
      const text = "-x ".repeat(below(20)) + "ab,".repeat(below(1000)) + pick(["!", "?", "あ!"]);
      note([/(?:(a)(b),)+あ?!/.exec(text), /(?:(x) -|a(b),){1,400}(?=[!?])/.exec(text)].map(match => match?.index));
    }
  },
};
CASES[process.argv[2]](+process.argv[3]);
console.log(sum);
