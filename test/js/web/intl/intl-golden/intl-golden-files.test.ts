// See intl-golden.test.ts. These cases replace or add data with ICU_DATA.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { canObserveIn, differencesFrom, fewerIfDebug, filesOf, hasVersion, loadCases, observeIn } from "./observe";

const environments = Object.entries((await loadCases()).environments).filter(([it]) => it.startsWith("FILES="));

describe.skipIf(!hasVersion).concurrent("with files", () => {
  for (const [environment, some] of fewerIfDebug(environments)) {
    test.skipIf(!canObserveIn(environment))(environment, async () => {
      const sources = some.map(([source]) => source);
      expect(differencesFrom(some, await observeIn(environment, sources))).toBe("");
    });
  }

  test.each(["ICU_DATA", "ICU_TIMEZONE_FILES_DIR"])("%s: a file that has no data is passed over", async variable => {
    using dir = tempDir("intl-golden", { "icudt79l/de.res": "nothing", "icudt79l/zoneinfo64.res": "nothing" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-p", `new Date(0).toLocaleString("de", { timeZone: "America/Lima", dateStyle: "long" })`],
      env: { ...bunEnv, [variable]: variable === "ICU_DATA" ? String(dir) : join(String(dir), "icudt79l") },
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("31. Dezember 1969");
    expect(exitCode).toBe(0);
  });

  const withCutCopies = (files: Record<string, Buffer>) => {
    const all = { ...files };
    for (const [path, bytes] of Object.entries(files)) {
      all[`half/${path}`] = bytes.subarray(0, bytes.length >> 1);
      all[`most/${path}`] = bytes.subarray(0, -20);
    }
    return all;
  };
  for (const directory of [
    "format-versions",
    "idna-mappings",
    "own-normalization",
    "own-word-lists",
    "own-zones",
    "pool-bundle",
    "set-properties",
    "status-values",
  ]) {
    test(`${directory}: files without their ends are passed over for the next directory's`, async () => {
      const [, some] = environments.find(([it]) => it === `FILES=${directory}`)!;
      const sources = some.map(([source]) => source);
      const results = await observeIn(`FILES=${directory} ICU_DATA=half:most:.`, sources, withCutCopies);
      expect(differencesFrom(some, results)).toBe("");
    });
  }

  const french = (locale: string) => `new Intl.DisplayNames("${locale}", { type: "language" }).of("fr")`;
  const paris = `new Date(0).toLocaleString("en", { timeZone: "Europe/Paris", hour: "numeric" })`;
  for (const [environment, path, missing, source, expected] of [
    ["FILES=places ICU_DATA=second", "second/icudt79l/lang/de.res", 4, french("de"), "Französisch"],
    ["FILES=second-package ICU_DATA=.:away LANG=en_US.UTF-8", "away/icudt79l.dat", 160, french("tlh"), "French"],
    ["FILES=zone-places ICU_TIMEZONE_FILES_DIR=zones", "zones/zoneinfo64.res", 4, paris, "2 AM"],
    ["FILES=zone-places ICU_TIMEZONE_FILES_DIR=zones ICU_DATA=nowhere", "zones/zoneinfo64.res", 100, paris, "1 AM"],
  ] as const) {
    test.skipIf(!canObserveIn(environment))(`${environment}: ${path} without its end is passed over`, async () => {
      const cut = (files: Record<string, Buffer>) => ({ ...files, [path]: files[path].subarray(0, -missing) });
      expect(await observeIn(environment, [source], cut)).toEqual([JSON.stringify(expected)]);
    });
  }

  test("a bundle beside the pool of other bundles is passed over", async () => {
    const [environment, some] = environments.find(([it]) => it === "FILES=pool-missing")!;
    const pool = (await filesOf("pool-bundle"))["site/pool.res"];
    const results = await observeIn(
      environment,
      some.map(([source]) => source),
      files => ({ ...files, "icudt79l/pool.res": pool, "icudt79l/curr/pool.res": pool }),
    );
    expect(differencesFrom(some, results)).toBe("");
  });
});
