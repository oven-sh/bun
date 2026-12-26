// Compares src/skim.ts with a parser, on what Bun prints for random programs. Nothing is built or run.
//
//   bun test/fuzzers/modules/skim.ts <first seed> <count>

import { parse } from "acorn";
import { cutsOf, matchesInCode } from "../../../src/skim";
import { Random } from "./common";

const ATOMS = [
  "mark",
  "of",
  "get",
  "1",
  "a.in",
  "a?.return",
  "this",
  "é",
  "a++",
  "{}",
  "[]",
  "function () {}",
  "class {}",
  "() => {}",
  "/mark'/",
  '/["/]mark`/g',
  "/=mark/",
  "/\\/{mark/",
  "'\\'\"`mark'",
  '"mark\\\\"',
  '"/*mark"',
  "`\\`mark\\$" + "{`",
  "t`mark\n//`",
];
const FORMS = [
  "@ / @",
  "@ / @ / @",
  "a /= @",
  "@.p",
  "@(@)",
  "@ + +@",
  "@ - @",
  "@ in @",
  "typeof @",
  "await @",
  "[...@]",
  "{ k: @ }",
  "@ ? @ : @",
  "async () => @",
  "new @",
  "++@.p",
  "@ < @",
  "`mark$" + "{@}'`",
  "async function* () { # yield @; }",
  "class extends @ { #in; m() { return this.#in / mark / 2; } }",
];
const STATEMENTS = [
  "@.p();",
  "var v = @;",
  "if (@) #",
  "if (@) # else #",
  "for (of of @) #",
  "for (const é of @) #",
  "for await (a of @) #",
  "while (@) #",
  "do # while (@);",
  "{ # # }",
  "try { # } finally { # }",
  "switch (@) { case @: # }",
  "{ function f() {} # }",
  "{ /*! mark' */ # }",
  "if (a) throw @;",
];

const [first, count] = process.argv.slice(2).map(Number);
const printers = [false, true].map(
  syntax => new Bun.Transpiler({ target: "bun", logLevel: "error", minify: { syntax } } as {}),
);
let [cases, wrong] = [0, 0];
for (let seed = first; seed < first + count; seed++) {
  const r = new Random(Number(Bun.hash.crc32(String(seed))));
  const fill = (form: string, depth: number): string =>
    form.replace(/@|#(?!in)/g, hole =>
      hole === "#"
        ? fill(depth > 0 ? r.pick(STATEMENTS) : STATEMENTS[0], depth - 1)
        : `(${depth > 0 && r.chance(0.6) ? fill(r.pick(FORMS), depth - 1) : r.pick(ATOMS)})`,
    );
  const marks: number[] = [];
  let text: string, starts: number[];
  try {
    text = r.pick(printers).transformSync(fill("# # var last = mark;", 1 + r.below(3)), "js");
    const onToken = (token: any) => token.type.label === "name" && token.value === "mark" && marks.push(token.start);
    starts = parse(text, { ecmaVersion: "latest", sourceType: "module", onToken }).body.map(s => s.start);
  } catch {
    continue;
  }
  // It does not expect a pattern to be divided or counted up or to follow "...await", or a quotient of "of" behind some keywords.
  if (/\.\.\.\w+ \/|\b(of|in|new) of \/|\+\+\/|\S\/ \/ /.test(text)) continue;
  const cuts = (cases++, cutsOf(text));
  const found = Array.from(matchesInCode(text, cuts, /mark/g), match => match.index);
  if (`${found}` !== `${marks}` || cuts.some(at => at && !starts.includes(at)))
    if (wrong++ < 200) console.log(seed, JSON.stringify(text));
}
console.log(`${cases} cases, ${wrong} wrong`);
process.exit(+(wrong > 0));
