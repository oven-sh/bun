// Runs a finished executable to evaluate the declarations of its modules, and puts its memory into it. static_tier/prebuilt.h is the other side.

import { closeSync, fstatSync, openSync, readSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { FUNCTIONS, PROGRAM_FIELDS, RUNTIME, SYSTEM_NATIVES } from "../runtime";
import { startSurvey } from "./survey";

const [PREBUILDS, RESTORES, VERIFIES] = [1, 2, 3];
export const [DECLARATION, MEMBER, EFFECT, UNTRIED, UNRELATED] = Array(5).keys();

export interface Plan {
  /** Makes the table that the image ends in, which is empty so far. No step may read it. */
  frames(): Promise<Uint8Array>;
  modules: number;
  /** The number of a module, or the address of a function, with that of another that gets its result, or 0. To record, with that of its variable. */
  steps: [number, number][];
  /** The address of each variable that one statement sets, then the `Progress` that it waits for if it is lazy, or else zeros. */
  declared: number[];
  /** As in a `Summary`. */
  shapeSteps: number[];
  /** The addresses of what unsteady.ts finds. */
  unsteady: number[];
  /** Pairs of an address in the image and a zone. See static_tier/zones.h. */
  zones: number[];
  /** As in a `Coverage`. */
  survey: number[];
  /** See stores.ts. */
  stores: Int32Array<ArrayBuffer>;
  /** Of a module by its number, and of a step or a variable by its address. */
  names(): Map<number, string>;
}

/** The natives that give the same in every process, and keep nothing. */
const PURE = [
  "textWidth",
  "textStrip",
  "bytesAreText",
  "bytesOrder",
  "bytesCopy",
  "secretWipe",
  "digestNamed",
  "digestSize",
  "digestStart",
  "digestStartWithKey",
  "digestAdd",
  "digestEnd",
  "digestOf",
  "hasherNamed",
  "semverCompare",
  "addressBytes",
  "addressText",
  "windowsPath",
  "terminalStateSize",
];
const REASONS: Record<string, string> = {
  throws: "throws",
  removed: "is never reached",
  follows: "follows a statement that is left",
  dyn_frames: "makes an error",
  read_document: "calls one of Bun's parsers",
  crashes: "ends the process",
  queues: "queues a job",
  context: "enters an asynchronous context",
  altered: "is changed by a later declaration",
  grows: "takes too much memory",
  lasts: "takes too long",
  effect: "is no declaration",
  changes: "changes %",
  builtin: "changes a built-in",
  state: "uses %, which changes",
  unfinished: "uses %, whose module has a statement that is left",
  reads: "uses %, which is set at run time",
  stale: "uses %, which a statement that is left may change",
  exposed: "uses %, which a method or a callback may change",
  cycle: "reads %, which a run that enters their cycle of imports elsewhere has not set",
  early: "has variables that a module of a cycle of imports may read before they are set",
  loads: "loads %",
  differs: "sets %, which had another value in a run of the profile",
};
/** The name of each step, and what it does. */
function explained(lines: string[][], names: Map<number, string>) {
  const natives = new Map([...SYSTEM_NATIVES].map(([name, number]) => [number, name]));
  const why = (reason: string, subject: number) =>
    REASONS[reason]?.replace("%", () => names.get(subject)!) ??
    "calls " + (FUNCTIONS.has(reason) ? reason : natives.get(subject));
  return lines.map(([, step, reason, subject]) => [names.get(+step)!, why(reason, +subject)]);
}
const report = (lines: string[][], names: Map<number, string>) =>
  explained(lines, names)
    .map(([step, why]) => `${step} ${why}\n`)
    .join("");
/** The steps by what they rely on. The largest group comes first. */
function grouped(lines: string[][], names: Map<number, string>) {
  const groups = Map.groupBy(explained(lines, names), ([, why]) => why);
  const all = Array.from(groups, ([why, group]) => ({ why, steps: [...new Set(group.map(([step]) => step))] }));
  return all.sort((a, b) => b.steps.length - a.steps.length);
}
const places = (count: number) => (count === 1 ? "1 place" : `${count} places`);

export const assumesEncapsulation = ({
  without = [],
  withEncapsulation = false,
}: {
  without?: string[];
  withEncapsulation?: boolean;
}) => !without.includes("encapsulation") && (withEncapsulation || without.includes("caution"));

/** The image has that size, and is at the end of the file. Returns the names of the steps that ran out of time, and warnings. */
export async function prebuild(
  file: string,
  size: number,
  plan: Plan,
  options: {
    verify?: boolean;
    keep?: string;
    without?: string[];
    profile?: string;
    recordCoverage?: string;
    withSurvey?: boolean;
    withEncapsulation?: boolean;
  },
) {
  const isCautious = !options.without?.includes("caution");
  const [uses, recordCoverage] = options.withSurvey ? [plan.survey, options.recordCoverage] : [[]];
  // Unlike its address, the name of a step is the same in both builds.
  const hashes = [...(recordCoverage || uses.length ? plan.names() : [])].flatMap(([at, name]) =>
    at ? [at, Bun.hash.crc32(name)] : [],
  );
  function edit(change: (write: (bytes: Uint8Array, at: number) => void, fields: Record<string, number>) => void) {
    const fd = openSync(file, "r+");
    try {
      const [start, header] = [fstatSync(fd).size - size, new Uint32Array(PROGRAM_FIELDS.length)];
      const write = (bytes: Uint8Array, at: number) => {
        // On a full disk, only the second attempt throws.
        for (let n = 0; n < bytes.length;) n += writeSync(fd, bytes, n, bytes.length - n, start + at + n);
      };
      readSync(fd, header, 0, header.byteLength, start + RUNTIME.HEADER_OFFSET);
      const fields = Object.fromEntries(PROGRAM_FIELDS.map((name, n) => [name, header[n]]));
      change(write, fields);
      write(new Uint8Array(Uint32Array.from(Object.values(fields)).buffer), RUNTIME.HEADER_OFFSET);
    } finally {
      closeSync(fd);
    }
  }
  async function run() {
    await using proc = Bun.spawn({
      cmd: [file],
      env: {},
      stdin: new Blob([
        new Uint32Array([
          +!!options.verify,
          +isCautious,
          +assumesEncapsulation(options),
          ...plan.unsteady,
          0,
          ...plan.declared,
          0,
          plan.shapeSteps.length,
          ...plan.shapeSteps,
          +!!recordCoverage,
          uses.length,
          ...uses,
          hashes.length,
          ...hashes,
          plan.modules,
          PURE.length,
          ...PURE.map(name => SYSTEM_NATIVES.get(name)!),
          ...plan.steps.flat(),
          0,
          ...plan.zones,
          0,
        ]),
        plan.stores,
      ]),
      // A write to a file could fail, which the runtime ignores.
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = new Response(proc.stdout).arrayBuffer();
    const [memory, log, exitCode] = await Promise.all([output, proc.stderr.text(), proc.exited]);
    if (exitCode) throw new Error("cannot evaluate the declarations of the program:\n" + log.slice(-300));
    return { memory: Buffer.from(memory), log };
  }
  edit((_, fields) => (fields.prebuilt = PREBUILDS));
  let [{ memory, log }, frames] = await Promise.all([run(), plan.frames()]);
  // A number may look like an address, but hardly in two processes.
  const suspects = log.match(/^pointer .*\n/gm);
  if (suspects) ({ memory, log } = await run());
  const pointer = suspects?.find(line => log.includes(line));
  if (pointer) throw new Error("a variable of the runtime cannot be kept: " + pointer);
  const lines = (text: string, kind: string) =>
    text.split("\n").flatMap(line => (line.startsWith(kind) ? [line.split(" ")] : []));
  const last = log.slice(log.lastIndexOf("start\n"));
  const slow = lines(log, "left").filter(([, , reason]) => reason === "lasts");
  const risks = options.verify ? [] : lines(log.slice(log.lastIndexOf("precautions\n")), "risk");
  const names = options.keep || options.verify || slow.length || risks.length ? plan.names() : new Map();
  const groups = grouped(risks, names);
  if (options.keep)
    writeFileSync(
      join(options.keep, "risks.txt"),
      groups.map(({ why, steps }) => `${why} (${places(steps.length)}):\n  ${steps.join("\n  ")}\n`).join(""),
    );
  if (options.keep)
    writeFileSync(join(options.keep, "left.txt"), report([...lines(log, "left"), ...lines(last, "held")], names));
  if (options.keep)
    writeFileSync(
      join(options.keep, "assumed.txt"),
      lines(last, "shared")
        .map(([, at]) => names.get(+at) + "\n")
        .sort()
        .join(""),
    );
  edit((write, fields) => {
    fields.prebuilt = options.verify ? VERIFIES : memory.length && RESTORES;
    size -= fields.notes_size - fields.frames;
    write(frames, size);
    [size, fields.notes_size] = [size + frames.length, fields.frames + frames.length];
    let at = 0;
    const take = () => memory.subarray(at + 8, (at += 8 + (memory.length && memory.readUInt32LE(at + 4))));
    const [data, heap, shapes, kept] = [take(), take(), take(), [memory.subarray(at)]];
    write(data, RUNTIME.SEGMENT);
    for (const [, at, digest] of lines(last, "digest")) {
      const entry = Buffer.from("\0".repeat(12) + names.get(+at) + "\0");
      entry.writeUInt32LE(+at);
      entry.writeBigUInt64LE(BigInt(digest), 4);
      kept.push(entry);
    }
    const built = lines(last, "built");
    const nameless = kept[kept.push(Buffer.alloc(13 * built.length)) - 1];
    built.forEach(([, subject], n) => nameless.writeUInt32LE(+subject, 13 * n));
    const notes = Buffer.concat([...kept, Buffer.alloc(8)]);
    write(notes, size);
    fields.prebuilt_size = notes.length;
    if (!(fields.heap_size = heap.length)) return;
    write(heap, (fields.heap_offset = Math.ceil((size + notes.length) / RUNTIME.SEGMENT) * RUNTIME.SEGMENT));
    write(shapes, fields.heap_offset + heap.length);
    fields.built_shapes_size = shapes.length;
    const pages = lines(last, "page").map(([, ...numbers]) => numbers.map(Number));
    if (pages.length) startSurvey(recordCoverage!, heap.length / 2 ** RUNTIME.PAGE_BITS, pages);
  });
  const count = groups.reduce((sum, { steps }) => sum + steps.length, 0);
  const caveat = () =>
    `the values of the build may be wrong in ${places(count)}, as where ${groups[0].steps[0]} ${groups[0].why}. ` +
    `That comes of ${isCautious ? "--with encapsulation" : "--without caution"}` +
    ", and --keep lists them in risks.txt" +
    (options.profile ? ". If you change that flag, record the profile again with the new flags" : "");
  return { slow: slow.map(([, step]): string => names.get(+step)), caveats: count ? [caveat()] : [] };
}
