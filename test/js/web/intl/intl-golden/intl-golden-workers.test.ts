// See intl-golden.test.ts. The caches of src/icu belong to the process, so threads fill and read them at the same time.
import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { join } from "node:path";
import { type Case, differencesFrom, fewerIfDebug, hasVersion, loadCases } from "./observe";

const { anywhere } = await loadCases();
const some = (first: number) =>
  fewerIfDebug(Object.values(anywhere).flatMap(topic => topic.filter((_, i) => i % 40 === first)));

/** In a new process, which has read nothing yet. */
async function checkInFourWorkers(casesOf: (worker: number) => Case[]) {
  const lists = [0, 1, 2, 3].map(casesOf);
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "worker-fixture.ts")],
    env: bunEnv,
    stdin: Buffer.from(JSON.stringify(lists.map(cases => cases.map(([source]) => source)))),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const end = `exit code ${exitCode}, signal ${proc.signalCode}\n${stderr}`;
  if (!stdout.endsWith("\n")) throw new Error(end);
  const results: string[][] = JSON.parse(stdout);
  expect(lists.map((cases, i) => differencesFrom(cases, results[i]))).toEqual(["", "", "", ""]);
  expect(end).toStartWith("exit code 0,");
}

test.skipIf(!hasVersion)("four workers that start together get what was recorded", async () => {
  const cases = some(0);
  await checkInFourWorkers(() => cases);
});

test.skipIf(!hasVersion)("the order in which they expand the data does not matter", async () => {
  const cases = some(5);
  const order = (worker: number) => {
    const start = (worker * cases.length) >> 2;
    const turned = [...cases.slice(start), ...cases.slice(0, start)];
    return worker % 2 ? turned.reverse() : turned;
  };
  await checkInFourWorkers(order);
});

// The room for the blocks is fixed.
test.skipIf(!hasVersion)("they can expand all blocks of all collations", async () => {
  const names = await Bun.file(join(import.meta.dir, "../icu-locales.txt")).text();
  // The others of en and zh have no collations of their own.
  const tags = names.match(/^(?!en-|zh-)[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?(?=\r?$)/gm)!;
  const locales = new Set(tags.map(tag => new Intl.Collator(tag).resolvedOptions().locale));
  const ranges = "range(0, 0x33500, 32), range(0x10000, 0x110000, 0x400), range(0xe0000, 0xe0200, 32)";
  const text = `(globalThis.oneOfEachBlock ??= String.fromCodePoint(...[${ranges}].flat()))`;
  const cases: Case[] = [];
  for (const locale of [...locales, "en-US-u-va-posix"]) {
    const collations = new Intl.Locale(locale).getCollations().filter(it => locale === "en" || !/emoji|eor/.test(it));
    for (const options of [{}, { usage: "search" }, ...collations.map(collation => ({ collation }))]) {
      const collator = `new Intl.Collator("${locale}", ${JSON.stringify({ ...options, caseFirst: "lower" })})`;
      cases.push([`${collator}.compare("q" + ${text}, "Q" + ${text})`, "-1"]);
    }
  }
  const short = anywhere["text collation"].filter(([source]) => !source.includes("range("));
  const all = [...cases, ...fewerIfDebug(fewerIfDebug(short))];
  await checkInFourWorkers(worker => all.filter((_, i) => i % 4 === worker));
});
