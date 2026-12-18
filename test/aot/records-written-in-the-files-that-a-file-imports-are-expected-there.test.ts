// checks.js of a package reads `parcel.faults` off a parameter; its own declaration file says that a Parcel comes. What may be expected at a function are the records written in its own file and in the files that it imports
// or requires: those it brings into the program itself. No other file has a say: beside each neighbor that the package never names, every unit of checks.js is walked and must read as it reads alone, with functions,
// files and layouts named by where they are written. The functions are kept under a name that only the run knows: the program does not see who calls them.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run as runTestaot } from "./engine/testaot";
import { without } from "./harness/capabilities";
import { slot } from "./harness/commands";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "node_modules/parcels/package.json": `{ "name": "parcels", "version": "1.0.0", "type": "module" }`,
  "node_modules/parcels/shapes.js": `export function open(value) { return { value, faults: [] }; }
export function spoil(parcel, fault) { parcel.faults.push(fault); return parcel; }
`,
  "node_modules/parcels/shapes.d.ts": `export interface Parcel { value: unknown; faults: string[]; }
export declare function open(value: unknown): Parcel;
export declare function spoil(parcel: Parcel, fault: string): Parcel;
`,
  "node_modules/parcels/checks.js": `import "./shapes.js";
export function isClean(parcel) { return parcel.faults.length === 0; }
export function weigh(parcel) { let sum = parcel.value === undefined ? 0 : 1; for (let i = 0; i < parcel.faults.length; i++) sum += parcel.faults[i].length; return sum; }
`,
  "node_modules/parcels/checks.d.ts": `import type { Parcel } from "./shapes.js";
export declare function isClean(parcel: Parcel): boolean;
export declare function weigh(parcel: Parcel): number;
`,
  "alone.ts": `import { isClean, weigh } from "parcels/checks.js";
import { open, spoil } from "parcels/shapes.js";
const parcels = [open(JSON.parse("1")), spoil(open("two"), "wet")];
(globalThis as any)[process.argv[9] ?? "kept"] = [isClean, weigh, parcels];
console.log(parcels.map(one => isClean(one)).join(), parcels.map(one => weigh(one)).join());
`,
};
const neighbors: Record<string, string> = {
  "typed-as-the-package-types.ts": `import type { Parcel } from "parcels/shapes.js";
export const made: Parcel[] = [{ value: 1, faults: [] }, { value: 2, faults: [] }];
(globalThis as any).neighbor = made;
`,
  "calls-the-package.ts": `import { isClean } from "parcels/checks.js";
export const made = { value: 1, faults: [], extra: 7 };
(globalThis as any).neighbor = isClean(made as any);
`,
  "the-same-names.ts": `export const made = { value: 1, faults: [] as string[] };\n(globalThis as any).neighbor = made;\n`,
  "the-same-names.js": `export const made = { value: 1, faults: [] };\nglobalThis.neighbor = made;\n`,
  "one-more-name.ts": `export const made = { value: 1, faults: [] as string[], extra: 7 };\n(globalThis as any).neighbor = made;\n`,
  "one-more-name.js": `export const made = { value: 1, faults: [], extra: 7 };\nglobalThis.neighbor = made;\n`,
  "another-prototype.js": `export const made = { value: 1, faults: [] };\nObject.setPrototypeOf(made, { spoiled: true });\nglobalThis.neighbor = made;\n`,
};

const beside = (neighbor: string) => `beside-${neighbor}.ts`;

// The one record of the package, named as a walk is made to name it: by where it is written.
const record = `L<parcels/shapes.js:${files["node_modules/parcels/shapes.js"].indexOf("{ value, faults: [] }")}>`;

async function walkChecks(cwd: string, entry: string) {
  const [executable, wire] = [join(cwd, `${entry}.exe`), join(cwd, `${entry}.wire`)];
  const build = [bunExe(), "build", "--compile", "--aot", `--aot-out=${wire}`, entry, "--outfile", executable];
  const built = await run(build, cwd, bunEnv);
  expect({ entry, stderr: built.stderr, exitCode: built.exitCode }).toEqual({ entry, stderr: "", exitCode: 0 });
  const started = await run([executable], cwd, bunEnv);
  expect({ entry, ...started }).toEqual({ entry, stdout: "true,false 1,4\n", stderr: "", exitCode: 0 });
  const printed = await runTestaot("print", wire);
  expect({ entry, stderr: printed.stderr, exitCode: printed.exitCode }).toEqual({ entry, stderr: "", exitCode: 0 });
  const places = new Map<string, string>();
  // A set: a CommonJS file that an import reaches has two records.
  const ownFiles = new Set<string>();
  for (const line of printed.lines) {
    const module = /^module (m\d+) path="[^"]*?([^/"]+\/[^/"]+)"/.exec(line);
    if (module) places.set(module[1], module[2]);
    // The kind and the flags stand behind the two paths. A file of the program is a module of source text, which has no kind written, of CommonJS
    // or of data. Bun's library and the helpers of the bundler are such modules too, and their flags say so.
    const stated = /^module m\d+ path="[^"]*" displayPath="([^"]*)"(?: kind=(\w+))?(?: flags=\[([^\]]*)\])?/.exec(line);
    if (!stated) continue;
    const [, displayPath, kind = "", flags = ""] = stated;
    if (/^(?:CommonJs|Data)?$/.test(kind) && !/\bIs(?:Library|BundlerHelper)\b/.test(flags)) ownFiles.add(displayPath);
  }
  const units: string[] = [];
  const signatures = new Map<string, { name: string; parameters: string }>();
  for (const line of printed.lines) {
    const written = /^(?:function|layout) ([fL]\d+) .*?\bmodule=(m\d+)(?: position=(\d+))?/.exec(line);
    if (!written) continue;
    places.set(written[1], `${written[1][0]}<${places.get(written[2])}:${written[3] ?? ""}>`);
    if (written[1][0] !== "f" || places.get(written[2]) !== "parcels/checks.js") continue;
    units.push(`${written[1]}:Body`);
    const signature = / name="([^"]*)" .*? parameters=\[(.*?)\] results=/.exec(line);
    if (signature) signatures.set(written[1], { name: signature[1], parameters: signature[2] });
  }
  const walked = await runTestaot("walk", wire, ...units, "exclude=CodeOutsideImage");
  expect({ entry, stderr: walked.stderr, exitCode: walked.exitCode }).toEqual({ entry, stderr: "", exitCode: 0 });
  const placed = (text: string) => text.replace(/\b[Lfmgd]\d+\b/g, number => places.get(number) ?? "#");
  const functions: Record<string, { expects: string[]; reads: string[] }> = {};
  for (const unit of walked.lines.join("\n").split(/^(?=code )/m)) {
    const signature = signatures.get(/^code (f\d+):/.exec(unit)?.[1] ?? "");
    if (!signature) continue;
    const reads = unit.matchAll(/ = GetSlot .* key="faults" receivers=\[([^\]]*)\]/g);
    functions[signature.name] = {
      expects: (signature.parameters.match(/\bL\d+\b/g) ?? []).map(placed),
      reads: [...new Set(Array.from(reads, read => placed(read[1])))],
    };
  }
  return {
    /** The files of the program, without those of Bun. */
    files: [...ownFiles].sort(),
    /** Of each function of checks.js with a name: the records that the program states for its parameters, and the records off which its code reads `faults` as a slot. */
    functions,
    /** Every unit of checks.js as the compiler leaves it. */
    code: walked.lines.map(line => placed(line.replace(/ # .*| traits=\[[^\]]*\]/g, "")).trimEnd()),
  };
}

test.skipIf(!!without("testaot"))(
  "records written in the files that a file imports are expected there, and no neighbor has a say",
  async () => {
    const names = Object.keys(neighbors);
    using dir = tempDir("aot-records-written-in-the-files-that-a-file-imports", {
      ...files,
      ...neighbors,
      ...Object.fromEntries(names.map(name => [beside(name), `import "./alone.ts";\nimport "./${name}";\n`])),
    });
    const cwd = String(dir);
    const walks = ["alone.ts", ...names.map(beside)].map(entry => slot(() => walkChecks(cwd, entry)));
    // The folder stays until the last build has ended.
    await Promise.allSettled(walks);
    const [alone, ...besides] = await Promise.all(walks);
    expect({ files: alone.files, functions: alone.functions }).toEqual({
      files: ["alone.ts", "node_modules/parcels/checks.js", "node_modules/parcels/shapes.js"],
      functions: {
        isClean: { expects: [record], reads: [record] },
        weigh: { expects: [record], reads: [record] },
      },
    });
    // A failure shows only the lines around what differs. The label says which neighbor it is.
    for (const [index, name] of names.entries())
      expect(besides[index], `beside ${name}`).toEqual({
        files: [...alone.files, beside(name), name].sort(),
        functions: alone.functions,
        code: alone.code,
      });
  },
  600_000,
);
