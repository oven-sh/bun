// The test expects the guesses that the comments have.
import { table } from "./show.mjs";

var NUMBER = "\\d+";
var NAME = /[a-z]\w*/i;
var WORDS = ["if", "else"];
var TOKENS = { space: /\s+/, sign: /[/+-]/ };
var RULES = [
  { name: "number", text: NUMBER },
  { name: "word", text: NAME.source },
];
var changed = "a";
var circular = circular + "a";

function local() {
  let digit = "[0-9]";
  let pair = digit + digit;
  return () => new RegExp(pair, "y"); // guess: y/[0-9][0-9]
}
const makers = [
  () => new RegExp("^" + NUMBER + "$"), // guess: /^\d+$
  () => RegExp(`(${NAME.source})=(${NUMBER})`, "mg"), // guess: gm/([a-z]\w*)=(\d+)
  () => new RegExp(NAME, NAME.flags + "g"), // guess: gi/[a-z]\w*
  () => new RegExp(String.raw`\b(?:${[...WORDS, "do"].join("|")})\b`), // guess: /\b(?:if|else|do)\b
  () => new RegExp("x y".split(" ").join("|").concat("{", 1, "}"), "d"), // guess: d/x|y{1}
  () => new RegExp(RULES.map(rule => `(?<${rule.name}>${rule.text})`).join("|")), // guess: /(?<number>\d+)|(?<word>[a-z]\w*)
  () => new RegExp(Object.keys(TOKENS)[0] + "|" + TOKENS.sign.source), // guess: /space|[/+-]
  () => new RegExp("1/2"), // guess: /1/2
  () => new RegExp("1\\/2"), // guess: /1\/2
  () => new RegExp(""), // guess: /
  () => new RegExp("\\p{Script=Hiragana}", "u"), // guess: u/\p{Script=Hiragana}
  () => new RegExp("[\\q{if|x}]", "v"), // guess: v/[\q{if|x}]
  () => new RegExp(changed + "+"), // guess: /a+
  local(),
  () => new RegExp(circular),
  () => new RegExp("(" + NUMBER),
  () => new RegExp(NUMBER, "gg"),
  () => new RegExp(),
  (NUMBER = "x") => new RegExp(NUMBER + "?"),
];

setTimeout(() => {
  changed = "x";
  const texts = ["", "12", "x=1/2", "else If y=34\nz=5", "\u3042 do 56"];
  table("made", make => [String(make()), make().source, make().flags, make() === make()], makers);
  table(
    "used",
    (make, text) => {
      const re = make();
      return [
        re.exec(text),
        re.lastIndex,
        re.test(text),
        text.replace(re, "<$&$1>"),
        text.split(re),
        text.match(re)?.indices,
      ];
    },
    makers,
    texts,
  );
});
