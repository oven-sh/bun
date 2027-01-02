// Which functions of the engine's program and of the workers have run. AOT puts those, and their data, on pages of their own.
// Each run of a recording build that starts the engine leaves an order file of AOT in a directory beside the profile.

import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

/** Bun__StaticTier__newOrderFile adds to it. */
const ordersBeside = (profile: string) => `${profile}.engine`;
const filesIn = (directory: string) =>
  (existsSync(directory) ? readdirSync(directory) : []).flatMap(name =>
    name.endsWith(".order") ? join(directory, name) : [],
  );
export function clearOrders(profile: string) {
  mkdirSync(ordersBeside(profile), { recursive: true });
  for (const path of filesIn(ordersBeside(profile))) unlinkSync(path);
}

/** One order file, which begins with what the most runs have entered. */
export function mergedOrder(profile: string) {
  const runs = filesIn(ordersBeside(profile)).map(path => readFileSync(path, "utf8"));
  runs.sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  const [heads, modules, counts] = [new Set<string>(), new Map<string, number>(), new Map<string, number>()];
  for (const run of runs) {
    const numbers = new Map<string, number>();
    // A run that was killed may have left half a line.
    for (const line of run.split("\n").slice(0, -1)) {
      const [, kind, module, rest] = /^([MF]) (\S+) (.*)/s.exec(line) ?? [];
      if (!kind) heads.add(line);
      else if (kind === "M") numbers.set(module, modules.getOrInsert(rest, modules.size));
      else {
        const entry = `F ${numbers.get(module) ?? module} ${rest}`;
        counts.set(entry, (counts.get(entry) ?? 0) + 1);
      }
    }
  }
  const entries = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
  if (entries.length)
    return [...heads, ...modules.keys().map((path, n) => `M ${n} ${path}`), ...entries, ""].join("\n");
}
