import { readTrimTable } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isGlibc, isLinux, isMacOS, isWindows } from "harness";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import { sharedBuilds, sizeOf } from "../aot/harness/shared-builds";
import { type DataFiles, dataFiles, hasVersion } from "../js/web/intl/intl-golden/observe";
import { canTrim, featureNamed, model, saysFeatureWasRemoved, withoutFeatures } from "./compile-trim-features";

async function run(cmd: string[], cwd: string, env: Record<string, string | undefined> = bunEnv) {
  await using child = Bun.spawn({ cmd, cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  return { stdout, stderr, exitCode, signalCode: child.signalCode };
}

const show = `
  function show(label: string, run: () => unknown): void {
    try {
      console.log(label, JSON.stringify(run()));
    } catch (error) {
      console.log(label, String(error));
    }
  }
  const at = new Date(1721000000000);
`;

const namesIntl = (localeOfDate: string) => `
    ${show}
    show("segments", () => [...new Intl.Segmenter("ja", { granularity: "word" }).segment("今日は良い天気です")].map(part => part.segment));
    show("names", () => [new Intl.DisplayNames("de", { type: "language" }).of("fr"), new Intl.DisplayNames("fr", { type: "region" }).of("US")]);
    show("plural", () => [new Intl.PluralRules("ru").select(3), new Intl.PluralRules("en", { type: "ordinal" }).select(22)]);
    show("relative", () => new Intl.RelativeTimeFormat("es", { numeric: "auto" }).format(-1, "day"));
    show("list", () => new Intl.ListFormat("de", { type: "disjunction" }).format(["a", "b", "c"]));
    show("collator", () => ["10", "9", "1"].sort(new Intl.Collator("sv", { numeric: true }).compare));
    show("number", () => new Intl.NumberFormat("ja", { style: "unit", unit: "kilometer-per-hour" }).format(50));
    show("date", () => new Intl.DateTimeFormat(${localeOfDate}, { dateStyle: "full", timeStyle: "full", timeZone: "Asia/Shanghai" }).format(at));
`;

const files = {
  "hello.ts": `console.log("hello world");`,
  "names-none.ts": `
    import { domainToASCII, domainToUnicode } from "node:url";
    ${show}
    show("date", () => [at.toString(), new Date(2024, 0, 15, 12, 30).toString(), at.toTimeString(), String(at), at.getHours(), at.getTimezoneOffset()]);
    show("parse", () => [Date.parse("2024-03-10T02:30:00"), Date.parse("Mar 10, 2024 10:00"), new Date(1900, 0, 1).getTime()]);
    show("json", () => [JSON.stringify(at), at.toISOString(), Bun.inspect(at)]);
    console.log(at, [at]);
    show("url", () => [new URL("http://bücher.example/ä?ö#ü").href, new URL("http://xn--bcher-kva.example").hostname, new URL("https://☃.net").host]);
    show("domain", () => [domainToASCII("español.com"), domainToUnicode("xn--espaol-zwa.com"), domainToASCII("xn--iñvalid.com")]);
    show("normalize", () => ["é".normalize().length, "é".normalize("NFD").length, "ﬁ①".normalize("NFKC"), "ﬁ①Å".normalize("NFKD").length]);
    show("case", () => ["straße".toUpperCase(), "İI".toLowerCase(), "ΑΣ".toLowerCase(), "ıi".toLocaleUpperCase("tr")]);
    show("number", () => [String(1.5), (1234.5678).toFixed(2), (255).toString(16)]);
    show("width", () => [Bun.stringWidth("👩‍👩‍👧"), Bun.stringWidth("漢字"), Bun.stringWidth("e\\u0301")]);
    show("regexp", () => ["Ünï çødé 漢字".match(/\\p{L}+/gu), /\\p{Emoji_Presentation}/u.test("😀"), /^\\p{Script=Han}+$/u.test("漢字")]);
    for (const zone of ["Asia/Tokyo", "Europe/London", "Etc/GMT+5", "Antarctica/Troll", "UTC", "Nowhere/Nothing"]) {
      process.env.TZ = zone;
      show(zone, () => [new Date(1721000000000).toString(), new Date(2024, 0, 15).getTimezoneOffset()]);
    }
  `,
  "names-localeCompare.ts": `
    ${show}
    show("default", () => ["b".localeCompare("a"), "ä".localeCompare("z"), "a".localeCompare("á", undefined, { sensitivity: "base" })]);
    show("languages", () => ["ä".localeCompare("z", "de"), "ä".localeCompare("z", "sv"), "ch".localeCompare("d", "cs")]);
    show("sorted", () => ["z", "ä", "a", "Z", "10", "9"].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
    show("chinese", () => [["中", "文", "字"].sort((a, b) => a.localeCompare(b, "zh-u-co-pinyin")), ["中", "文", "字"].sort((a, b) => a.localeCompare(b, "zh-u-co-stroke"))]);
    show("invalid", () => "a".localeCompare("b", "not a locale"));
  `,
  "names-toLocaleDateString.ts": `
    ${show}
    show("default", () => [at.toLocaleDateString(), at.toLocaleTimeString()]);
    for (const locale of ["en-US", "de", "ja", "ar-EG", "hi", "th", "he", "ru", "xx"]) {
      show(locale, () => [at.toLocaleDateString(locale, { timeZone: "UTC", dateStyle: "full" }), at.toLocaleTimeString(locale, { timeZone: "UTC", timeStyle: "full" })]);
    }
    show("zones", () => [
      at.toLocaleTimeString("de", { timeZone: "Europe/Berlin", timeZoneName: "long" }),
      at.toLocaleTimeString("fr", { timeZone: "America/Argentina/Ushuaia", timeZoneName: "shortGeneric" }),
      at.toLocaleTimeString("es", { timeZone: "Europe/Lisbon", timeZoneName: "longGeneric" }),
    ]);
    show("calendars", () => [
      at.toLocaleDateString("he-u-ca-hebrew", { timeZone: "UTC", dateStyle: "long" }),
      at.toLocaleDateString("zh-u-ca-chinese", { timeZone: "UTC", dateStyle: "long" }),
      at.toLocaleDateString("ja-u-ca-japanese", { timeZone: "UTC", dateStyle: "full" }),
    ]);
    show("day period", () => at.toLocaleTimeString("en", { timeZone: "UTC", hour: "numeric", dayPeriod: "long" }));
  `,
  "names-toLocaleString.ts": `
    ${show}
    show("default", () => [at.toLocaleString(), (1234567.891).toLocaleString(), 12345678901234567890n.toLocaleString()]);
    for (const locale of ["en-IN", "de", "ja", "ar-EG", "hi", "ru", "xx"]) {
      show(locale, () => [
        at.toLocaleString(locale, { timeZone: "UTC", dateStyle: "full", timeStyle: "full" }),
        (-1234567.891).toLocaleString(locale),
        (1234567).toLocaleString(locale, { notation: "compact", compactDisplay: "long" }),
        (1234.5).toLocaleString(locale, { style: "currency", currency: "EUR", currencyDisplay: "name" }),
        (3.5).toLocaleString(locale, { style: "unit", unit: "kilometer-per-hour", unitDisplay: "long" }),
      ]);
    }
    show("array", () => [[1234.5, at].toLocaleString("de", { timeZone: "UTC" }), new Float64Array([1234.5]).toLocaleString("fr")]);
  `,
  // Its last locale isn't a constant, so the data of every locale stays.
  "names-Intl.ts": namesIntl('process.env.LOCALE ?? "zh"'),
  "names-Intl-in-eight-locales.ts": namesIntl('"zh"'),
  "names-number-toLocaleString.ts": `
    ${show}
    const amount: number = 1234567.891;
    const large: bigint = 12345678901234567890n;
    show("default", () => [amount.toLocaleString(), large.toLocaleString()]);
    for (const locale of ["en-IN", "de", "ja", "ar-EG", "hi", "ru", "xx"]) {
      show(locale, () => [
        amount.toLocaleString(locale),
        large.toLocaleString(locale),
        amount.toLocaleString(locale, { notation: "compact", compactDisplay: "long" }),
        amount.toLocaleString(locale, { style: "currency", currency: "EUR", currencyDisplay: "name" }),
        amount.toLocaleString(locale, { style: "unit", unit: "kilometer-per-hour", unitDisplay: "long" }),
      ]);
    }
  `,
  "names-date-toLocaleString.ts": `
    ${show}
    show("default", () => at.toLocaleString());
    for (const locale of ["en-IN", "de", "ja", "ar-EG", "hi", "ru", "he-u-ca-hebrew", "xx"]) {
      show(locale, () => [at.toLocaleString(locale, { timeZone: "UTC", dateStyle: "full", timeStyle: "full" }), at.toLocaleString(locale, { timeZone: "Asia/Kolkata", timeZoneName: "longGeneric" })]);
    }
  `,
  "compares-after-setlocale.ts": `
    import { dlopen } from "bun:ffi";
    const { setlocale } = dlopen("libc.so.6", { setlocale: { args: ["i32", "cstring"], returns: "cstring" } }).symbols;
    const LC_CTYPE = 0;
    console.log(String(setlocale(LC_CTYPE, Buffer.from(process.argv[2] + "\\0"))));
    console.log(new Intl.Collator("eu", { collation: "emoji" }).resolvedOptions().locale, "ä".localeCompare("z", "eu"));
  `,
  "uses-IntlSegmenter.ts": `console.log([...new Intl.Segmenter("en", { granularity: "word" }).segment("two words")].length);`,
  "uses-IntlDisplayNames.ts": `console.log(new Intl.DisplayNames("de", { type: "region" }).of("US"));`,
  "uses-IntlOther.ts": `console.log(new Intl.ListFormat("de").format(["a", "b"]));`,
  "uses-IntlCollation.ts": `console.log("b".localeCompare("a"));`,
  "uses-IntlNumberFormat.ts": `console.log((1234.5).toLocaleString(process.env.LOCALE ?? "de"));`,
  "uses-IntlDateTimeFormat.ts": `console.log(new Date(0).toLocaleDateString(process.env.LOCALE ?? "de", { timeZone: "UTC" }));`,
  "uses-IntlUnits.ts": `
    ${show}
    show("unit", () => (3.5).toLocaleString("en", { style: "unit", unit: "liter", unitDisplay: "long" }));
    show("plain", () => (3.5).toLocaleString("de"));
  `,
};

const features = [
  "IntlSegmenter",
  "IntlDisplayNames",
  "IntlOther",
  "IntlCollation",
  "IntlUnits",
  "IntlDateTimeFormat",
  "IntlNumberFormat",
];
const without = (...kept: string[]) => features.filter(feature => !kept.includes(feature));

(canTrim && !unsupported ? describe.concurrent : describe.skip)("--compile --aot --trim and ICU's data", () => {
  const shared = sharedBuilds("compile-trim-runtime-icu-data", files);
  const { folder } = shared;
  const build = (entry: string, forcedOut: string[]) =>
    shared.build(entry, "--aot", "--trim", ...withoutFeatures(forcedOut));

  const environments: Record<string, string | undefined>[] = [
    { TZ: undefined },
    { TZ: "America/Los_Angeles", LANG: "en_US.UTF-8" },
    { TZ: "Europe/Berlin", LANG: "de_DE.UTF-8", LC_ALL: "de_DE.UTF-8" },
    { TZ: "Etc/GMT+5", LANG: "C" },
  ];

  async function runsLikeBun(entry: string, forcedOut: string[]) {
    const trimmed = await build(entry, forcedOut);
    for (const environment of environments) {
      const env = { ...bunEnv, LANG: undefined, LC_ALL: undefined, ...environment };
      const whole = await run([bunExe(), entry], folder, env);
      expect(whole).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await run([trimmed.executable], folder, env)).toEqual(whole);
    }
  }

  test.skipIf(!isLinux && !isWindows)("most of the data is removed with the features that read it", async () => {
    const [kept, forcedOut] = [await build("names-Intl.ts", []), await build("names-Intl.ts", without())];
    expect(sizeOf(kept) - sizeOf(forcedOut)).toBeGreaterThan(7_900_000);
  });

  test.skipIf(!isLinux && !isWindows)(
    "a program that doesn't use Intl has no rules and dictionaries for breaking text",
    async () => {
      const [named, notNamed] = [await build("names-Intl.ts", []), await build("hello.ts", [])];
      expect(sizeOf(named) - sizeOf(notNamed)).toBeGreaterThan(2_500_000);
      expect(await run([notNamed.executable], folder)).toMatchObject({
        stdout: "hello world\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test("dates, URLs, normalization and case do not need it", async () => {
    await runsLikeBun("names-none.ts", without());
  });

  test("localeCompare needs only the data of collation", async () => {
    await runsLikeBun("names-localeCompare.ts", without("IntlCollation"));
  });

  test("toLocaleDateString and toLocaleTimeString need only the data of date formatting", async () => {
    await runsLikeBun("names-toLocaleDateString.ts", without("IntlDateTimeFormat"));
  });

  test("toLocaleString of a Date needs only the data of date formatting", async () => {
    await runsLikeBun("names-date-toLocaleString.ts", without("IntlDateTimeFormat"));
  });

  test("toLocaleString of a Number or a BigInt needs only the data of number formatting and of units", async () => {
    await runsLikeBun("names-number-toLocaleString.ts", without("IntlNumberFormat", "IntlUnits"));
  });

  test("toLocaleString of anything needs the data of both and of units", async () => {
    await runsLikeBun("names-toLocaleString.ts", without("IntlDateTimeFormat", "IntlNumberFormat", "IntlUnits"));
  });

  test("a program that uses every Intl service keeps all of it", async () => {
    await runsLikeBun("names-Intl.ts", []);
  });

  test("a program whose locales are constants keeps the data of those alone", async () => {
    const command = [bunExe(), "check", "--aot", "--no-pretty", "--explain=trim", "names-Intl-in-eight-locales.ts"];
    const { stderr } = await run(command, folder, { ...bunEnv, NO_COLOR: "1" });
    expect(stderr).toContain("aot: trim: locales: de, en, es, fr, ja, ru, sv, zh");
  });

  // glibc sets a locale of any name if LOCPATH has its files. Intl.Collator takes its default locale in place of eu.
  describe.skipIf(!isGlibc || !existsSync("/usr/lib/locale/C.utf8"))(
    "a program with only the data of collation",
    () => {
      async function compare(system: string, env: Record<string, string> = {}) {
        const flags = ["--aot", "--trim-locales=eu", ...withoutFeatures(without("IntlCollation"))];
        const { executable } = await shared.build("compares-after-setlocale.ts", ...flags);
        const LOCPATH = join(folder, "locales", crypto.randomUUID());
        mkdirSync(LOCPATH, { recursive: true });
        symlinkSync("/usr/lib/locale/C.utf8", join(LOCPATH, system));
        return run([executable, system], folder, { ...bunEnv, LOCPATH, ...env });
      }
      const prints = (stdout: string) => ({ stdout, stderr: "", exitCode: 0, signalCode: null });

      test("compares in English where the system's language was removed", async () => {
        expect(await compare("sv_SE")).toEqual(prints("sv_SE\nen-US -1\n"));
      });

      test.skipIf(!hasVersion)("stays with a language that ICU_DATA brings back", async () => {
        const files: DataFiles = JSON.parse(Buffer.from(Bun.gunzipSync(await Bun.file(dataFiles).bytes())).toString());
        const collation = Buffer.from(files["collation-case-level"]["icudt79l/coll/en.res"], "base64");
        await Bun.write(join(folder, "icu-data", "icudt79l", "coll", "sv.res"), collation);
        expect(await compare("sv_SE", { ICU_DATA: join(folder, "icu-data") })).toEqual(prints("sv_SE\nsv-SE -1\n"));
      });

      // ICU lists the collations of its own default locale in place of eu_ES. coll/de_ and coll/es_ stay without their parents.
      test.each(["de@euro", "es@valencia"])("doesn't fall back to LC_ALL=%s", async LC_ALL => {
        expect(await compare("eu_ES", { LC_ALL })).toEqual(prints("eu_ES\neu-ES -1\n"));
      });
    },
  );

  for (const feature of without("IntlUnits")) {
    test(`${feature}: with it forced out, the executable says so`, async () => {
      const failed = await run([(await build(`uses-${feature}.ts`, [feature])).executable], folder);
      expect({ stderr: failed.stderr, saysSo: saysFeatureWasRemoved(failed.stderr, featureNamed(feature)) }).toEqual({
        stderr: failed.stderr,
        saysSo: true,
      });
      expect(failed).toMatchObject({ stdout: "", signalCode: null });
      expect([70, 1]).toContain(failed.exitCode);
    });
  }

  test.skipIf(!isLinux && !isWindows)(
    "units: with them forced out, formatting with a unit throws a TypeError",
    async () => {
      expect(await run([(await build("uses-IntlUnits.ts", ["IntlUnits"])).executable], folder)).toEqual({
        stdout: `unit TypeError: Failed to initialize NumberFormat\nplain "3,5"\n`,
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    },
  );
});

// `is_language_removed` in src/icu counts on this.
test("the data by language", () => {
  const byLocale = model.icuData.filter(each => each.byLocale);
  expect(byLocale.map(each => each.itemClass + (each.exceptWindows ? ", except on Windows" : ""))).toEqual([
    "collation",
    "currency",
    "language-names",
    "region-names",
    "unit",
    "zone, except on Windows",
    "locale, except on Windows",
  ]);
  const featuresOf = (...classes: string[]) =>
    new Set(byLocale.filter(each => classes.includes(each.itemClass)).flatMap(each => each.features));
  expect(featuresOf("zone", "locale").isSubsetOf(featuresOf("currency"))).toBe(true);
});

// A new version of ICU can change these. src/trim/locales.rs and src/trim/features/icu-data.def list them.
describe.skipIf(!canTrim || isMacOS)("the languages that lead to another one", () => {
  const isSupportedBy = (service: { supportedLocalesOf(tag: string): string[] }, tag: string) =>
    service.supportedLocalesOf(tag).length > 0;

  test.each([
    "DateTimeFormat",
    "DisplayNames",
    "DurationFormat",
    "ListFormat",
    "NumberFormat",
    "PluralRules",
    "RelativeTimeFormat",
    "Segmenter",
  ] as const)("Intl.%s supports all languages of the data but three", service => {
    const languages = readTrimTable(bunExe()).icuLanguages.map(({ name }) => name);
    expect(languages.filter(language => !isSupportedBy(Intl[service], language))).toEqual(["ars", "sh", "tl"]);
  });

  test("Intl doesn't support four variants", () => {
    const variants = [
      "aaland",
      "arevela",
      "arevmda",
      "bokmal",
      "guoyu",
      "hakka",
      "lojban",
      "nynorsk",
      "saaho",
      "xiang",
    ];
    const tags = readTrimTable(bunExe())
      .icuLanguages.filter(({ name }) => isSupportedBy(Intl.NumberFormat, name))
      .flatMap(({ name }) => variants.map(variant => `${name}-${variant}`));
    expect(tags.filter(tag => !isSupportedBy(Intl.NumberFormat, tag))).toEqual([
      "hy-arevmda",
      "zh-guoyu",
      "zh-hakka",
      "zh-xiang",
    ]);
  });

  function outOfGroup(languages: string[], replace: (language: string) => string) {
    const groupOf = new Map(readTrimTable(bunExe()).icuLanguages.map(({ name, group }) => [name, group]));
    const pairs = [...new Set([...languages, ...groupOf.keys()])].map(from => [from, replace(from)]);
    return Object.fromEntries(pairs.filter(([from, to]) => groupOf.get(from) !== groupOf.get(to)));
  }

  test("three old codes are not in the group of the new one", () => {
    const letters = [..."abcdefghijklmnopqrstuvwxyz"];
    const twoLetters = letters.flatMap(first => letters.map(second => first + second));
    expect(outOfGroup(twoLetters, old => Intl.getCanonicalLocales(old)[0])).toEqual({ in: "id", iw: "he", mo: "ro" });
  });

  test("maximize() leaves the group only for the target of an alias", () => {
    expect(outOfGroup([], language => new Intl.Locale(language).maximize().language)).toEqual({
      in: "id",
      iw: "he",
      mo: "ro",
      tl: "fil",
    });
  });

  test("Intl.Collator supports a language if its group has collations", () => {
    const { icuLanguages, icuPackages, sets } = readTrimTable(bunExe());
    const collation = model.features.find(({ name }) => name === "IntlCollation")!.index;
    const withCollations = new Set(
      icuPackages
        .flatMap(({ runs }) => runs)
        .filter(run => sets[run.set].includes(collation))
        .map(run => run.localeGroup),
    );
    const exceptions = icuLanguages
      .filter(({ name, group }) => withCollations.has(group) !== isSupportedBy(Intl.Collator, name))
      .map(({ name }) => name);
    expect(exceptions).toEqual(["ars", "sh", "yue"]);
  });
});
