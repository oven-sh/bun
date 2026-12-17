// Runs the commands whose outputs are missing or stale, in `build/`.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Edge, Graph } from "./make.ts";
import { GypError } from "./python.ts";

/** What made the outputs of an edge. It is removed while the command runs. */
type Record = { command: string; inputs: string[]; discovered: string[] };

/** MAX_ARG_STRLEN, which counts the NUL. */
const maxArgumentBytes = 128 * 1024;

const mtime = (path: string) => statSync(path, { throwIfNoEntry: false })?.mtimeMs;

/** The kernel resolves the `a/..` of an object's path, so `a` has to exist. */
function makeParents(path: string) {
  const parts = dirname(path).split("/");
  for (let i = 1; i <= parts.length; i++) mkdirSync(parts.slice(0, i).join("/") || "/", { recursive: true });
}

function readDepfile(path: string) {
  // An assembler file that is not preprocessed has none.
  if (!existsSync(path)) return [];
  const words = readFileSync(path, "utf8").match(/(?:\\[^\n]|[^\s\\])+/g) ?? [];
  rmSync(path);
  return words.filter(word => !word.endsWith(":")).map(word => word.replace(/\\([ #])/g, "$1").replaceAll("$$", "$"));
}

function isUpToDate(edge: Edge, recordPath: string) {
  let record: Record;
  try {
    record = JSON.parse(readFileSync(recordPath, "utf8"));
  } catch {
    return false;
  }
  if (record.command !== edge.command || !Bun.deepEquals(record.inputs, edge.inputs)) return false;
  const oldest = Math.min(...edge.outputs.map(output => mtime(output) ?? -Infinity));
  return oldest !== -Infinity && [...edge.inputs, ...record.discovered].every(it => (mtime(it) ?? Infinity) <= oldest);
}

export async function execute(
  { edges, goals }: Graph,
  requested: string[],
  { buildType, jobs, verbose }: { buildType: string; jobs: number; verbose: boolean },
) {
  const producers = new Map(edges.flatMap(edge => edge.outputs.map(output => [output, edge] as const)));
  const recordsDirectory = `${buildType}/.deps`;
  mkdirSync(recordsDirectory, { recursive: true });

  const prerequisites = new Map<Edge, Edge[]>();
  function edgesFor(paths: string[], neededBy: Edge[]) {
    const found = new Set<Edge>();
    for (const path of paths) {
      const edge = producers.get(path);
      // make drops a circular dependency too.
      if (edge === undefined || neededBy.includes(edge)) continue;
      found.add(edge);
      if (!prerequisites.has(edge)) {
        prerequisites.set(edge, edgesFor([...edge.inputs, ...edge.orderOnly], [...neededBy, edge]));
      }
    }
    return [...found];
  }
  const missingFrom = (paths: string[]) => paths.find(path => !producers.has(path) && !existsSync(path));
  const wanted = requested.flatMap(goal => goals.get(goal) ?? goal);
  const unknown = missingFrom(wanted);
  if (unknown !== undefined) throw new GypError(`No rule to make target '${unknown}'`);
  const roots = edgesFor(wanted, []);

  let failure: Error | undefined;
  let free = jobs;
  const waiting: (() => void)[] = [];

  async function run(edge: Edge) {
    const { label, command, inputs, outputs, depfile, responseFile } = edge;
    const recordPath = `${recordsDirectory}/${Bun.hash(outputs[0]).toString(36)}`;
    if (isUpToDate(edge, recordPath)) return;
    // Not earlier: an action can write a source that it does not list as an output.
    const missing = missingFrom(inputs);
    if (missing !== undefined) throw new GypError(`No rule to make target '${missing}', needed by '${outputs[0]}'`);
    rmSync(recordPath, { force: true });
    makeParents(outputs[0]);
    if (responseFile) writeFileSync(responseFile.path, responseFile.contents);
    console.log("  " + (verbose ? command : label));

    let cmd = ["/bin/sh", "-c", command];
    if (Buffer.byteLength(command) >= maxArgumentBytes) {
      cmd = ["/bin/sh", recordPath + ".sh"];
      writeFileSync(cmd[1], command);
    }
    const child = Bun.spawn(cmd, {
      // make exports the variables of its command line.
      env: { ...process.env, BUILDTYPE: buildType },
      stdio: ["inherit", "inherit", "inherit"],
    });
    const exitCode = await child.exited;
    if (exitCode !== 0) throw new GypError(`${label} failed with ${child.signalCode ?? `exit code ${exitCode}`}`);
    const discovered = depfile ? readDepfile(depfile) : [];
    writeFileSync(recordPath, JSON.stringify({ command, inputs, discovered }));
  }

  const started = new Map<Edge, Promise<void>>();
  async function build(edge: Edge) {
    await buildAll(prerequisites.get(edge)!);
    if (free > 0) free--;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try {
      if (failure === undefined) await run(edge);
    } catch (error) {
      failure ??= error as Error;
    }
    const next = waiting.shift();
    if (next) next();
    else free++;
  }
  async function buildAll(list: Edge[]) {
    const start = (edge: Edge) => started.get(edge) ?? started.set(edge, build(edge)).get(edge)!;
    if (jobs > 1) await Promise.all(list.map(start));
    else for (const edge of list) await start(edge);
  }

  await buildAll(roots);
  if (failure !== undefined) throw failure;
}
