// What all ways to build an image share.

import { getPriority, setPriority } from "node:os";
import { join } from "node:path";
import { HOME } from "./home";
import { PROGRAM_FIELDS, RUNTIME } from "./runtime";
import type { PackedSource } from "./source";
import { tableOfSites } from "./words";

export const seedOfInspector = () => parseInt(process.env.BUN_STATIC_INSPECT ?? "") >>> 0;

export function progress(what: string) {
  if (process.env.BUN_STATIC_STATS)
    console.error(
      `${((Date.now() - HOME.started) / 1000).toFixed(1)} s, ${(process.memoryUsage.rss() / 2 ** 20) | 0} MB: ${what}`,
    );
}

/** Whether a snapshot has been cut short by the clock, and so by the load of the machine. */
export const clock = { hasRunOut: false };
export const OUT_OF_TIME = "took too long during the build and is left to run time, so another build may differ";

/** Removes the directory when its input ends, which it only does if this process is killed. */
export const startCleaner = (directory: string) =>
  Bun.spawn(["/bin/sh", "-c", 'read line; rm -rf "$0"', directory], {
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
  });

/** No fault of the program, and so no reason to compile it another way. */
export class ToolFailure extends Error {}
/** Other errors of the transpiler only fail the file that has them. See `MACROS`. */
export function failOnMacro(errors: unknown[]) {
  if (HOME.compiler && `${errors}`.includes("Macros are disabled")) throw new ToolFailure("Macros are disabled");
}
/** An object with a fixed layout does not fit a cell. */
export class TooWide extends Error {}
/** For another thread or process. It is never empty. The bundler's errors have no stack. */
export const textOfError = (error: any): string => (error?.name === "Error" && error.message) || Bun.inspect(error);
/** For work that can use every core, so that it does not slow what has only one. */
export function giveWay(pid: number) {
  try {
    setPriority(pid, Math.min(getPriority() + 10, 19));
  } catch {}
}
export async function runBun(args: string[], input = new Blob(), cwd?: string, bun = HOME.bun, variables?: {}) {
  const env = variables && { ...process.env, ...variables };
  await using proc = Bun.spawn({ cmd: [bun, ...args], cwd, env, stdin: input, stderr: "pipe" });
  if (HOME.compiler) giveWay(proc.pid);
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    proc.stderr.text(),
    proc.exited,
  ]);
  if (exitCode) throw new ToolFailure(`bun ${args[0]} failed:\n${stderr}`);
  return Buffer.from(stdout);
}

/** Without its checkers, the back end makes wrong code of a malformed procedure. */
export const CHECKERS = { BUN_STATIC_VERIFY: "1" };
const ASSEMBLE = ["--static-tier", "--assemble", "--unlinked", "--live-words"];
export const assembleUnlinked = (text: Blob) => runBun(ASSEMBLE, text, undefined, undefined, CHECKERS);
export function assembleUnlinkedSync(stdin: Blob) {
  const env = { ...process.env, ...CHECKERS };
  const { success, stdout, stderr } = Bun.spawnSync([HOME.bun, ...ASSEMBLE], { env, stdin });
  if (!success) throw new ToolFailure(`bun ${ASSEMBLE[0]} failed:\n${stderr}`);
  return stdout;
}

export const HUGE_PAGE = 2 << 20;
export type Sections = Record<"data" | "code" | "notes" | "quotes" | "frames", Uint8Array> & {
  kinds?: Uint8Array;
  live?: Uint8Array;
  sites?: number[];
  source: PackedSource;
};
/** "fields" are those of `Program` in layout.h. The first of the result is the header. */
export function imageOf(
  fields: Record<string, number>,
  { data, code, sites = [], notes, kinds, live, quotes, source, frames }: Sections,
  coldReads: number[] = [],
) {
  progress(`assembled ${code.length} bytes with ${sites.length / 2} sites`);
  if (code.length > RUNTIME.CARDS - RUNTIME.CODE) throw new Error("unsupported: this much machine code");
  // An offset of 0 means that there is no table.
  const table = Buffer.concat(
    [Buffer.alloc(4 - (notes.length & 3)), kinds, live, tableOfSites(sites)].filter(bytes => !!bytes),
  );
  const start = (notes.length + 4) & ~3;
  const header: Record<string, number> = {
    ...fields,
    interface: RUNTIME.INTERFACE,
    inspects: seedOfInspector(),
    // For tests: bytes and symbols go where those of a large program would.
    acts_large: +!!process.env.BUN_STATIC_ACT_LARGE,
    data_size: data.length,
    code_size: code.length,
    site_count: sites.length / 2,
    sites: notes.length + table.length - 2 * sites.length,
    notes_size: notes.length + table.length + quotes.length + source.bytes.length + frames.length,
    word_kinds: kinds ? start : 0,
    live_words: live ? start + (kinds?.length ?? 0) : 0,
    quotes: notes.length + table.length,
    source: notes.length + table.length + quotes.length,
    source_length: source.length,
    frames: notes.length + table.length + quotes.length + source.bytes.length,
  };
  const head = Buffer.alloc(RUNTIME.SEGMENT);
  const words = [...PROGRAM_FIELDS.map(name => header[name] ?? 0), ...coldReads];
  words.forEach((word, n) => head.writeUInt32LE(word, RUNTIME.HEADER_OFFSET + 4 * n));
  return [head, data, code, notes, table, quotes, source.bytes, frames] as const;
}
export type ImageBytes = ReturnType<typeof imageOf>;
export const fieldOf = ([head]: ImageBytes, name: string) =>
  head.readUInt32LE(RUNTIME.HEADER_OFFSET + 4 * PROGRAM_FIELDS.indexOf(name));
export const hasColdReads = ([head]: ImageBytes) =>
  !!head.readBigUInt64LE(RUNTIME.HEADER_OFFSET + 4 * PROGRAM_FIELDS.length);
/** Whether any of those is not read at once. See `ColdRead` in static_tier/reads.h. */
export function hasSmallReads([head]: ImageBytes) {
  for (let at = RUNTIME.HEADER_OFFSET + 4 * PROGRAM_FIELDS.length; head.readUInt32LE(at); at += 12)
    if (head.readUInt32LE(at + 8)) return true;
  return false;
}
export function writeSymbols(directory: string, symbols: (readonly [number, string])[], size: number) {
  const lines = symbols.map(
    ([at, name], n) =>
      `${at.toString(16)} ${((symbols[n + 1]?.[0] ?? RUNTIME.CODE + size) - at).toString(16)} ${name}\n`,
  );
  return Bun.write(join(directory, "perf.map"), lines.join(""));
}
