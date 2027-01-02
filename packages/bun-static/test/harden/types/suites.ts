// Cases out of other people's tests: SUITE names a directory of test262 or of JSTests. Whether one passes does not matter here.
//
// Each has its own assertions, since shared ones would let all objects escape.

import { parse } from "acorn";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Random } from "./program";

const ROOT = process.env.SUITE!;
const files = [...new Bun.Glob("**/*.js").scanSync(ROOT)]
  .filter(name => !/Temporal|intl|_FIXTURE|escapes/.test(name))
  .sort();
const transpiler = new Bun.Transpiler({ loader: "js", target: "bun", deadCodeElimination: false });
const HELPERS = {
  "assert": "const assert = x => see§(x);",
  "assert_(sameValue|notSameValue)":
    "const assert_sameValue = (x, y) => see§(x) + see§(x === y), assert_notSameValue = assert_sameValue;",
  "assert_throws(Async)?":
    "const assert_throws = (_, f) => { try { return f(); } catch (e) { see§(e); } }, assert_throwsAsync = assert_throws;",
  "(assert_)?compareArray":
    "const compareArray = x => { for (let k = 0; k < x.length && k < 9; k++) see§(x[k]); return true; }, assert_compareArray = compareArray;",
  "verify[A-Z]\\w*":
    "const verifyProperty = (o, k) => see§(o[k]), verifyEqualTo = verifyProperty, verifyNotWritable = verifyProperty, verifyNotEnumerable = verifyProperty;",
  "Test262Error": "function Test262Error() {}",
  "asyncTest": "const asyncTest = f => f();",
  "testWithTypedArrayConstructors":
    "const testWithTypedArrayConstructors = f => (f(Uint8Array, x => x), f(Float64Array, x => x));",
  "DONE|print|no[A-Z]\\w*|gc|\\w+GC|drainMicrotasks": `const $DONE = () => {}, ${"print noInline noDFG noFTL noOSRExitFuzzing gc edenGC fullGC drainMicrotasks".replaceAll(" ", " = $DONE, ")} = $DONE;`,
  // The training ends in the first loop, so what follows is a surprise.
  "rounds": "let turns = 0; const rounds = () => { if (++turns > (late ? 3e4 : 290)) throw 0; return 300; };",
};

let at: number | undefined;
export function suite({ below }: Random) {
  const name = files[(at = ((at ?? below(files.length)) + 7919) % files.length)];
  let text = readFileSync(join(ROOT, name), "utf8");
  if (text.length > 2e4 || text.includes("negative:")) return;
  try {
    text = transpiler.transformSync(`(function () { ${text}\n})();`);
    parse(text, { ecmaVersion: "latest", sourceType: /\bawait\b/.test(text) ? "module" : "script" });
  } catch {
    return;
  }
  if (
    /§|\$262|\$vm|\b(eval|import|Function\(|with \(|load\(|sweep|createGlobalObject|random|now)|__[a-z]\w*\(/.test(text)
  )
    return;
  text = text.replace(/\bassert\./g, "assert_").replace(/\btestLoopCount\b|(?<=< )(\de[4-9]|\d+000)(?=;)/g, "rounds()");
  const helpers = Object.entries(HELPERS).filter(([names]) => new RegExp(`\\b(${names})\\b`).test(text));
  return `function run§(n) { // Alone. ${name}\nif (n > 1) return;\n${helpers.map(([, code]) => code).join("\n")}\n${text.replace(/\n+/g, "\n")}}`;
}
