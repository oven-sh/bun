// `--trim --trim-locales de` keeps the data of German and removes the other languages'. A program that asks for a language that was removed ends with exit code 70.
// The host has two ways to bring in another language. ICU takes its default locale from LANG (LANG=C is en_US_POSIX to it), and falls back to it. Intl takes its own from the
// display language of Windows, elsewhere from setlocale(). Where the language of either was removed, en-US takes its place.
import { dlopen } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isCI, isGlibc, isMacOS, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { existsSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { unsupported } from "../aot/harness/commands";
import { removedAtTheEnd, run } from "../aot/harness/run";
import { inTurn, sharedBuilds } from "../aot/harness/shared-builds";
import { copyWithoutDebugInformation, withoutDebugInformation } from "../aot/harness/without-debug-information";
import { filesOf, hasVersion } from "../js/web/intl/intl-golden/observe";

// Asked of the Bun under test itself, so that a release build, which has no bun:internal-for-testing, runs this file too.
const canTrim = (() => {
  using dir = tempDir("compile-trim-locales-probe", { "probe.ts": "" });
  const probed = Bun.spawnSync({
    cmd: [bunExe(), "build", "--compile", "--trim", ...withoutDebugInformation, "probe.ts", "--outfile", "probe"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  return !probed.stderr.toString().includes("this build of Bun doesn't support --trim");
})();

const hosts = [
  "C",
  "C.UTF-8",
  "POSIX",
  "en_US.UTF-8",
  "de_DE.UTF-8",
  "fr_FR.UTF-8",
  "fr_XX.UTF-8",
  "ja_JP.UTF-8",
  "zh_Hant_TW.UTF-8",
  "abcdefghijkl",
  "",
];

const programs = {
  "kept.ts": `
const when = new Date(Date.UTC(2024, 0, 15, 3, 4, 5));
console.log(when.toLocaleDateString("de", { timeZone: "UTC" }));
console.log(when.toLocaleString("de", { timeZone: "UTC", dateStyle: "full", timeStyle: "long" }));
console.log(new Intl.DateTimeFormat("de", { timeZone: "Europe/Berlin", weekday: "long", month: "long", timeZoneName: "long" }).format(when));
console.log(new Intl.NumberFormat("de").format(1234.5), new Intl.PluralRules("de").select(1), ["z", "ä"].sort(new Intl.Collator("de").compare).join());
console.log(new Intl.RelativeTimeFormat("de").format(-1, "day"), new Intl.ListFormat("de").format(["a", "b"]));`,
  // The locale comes with the command line: of a locale that the build can read, --aot makes the pattern itself, and the program asks for no data.
  "removed.ts": `console.log(new Date(0).toLocaleDateString(process.argv[2], { timeZone: "UTC" }));`,
};

// It is printed through C's stderr.
const wasRemoved = `error: the locale data this program needs was removed by --trim. Add the locale to compile.trim.locales to keep it.${isWindows ? "\r\n" : "\n"}`;

(canTrim ? describe.concurrent : describe.skip)("--trim-locales", () => {
  for (const flags of [[], ["--aot"]]) {
    const how = ["--compile", ...flags].join(" ");

    test.skipIf(flags.length > 0 && !!unsupported)(
      `${how}: what is formatted in a locale that was kept does not depend on the locale of the host`,
      async () => {
        using dir = tempDir("compile-trim-locales", programs);
        const folder = String(dir);
        expect(
          await run(
            [
              bunExe(),
              "build",
              "--compile",
              ...flags,
              ...withoutDebugInformation,
              "--trim",
              "--trim-locales=de",
              "kept.ts",
              "--outfile",
              "kept",
            ],
            folder,
          ),
        ).toMatchObject({ exitCode: 0 });
        const expected = await run([bunExe(), "kept.ts"], folder);
        expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
        const answers = await Promise.all(
          hosts.map(async host => ({
            host,
            ...(await run([join(folder, "kept")], folder, { ...bunEnv, LANG: host, LC_ALL: host, LC_MESSAGES: host })),
          })),
        );
        expect(answers).toEqual(hosts.map(host => ({ host, ...expected })));
      },
    );

    test.skipIf(isMacOS || (flags.length > 0 && !!unsupported))(
      `${how}: a locale that was removed ends the process, whatever the locale of the host`,
      async () => {
        using dir = tempDir("compile-trim-locales-removed", programs);
        const folder = String(dir);
        expect(
          await run(
            [
              bunExe(),
              "build",
              "--compile",
              ...flags,
              ...withoutDebugInformation,
              "--trim",
              "--trim-locales=de",
              "removed.ts",
              "--outfile",
              "removed",
            ],
            folder,
          ),
        ).toMatchObject({ exitCode: 0 });
        for (const host of ["C", "fr_FR.UTF-8", "de_DE.UTF-8"]) {
          expect({
            host,
            ...(await run([join(folder, "removed"), "fr"], folder, { ...bunEnv, LANG: host, LC_ALL: host })),
          }).toEqual({
            host,
            stdout: "",
            stderr: wasRemoved,
            exitCode: 70,
          });
        }
      },
    );
  }
});

const formatsIn = (tag: string) => `
console.log(when.toLocaleString(${tag}, { timeZone: "Europe/Berlin", dateStyle: "full", timeStyle: "full" }));
console.log(amount.toLocaleString(${tag}, { style: "currency", currency: "EUR", currencyDisplay: "name" }));
console.log(amount.toLocaleString(${tag}, { style: "unit", unit: "liter", unitDisplay: "long" }));
console.log(new Intl.DisplayNames(${tag}, { type: "language" }).of("de"), new Intl.DisplayNames(${tag}, { type: "region" }).of("JP"));
console.log(["z", "ä", "a"].sort(new Intl.Collator(${tag}).compare).join(), "ä".localeCompare("z", ${tag}));
describeLocale(new Intl.Locale(${tag}));`;
// What depends on the command line is not formatted by the build.
const start = `
const when = new Date(Date.UTC(2024, 0, 15, 3, 4, 5) + process.argv.length);
const amount = process.argv.length > 0 ? 2 : 1;
function describeLocale(locale: any) {
  console.log(JSON.stringify([locale.getHourCycles(), locale.getCollations(), locale.getNumberingSystems(), locale.getWeekInfo(), locale.getTextInfo()]));
}`;
const constants = (...tags: string[]) => start + tags.map(tag => formatsIn(JSON.stringify(tag))).join("");
// On Windows the executable's import of GetUserDefaultUILanguage becomes GetThreadLocale, so this thread has to ask first.
const setLocale = `
import { CString, dlopen, read, toArrayBuffer } from "bun:ffi";
const { SETLOCALE } = process.env;
if (SETLOCALE && process.platform === "win32") {
  const k32 = dlopen("kernel32.dll", {
    GetModuleHandleW: { args: ["ptr"], returns: "ptr" },
    VirtualProtect: { args: ["ptr", "usize", "u32", "ptr"], returns: "i32" },
    LocaleNameToLCID: { args: ["ptr", "u32"], returns: "u32" },
    SetThreadLocale: { args: ["u32"], returns: "i32" },
    GetThreadLocale: { args: [], returns: "u32" },
  }).symbols;
  const id = k32.LocaleNameToLCID(Buffer.from(SETLOCALE.replaceAll("_", "-") + "\\0", "utf16le"), 0);
  if (!(id & 0x3ff) || !k32.SetThreadLocale(id)) throw new Error("Windows has no language identifier for " + SETLOCALE);
  const image = k32.GetModuleHandleW(null);
  let replaced = 0;
  for (let library = image + read.u32(image + read.u32(image, 0x3c) + 144); read.u32(library, 16); library += 20) {
    for (let i = 0, name; (name = read.u64(image + read.u32(library), i)); i += 8) {
      if (name >> 63n || String(new CString(image + Number(name) + 2)) !== "GetUserDefaultUILanguage") continue;
      const slot = image + read.u32(library, 16) + i;
      if (!k32.VirtualProtect(slot, 8, 4 /* PAGE_READWRITE */, new Uint32Array(1))) continue;
      new BigUint64Array(toArrayBuffer(slot, 0, 8))[0] = BigInt(k32.GetThreadLocale.ptr);
      replaced++;
    }
  }
  if (!replaced) throw new Error("GetUserDefaultUILanguage was not replaced");
} else if (SETLOCALE) {
  const { setlocale } = dlopen("libc.so.6", { setlocale: { args: ["i32", "cstring"], returns: "cstring" } }).symbols;
  const LC_CTYPE = 0;
  if (String(setlocale(LC_CTYPE, Buffer.from(SETLOCALE + "\\0"))) !== SETLOCALE) throw new Error("setlocale() failed");
}`;
const { folder, build } = sharedBuilds("compile-trim-locales-other-language", {
  "arguments.ts": `${setLocale}
${start}
process.env.TZ = "Europe/Berlin";
console.log(String(when), new Intl.Collator().resolvedOptions().locale, "i".toLocaleUpperCase());
if (process.env.COLLATIONS) console.log(Intl.supportedValuesOf("collation").join());
for (const tag of process.argv.slice(2)) {${formatsIn("tag")}
}`,
  "globals.ts": `${setLocale}
import { runInNewContext } from "node:vm";
const source = '[new Intl.NumberFormat().resolvedOptions().locale, (1234.5).toLocaleString(), "i".toLocaleUpperCase()].join(" ")';
console.log(eval(source));
console.log(runInNewContext(source));
const worker = new Worker("data:text/javascript," + encodeURIComponent("postMessage(" + source + ")"));
worker.onmessage = ({ data }) => (console.log(data), worker.terminate());`,
  "replaced.ts": constants("in", "iw", "ji", "jw", "mo", "adp", "ru-Latn"),
  "unsupported.ts": constants("ars", "sh", "tl"),
  "evaluated.ts": `
console.log(new Intl.ListFormat("he").format(["a", "b"]));
console.log(new Function(process.argv[2])());`,
});

type Env = Record<string, string | undefined>;
const inLanguage = (host: string) => ({
  ...bunEnv,
  LANG: host,
  LC_ALL: host,
  LC_MESSAGES: host,
  SETLOCALE: isWindows ? "en_US" : undefined,
});
const english = inLanguage("en_US.UTF-8");
const onEach = <T>(hosts: string[], answer: (host: string) => T | Promise<T>) =>
  Promise.all(hosts.map(async host => ({ host, ...(await answer(host)) })));

// glibc sets a locale of any name if LOCPATH has its files.
const localeFiles = "/usr/lib/locale/C.utf8";
function afterSetlocale(name: string, env: Env) {
  if (isWindows) return { ...env, SETLOCALE: name };
  const LOCPATH = join(folder, "locales", crypto.randomUUID());
  mkdirSync(LOCPATH, { recursive: true });
  symlinkSync(localeFiles, join(LOCPATH, name));
  return { ...env, LOCPATH, SETLOCALE: name };
}
// On Windows the default of ICU is the regional format, whatever LANG says. 0x409 is en-US.
const canSetLocale = isWindows
  ? isCI || dlopen("kernel32.dll", { GetUserDefaultLCID: { returns: "u32" } }).symbols.GetUserDefaultLCID() === 0x409
  : isGlibc && existsSync(localeFiles);

async function expectInAllGlobals(cmd: string[], printed: Record<string, string>) {
  const hosts = Object.keys(printed);
  expect(await onEach(hosts, host => run(cmd, folder, afterSetlocale(host, english)))).toEqual(
    hosts.map(host => ({ host, stdout: Array(3).fill(`${printed[host]}\n`).join(""), stderr: "", exitCode: 0 })),
  );
}
const languagesOfSystem = {
  de_DE: "de-DE 1.234,5 I",
  tr_TR: "tr-TR 1.234,5 İ",
  zh_TW: "zh-TW 1,234.5 I",
  nb_NO: "nb-NO 1\xA0234,5 I",
  he_IL: "he-IL 1,234.5 I",
  fil_PH: "fil-PH 1,234.5 I",
  es_419: "es-419 1,234.5 I",
  quz_PE: "quz-PE 1,234.5 I",
};

test.skipIf(!canSetLocale)("the default locale of Intl is the language of the system", () =>
  expectInAllGlobals([bunExe(), "globals.ts"], languagesOfSystem),
);

// macOS has the system's ICU, of which nothing is removed.
(canTrim && !isMacOS ? describe.concurrent : describe.skip)("a locale that leads to another language", () => {
  async function runWhole(entry: string, tags: string[], env: Env) {
    const whole = await run([bunExe(), entry, ...tags], folder, env);
    expect(whole).toMatchObject({ stderr: "", exitCode: 0 });
    return whole;
  }

  // Intl formats these in its default locale.
  const notSupported = ["tl", "sh", "ars", "hy-arevmda", "zh-guoyu", "zh-hakka", "zh-xiang", "zh-x-lvariant-hakka"];
  const withEnglish = () => build("arguments.ts", `--trim-locales=${notSupported},he,id,ro,de`);
  const replaced = ["in", "iw", "ji", "jw", "mo", "adp"];
  const withoutEnglish = () => build("arguments.ts", `--trim-locales=${replaced},ru,eu,de`);

  test(`--trim-locales=${notSupported}, which Intl doesn't support`, async () => {
    const { executable } = await withEnglish();
    expect(await run([executable, ...notSupported], folder, english)).toEqual(
      await runWhole("arguments.ts", notSupported, english),
    );
  });

  test(`--trim-locales=${replaced}, which have newer codes`, async () => {
    const { executable } = await withoutEnglish();
    expect(await run([executable, ...replaced], folder, english)).toEqual(
      await runWhole("arguments.ts", replaced, english),
    );
    expect(await run([executable, "en"], folder, english)).toMatchObject({ stderr: wasRemoved, exitCode: 70 });
  });

  test("--trim-locales=he,id,ro serves the old codes", async () => {
    const { executable } = await withEnglish();
    const old = ["iw", "in", "mo"];
    expect(await run([executable, ...old], folder, english)).toEqual(await runWhole("arguments.ts", old, english));
  });

  test.skipIf(!!unsupported)("--aot --trim-locales=he,id,ro serves the old codes to evaluated text", async () => {
    const { executable } = await build("evaluated.ts", "--aot", "--trim-locales=he,id,ro");
    await using _ = removedAtTheEnd(executable);
    const text = `return ["iw", "in", "mo"].map(tag => new Intl.Locale(tag).getHourCycles()).join()`;
    expect(await run([executable, text], folder, english)).toEqual(await runWhole("evaluated.ts", [text], english));
  });

  // ICU has no ru_Latn, and falls back to its default locale. With ICU_DATA it opens more.
  test.each([undefined, "nowhere"])("a script that the language doesn't have, ICU_DATA=%s", async ICU_DATA => {
    const { executable } = await withoutEnglish();
    const expected = await runWhole("arguments.ts", ["ru-Latn"], english);
    const hosts = ["en_US.UTF-8", "C", "sv_SE.UTF-8", "en_Latn_GB.UTF-8"];
    expect(
      await onEach(hosts, host => run([executable, "ru-Latn"], folder, { ...inLanguage(host), ICU_DATA })),
    ).toEqual(await onEach(hosts, () => expected));
  });

  test("a host with an old code that was kept", async () => {
    const { executable } = await withEnglish();
    const env = inLanguage("tl_PH.UTF-8");
    expect(await run([executable, "tl-Cyrl"], folder, env)).toEqual(await runWhole("arguments.ts", ["tl-Cyrl"], env));
  });

  test.skipIf(!!unsupported).each(["replaced.ts", "unsupported.ts"])("--aot --trim: constants, %s", async entry => {
    const { executable } = await build(entry, "--aot", "--trim");
    await using _ = removedAtTheEnd(executable);
    expect(await run([executable], folder, english)).toEqual(await runWhole(entry, [], english));
  });

  test('Intl.supportedValuesOf("collation") lists what was kept', async () => {
    const { executable } = await withoutEnglish();
    const { stdout, stderr, exitCode } = await run([executable], folder, { ...english, COLLATIONS: "1" });
    expect({ collations: stdout.split("\n")[1], stderr, exitCode }).toEqual({
      collations: "emoji,eor,phonebk",
      stderr: "",
      exitCode: 0,
    });
  });

  describe.skipIf(!canSetLocale)("the default locale of Intl", () => {
    const exceptOnWindows = (...names: string[]) => (isWindows ? [] : names);

    test("is the language of the system without --trim", async () => {
      const { executable } = await build("globals.ts");
      await using _ = removedAtTheEnd(executable);
      await expectInAllGlobals([executable], languagesOfSystem);
    });

    test("is the same in node:vm and in a Worker", async () => {
      const { executable } = await build("globals.ts", "--trim-locales=en,de");
      await using _ = removedAtTheEnd(executable);
      await expectInAllGlobals([executable], { de_DE: "de-DE 1.234,5 I", tr_TR: "en-US 1,234.5 I" });
    });

    // Windows keeps the names of time zones, which String(date) prints, in all languages.
    const zoneOnWindows: Env = { sv_SE: "centraleuropeisk normaltid", tr_TR: "Orta Avrupa Standart Saati" };

    // Only Intl.Collator doesn't support eu. ji is yi to Intl. In place of what is no language tag it takes the default of ICU.
    test.each([
      ["tl", withEnglish, ["sv_SE", "tr_TR", ...exceptOnWindows("ji_US", "xx__EURO")]],
      ["eu", withoutEnglish, ["sv_SE", "tr_TR", "en_GB", ...exceptOnWindows("xx__EURO")]],
    ])("in place of %s: is en-US where its language was removed", async (tag, kept, hosts) => {
      const { executable } = await kept();
      const expected = await runWhole("arguments.ts", [tag], english);
      const swedish = inLanguage("sv_SE.UTF-8");
      expect(await onEach(hosts, host => run([executable, tag], folder, afterSetlocale(host, swedish)))).toEqual(
        await onEach(hosts, host => ({
          ...expected,
          stdout: expected.stdout.replace(/(?<=\().*?(?=\))/, zone => (isWindows && zoneOnWindows[host]) || zone),
        })),
      );
    });

    test.each([
      ["tl", withEnglish],
      ["eu", withoutEnglish],
    ])("in place of %s: stays where its language was kept", async (tag, kept) => {
      const { executable } = await kept();
      const env = afterSetlocale("de_DE", english);
      const expected = await runWhole("arguments.ts", [tag], env);
      expect(expected.stdout).toStartWith("Mon Jan 15 2024 04:04:05 GMT+0100 (Mitteleuropäische Normalzeit) de-DE I\n");
      expect(await run([executable, tag], folder, env)).toEqual(expected);
    });

    // ICU falls back to its own default. Calendars look for sw, ru and zh, the likely languages of the last three.
    const withoutData = ["quz_PE", ...exceptOnWindows("swh", "und_Cyrl", "cmn")];

    test("stays where its language has no data", async () => {
      const { executable } = await (isWindows ? withEnglish : withoutEnglish)();
      const env = (host: string) => afterSetlocale(host, inLanguage("de_DE.UTF-8"));
      expect(await onEach(withoutData, host => run([executable, "xx"], folder, env(host)))).toEqual(
        await onEach(withoutData, host => runWhole("arguments.ts", ["xx"], env(host))),
      );
    });

    test("without data, where the default of ICU was removed", async () => {
      const [{ executable }, { executable: noEnglish }] = await Promise.all([withEnglish(), withoutEnglish()]);
      const env = afterSetlocale("quz_PE", inLanguage("sv_SE.UTF-8"));
      // On Windows it is English, which the first one kept.
      if (!isWindows) {
        expect(await run([executable, "xx"], folder, env)).toEqual(await runWhole("arguments.ts", ["xx"], english));
      }
      expect(await run([noEnglish, "xx"], folder, env)).toMatchObject({ stderr: wasRemoved, exitCode: 70 });
      expect(await run([noEnglish, "eu"], folder, env)).toEqual(await runWhole("arguments.ts", ["eu"], english));
    });

    async function withCurrenciesOf(language: string) {
      const ICU_DATA = join(folder, "icu-data", crypto.randomUUID());
      const currencies = (await filesOf("currency-names"))["icudt79l/curr/tlh.res"];
      await Bun.write(join(ICU_DATA, "icudt79l", "curr", `${language}.res`), currencies);
      return ICU_DATA;
    }

    test.skipIf(!hasVersion).each([
      [["xx"], withEnglish],
      [[], withoutEnglish],
    ])("in place of %j: stays where ICU_DATA adds its language", async (tags, kept) => {
      const [{ executable }, ICU_DATA] = await Promise.all([kept(), withCurrenciesOf("quz_Latn")]);
      const env = (host: string) => ({ ...afterSetlocale("quz_PE", inLanguage(host)), ICU_DATA });
      expect(await run([executable, ...tags], folder, env("sv_SE.UTF-8"))).toEqual(
        await runWhole("arguments.ts", tags, env("en_US.UTF-8")),
      );
    });

    // Swedish has a collation, which stays removed.
    test.skipIf(!hasVersion).each([
      ["gd_GB", "en-US", withEnglish],
      ["gd_GB", "gd-GB", withoutEnglish],
      ["sv_SE", "en-US", withoutEnglish],
    ])("where ICU_DATA brings back a part of %s: is %s", async (host, locale, kept) => {
      const [{ executable }, ICU_DATA] = await Promise.all([kept(), withCurrenciesOf(host.slice(0, 2))]);
      const { stdout, stderr, exitCode } = await run([executable], folder, {
        ...afterSetlocale(host, english),
        ICU_DATA,
      });
      expect({ locale: stdout.split(" ").at(-2), stderr, exitCode }).toEqual({ locale, stderr: "", exitCode: 0 });
    });
  });
});

describe.concurrent("--trim-locales without --trim", () => {
  const files = {
    "month.ts": `console.log(new Date(0).toLocaleDateString(process.argv[2], { timeZone: "UTC", month: "long" }));`,
    "build.ts": `
const built = await Bun.build({
  entrypoints: ["./month.ts"],
  compile: {
    aot: process.argv[2] === "aot",
    outfile: process.argv[3],
    trim: { locales: ["de"] },
    ...(process.env.STARTS_FROM && { executablePath: process.env.STARTS_FROM }),
  },
});
if (!built.success) throw new AggregateError(built.logs);`,
  };

  for (const aot of [false, true]) {
    const build = ["build", "--compile", ...(aot ? ["--aot"] : []), ...withoutDebugInformation];
    const compile = ["compile", ...(aot ? [] : ["--no-aot"]), ...withoutDebugInformation];
    const ways = [
      [...build, "month.ts", "--trim", "--trim-locales=de", "--outfile"],
      [...build, "month.ts", "--trim-locales=de", "--outfile"],
      [...compile, "month.ts", "--trim", "--trim-locales=de", "--outfile"],
      [...compile, "month.ts", "--trim-locales=de", "--outfile"],
      ["build.ts", aot ? "aot" : "bundle"],
    ];

    test.skipIf(!canTrim || (aot && !!unsupported))(
      `${build.slice(0, aot ? 3 : 2).join(" ")}: the executable is the one that --trim --trim-locales and compile.trim.locales build`,
      async () => {
        using dir = tempDir("compile-trim-locales-alone", files);
        const folder = String(dir);
        const buildAndRun = async (way: string[], index: number) => {
          const how = way.join(" ");
          const executable = join(folder, String(index), "month");
          expect({
            how,
            ...(await run([bunExe(), ...way, executable], folder, {
              ...bunEnv,
              STARTS_FROM: copyWithoutDebugInformation,
            })),
          }).toMatchObject({ how, exitCode: 0 });
          const months = await Promise.all(
            ["de", "de-AT", "en", "fr", "ja"].map(async tag => {
              const { stdout, exitCode } = await run([executable, tag], folder);
              return [tag, exitCode === 0 ? stdout.trim() : exitCode];
            }),
          );
          const { size } = statSync(isWindows ? executable + ".exe" : executable);
          return { how, size, months: Object.fromEntries(months) };
        };
        const executables = await Promise.all(ways.map((way, index) => inTurn(() => buildAndRun(way, index))));
        const removed = { en: 70, fr: 70, ja: 70 };
        const fromTheSystemsIcu = { en: "January", fr: "janvier", ja: "1月" };
        const months = { de: "Januar", "de-AT": "Jänner", ...(isMacOS ? fromTheSystemsIcu : removed) };
        expect(executables).toEqual(ways.map(way => ({ how: way.join(" "), size: executables[0].size, months })));
      },
    );

    test.skipIf(canTrim || (aot && !!unsupported))(
      `${build.slice(0, aot ? 3 : 2).join(" ")}: a Bun that doesn't support --trim says so`,
      async () => {
        using dir = tempDir("compile-trim-locales-alone-unsupported", files);
        const folder = String(dir);
        for (const way of ways) {
          const how = way.join(" ");
          const { stderr, exitCode } = await run([bunExe(), ...way, join(folder, "month")], folder);
          expect({ how, stderr, exitCode }).toEqual({
            how,
            stderr: expect.stringContaining("this build of Bun doesn't support --trim"),
            exitCode: 1,
          });
        }
      },
    );
  }
});
