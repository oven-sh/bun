// Differential check of the order in which `bun check` resolves the import aliases of a file. tsc resolves an alias
// where its walk of the file first asks for it, and that order decides where a cycle of aliases is entered, so which
// aliases get "Circular definition of import alias" (2303). A random program declares a few names as namespaces,
// classes, functions, enums, interfaces, type aliases or variables, adds `import a = b.c` aliases of the same names
// that refer to each other or to nothing, and uses some of them. `bun check` has to report what `tsc --singleThreaded`
// reports.
//
// TypeScript 7.0 looks for spelling suggestions in the order of a Go map, which differs between runs, and resolves each
// alias it looks at. So a program can have several answers. tsc runs several times, and `bun check` has to print one of
// the answers it gave.
//
// scripts/check-alias-fuzz.ts runs many seeds against a given binary.
import { tempDir } from "harness";
import { linesOf, tsc } from "./differential";

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
  },
  include: ["*.ts"],
});

const names = ["a", "b", "c", "d"];
const declarations: ((x: string, other: string) => string)[] = [
  x => `namespace ${x} { export interface I { x: number } }`,
  x => `namespace ${x} { export interface I { x: number } }`,
  x => `namespace ${x} { export interface I { x: number } export interface J { y: number } }`,
  x => `namespace ${x} { export namespace I { export const x = 1; export interface K { y: number } } }`,
  (x, other) => `namespace ${x} { export interface I { x: number } export import J = ${other}.I; }`,
  x => `class ${x} { x = 1 }`,
  x => `function ${x}() {}`,
  x => `enum ${x} { I }`,
  x => `interface ${x} { x: number }`,
  x => `type ${x} = { x: number };`,
  x => `var ${x} = 1;`,
  x => `const ${x} = 1;`,
];

/** The files of the program for `seed`: `a.ts`, in one of three programs also `b.ts`, and `tsconfig.json`. */
export function generateProgram(seed: number): Record<string, string> {
  const rnd = rng(seed);
  const int = (n: number) => Math.floor(rnd() * n);
  const pick = <T>(list: T[]) => list[int(list.length)];
  const chance = (p: number) => rnd() < p;
  const isModule = chance(0.85);
  const hasTwoFiles = chance(0.33);

  function fileText(self: string, other: string | undefined) {
    // Each statement has a weight. They're sorted by it, so a declaration tends to come before the aliases and uses.
    const statements: { text: string; weight: number }[] = [];
    const used = [...names].sort(() => rnd() - 0.5).slice(0, 2 + int(3));
    for (const x of used) {
      const others = used.filter(y => y !== x);
      const hasDeclaration = chance(0.6);
      if (hasDeclaration) {
        const exported = isModule && chance(0.2) ? "export " : "";
        statements.push({ text: exported + pick(declarations)(x, pick(others)), weight: rnd() * 0.6 });
        if (chance(0.08)) statements.push({ text: pick(declarations)(x, pick(others)), weight: rnd() });
      }
      if (hasDeclaration && !chance(0.8)) continue;
      let text: string;
      if (other && isModule && chance(0.2)) {
        text = pick([
          `import { ${pick(names)} as ${x} } from "./${other}";`,
          `import * as ${x} from "./${other}";`,
          `import ${x} = require("./${other}");`,
          `import type { ${pick(names)} as ${x} } from "./${other}";`,
          `export { ${pick(names)} as ${x} } from "./${other}";`,
        ]);
      } else {
        const target = chance(0.35) ? "bbbbbbbbbbbb" : pick(others);
        const member = chance(0.75) ? ".I" : chance(0.4) ? ".J" : chance(0.3) ? ".I.K" : "";
        const exported = isModule && chance(0.13) ? "export " : "";
        text = `${exported}import ${chance(0.03) ? "type " : ""}${x} = ${target}${member};`;
      }
      statements.push({ text, weight: 0.2 + rnd() * 0.8 });
    }
    for (let use = int(4); use > 0; use--) {
      const x = pick(used);
      const n = `${self}${use}`;
      const forms: string[][] = [
        [`let v${n}: ${x} = null as any;`],
        [`let v${n}: ${x} = { x: "" };`],
        [`let v${n}: ${x}.I = null as any;`],
        [`let v${n}: ${x}.J = null as any;`],
        [`let v${n}: typeof ${x} = null as any;`],
        [`${x};`],
        [`class C${n} { p: ${x} = null as any; }`],
        [`interface X${n} { p: ${x}.I }`],
        // A declaration that is checked where the first line asks for it.
        [`let v${n}: T${n} = null as any;`, `type T${n} = ${x}.J;`],
        [`let v${n} = f${n}();`, `function f${n}(): ${x}.I { return null as any; }`],
        // A name that nothing declares, for which tsc looks at every name in scope.
        [`yyyyyyyyyy${n};`],
        [`let v${n}: Yyyyyyyyyy${n} = null as any;`],
        [`let v${n}: Yyyyyyyyyy${n}.Q = null as any;`],
        [`namespace W${n} { export import q = ${x}.I; }`],
        [`namespace W${n} { import q = ${x}.I; export type T = q; }`, `let v${n}: W${n}.T = null as any;`],
        ...(isModule ? [[`export { ${x} as e${n} };`], [`export default ${x};`], [`export { zzzzzzzzzz${n} };`]] : []),
      ];
      for (const text of pick(forms)) statements.push({ text, weight: rnd() });
    }
    statements.sort((p, q) => p.weight - q.weight);
    let lines = statements.map(it => it.text);
    // Sometimes the end of the file, or all of it, is in a namespace.
    if (chance(0.2)) {
      const from = chance(0.6) ? 0 : 1 + int(lines.length);
      const inside = lines.slice(from).filter(line => !/^export (\{|default)|^import .* from /.test(line));
      lines = [...lines.slice(0, from), "namespace N {", ...inside.map(line => "  " + line), "}"];
    }
    if (other && isModule && chance(0.5)) {
      const link = pick([`import { ${pick(names)} } from "./${other}";`, `export * from "./${other}";`]);
      lines.splice(int(lines.length + 1), 0, link);
    }
    if (isModule && !lines.some(line => /^(export|import .* from|import \w+ = require)/.test(line))) {
      lines.push("export {};");
    }
    return lines.join("\n") + "\n";
  }

  const files: Record<string, string> = { "tsconfig.json": tsconfig };
  files["a.ts"] = fileText("a", hasTwoFiles ? "b" : undefined);
  if (hasTwoFiles) files["b.ts"] = fileText("b", chance(0.6) ? "a" : undefined);
  return files;
}

/**
 * Runs tsc `tscRuns` times and `bun check` with one and with eight threads on the program for `seed`. `same` is true
 * if each run of `bun check` prints what one of the runs of tsc prints.
 */
export async function checkProgram(bun: string, seed: number, tscRuns = 8) {
  const files = generateProgram(seed);
  using dir = tempDir("alias-order-fuzz", files);
  const root = String(dir);
  const sorted = async (cmd: string[]) => (await linesOf(cmd, root, root)).sort().join("\n");
  const theirs = new Set<string>();
  for (let run = 0; run < tscRuns; run++) theirs.add(await sorted([tsc!, "--pretty", "false", "--singleThreaded"]));
  const ours = await Promise.all([sorted([bun, "check", "--threads=1"]), sorted([bun, "check", "--threads=8"])]);
  return { seed, same: ours.every(it => theirs.has(it)), files, ours, theirs: [...theirs] };
}
