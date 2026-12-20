// Random texts from grammar.txt.

import { readFileSync } from "node:fs";
import { randomFrom } from "../parts/programs";

/** A body for `Function`, a script for `eval`, or a body that is only parsed. */
export type Case = [how: "call" | "eval" | "parse", text: string];

const RULES = new Map(
  readFileSync(import.meta.dir + "/grammar.txt", "utf8")
    .split(/^= /m)
    .slice(1)
    .map(rule => rule.trim().split(/\n| ¦ /))
    .map(([name, ...productions]) => [name, productions]),
);
const NEEDS = /^\[(\w+)\]: /;
const OF_ARROWS = ["arguments", "target", "method", "derived"];
const TOKEN = /"[^"]*"|'1'|\/a\[\/\]\/g|\d*\.\d(e-1)?|`a?\$\{|\}b\$\{|\\n|\/\*\*\/|[\w#$]+|[-+*/%&|^<>=!?.]+|\S/g;

function isValid([how, text]: Case) {
  try {
    Function(text);
    return how !== "eval" || !/new\.target/.test(text);
  } catch {
    return false;
  }
}

/** Of brackets. Deeper texts take long and find nothing more. */
const MAX_DEPTH = 14;
function depthOf(text: string) {
  let depth = 0;
  return Math.max(...text.match(/[()[\]{}]/g)!.map(mark => ("([{".includes(mark) ? ++depth : --depth)));
}

/** Half of them are damaged, and then mostly invalid, which starts the engine. With an even seed, those come last. */
export function casesOf(seed: number, count: number): Case[] {
  const random = randomFrom(seed);
  const below = (n: number) => Math.floor(random() * n);
  const weights = new Map<string, number>();
  const weightOf = (p: string) =>
    weights.getOrInsertComputed(p, () => (0.05 + random() ** 3) * (NEEDS.test(p) ? 3 : 1));
  let budget = 0;

  function choose(rule: string, place: string[]) {
    const options = RULES.get(rule)!.filter(p => !NEEDS.test(p) || place.includes(NEEDS.exec(p)![1]));
    if (budget-- < 0 && !/^(v|n|p|op|atom|relation|kind|private|leave|mode)$/.test(rule)) return options[0];
    let left = random() * options.reduce((sum, p) => sum + weightOf(p), 0);
    return options.find(p => (left -= weightOf(p)) <= 0)!.replace(NEEDS, "");
  }
  function expand(text: string, outer: string[]): string {
    const places = [outer];
    return text.replace(/@([a-zA-Z]+)|«([\w ]+): |»/g, (_, rule, entered) => {
      let place = places.at(-1)!;
      if (rule) return expand(choose(rule, place), place);
      const words = entered?.split(" ");
      if (words?.includes("own")) place = [...place.filter(word => word === "class"), "target"];
      else if (words?.includes("fn")) place = place.filter(word => word === "class" || OF_ARROWS.includes(word));
      words ? places.push([...place, ...words]) : places.pop();
      return "";
    });
  }
  function valid(): Case {
    const how = below(6) ? "call" : "eval";
    const place = how === "call" ? ["return", "target"] : [];
    let text = below(3) ? "" : '"use strict"; ';
    text += `${how === "eval" || below(2) ? "let" : "var"} a = 1, b = "b", c = record(), d = [1, 2], f = log;`;
    for (let left = 1 + below(3); left;) {
      budget = 5 << below(6);
      const longer = `${text} ${expand("@top", place)}`;
      if (depthOf(longer) <= MAX_DEPTH && isValid([how, longer])) ((text = longer), left--);
    }
    return [how, how === "call" ? `${text} log(a, b, c, d, f);` : text];
  }
  function damaged([how, original]: Case): Case {
    const tokens = original.match(TOKEN)!;
    for (let left = 1 + below(2); left; left--) {
      budget = 3;
      const [at, added] = [24 + below(tokens.length - 24), below(6) ? expand("@token", []) : "\n"];
      if (below(8)) tokens.splice(at, below(2) * (1 + below(2)), below(4) ? added : "");
      else tokens.splice(at, 0, "(", ...tokens.splice(at, 1 + below(5)), ")");
    }
    const text = tokens.join(" ");
    const mayNotEnd = /\b(for|while|async|then)\b/.test(text);
    // It must not delete a tool either, since the next case needs that.
    return [mayNotEnd || /\b(import|eval)\b|delete[\s(]+\w\w/.test(text) ? "parse" : how, text];
  }
  return Array.from({ length: count }, (_, n) => {
    if (n % 10 === 0) weights.clear();
    return (seed % 2 ? n % 2 : n < count / 2) ? valid() : damaged(valid());
  });
}
