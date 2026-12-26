// Compares the programs of test/libraries.ts with AOT, without signatures.
// bun bench/libraries.ts <directory> <even | odd | later | wide | operations>

import { $ } from "bun";
import { rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { dropFromPageCache, geometricMean, median } from "./statistics";

const [directory, group] = process.argv.slice(2);
if (!/^(even|odd|later|wide|operations)$/.test(group))
  throw new Error("usage: bun bench/libraries.ts <directory> <even | odd | later | wide | operations>");
const [bun, out, root] = [process.execPath, resolve(directory), join(import.meta.dir, "..")];
const entries = (await $`${bun} ${root}/test/libraries.ts ${out} ${group}`.text()).trim().split("\n");
await $`${process.env.CC ?? "clang"} -O2 ${import.meta.dir}/measure.c -o ${out}/measure`;

const rows = entries.map(entry => ({
  entry,
  name: basename(entry, ".mjs"),
  kind: "",
  outcome: "",
  note: "",
  cpu: 1,
  mb: 0,
  aotMB: 0,
}));
const pending = rows.values();
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (const row of pending) {
      const { exitCode, stdout, stderr } = await $`${bun} ${root}/cli.ts ${row.entry} -o ${row.entry}.static`
        .nothrow()
        .quiet();
      if (exitCode) Object.assign(row, { outcome: "failed", note: `${stderr}`.slice(0, 200) });
      else {
        row.kind = stdout.includes("compiled in parts") ? "parts" : stdout.includes("are dynamic") ? "open" : "closed";
        const baseline = await $`${bun} compile ${row.entry} --outfile ${row.entry}.aot`.nothrow().quiet();
        if (baseline.exitCode) Object.assign(row, { outcome: "failed", note: `AOT: ${baseline.stderr}`.slice(0, 200) });
      }
      if (row.outcome) rmSync(`${row.entry}.static`, { force: true });
    }
  }),
);

async function measure(exe: string, rounds: number) {
  const { exitCode, stdout, stderr } = await $`${out}/measure ${exe} ${rounds}`
    .env({ BUN_STATIC_STATS: "1" })
    .nothrow()
    .quiet();
  const [cpu, , kb] = `${stderr}`.split("\n").at(-1)!.split(" ").map(Number);
  return {
    exitCode,
    stdout: `${stdout}`,
    stderr: `${stderr}`,
    cpu,
    mb: kb / 1024,
    usedEngine: stderr.includes("starting the engine"),
  };
}

for (const row of rows) {
  const [aot, exe] = [`${row.entry}.aot`, `${row.entry}.static`];
  if (!row.outcome) {
    for (const file of [aot, exe]) (await dropFromPageCache(file), await measure(file, 1));
    let rounds = 50;
    const both = async () => [await measure(aot, rounds), await measure(exe, rounds)];
    for (let pair; (pair = await both()).every(run => !run.exitCode) && pair[0].cpu < 0.3 && pair[1].cpu < 3;)
      rounds *= 3;
    const runs: Awaited<ReturnType<typeof both>>[] = [];
    while (runs.length < 5) runs.push(await both());
    const middle = (side: number, key: "cpu" | "mb") => median(runs.map(pair => pair[side][key]));
    const bad = runs.find(([a, b]) => a.exitCode || b.exitCode || a.stdout !== b.stdout);
    row.outcome = bad ? "failed" : `${row.kind}, ${runs[0][1].usedEngine ? "engine" : "static"}`;
    Object.assign(row, { cpu: middle(1, "cpu") / middle(0, "cpu"), mb: middle(1, "mb"), aotMB: middle(0, "mb") });
    row.note = bad
      ? `${rounds} rounds, AOT then static: ${JSON.stringify(bad.map(run => [run.exitCode, (run.stdout + run.stderr).slice(-200)]))}`
      : `${row.cpu.toFixed(2)}x`;
  }
  if (row.outcome !== "failed") for (const file of [aot, exe]) rmSync(file, { force: true });
  console.log(row.name.padEnd(32), row.outcome.padEnd(16), row.note);
}

for (const [outcome, list] of Map.groupBy(rows, row => row.outcome)) {
  const mean = (key: "cpu" | "mb" | "aotMB") => geometricMean(list.map(row => row[key])).toFixed(2);
  if (outcome === "failed") process.exitCode = 1;
  console.log(
    `${outcome}: ${list.length}`,
    /static|engine/.test(outcome) ? `at ${mean("cpu")}x CPU, ${mean("aotMB")} -> ${mean("mb")} MB` : "",
  );
}
await Bun.write(`${out}/results.json`, JSON.stringify(rows));
