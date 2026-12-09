"use dough";
// What tools/addition.sh does, for an executable that has the C compiler in it
import { getenv, sleep, sys } from "dough";
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { compileC } from "../bun/cc/command.ts";
import { flagsForAdditions } from "./aot-batches.ts";
import { markOf, succeeds } from "./tier-places.ts";

function beside(path: string, ending: string): string[] {
  const at = path.lastIndexOf("/") + 1, directory = path.slice(0, at);
  const names = readdirSync(directory || ".", { withFileTypes: true }).map(e => e.name);
  return names.sort().filter(name => name.startsWith(path.slice(at) + ".") && name.endsWith(ending)).map(name => directory + name);
}

function remove(paths: string[]): void {
  for (const path of paths) if (existsSync(path)) unlinkSync(path);
}

/** The system notes when a file is first read after it has been changed. That can take long if the disk is busy. */
function readFirst(paths: string[]): void {
  sleep(20);
  for (const path of paths) {
    const fd = openSync(path, 0);
    readSync(fd, new Uint8Array(1), 0, 1, 0);
    closeSync(fd);
  }
}

function noteMark(made: string, list: string): void {
  const fd = openSync(made, 0);
  fsyncSync(fd);
  closeSync(fd);
  writeFileSync(list, markOf(made) + "\n" + readFileSync(list, "utf8"));
}

/** out ["" | failed] [name] [niceness] */
export function linkAddition(args: string[]): int {
  const out = args[0], hasName = (args.at(2) ?? "") !== "", name = hasName ? args[2] : out;
  const sources = beside(out, ".c"), order = out + ".order", last = out + ".last", guests = out + ".guests";
  sys.setPriority(0, 0, Number(args.at(3) ?? 0) | 0);
  const ifListed = (flag: string, list: string): string[] => ((statSync(list, { throwIfNoEntry: false })?.size ?? 0) > 0 ? [flag + list] : []);
  const ordered = [...ifListed("-Wl,--symbol-ordering-file=", order), ...ifListed("-Wl,--at-the-end=", last)];
  const apart = existsSync(guests) ? readFileSync(guests, "utf8").split("\n").map(path => "-l" + path) : [];
  const libraries = sources.includes(out + ".guest.c") ? ["-fno-strict-aliasing"] : apart;
  const isLinked = (args.at(1) ?? "") === "" && compileC([...flagsForAdditions(), ...ordered, ...sources, ...libraries, "-o", out + ".made"]) === 0;
  const isMade = isLinked && (!hasName || succeeds(() => noteMark(out + ".made", out + ".files")));
  if (isMade && hasName) renameSync(out + ".files", name + ".files");
  if (isMade) renameSync(out + ".made", name);
  if (isMade && hasName) readFirst([name, name + ".files"]);
  else writeFileSync(name + ".failed", "");
  const since = (path: string): number => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  for (const kind of hasName ? [".about", ".list"] : []) {
    const all = beside(name.endsWith(".so") ? name.slice(0, -3) : name, kind);
    remove(all.sort((a, b) => since(b) - since(a)).slice(2));
  }
  remove([...beside(out, ".report"), order, last, guests, out + ".made"]);
  if (hasName) remove([out + ".files", name + ".busy"]);
  if (getenv("DOUGH_KEEP") === undefined) remove(sources);
  return isMade ? 0 : 1;
}
