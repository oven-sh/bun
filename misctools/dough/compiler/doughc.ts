// doughc --build <build directory of Bun> --out <file.o> [--rust <lib.rs>] [--cpu nehalem|both|arm64] [--c <file.c>] [--ir] files...
import { readFileSync, writeFileSync } from "node:fs";
import { bindings } from "./bind.ts";
import { compile } from "./compile.ts";
import { writeExports } from "./exports.ts";
import { probe } from "./probe.ts";
import { Program } from "./program.ts";
import { CompileError, show } from "./syntax.ts";

const args = process.argv.slice(2),
  files: string[] = [],
  o: Record<string, string> = {};
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith("--")) files.push(args[i]);
  else
    o[args[i].slice(2)] =
      /^--(build|out|c|only|cpu|profile|train|trainer|tries|mutate|final|rust|files|known|facts|touch|inline)$/.test(
        args[i],
      )
        ? args[++i]
        : "1";
}

if (import.meta.main)
  try {
    const p = new Program(files);
    p.flags
      .set("COUNTING", !!o.count)
      .set("FAULTS", !!o.faults)
      .set("PADDING", !o.c)
      .set("WINDOWS", !!o.windows)
      .set("APART", !!o.apart)
      .set("ARM", o.cpu === "arm64")
      .set("LOOSE", !!o.loose);
    if (o.facts) {
      for (const [k, v] of JSON.parse(readFileSync(o.facts, "utf8"))) p.facts.set(k, BigInt(v));
      p.checkSizes();
    } else probe(p, o.build);
    if (o.rust) writeFileSync(o.rust, bindings(p));
    const unproved = ["files", "only", "touch", "alone", "loose", "facts"].filter(x => o[x]);
    if (o.out && unproved.length)
      console.error(`not for use: --${unproved.join(", --")} takes for granted what a whole build proves or asks`);
    if (o.exports) console.log(writeExports(p, `${o.build}/../..`).join("\n"));
    else compile(p, o);
  } catch (e) {
    if (!(e instanceof CompileError)) throw e;
    console.error(`${show(e.pos)}: ${e.message}${e.rule && ` [${e.rule}]`}`);
    for (let v = e.pos.via; v; v = v.via) console.error(`  reached from ${show(v)}`);
    process.exit(1);
  }
