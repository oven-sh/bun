// Where the compiler comes from. Once bootstrap.ts has compiled it, it is told that.

import { join } from "node:path";

const told = process.env.BUN_STATIC_HOME;
/** "compiler" is the file that bootstrap.ts has made, if this runs from there. "dist" is for dist.ts. */
export const HOME: {
  bun: string;
  execArgv: string[];
  sources: string;
  compiler?: string;
  temporary?: string;
  dist?: string;
  started: number;
} = told
  ? JSON.parse(told)
  : { bun: process.execPath, execArgv: process.execArgv, sources: import.meta.dir, started: performance.timeOrigin };

/** The Bun that the program will run on. A build with the sanitizer would be a slow compiler. */
export const TARGET = process.env.BUN_STATIC_TARGET || HOME.bun;

/** The command for one of the entries of a compiled compiler. */
export const commandFor = (entry: string, compiler = HOME.compiler!) => [
  HOME.bun,
  "--aot-program-file",
  compiler,
  entry,
];

/** For the transpiler and the bundler. A macro expects plain Bun, to which an error leads. See `compileFastest`. */
export const MACROS: {} = HOME.compiler ? { macro: false, macros: false } : {};

/** The path is relative to this file. */
export const ownFile = (...path: string[]) => join(HOME.sources, ...path);

// The engine of a program lacks this, and so does a compiled compiler, which has to give the same result as any other.
Reflect.deleteProperty(globalThis, "ShadowRealm");
