// Makes the profile of the system library, for programs that have none. See "The system library" in DESIGN.md.
//
//   bun src/train.ts          records each program of bench/training, and writes runtime/system.profile
//   bun src/train.ts --check  only says how much of such a recording that file has, and fails if it is too little

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownFile } from "./home";
import { chunksOf } from "./parts/chunks";
import { TRAINING } from "./parts/profile";
import { USUAL_RUNS } from "./parts/reads";
import { SYSTEM_BODY, systemLibrary } from "./system";

const LEAST_SHARE = 0.8;
/** Whether a place is reached at all may depend on timing. One that is reached this often does not. */
const OFTEN = 200;

const { source } = systemLibrary();
const declarations = [...source.matchAll(/^(?:function|var) (__system_[\w$]*)/gm)];
const { slots } = chunksOf(
  source,
  declarations.map(({ index }) => index),
);
const names = new Map(Array.from(slots, (slot, n) => [slot, declarations[n][1].replace(SYSTEM_BODY, "")]));

/** The first row is the head. Each of the others has what `Recording` has saved for a chunk. */
type Row = [key: string, values: Record<string, any>];
function read(path: string) {
  const lines = `${Bun.zstdDecompressSync(readFileSync(path))}`.trim().split("\n");
  return lines.map(line => line.split("\t")).map(([key, values]): Row => [key, JSON.parse(values)]);
}
const isCounts = (value: any[]) => Array.isArray(value[1]);
const isFacts = (value: any[]) => value.length === 7;

function record(directory: string) {
  const [entry, program, recording, saved] = ["main.js", "main", "recording", "saved"].map(name =>
    join(directory, name),
  );
  const files = readdirSync(ownFile("../bench/training"), { recursive: true, encoding: "utf8" })
    .filter(name => /(?<!^common)\.js$/.test(name))
    .sort();
  const pathOf = (name: string) => JSON.stringify(ownFile("../bench/training", name));
  writeFileSync(
    entry,
    files.map(name => `if (process.env.TRAINING === "${name}") import(${pathOf(name)});\n`).join(""),
  );
  function build(...options: string[]) {
    const command = [process.execPath, ownFile("../cli.ts"), entry, "-o", program, "--without=inference", ...options];
    const { success, stderr } = Bun.spawnSync(command, { env: { ...process.env, BUN_STATIC_TRAINING: "1" } });
    if (!success) throw new Error(`${stderr}`);
  }
  build("--record", recording);
  for (const name of files.flatMap(name => Array(name.startsWith("usual/") ? USUAL_RUNS : 1).fill(name))) {
    const [cwd, env] = [mkdtempSync(join(directory, "run-")), { TRAINING: name, BUN_STATIC_STATS: "1" }];
    const { success, stderr } = Bun.spawnSync([program], { cwd, env, timeout: 300_000 });
    if (!success) throw new Error(`${name} has failed\n${stderr.subarray(-2000)}`);
    if (stderr.includes("starting the engine")) throw new Error(`${name} has started the engine`);
  }
  build("--profile", recording, "--save-profile", saved);
  return read(saved);
}

/** Three bits tell enough, and compress well. */
const rounded = (n: number, dropped = Math.max(29 - Math.clz32(n), 0)) => (n >>> dropped) * 2 ** dropped;
function ofLibrary([[format, { marks, places, runs }], ...all]: Row[]): Row[] {
  const rows = all.filter(([slot]) => names.has(+slot));
  for (const value of rows.flatMap(([, values]) => Object.values(values)))
    if (isCounts(value)) for (const n of [2, 3]) value[n] = value[n].map((count: number) => rounded(count));
    else if (isFacts(value)) {
      value[0] = rounded(value[0]);
      // A function of the training says nothing about another program.
      if (Array.isArray(value[3]) && !names.has(value[3][0][0])) value[3] = null;
    }
  return [[format, { marks, places, runs }], ...rows];
}

/** Of the busy functions, and of the shapes and callees that code would be compiled for. */
function shareKnown([[format], ...rows]: Row[], stored: Map<string, Record<string, any>>) {
  const matters = (value: any[]) =>
    isCounts(value) ? Math.max(...value[3]) >= OFTEN : isFacts(value) && (value[3] || value[5]);
  // For a shape, a call has the number of its callee, which changes whenever that moves.
  const gistOf = (value: any[] = []) =>
    isCounts(value) ? value[1].length : `${[value[3], (value[4] || !value[3]) && value[5], value[6]]}`;
  let [total, unknown] = [0, 0];
  for (const [slot, values] of rows) {
    const keys = Object.keys(values).filter(key => matters(values[key]));
    const { length } = keys.filter(key => gistOf(values[key]) !== gistOf(stored.get(slot)?.[key]));
    if (length > (1 - LEAST_SHARE) * keys.length)
      console.log(`${names.get(+slot)}: ${length} of ${keys.length} are new`);
    [total, unknown] = [total + keys.length, unknown + length];
  }
  return stored.has(format) && total ? 1 - unknown / total : 0;
}

const directory = mkdtempSync(join(tmpdir(), "bun-static-train-"));
process.on("exit", () => rmSync(directory, { recursive: true }));
const rows = ofLibrary(record(directory));
if (process.argv[2] === "--check") {
  const share = shareKnown(rows, new Map(read(TRAINING)));
  console.log(`The profile has ${Math.floor(100 * share)}% of what a new one would have`);
  if (share < LEAST_SHARE) (console.error('It is out of date. Run "bun src/train.ts" and commit it.'), process.exit(1));
} else {
  const text = rows.map(([key, values]) => `${key}\t${JSON.stringify(values)}\n`).join("");
  writeFileSync(TRAINING, Bun.zstdCompressSync(text, { level: 19 }));
}
