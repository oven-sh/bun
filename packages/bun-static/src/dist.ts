// What `bun run build` makes of this package: the compiled compiler, and whatever else is the same for all programs.
// It is no cache. Only build.ts writes there, and everything works without it.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { HOME, ownFile } from "./home";

export const DIST = resolve(process.env.BUN_STATIC_DIST || ownFile("../dist"));

/** Everything that the compiler is made of, or reads of its own. */
const SOURCES = ["../build.ts", "../cli.ts", ".", "../runtime", "../../../src/js"];

/** The notes of an ELF file, which have the hash that the linker has taken of all the rest. */
function notesOf(path: string) {
  const fd = openSync(path, "r");
  const read = (from: number, count: number, bytes = Buffer.alloc(count)) => (
    readSync(fd, bytes, 0, count, from),
    bytes
  );
  const [elf, notes] = [read(0, 64), [] as Buffer[]];
  const headers = read(elf.readUInt32LE(32), 56 * elf.readUInt16LE(56));
  for (let at = 0; at < headers.length; at += 56)
    if (headers.readUInt32LE(at) === 4) notes.push(read(headers.readUInt32LE(at + 8), headers.readUInt32LE(at + 32)));
  closeSync(fd);
  return Buffer.concat(notes);
}

export function forEachSource(visit: (name: string, bytes: Buffer, path: string) => void) {
  function add(name: string, path: string) {
    const stats = statSync(path, { throwIfNoEntry: false });
    if (stats?.isDirectory()) for (const inner of readdirSync(path).sort()) add(`${name}/${inner}`, `${path}/${inner}`);
    if (!stats?.isFile()) return;
    const bytes = readFileSync(path);
    visit(name, bytes, path);
    // These take tables from Bun's other sources.
    if (name.endsWith(".build.ts"))
      for (const [, other] of `${bytes}`.matchAll(/"((?:\.\.\/){4}src\/[^"]+)"/g))
        for (const end of ["", ".ts"]) add(other + end, join(path, "..", other + end));
  }
  for (const name of SOURCES) add(name, ownFile(name));
  add("acorn", Bun.resolveSync("acorn", HOME.sources));
}

/** The directory for these sources and this Bun. It does not depend on where those are, or on the times of the files. */
export function currentDist() {
  const hashes: unknown[] = [];
  forEachSource((name, bytes) => hashes.push(name, Bun.hash.xxHash3(bytes)));
  const [notes, { size, mtimeMs }] = [notesOf(HOME.bun), statSync(HOME.bun)];
  hashes.push(Bun.hash.xxHash3(notes), size, notes.includes("\x03\0\0\0GNU\0") || mtimeMs);
  return join(DIST, Bun.hash.xxHash3(hashes.join("\n")).toString(16).padStart(16, "0"));
}

/** The files that list the others, and what each says of them. Only build.ts has the time for the second. */
const LISTS = {
  sizes: (path: string) => statSync(path).size,
  hashes: (path: string) => Bun.hash.xxHash3(readFileSync(path)),
};
const listOf = (directory: string, list: keyof typeof LISTS) =>
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile() && !Object.hasOwn(LISTS, file.name))
    .map(({ parentPath, name }) => `${name} ${LISTS[list](join(parentPath, name))}\n`)
    .sort()
    .join("");
export function seal(directory: string) {
  for (const list of ["sizes", "hashes"] as const) writeFileSync(join(directory, list), listOf(directory, list));
}
/** Whether that list still holds. */
export function isWhole(directory: string, list: keyof typeof LISTS = "sizes") {
  try {
    return readFileSync(join(directory, list), "utf8") === listOf(directory, list);
  } catch {
    return false;
  }
}

/** The current one, or "" if it has not been built. */
export function builtDist() {
  if (HOME.dist !== undefined) return HOME.dist;
  const directory = existsSync(DIST) && currentDist();
  return (HOME.dist = directory && isWhole(directory) ? directory : "");
}

/** Most of these make the compiler emit other code, or check what it emits. */
export const isDebugVariable = (name: string) =>
  /^BUN_STATIC_(?!(STATS|HOME|DIST|ACT_LARGE|LOWER_HEAP|UPPER_HEAP|UPPER_SEED)$)/.test(name);

/**
 * The path of a file or a directory that build.ts has made. Without one, the caller has to do that work itself.
 * So it has if an option of the build would change the result.
 */
export function product(name: string) {
  if (!builtDist() || Object.keys(process.env).some(isDebugVariable)) return;
  const path = join(builtDist(), name);
  // While build.ts runs, only the earlier ones are there.
  return existsSync(path) ? path : undefined;
}
