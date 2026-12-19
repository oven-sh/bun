// The modules that `fork()` starts. The program itself starts as static code again, and the engine runs the others, as it does workers.

import { existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import { MAX_ASKED_SOURCE, type Bundle } from "./bundle";
import { contentsByAOT } from "./computed";

export const CODE_FILE = /\.[cm]?[jt]sx?$/;

export const seemsToFork = (source: string) =>
  source.length < MAX_ASKED_SOURCE &&
  /["':](child_process|cluster)["']/.test(source) &&
  /\bfork(\d*\)?\(| as |: )/.test(source);
/** Undefined if the program does not seem to fork. */
export async function forkedBy(entry: string, { source }: Bundle) {
  if (!seemsToFork(source)) return;
  const contents = await contentsByAOT([entry]);
  if (!contents) return [];
  // AOT does not say which files it has taken for that reason.
  const loaded = new Set(
    contents.values().flatMap(list => list.flatMap(i => (i.kind === "require-resolve" ? [] : i.file))),
  );
  const isSpelled = (path: string) =>
    source.includes(basename(/\/index\.\w+$/.test(path) ? dirname(path) : path.replace(CODE_FILE, "")));
  return [...contents.keys()].filter(
    path =>
      path !== entry &&
      CODE_FILE.test(path) &&
      !contents.data!.has(path) &&
      existsSync(path) &&
      !loaded.has(path) &&
      isSpelled(path),
  );
}

/** What else resolves to that file. */
export const otherSpellings = (path: string) => [
  path.replace(/\.([cm]?)ts$/, ".$1js"),
  path.replace(CODE_FILE, ""),
  path.replace(/\/index\.\w+$/, ""),
];
