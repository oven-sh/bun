// Finds the tests of a file that pass under plain Bun with the stand-ins, each in a process of its own. Only those count.

import { readFileSync } from "node:fs";
import type { Copies, Program } from "./prepare";
import { Executables, type Details, type RunOptions, type Tree } from "./tree";

export interface Test extends Pick<RunOptions, "test" | "children"> {
  name: string;
  ms: number;
  /** A hash of its snapshots. */
  snapshots?: number;
  /** Its name is not the same in each run, or has the text of a function, which a bundler prints anew. */
  isRenamed?: boolean;
}
export interface Reference {
  declared: number;
  /** One that starts Bun is there twice: with plain children, and with compiled ones. */
  tests: Test[];
  scripts: NonNullable<Details["scripts"]>;
  /** Why the others are left out. */
  errors: string[];
}

const LIMIT = 15_000;
const MAY_START_BUN = /bunExe|bunRun|execPath|argv|fork|cluster|child_process|"bun",/;

export const hashOf = ({ snapshots }: Details) =>
  snapshots?.length ? Bun.hash.crc32(snapshots.join("\n")) : undefined;
export const childrenOf = ({ scripts }: Reference, copies: Copies) =>
  Object.entries(scripts).map(([key, script]) => copies.ofChild(key, script));
export async function forEach<T>(items: T[], atOnce: number, f: (item: T) => Promise<unknown>) {
  const left = items.values();
  async function work() {
    for (const item of left) await f(item);
  }
  await Promise.all(Array.from({ length: atOnce }, work));
}

export async function findReference(program: Program, plain: Tree, copies: Copies) {
  using alone = new Executables(plain, [program]);
  const { tests = [], error } = program.declaresTests
    ? await alone.run(program, { limit: LIMIT })
    : { tests: [[undefined, ""] as const], error: undefined };
  const reference: Reference = { declared: tests.length, tests: [], scripts: {}, errors: error ? [error] : [] };
  const mayStartBun = MAY_START_BUN.test(readFileSync(program.copy, "utf8"));
  const parents: [Test, Details["scripts"]][] = [];
  let timeouts = 0;
  await forEach<readonly [string | undefined, string]>(tests, 8, async ([test, name]) => {
    if (timeouts > 15 + reference.tests.length) return;
    const first = await alone.run(program, { test, limit: LIMIT });
    if (first.error === "timed out") timeouts++;
    if (first.error) return reference.errors.push(first.error.slice(0, 150));
    const isRenamed = (first.name ?? "") !== name || name.includes("() =>") || undefined;
    const found = { test, name, ms: first.ms, snapshots: hashOf(first), isRenamed };
    if (found.snapshots && found.snapshots !== hashOf(await alone.run(program, { test, limit: LIMIT })))
      return reference.errors.push("its snapshots vary");
    reference.tests.push(found);
    if (!mayStartBun) return;
    const { error, scripts = {} } = await alone.run(program, { test, limit: LIMIT, children: "recorded" });
    if (!error && Object.keys(scripts).length) parents.push([{ ...found, children: "compiled" }, scripts]);
  });

  await forEach(parents, 8, async ([test, scripts = {}]) => {
    using both = new Executables(plain, [program], childrenOf({ ...reference, scripts }, copies));
    const details = await both.run(program, { ...test, limit: LIMIT });
    if (details.error || hashOf(details) !== test.snapshots) return;
    reference.tests.push({ ...test, ms: details.ms });
    Object.assign(reference.scripts, scripts);
  });
  return reference;
}
