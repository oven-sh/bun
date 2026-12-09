"use dough";
// To be imported before main.ts:   bun dough check|build program.ts   |   bun dough root program.ts out.c   |   bun aot root host.ts out [flags]
import { Descriptor } from "dough";
import { readFileSync } from "node:fs";
import { serveWith } from "../bun/cc/command.ts";
import { Resident } from "../bun/cc/own/driver.ts";
import { compileDough } from "../compiler/command.ts";
import { Translator, translators } from "./aot-batches.ts";
import { linkAddition } from "./aot-finish.ts";
import { compileAhead } from "./aot.ts";
import "./c-compiler.ts";
import { checkOrBuild } from "./host/guests.ts";
import { compilers } from "./host/translated.ts";

class Inside extends Translator {
  constructor(private readonly resident: Resident) {
    super();
  }

  serve(listener: Descriptor, lifeline: i32, lessons: string, sign: string, copies: int): void {
    serveWith(this.resident, listener, lifeline, lessons, sign, copies);
  }

  finish(rest: string, out: string, isQuick: boolean): string {
    return this.resident.finish(readFileSync(rest), out, isQuick);
  }
}

function run(name: string, args: string[]): int {
  "use tool";
  translators.push((flags, beginning) => new Inside(new Resident(flags, new TextEncoder().encode(beginning))));
  if (name !== "dough") return name === "aot" ? compileAhead(args) : linkAddition(args);
  return args.at(0) === "check" || args.at(0) === "build" ? checkOrBuild(args) : compileDough(args);
}

for (const name of ["dough", "aot", "link-addition"]) compilers.set(name, args => run(name, args));
