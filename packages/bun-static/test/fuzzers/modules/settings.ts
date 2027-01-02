// Statements that --sealed leaves to run time store to objects, which declarations of any module read.
// WITH=hidden adds stores that the build only sees by running them. Those may break its rule, so they are for comparing two compilers.

import type { Files, Random, Subject } from "./common";
import { together } from "./states";

/** How it is made, read and changed. @ is the object, and # a number. */
const KINDS = [
  ["const @ = { n: # };", "({ ...@ }).n", "@.n = #", "@.n += #", "Object.assign(@, { n: # })", "[@.n] = [#]"],
  ["const @ = { db: { n: # } };", "Object.values(@.db)[0]", "@.db.n = #", "@.db = { n: # }"],
  ["const @ = {};", "Object.keys(@).length", '@["k" + #] = 1'],
  ["const @ = [#];", "(@.length + @.at(-1))", "@.push(#)", "@[0] = #"],
  ["const @ = new Map([[1, #]]);", "@.get(1)", "@.set(1, #)"],
  ["class @ { static n = #; m = @.n; }", "new (@)().m", "@.n = #"],
  ["function @() {} @.prototype.n = #;", "new (@)().n", "@.prototype.n = #"],
];

function program(r: Random): Files {
  const has = r.features({ hidden: 0, calls: 0.3, input: 0.4, constants: 0.3 });
  const files: Files = { "main.mjs": "" };
  const exported: { kind: string[]; way: string }[][] = [];
  let count = 0;
  const ids = r.times(2, 5, n => n);
  for (const n of ids) {
    const others = ids.filter(k => k < n && r.chance(0.6));
    const lines = others.map(k => `import * as m${k} from "./m${k}.mjs";`);
    const known = others.flatMap(k => exported[k].map(({ kind, way }) => ({ kind, way: `m${k}.${way}` })));
    const [foreign, numbers] = [known.length, [] as string[]];
    const fill = (text: string, way: string, by = number): string =>
      text.replaceAll("#", () => `(${by()})`).replaceAll("@", way);
    const read = ({ kind, way } = r.pick(known)) => fill(kind[1], way);
    const number = (): string =>
      r.choose(
        [3, () => `${r.below(1e4)}`],
        [known.length && 2, read],
        [numbers.length && 2, () => r.pick(numbers)],
        [has.input && 0.3, () => "process.argv.length"],
      );
    r.times(2, 7, () => {
      const [name, fresh, { kind, way } = { kind: [], way: "" }] = [`v${count++}`, r.pick(KINDS), r.pick(known)];
      const change = (to = way, by = number) => fill(r.pick(kind.slice(2)), to, by);
      const declare = (text: string, kind: string[], way: string) => (known.push({ kind, way }), "export " + text);
      // An alias that is left hides its object.
      const isDirect = !!way && (has.hidden || !way.includes("alias"));
      const unique = () => `${number()} + ${1e4 * count}`;
      const line = r.choose(
        [3, () => declare(fill(fresh[0], name), fresh, name)],
        [!!way && 1, () => declare(`const ${name} = { alias: ${way} };`, kind, name + ".alias")],
        [!!way && 3, () => [`const ${name} = ${read()};`, numbers.push(name)][0] as string],
        [isDirect && 1, () => `if (process.argv.length > ${r.pick([0, 9])}) ${change()};`],
        [isDirect && 0.5, () => `export const ${name} = process.argv[${r.pick([0, 9])}] && (${change()});`],
        [isDirect && 0.5, () => `function ${name}(x) { ${change(way, () => "x")}; } ${name}(process.argv.length);`],
        [isDirect && has.constants && 1, () => change(way, unique) + ";"],
        [isDirect && has.hidden && 2, () => `export const ${name} = (o => void (${change("o", unique)}))(${way});`],
        [has.calls && 0.5, () => "process.cwd();"],
      );
      lines.push(line);
    });
    exported.push(known.slice(foreign));
    files[`m${n}.mjs`] =
      `${lines.join("\n")}\nexport const read = () => [${[...numbers, ...known.map(read)]}].join();\n`;
  }
  const loads = r.shuffle(ids).map(n => `() => require("./m${n}.mjs").read()`);
  files["main.mjs"] = `const loads = [${loads}];
console.log((process.env.TRAINING ? loads.reverse().slice(1) : loads).map(load => load()).join(" ")); export {};\n`;
  return files;
}

export const settings = (r: Random): Subject => ({
  ...together(r.times(200, 200, () => program(r))),
  isIrreducible: true,
});
