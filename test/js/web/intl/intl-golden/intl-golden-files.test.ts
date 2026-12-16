// See intl-golden.test.ts. These cases replace or add data with ICU_DATA.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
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

  test("time zone data with a name that has no canonical form", async () => {
    const data = readFileSync(join(import.meta.dir, "zone-files/zoneinfo64.res"));
    data.write("AA", data.indexOf("US/Central", 0, "utf16le"), "utf16le");
    using dir = tempDir("intl-golden", { "zoneinfo64.res": data });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `console.log(Intl.DateTimeFormat().resolvedOptions().timeZone);
         try { Intl.DateTimeFormat("en", { timeZone: "US/Central" }); } catch (error) { console.log(error.name); }`,
      ],
      env: { ...bunEnv, TZ: "Asia/Seoul", ICU_TIMEZONE_FILES_DIR: String(dir) },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split(/\r?\n/), stderr, exitCode }).toEqual({
      stdout: ["Asia/Seoul", "RangeError"],
      stderr: "",
      exitCode: 0,
    });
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
    "character-names",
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

  test("a bundle without its pool is passed over for the next directory's", async () => {
    const bundle = (await filesOf("pool-missing"))["icudt79l/lang/de_AT.res"];
    const add = (files: Record<string, Buffer>) => ({ ...files, "first/icudt79l/lang/de.res": bundle });
    expect(await observeIn("FILES=places ICU_DATA=first:first:second", [french("de")], add)).toEqual([
      JSON.stringify("fr of de in second"),
    ]);
  });

  test("a file that was found without its end is not read again", async () => {
    const cut = (files: Record<string, Buffer>) => {
      const whole = files["icudt79l/brkitr/tail.brk"];
      return { whole, "icudt79l/brkitr/sent.brk": whole.subarray(0, -20) };
    };
    const count = `[...new Intl.Segmenter("en", { granularity: "sentence" }).segment("a; b; c")].length`;
    const complete = `process.getBuiltinModule("fs").renameSync("whole", "icudt79l/brkitr/sent.brk")`;
    expect(await observeIn("FILES=end-of-text-rule", [count, `${complete} ?? ${count}`], cut)).toEqual(["1", "1"]);
    expect(await observeIn("FILES=end-of-text-rule", [`${complete} ?? ${count}`], cut)).toEqual(["3"]);
  });

  test("a root collation that claims the format of the linked one is passed over", async () => {
    const add = (files: Record<string, Buffer>) => {
      const forged = Buffer.from(files["icudt79l/coll/et.res"]);
      forged.write("BCol", 12);
      return { ...files, "icudt79l/coll/ucadata.icu": forged };
    };
    const source = `["en", "sv", "de-u-co-phonebk"].map(it => new Intl.Collator(it).compare("ä", "ad"))`;
    expect(await observeIn("FILES=collation-aliases", [source], add)).toEqual(["[-1,1,1]"]);
  });

  test("collations need not start at a multiple of four bytes", async () => {
    const [environment, some] = environments.find(([it]) => it === "FILES=collation-contexts")!;
    const withLongerHeader = (bytes: Buffer) => {
      const size = bytes.readUInt16LE(0);
      const longer = Buffer.concat([bytes.subarray(0, size), Buffer.alloc(2), bytes.subarray(size)]);
      longer.writeUInt16LE(size + 2, 0);
      return longer;
    };
    const results = await observeIn(
      environment,
      some.map(([source]) => source),
      files => Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, withLongerHeader(bytes)])),
    );
    expect(differencesFrom(some, results)).toBe("");
  });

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
