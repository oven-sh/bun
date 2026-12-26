// Cases that are written by hand, for the steps of the solver that could be left out without a few hundred probes noticing.
//
// «a|b» makes a case for each alternative, ⟨3|x#⟩ is "x0x1x2", and what is in front of " ^ " goes to the top level.

import { parse } from "acorn";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const WORDS: Record<string, string> = {
  F: "(function (x) { return see§(this), see§(x), {}; })",
  N: "({ toString: () => 1 })",
  T: "({ then(go) { see§(this), go(1n); } })",
  see: "see§",
  hide: "far.hide",
};
function variantsOf(line: string): string[] {
  const [all, choices] = /«(.*?)»/.exec(line) ?? [];
  return all ? choices!.split("|").flatMap(choice => variantsOf(line.replace(all, () => choice))) : [line];
}
/** A class that is made only once has another layout, and other private names. */
function alsoAtTop(line: string) {
  if (!/^(class|function) A\b/.test(line)) return line;
  const text = line.replace(/\b[AB]\b/g, "$&§");
  const { body } = parse(text.replaceAll("§", "0"), { ecmaVersion: "latest", sourceType: "module" });
  const { start } = body.find(n => !/^(Class|Function)/.test(n.type))!;
  return [line, `${text.slice(0, start)} ^ ${text.slice(start)}`];
}
const CASES = readFileSync(join(import.meta.dir, "rules.txt"), "utf8")
  .replace(/⟨(\d+)\|(.*?)⟩/g, (_, count, text) =>
    Array.from({ length: +count }, (_, n) => text.replace("#", n)).join(""),
  )
  .replace(/\b([FNT]|see|hide)\b/g, word => WORDS[word])
  .match(/^[^#\n].*/gm)!
  .flatMap(variantsOf)
  .flatMap(alsoAtTop)
  .map(line => {
    const [body, top = ""] = line.split(" ^ ").reverse();
    return `${top} async function run§() { try { ${body}\n} catch {} }`;
  });

export const rule = () => CASES.shift() ?? null;
