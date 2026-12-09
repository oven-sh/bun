"use dough";
// To be imported before main.ts:   bun cc [flags] files -o out
import { isArm64 } from "dough";
import { compileC } from "../bun/cc/command.ts";
import type { Common } from "../bun/cc/own/common.ts";
import { compileToImport, serveProgram, textOfLauncher } from "../bun/cc/own/live.ts";
import { compileForBun, Wish, writeForBun } from "../bun/cc/own/module.ts";
import { goOnCompiling } from "./host/builtins.ts";
import { compilerOfC, compilers } from "./host/translated.ts";
import type { MadeOfC } from "./host/translated.ts";

function command(args: string[]): int {
  "use tool";
  if (args.at(0) === "--go-on") return goOnCompiling(args.slice(1));
  return args.at(0) === "--for-bun" ? writeForBun(args.slice(1)) : compileC(args);
}

function launcher(): string {
  "use tool";
  return textOfLauncher();
}

function serve(path: string, request: string, isImported: boolean, common: Common, compileAhead: () => void): void {
  "use tool";
  serveProgram(path, request, isImported, common, compileAhead);
}

function toImport(path: string, request: string, key: string, common: Common, words: string[], variables: string[]): MadeOfC | null {
  "use tool";
  const made = compileToImport(path, request, key, common, words, variables);
  return made === null ? null : { file: made.file, about: made.about };
}

function run(path: string, contents: Lasting<Uint8Array> | null, key: string, level: string, how: string, request: string): MadeOfC {
  "use tool";
  const wish = new Wish(path, contents, key, how.includes("open"), level, how.includes("elsewhere"), request);
  const { file, about } = compileForBun(wish, how.includes("run"));
  return { file, about };
}

compilers.set("cc", command);
compilerOfC.run = run;
if (!isArm64()) compilerOfC.live = { launcher, serve, toImport };
