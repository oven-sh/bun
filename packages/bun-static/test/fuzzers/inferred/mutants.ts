// Programs of the repository's own corpus with a few changes. Only those that use nothing of the host but the console are taken.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EDGES, Random } from "./programs";
import { isExpression, isStatement, nodesOf, parsed } from "./reduce";

/** Any other directory of directories of programs. Those are not vetted, so they need a sandbox. */
const corpus = process.env.FUZZ_CORPUS;
const root = corpus ?? join(import.meta.dir, "../../../../../test/aot/parallel");
const known = readFileSync(join(import.meta.dir, "../../known-failures.txt"), "utf8");
const OF_OTHERS =
  /\b(import|require|process|Bun|eval|Function|globalThis|stack|message|Date|performance|random|WeakRef|FinalizationRegistry|Worker|fetch|Intl|module|exports|__proto__)\b|\b(Object|Array|String|Number|RegExp|Promise|Map|Set)\.prototype\b(?!\.\w+\.call)/;
/** An object with millions of references becomes immortal. */
const SATURATES_COUNT = /Array\(\d{7}/;
const VALUES = [
  "undefined",
  "null",
  "NaN",
  "-0",
  "0.5",
  "-1",
  '""',
  '"1"',
  "true",
  "[]",
  "{}",
  "[1, , 2]",
  '"z" + Z_',
  ...EDGES.slice(0, 12),
];
const OPERATORS = ["+ - * / % & | ^ << >> >>>", "< <= > >= == != === !==", "= += -= ||= ??= &&="].map(s =>
  s.split(" "),
);
let files: string[];

export function mutant(seed: number): string {
  const random = new Random(seed);
  files ??= [...new Bun.Glob("*/*.{ts,mjs}").scanSync(root)].filter(f => !known.includes(f)).sort();
  const transpiler = new Bun.Transpiler({ loader: "ts", target: "bun" });
  let source = "";
  while (!source || (!corpus && (source.length > 12e3 || OF_OTHERS.test(source))) || SATURATES_COUNT.test(source))
    try {
      source = transpiler
        .transformSync(readFileSync(join(root, random.pick(files)), "utf8"))
        .replace(/\.message\b/g, ".name")
        .replaceAll("process.argv.length", "(Z_ + 2)");
      parsed(source);
    } catch {
      source = "";
    }
  for (let left = 2 + random.below(12); left--;) {
    const nodes = nodesOf(parsed(source));
    const text = (n: any) => source.slice(n.start, n.end);
    const fits = random.chance(0.3)
      ? (n: any) => isStatement(n) && !/Declaration/.test(n.type)
      : (n: any) =>
          isExpression(n) &&
          n.parent.property !== n &&
          n.parent.callee !== n &&
          n.parent.id !== n &&
          n.name !== "console";
    const all = nodes.filter(fits);
    if (!all.length) continue;
    const at = random.below(all.length);
    const [n, near] = [all[at], all[at + random.below(17) - 8] ?? all[at]];
    const other = random.chance(0.5) ? text(near) : random.pick(VALUES);
    const operators = n.left && OPERATORS.find(list => list.includes(n.operator));
    const changed = isStatement(n)
      ? random.pick([
          ";",
          `{ ${text(n)} ${text(near)} }`,
          `{ ${text(near)} ${text(n)} }`,
          `for (let r_ = 0; r_ < 2; r_++) ${text(n)}`,
          `try { ${text(n)} } finally { ${text(near)} }`,
          `if (++T_ & 1) ${text(n)}`,
        ])
      : operators && random.chance(0.5)
        ? `(${text(n.left)} ${random.pick(operators)} (${text(n.right)}))`
        : random.pick([
            `(${other})`,
            `(Z_ ? (${other}) : (${text(n)}))`,
            `(++T_ % 3 ? (${text(n)}) : (${other}))`,
            `[${text(n)}, ${other}][Z_]`,
            `(() => (${text(n)}))()`,
          ]);
    const next = source.slice(0, n.start) + changed + source.slice(n.end);
    try {
      source = (parsed(next), next);
    } catch {}
  }
  const statements = parsed(source).body.map((n: any) => {
    const text = source.slice(n.start, n.end);
    return /Declaration/.test(n.type)
      ? text
      : `try { ${text} } catch (e) { console.log(e instanceof Error ? e.name : typeof e); }`;
  });
  statements.splice(random.below(statements.length), 0, "Z_ = process.argv.length - 2;");
  return `let Z_ = 0, T_ = 0;\n${statements.join("\n")}`;
}
