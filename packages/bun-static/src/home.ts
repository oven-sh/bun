// Where the compiler comes from. An executable of bootstrap.ts is told that.

import { join } from "node:path";

const told = process.env.BUN_STATIC_HOME;
/** "executables" is the directory that bootstrap.ts has filled. */
export const HOME: { bun: string; sources: string; executables?: string; started: number } = told
  ? JSON.parse(told)
  : { bun: process.execPath, sources: import.meta.dir, started: performance.timeOrigin };

/** The Bun that the program will run on. A build with the sanitizer would be a slow compiler. */
export const TARGET = process.env.BUN_STATIC_TARGET || HOME.bun;

/** The path is relative to this file. */
export const ownFile = (...path: string[]) => join(HOME.sources, ...path);
