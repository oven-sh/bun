// Lists where the runtime's C++ cuts an Address or a V to 32 bits without saying so: bun test/truncations.ts <build directory>
//
// That works until the heap goes on above 4 GB. To store one in 32 bits takes an R or a Key, and to mean it takes a cast.
// truncations.txt has the exceptions, each with its reason. It goes by the names of types, so it does not see an address in a u64.

import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { scratch } from "./fuzzers/parts/batch";

function warnings() {
  using copy = scratch();
  const commands = JSON.parse(readFileSync(`${process.argv[2]}/compile_commands.json`, "utf8"));
  const { file, directory: cwd, arguments: all } = commands.find((c: any) => c.file.endsWith("/BunStaticTier.cpp"));
  const pragmas = ["c++11-narrowing", "shorten-64-to-32"].map(name => `#pragma clang diagnostic warning "-W${name}"`);
  const source = readFileSync(file, "utf8").replace(/^#pragma .*narrowing"$/m, pragmas.join("\n"));
  writeFileSync(copy.file("main.cpp"), source);
  const flags = [
    "-fsyntax-only",
    "-Wno-error",
    "-fno-color-diagnostics",
    "-iquote",
    dirname(file),
    copy.file("main.cpp"),
  ];
  const { success, stderr } = Bun.spawnSync([...all.slice(0, all.indexOf("-include-pch")), ...flags], { cwd });
  if (!success) throw new Error(`cannot compile the runtime\n${`${stderr}`.match(/.*error:.*/)}`);
  return `${stderr}`;
}
const CUT =
  /^(\S+\/static_tier\/\w+\.h):(\d+):(\d+): warning: .*?(?:precision:|from type) '(?:const )?(Address|V)'.* to '(?!d|f)/gm;
/** What parts call takes a V for any operand. These are small numbers, or constants of the linker. */
const OPERAND =
  /^([+>]+ )?(place\.)?(code|count|f|fields|info|kind|n|number|room|shape|spare|stride|tag|type|width|\d+)\b|^MAKES_RECORDS/;
const DEFINITION =
  /^(?:  )?(?!return|else|if|for|while)(?:template<.*?> )?(?:\[\[.*?\]\] )?(?:[\w:<>*&]+ )+(\w+)\([^;]*?\) (?:const )?\{/;

const listed = readFileSync(`${import.meta.dir}/truncations.txt`, "utf8").match(/^\w.*/gm) ?? [];
const exceptions = listed
  .map(line => line.split(" "))
  .flatMap(([file, ...names]) => names.map(name => `${file} ${name}`));
const [unused, found] = [new Set(exceptions), new Set<string>()];
for (const [, path, line, column, type] of warnings().matchAll(CUT)) {
  const [file, lines] = [basename(path), readFileSync(path, "utf8").split("\n", +line)];
  if (type === "V" && OPERAND.test(lines.at(-1)!.slice(+column - 1))) continue;
  const name = DEFINITION.exec(lines.findLast(line => DEFINITION.test(line)) ?? "")?.[1];
  const exception = exceptions.find(one => one === `${file} ${name}` || one === `${file} *`);
  if (exception) unused.delete(exception);
  else found.add(`${file}:${line} ${name}: ${lines.at(-1)!.trim()}`);
}
for (const exception of unused) found.add(`${exception} needs no exception`);
console.log([...found].join("\n") || "nothing is cut");
process.exitCode = +!!found.size;
