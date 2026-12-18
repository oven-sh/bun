// Many of the compiler's own words at once, as text and as names, around a program that uses much of the front end.

import type { Files, Random, Subject } from "./common";
import { magicNames, magicText } from "./magic";
import { isValidBody, until } from "./scopes";

/** None of them mentions a global. */
const USES = [
  "(function () { return typeof this; })()",
  "(function (a = 1) { return typeof this; })()",
  "(function (a) { a = $n; return arguments[0]; })(0)",
  "new (class extends (class { m() { return $n; } }) { #p = 1; #m() { return super.m() + this.#p; } q = this.#m(); })().q",
  "[...(function* () { yield* [$n]; })()][0]",
  "((s, v) => s.raw[0] + v)`a$" + "{$n}`",
  "(({ a, ...b }, [c, ...d]) => a + b.e + c + d)({ a: $n, e: 1 }, 'xy')",
  "/(?<g>a+)/.exec('a'.repeat($n)).groups.g",
  "(() => { try { null[$n]; } catch (e) { return e.name; } })()",
  "(() => { let s = ''; for (const k in { ['k' + $n]: 1, get g() { return 1; } }) s += k; return s; })()",
  "[void $n, $n / 0, typeof [][$n]].join()",
  "$made()",
];
const OF_SLOPPY = ["(() => { with ({ w: $n, m() { return this.w; } }) return w++, m(); })()", "($loose = $n)"];

export function words(r: Random): Subject {
  const has = r.features({
    sloppy: 0.45,
    texts: 0.5,
    imports: 0.6,
    eval: 0.15,
    package: 0.25,
    late: 0.5,
    nested: 0.3,
    builtins: 0.4,
  });
  const extension = r.word(has.sloppy ? "cjs cjs js" : "mjs js ts");
  const most = r.pick([10, 40, 200]);
  const names = [...new Set(magicNames(r, most))].filter(
    name => !/^(undefined|console|process|require|module|exports|__\w+name)$/.test(name),
  );
  const lines = has.texts
    ? r.times(most / 2, most, () =>
        until(
          () => `$all.push(() => ${magicText(r).replaceAll("$count", "$n")});`,
          line => isValidBody(line, false),
        ),
      )
    : names.map((name, n) =>
        r.pick([
          `${r.word("var let")} ${name} = ${n}; $all.push(() => ${name}++ + ${name});`,
          `const ${name} = { v: ${n} }; $all.push(() => ${name}.v);`,
          `function ${name}(a) { return a + ${n}; } $all.push(() => ${name}("fs") + ${name}.name);`,
          `var ${name} = f => f; var $f${n} = ${name}((a, b) => { let c = a; return () => c++; }); $all.push($f${n}(1), $f${n}(${n}));`,
          `class ${name} { static v = ${n}; constructor(a) { this.a = a; } } $all.push(() => new ${name}("./a.js").a + ${name}.v);`,
          `$all.push((${name} => () => ${name} += $n)(${n}));`,
          `{ const o = { ${name}: ${n} }; $all.push(() => { for (const k in o) return k + o.${name} + o[k]; }); }`,
          `{ const o = { ${name}(a) { return a + ${n}; } }; $all.push(() => o.${name}("fs")); }`,
        ]),
      );
  const uses = [...USES, ...(has.sloppy ? OF_SLOPPY : [])].filter(() => r.chance(0.6));
  if (has.eval) uses.push('eval("$n + " + $n)', 'eval("var $v = " + $n + "; $v")');
  const load = (name: string, from: string) =>
    has.sloppy ? `var ${name} = require("${from}");` : `import ${r.pick(["", "* as "])}${name} from "${from}";`;
  const heads = [
    ...(has.imports
      ? [load("$esm", "./other.mjs"), r.chance(0.5) ? load("$cjs", "./other.cjs") : "var $cjs = $esm;"]
      : []),
    ...(has.builtins ? [load("$path", "node:path"), load("$events", r.word("node:events node:stream"))] : []),
  ];
  if (has.imports) uses.push('$esm[$n ? "v" : "w"] + $cjs.v + $esm.f()');
  if (has.builtins) uses.push('$path.join("a", "" + $n) + (typeof $events.on, 1)');
  const body = [
    ...lines,
    "var $made = (k => () => ++k)(1);",
    ...uses.map(use => `$all.push(() => ${use});`),
    ...uses.map(use => `{ const early = ${use}; $all.push(() => early); }`).filter(() => r.chance(0.3)),
  ].join("\n");
  const text = `// @ts-nocheck // kept\n${heads.join("\n")}
var $all = [], $n = ${has.late ? "process.argv.length" : 2}; ${has.sloppy ? "module.exports = {};" : ""} // kept
${has.nested ? `(function () {\n${body}\n})();` : body}
$n = process.argv.length; for (const $f of $all) try { console.log("" + $f()); } catch ($e) { console.log("!" + $e.name); } // kept\n`;
  const place = has.package ? "node_modules/pkg/" : "";
  const files: Files = has.package ? { "entry.mjs": `import "pkg/main.${extension}"; // kept\n` } : {};
  files[`${place}main.${extension}`] = text;
  if (has.imports) {
    files[place + "other.mjs"] =
      "export let v = Math.abs(-1); export function f(a = 1) { return String(g()); } function g(a = 1) { return typeof this; } export default { v, f }; // kept\n";
    files[place + "other.cjs"] = "exports.v = Object.keys({ a: undefined }).length; // kept\n";
  }
  return { cases: [files] };
}
