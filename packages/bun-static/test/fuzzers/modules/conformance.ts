// The tests of test262 that test/test262.ts skips: sloppy code and modules. TEST262 names its directory.

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Files, Subject } from "./common";
import { isValidBody } from "./scopes";

const read = (path: string) => readFileSync(join(process.env.TEST262!, path), "utf8");
const bare = (text: string) => text.replace(/\/\*---[^]*?---\*\/|^\/\/.*\n/gm, "");
const harness = (...more: string[]) =>
  ["sta.js", "assert.js", ...more].map(name => bare(read(`harness/${name}`))).join("");
const find = (wanted: RegExp, unwanted: RegExp) =>
  [...new Bun.Glob("test/language/**/*.js").scanSync(process.env.TEST262)]
    .sort()
    .filter(path => wanted.test(read(path)) && !unwanted.test(read(path)));
let scripts: string[], modules: string[];

export function sloppy(): Subject {
  scripts ??= find(
    /^flags:.*noStrict/m,
    /^negative:|^flags:.*async|\$262|^includes:(?! \[(propertyHelper|compareArray).js\])|this\.\w+ =|globalThis/m,
  );
  return {
    cases: scripts
      .splice(0, 20)
      .map(path => ({ [path.slice(14)]: bare(read(path)) }))
      .filter(c => isValidBody(Object.values(c)[0], true)),
    isIrreducible: true,
    modes: ["open"],
    join: cases => ({
      "main.cjs": `module.exports = {}; ${harness("propertyHelper.js")};
        [${cases.map(c => `function () { ${Object.values(c)}\n}`)}].forEach((f, n) => {
          if (n < +process.env.FROM) return;
          try { f(); console.log("#" + n, "passed"); } catch (e) { console.log("#" + n, "STOPPED", String(e).split("\\n")[0]); }
        });`,
    }),
  };
}
export function linking(): Subject {
  modules ??= find(
    /^flags:.*module/m,
    /^negative:|\$262|import-defer|source-phase|import-bytes|^includes:|^flags:.*generated/m,
  );
  const path = modules.shift()!;
  modules.push(path);
  const files: Files = {
    "main.js": `import "./harness.js"; import "./${basename(path)}"; console.log("passed");`,
    "harness.js": `${harness()}; Object.assign(globalThis, { assert, Test262Error, $DONE: e => console.log("done", !e) }); export {};`,
    "package.json": '{"type":"module"}',
  };
  (function add(name: string) {
    if (name in files || !existsSync(join(process.env.TEST262!, dirname(path), name))) return;
    for (const [, other] of (files[name] = bare(read(join(dirname(path), name)))).matchAll(/["']\.\/([\w.-]+)["']/g))
      add(other);
  })(basename(path));
  return { cases: [files], isIrreducible: true, note: path, modes: ["front"] };
}
