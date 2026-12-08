import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { BuildError } from "../../scripts/build/error.ts";
import { fail, readOptions, writeOutputs } from "./generator.ts";

const create_hash_table = path.join(import.meta.dirname, "./create_hash_table");

/** The JSC hash tables for the `@begin ... @end` blocks in `input`. */
function createHashTable(input: string, platform: string): string {
  const input_text = readFileSync(input, "utf8");
  const to_preprocess = [...input_text.matchAll(/@begin\s+.+?@end/gs)].map(m => m[0]).join("\n");

  const os = platform === "win32" ? "WINDOWS" : platform.toUpperCase();
  const other_oses = ["WINDOWS", "DARWIN", "LINUX"].filter(x => x !== os);
  const to_remove = new RegExp(`#if\\s+(!OS\\(${os}\\)|OS\\((${other_oses.join("|")})\\))\\n.*?#endif`, "gs");

  const input_preprocessed = to_preprocess.replace(to_remove, "");

  const proc = spawnSync("perl", [create_hash_table, "-"], {
    input: input_preprocessed,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
  });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) {
    fail(new BuildError(`create_hash_table exited with ${proc.status ?? proc.signal}`, { file: input }));
  }
  let str = proc.stdout;
  str = str.replaceAll(/^\/\/.*$/gm, "");
  str = str.replaceAll(/^#include.*$/gm, "");
  str = str.replaceAll(`namespace JSC {`, "");
  str = str.replaceAll(`} // namespace JSC`, "");
  str = str.replaceAll(/NativeFunctionType,\s([a-zA-Z0-99_]+)/gm, "NativeFunctionType, &$1");
  str = str.replaceAll("&Generated::", "Generated::");
  return "#pragma once" + "\n" + "// File generated via `create-hash-table.ts`\n" + str.trim() + "\n";
}

const { input, output, platform } = readOptions({ input: "path", output: "path", platform: "text" });
writeOutputs(new Map([[output, createHashTable(input, platform)]]));
