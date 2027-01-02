// Runs static_tier/solver on the code of all parts.

import { closeSync, cpSync, fstatSync, mkdtempSync, openSync, readSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME } from "../home";
import { RUNTIME } from "../runtime";
import { ToolFailure } from "../tools";
import { annotations } from "./annotations";
import { DOUBTS } from "./doubts";
import type { Proven } from "./facts";
import { idAt, PLAIN } from "./outline";
import { describeWorld } from "./world";

/** Hashes of the bundler's helpers that builtins.h stands in for, by role, as they are spelled without and with --minify-syntax. */
const HELPERS = [
  [2791538910, 4171126478, 2034359550, 134426379],
  [1959554819, 630211720],
  [1801506771, 3871027662],
  [],
  [996422471, 2866157390],
  [712463696],
];
/** This role only asks for copies. */
const WRAPS = 4;
function hashOfFunction(text: string) {
  let depth = 0;
  const end = text.matchAll(/[{}]/g).find(([brace]) => !(depth += brace === "{" ? 1 : -1))?.index ?? 0;
  return Bun.hash.crc32(text.slice(0, end + 1).replace(/\/\*.*?\*\/|\s/g, ""));
}
export function* helpersIn(source: string, start: number) {
  const text = source.slice(start, start + 2 ** 22);
  const names = /\b__(?:export|exportSetters|exportCjs|toCommonJS|toESM|(commonJS|commonJSRetry|esm)) ?= ?/g;
  for (const found of text.matchAll(names)) {
    const at = found.index + found[0].length;
    const hash = hashOfFunction(text.slice(at, at + 2000));
    const role = found[1] ? WRAPS : HELPERS.findIndex(hashes => hashes.includes(hash)) + 1;
    if (role) yield `helper\t${idAt(start + at, PLAIN)}\t${role}`;
  }
}

export interface Question {
  source: string;
  /** Of the program, behind the system library. */
  start: number;
  /** Otherwise only the functions that the profile has seen run get facts about their instructions. */
  wantsAll: boolean;
  hasProfile: boolean;
  hasRecords: boolean;
  trusts: boolean;
  keep?: string;
}
export async function prove(
  parts: Promise<Int32Array>[],
  { source, start, wantsAll, hasProfile, hasRecords, trusts, keep }: Question,
): Promise<Proven> {
  const directory = mkdtempSync(join(tmpdir(), "solver-"));
  let child: Bun.Subprocess<"pipe", "pipe"> | undefined;
  try {
    const { lines, builtins } = describeWorld();
    if (hasRecords) lines.push("records");
    if (DOUBTS) lines.push("origins");
    if (process.env.BUN_STATIC_PLANT_BLINDNESS) lines.push("blind\t" + process.env.BUN_STATIC_PLANT_BLINDNESS);
    if (source.includes("deepMatch", start)) lines.push("matches");
    lines.push(`structs\t${RUNTIME.STRUCT_SHIFT}`);
    for (const { fields } of annotations?.structs.slice(1) ?? [])
      lines.push(
        "struct",
        ...fields.map(f => ["field", f.key, f.name[0] === "#" ? f.key : f.name, f.type, f.isReadOnly].join("\t")),
      );
    const statement = /[\s;]*(\/\/.*|(const [\w$]+=__module\("[^"]*"\)[\w$./*]*|let [\w$]+;__later\(.*?}\));)/y;
    let end = (statement.lastIndex = start);
    while (statement.test(source)) end = statement.lastIndex;
    lines.unshift(`imports\t${idAt(end, PLAIN)}`);
    if (!trusts) lines.splice(1, 0, "wary");
    if (!hasProfile) lines.splice(1, 0, "unprofiled");
    await writeFile(
      join(directory, "world"),
      [...(wantsAll ? ["all"] : []), ...helpersIn(source, start), ...lines].join("\n"),
    );
    const { stdin, stdout } = (child = Bun.spawn([HOME.bun, "--static-tier", "--solve", directory], { stdin: "pipe" }));
    // If it has failed, its output shows that.
    const tell = (send: () => unknown) => Promise.try(send).catch(() => {});
    await Promise.all(
      parts.map(async (part, n) => {
        await writeFile(join(directory, `${n}`), await part);
        await tell(() => Promise.all([stdin.write(`${n}\n`), stdin.flush()]));
      }),
    );
    await tell(() => stdin.end());
    if (keep && process.env.BUN_STATIC_EXPLAIN) cpSync(directory, join(keep, "solver"), { recursive: true });
    const answer = new TextDecoder().decode((await stdout.getReader().read()).value).split("\n")[0];
    if (answer !== "solved") {
      const code = await child.exited;
      const why = answer || (child.signalCode ? "has been ended by " + child.signalCode : "has exited with " + code);
      throw new ToolFailure(`the solver ${why}. --without solver builds a slower program without it`);
    }
    const file = openSync(join(directory, "facts"), "r");
    const bytes = new Uint8Array(new SharedArrayBuffer(fstatSync(file).size));
    for (let at = 0; at < bytes.length;) at += readSync(file, bytes.subarray(at));
    closeSync(file);
    return { words: new Int32Array(bytes.buffer), builtins };
  } finally {
    child?.kill();
    rmSync(directory, { recursive: true, force: true });
  }
}
