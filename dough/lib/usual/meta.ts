// The main module is where the executable is, unless that stands in for it, and the others are where they have been seen from it.
import { readlinkSync } from "../node-fs.ts";
import { basename, dirname, join } from "./node-path.ts";
import { pathToFileURL } from "./node-url.ts";

const main = $pathOfHost() === undefined ? (process.argv[1] = readlinkSync("/proc/self/exe")) : process.argv[1];

/** `from` is empty for the main module. */
export function $$pathOf(from: string): string {
  return from === "" ? main : join(dirname(main), from);
}

export function $$directoryOf(from: string): string {
  return dirname($$pathOf(from));
}

export function $$fileOf(from: string): string {
  return basename($$pathOf(from));
}

export function $$urlOf(from: string): string {
  return pathToFileURL($$pathOf(from)).href;
}
