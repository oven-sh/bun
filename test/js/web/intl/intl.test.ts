// ECMA-402 Intl coverage. Doubles as the regression net for the per-item zstd
// repack of ICU's display-name trees (curr/ lang/ region/ unit/ zone/): every
// non-en case in DisplayNames / NumberFormat(unit|currencyDisplay:"name") /
// DateTimeFormat(timeZoneName) reads a zstd-decompressed item, while Collator /
// Segmenter / default DateTimeFormat / default NumberFormat / normalize stay raw.
//
// Snapshots are the ground truth: they capture uncompressed-ICU output. If a
// decompressed item is wrong, the snapshot diff shows exactly which locale/tree.
// When WEBKIT_VERSION bumps ICU/CLDR, regenerate with `-u` against a build that
// links the unmodified libicudata.a.

import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isMacOS, isWindows, libcPathForDlopen, tempDir } from "harness";

// Snapshots are CLDR-version-specific. Only check them where Bun bundles the
// ICU they were generated against; macOS uses Apple's libicucore, so snapshot
// diffs there are expected and not a regression. The structural sweep below
// runs everywhere.
const SNAPSHOT_ICU_VERSION = "79.1";
const snapshotIf = !isMacOS && process.versions.icu === SNAPSHOT_ICU_VERSION ? test : test.skip;

const LOCALES = ["en", "de", "fr", "ja", "ko", "ru", "zh", "zh-Hant", "ar", "th", "es-419", "pt-PT"] as const;

// ---------------------------------------------------------------------------
// DisplayNames — region/ lang/ curr/ script (non-en compressed)
// ---------------------------------------------------------------------------

describe("Intl.DisplayNames", () => {
  for (const type of ["region", "language", "currency", "script"] as const) {
    const code = { region: "US", language: "en", currency: "USD", script: "Hant" }[type];
    snapshotIf(`${type}:'${code}' across locales`, () => {
      const out: Record<string, string | undefined> = {};
      for (const loc of LOCALES) out[loc] = new Intl.DisplayNames(loc, { type }).of(code);
      expect(out).toMatchSnapshot();
    });
  }

  snapshotIf("a few more region codes", () => {
    const out: Record<string, Record<string, string | undefined>> = {};
    for (const code of ["DE", "JP", "BR", "419"]) {
      out[code] = {};
      for (const loc of LOCALES) out[code][loc] = new Intl.DisplayNames(loc, { type: "region" }).of(code);
    }
    expect(out).toMatchSnapshot();
  });
});

// ---------------------------------------------------------------------------
// NumberFormat — default/currency-symbol raw; unit + currencyDisplay:"name" compressed
// ---------------------------------------------------------------------------

describe("Intl.NumberFormat", () => {
  snapshotIf("default grouping", () => {
    const out: Record<string, string> = {};
    for (const loc of LOCALES) out[loc] = new Intl.NumberFormat(loc).format(1234567.89);
    expect(out).toMatchSnapshot();
  });

  snapshotIf("currency symbol", () => {
    const out: Record<string, string> = {};
    for (const loc of LOCALES)
      out[loc] = new Intl.NumberFormat(loc, { style: "currency", currency: "EUR" }).format(1234.56);
    expect(out).toMatchSnapshot();
  });

  snapshotIf("currencyDisplay:'name' (curr/<loc>.res)", () => {
    const out: Record<string, string> = {};
    for (const loc of LOCALES)
      out[loc] = new Intl.NumberFormat(loc, { style: "currency", currency: "USD", currencyDisplay: "name" }).format(2);
    expect(out).toMatchSnapshot();
  });

  snapshotIf("style:'unit' (unit/<loc>.res; ru is the largest item)", () => {
    const out: Record<string, Record<string, string>> = {};
    for (const unit of ["kilometer", "celsius", "kilometer-per-hour"]) {
      out[unit] = {};
      for (const loc of LOCALES)
        out[unit][loc] = new Intl.NumberFormat(loc, { style: "unit", unit, unitDisplay: "long" }).format(5);
    }
    expect(out).toMatchSnapshot();
  });
});

// ---------------------------------------------------------------------------
// DateTimeFormat — default raw; timeZoneName (zone/<loc>.res) compressed
// ---------------------------------------------------------------------------

describe("Intl.DateTimeFormat", () => {
  snapshotIf("default", () => {
    const out: Record<string, string> = {};
    for (const loc of LOCALES) out[loc] = new Intl.DateTimeFormat(loc, { timeZone: "UTC" }).format(0);
    expect(out).toMatchSnapshot();
  });

  snapshotIf("timeZoneName:'long' (zone/<loc>.res)", () => {
    const tzName = (loc: string, tz: string) =>
      new Intl.DateTimeFormat(loc, { timeZone: tz, timeZoneName: "long" })
        .formatToParts(0)
        .find(p => p.type === "timeZoneName")!.value;
    const out: Record<string, Record<string, string>> = {};
    for (const tz of ["America/Los_Angeles", "Asia/Tokyo", "Europe/Berlin"]) {
      out[tz] = {};
      for (const loc of LOCALES) out[tz][loc] = tzName(loc, tz);
    }
    expect(out).toMatchSnapshot();
  });
});

// ---------------------------------------------------------------------------
// Collator — coll/* raw (incl. CJK tailorings)
// ---------------------------------------------------------------------------

describe("Intl.Collator", () => {
  snapshotIf("sort order across locales", () => {
    const out: Record<string, string[]> = {};
    for (const loc of LOCALES) out[loc] = ["z", "a", "ä", "ö", "Z", "A"].sort(new Intl.Collator(loc).compare);
    expect(out).toMatchSnapshot();
  });

  snapshotIf("zh pinyin (coll/zh.res, 713 KB raw)", () => {
    expect(["波", "次", "阿"].sort(new Intl.Collator("zh", { collation: "pinyin" }).compare)).toMatchSnapshot();
  });

  snapshotIf("ko", () => {
    expect(["하", "가", "나"].sort(new Intl.Collator("ko").compare)).toMatchSnapshot();
  });

  snapshotIf("de phonebook vs standard", () => {
    expect({
      standard: ["öf", "of"].sort(new Intl.Collator("de").compare),
      phonebook: ["öf", "of"].sort(new Intl.Collator("de-u-co-phonebk").compare),
    }).toMatchSnapshot();
  });

  test("sensitivity:'base' equates case and diacritics", () => {
    const c = new Intl.Collator("en", { sensitivity: "base" });
    expect([c.compare("a", "A"), c.compare("a", "á"), c.compare("a", "b"), c.compare("b", "a")]).toEqual([0, 0, -1, 1]);
  });

  // The default locale must not be ICU's en_US_POSIX fallback (what an invalid
  // platform language tag degrades to; bionic's default "C.UTF-8" used to
  // produce exactly that): its case-first collation gives "a".localeCompare("B") === 1.
  // Unix WTF maps the C locale to en-US. macOS and Windows report the UI
  // language of the machine, the same one this test process sees.
  // Concurrent: the children here run alongside the "locale variables" children below.
  test.concurrent("default locale is a real locale, not en-US-u-va-posix", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `console.log(JSON.stringify([new Intl.Collator().resolvedOptions().locale, "a".localeCompare("B")]))`,
      ],
      // whatever the environment says, including nothing at all
      env: { ...bunEnv, LANG: undefined, LC_ALL: undefined, LC_CTYPE: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const locale = isMacOS || isWindows ? new Intl.Collator().resolvedOptions().locale : "en-US";
    expect(stdout).toBe(JSON.stringify([locale, -1]) + "\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  // Same path with the C locale spelled "C.UTF-8" (glibc/musl name for it, and
  // what bionic reports by default): WTF must still treat it as C -> "en-US".
  test.concurrent.skipIf(!isLinux)("default locale under C.UTF-8 is not en-US-u-va-posix", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { dlopen } = require("bun:ffi");
         const libc = dlopen(${JSON.stringify(libcPathForDlopen())}, { setlocale: { args: ["i32", "cstring"], returns: "cstring" } });
         const LC_CTYPE = 0; // glibc, musl and bionic; the category platformLanguage() reads
         const set = libc.symbols.setlocale(LC_CTYPE, Buffer.from("C.UTF-8\\0"));
         console.log(JSON.stringify([set, new Intl.Collator().resolvedOptions().locale, "a".localeCompare("B"), (12345.5).toLocaleString()]));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // setlocale returns null on a libc without a C.UTF-8 locale. The locale then
    // stays "C", which must give the same en-US output as the test above.
    const out = (set: string | null) => JSON.stringify([set, "en-US", -1, "12,345.5"]) + "\n";
    expect(stdout).toBeOneOf([out("C.UTF-8"), out(null)]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

// ICU reads its own default locale from LC_ALL, then LC_MESSAGES, then LANG the
// first time a calendar or collator is opened. A value it cannot parse used to
// leave that default unset, and the first Date#toString / localeCompare / Intl
// constructor then crashed inside ICU. Bun's own default locale does not come
// from these variables, so every value, parseable or not, must give the en-US
// output. On Windows neither holds: ICU reads the system locale and JSC reports
// the UI language of the machine.
describe.skipIf(isWindows).concurrent("locale variables in the environment", () => {
  const script = `console.log(JSON.stringify([
    new Date(0).toString(),
    "a".localeCompare("b"),
    (1234.5).toLocaleString(),
    new Intl.DateTimeFormat().resolvedOptions().locale,
  ]))`;

  test.each([
    // eleven bytes is the longest language subtag ICU accepts
    { LANG: "abcdefghijkl" },
    { LANG: "/usr/lib/locale/en_US" },
    // ICU turns the modifier into a variant before it parses the value, and a
    // variant of 180 or more bytes is rejected. The value itself canonicalizes.
    { LANG: "en_US@k=" + Buffer.alloc(200, "a").toString() },
    { LC_MESSAGES: "abcdefghijkl" },
    { LC_ALL: "abcdefghijkl", LANG: "en_US.UTF-8" },
    // a parseable or empty variable in front of an unparseable one wins
    { LC_ALL: "C", LANG: "abcdefghijkl" },
    { LC_ALL: "", LANG: "abcdefghijkl" },
    { LC_ALL: "de_DE.UTF-8" },
  ])("%o", async vars => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, LANG: undefined, LC_ALL: undefined, LC_MESSAGES: undefined, ...vars },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe(
      JSON.stringify(["Thu Jan 01 1970 00:00:00 GMT+0000 (Coordinated Universal Time)", -1, "1,234.5", "en-US"]) + "\n",
    );
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Segmenter — brkitr/* raw (incl. cjdict)
// ---------------------------------------------------------------------------

describe("Intl.Segmenter", () => {
  const seg = (loc: string, g: Intl.SegmenterOptions["granularity"], s: string) =>
    [...new Intl.Segmenter(loc, { granularity: g }).segment(s)].map(x => x.segment);

  snapshotIf("grapheme — emoji ZWJ sequence", () => {
    expect(seg("en", "grapheme", "👨‍👩‍👧‍👦a🇯🇵")).toMatchSnapshot();
  });

  snapshotIf("word — en/zh/ja/th", () => {
    expect({
      en: seg("en", "word", "hello world"),
      zh: seg("zh", "word", "中文分词测试"),
      ja: seg("ja", "word", "今日はいい天気"),
      th: seg("th", "word", "สวัสดีครับ"),
    }).toMatchSnapshot();
  });
});

// ---------------------------------------------------------------------------
// PluralRules / ListFormat / RelativeTimeFormat — supplemental, raw
// ---------------------------------------------------------------------------

describe("Intl.PluralRules", () => {
  snapshotIf("select across locales", () => {
    const out: Record<string, Record<number, string>> = {};
    for (const loc of ["en", "ru", "ar", "pl"]) {
      out[loc] = {};
      for (const n of [0, 1, 2, 3, 5, 11, 21]) out[loc][n] = new Intl.PluralRules(loc).select(n);
    }
    expect(out).toMatchSnapshot();
  });
});

describe("Intl.ListFormat", () => {
  snapshotIf("conjunction across locales", () => {
    const out: Record<string, string> = {};
    for (const loc of LOCALES) out[loc] = new Intl.ListFormat(loc, { type: "conjunction" }).format(["a", "b", "c"]);
    expect(out).toMatchSnapshot();
  });
});

describe("Intl.RelativeTimeFormat", () => {
  snapshotIf("format across locales", () => {
    const out: Record<string, string[]> = {};
    for (const loc of LOCALES) {
      const f = new Intl.RelativeTimeFormat(loc);
      out[loc] = [f.format(-1, "day"), f.format(2, "day"), f.format(-3, "month")];
    }
    expect(out).toMatchSnapshot();
  });
});

// ---------------------------------------------------------------------------
// String / URL paths through ICU — raw
// ---------------------------------------------------------------------------

describe("String.prototype.normalize", () => {
  test("NFC/NFD round-trip", () => {
    const nfd = "café";
    expect(nfd.normalize("NFC")).toBe("café");
    expect("café".normalize("NFD")).toBe(nfd);
    expect(nfd.normalize("NFC").normalize("NFD")).toBe(nfd);
  });
});

describe("String.prototype.toLocale*Case", () => {
  test("tr dotted/dotless i", () => {
    expect("I".toLocaleLowerCase("tr")).toBe("ı");
    expect("i".toLocaleUpperCase("tr")).toBe("İ");
  });
});

describe("URL IDNA", () => {
  test("non-ASCII hostname → punycode", () => {
    expect(new URL("https://例え.jp").hostname).toBe("xn--r8jz45g.jp");
    expect(new URL("https://bücher.de").hostname).toBe("xn--bcher-kva.de");
  });
});

describe("Intl.getCanonicalLocales", () => {
  test("deprecated BCP-47 tags map to modern equivalents", () => {
    // ICU ships .res bundles under the deprecated tag names; canonicalization
    // is what makes them reachable.
    expect({
      in: Intl.getCanonicalLocales("in")[0],
      iw: Intl.getCanonicalLocales("iw")[0],
      mo: Intl.getCanonicalLocales("mo")[0],
      ji: Intl.getCanonicalLocales("ji")[0],
    }).toEqual({ in: "id", iw: "he", mo: "ro", ji: "yi" });
    expect(Intl.getCanonicalLocales(["sh", "tl", "no"])).toEqual(["sr-Latn", "fil", "no"]);
  });

  // CLDR's alias tables (UTS #35 Annex C). Every row has been the same from ICU 70 to 79, and in the ICU of macOS.
  describe("replaces aliases", () => {
    const canonical: Record<string, string> = {
      // A language.
      "fre": "fr",
      "tl-PH": "fil-PH",
      "cmn-TW": "zh-TW",
      "cmn-Hant-TW": "zh-Hant-TW",
      // A language whose replacement has a script or a region. The tag's own script or region stays.
      "sh": "sr-Latn",
      "sh-Cyrl": "sr-Cyrl",
      "sh-BA": "sr-Latn-BA",
      "cnr": "sr-ME",
      "cnr-BA": "sr-BA",
      "prs": "fa-AF",
      // A language with a region, and a language with a variant.
      "sgn-BR": "bzs",
      "sgn-DE": "gsg",
      "no-bokmal": "nb",
      "cel-gaulish": "xtg",
      "hy-arevela": "hy",
      "hy-arevmda": "hyw",
      "und-aaland": "und-AX",
      "sv-aaland": "sv-AX",
      // A region.
      "en-UK": "en-GB",
      "de-DD": "de-DE",
      "en-BU": "en-MM",
      "en-840": "en-US",
      // A region that several regions replace: the one the language is most likely in, or the first.
      "en-SU": "en-RU",
      "ru-SU": "ru-RU",
      "hy-SU": "hy-AM",
      "und-Armn-SU": "und-Armn-AM",
      "sr-YU": "sr-RS",
      "nl-AN": "nl-CW",
      // A script, and a variant.
      "und-Qaai": "und-Zinh",
      "en-Qaai": "en-Zinh",
      "ja-Latn-hepburn-heploc": "ja-Latn-alalc97",
      "en-polytoni-fonipa": "en-fonipa-polyton",
      // A subdivision in "rg" or "sd", and the language of a "t" extension.
      "en-u-rg-no23-sd-cn11": "en-u-rg-no50-sd-cnbj",
      "en-u-sd-fra": "en-u-sd-frges",
      "und-t-sh-latn": "und-t-sr-latn",
      "en-t-iw": "en-t-he",
      // Several at once.
      "sh-YU-polytoni-u-sd-cn11": "sr-Latn-RS-polyton-u-sd-cnbj",
      "fre-UK-u-ca-gregory-nu-latn": "fr-GB-u-ca-gregory-nu-latn",
      "sh-x-sh": "sr-Latn-x-sh",
      // Nothing to replace.
      "en": "en",
      "de-DE": "de-DE",
      "no": "no",
      "zh-Hant-TW": "zh-Hant-TW",
      "sr-Latn-RS": "sr-Latn-RS",
      "ja-Latn-hepburn": "ja-Latn-hepburn",
      "de-u-co-phonebk": "de-u-co-phonebk",
      "und": "und",
      "und-x-private": "und-x-private",
    };

    test("in Intl.getCanonicalLocales and Intl.Locale", () => {
      const tags = Object.keys(canonical);
      const forms = Object.values(canonical);
      expect(tags.map(tag => Intl.getCanonicalLocales(tag)[0])).toEqual(forms);
      expect(tags.map(tag => new Intl.Locale(tag).toString())).toEqual(forms);
      // A canonical form is its own canonical form, also through a Locale object.
      expect(forms.map(tag => Intl.getCanonicalLocales(tag)[0])).toEqual(forms);
      expect(tags.map(tag => new Intl.Locale(new Intl.Locale(tag)).toString())).toEqual(forms);
      // The second call of a tag and the 65th tag take other paths than the first one.
      expect(tags.map(tag => Intl.getCanonicalLocales(tag)[0])).toEqual(forms);
      const many = Array.from({ length: 70 }, (_, i) => `sh-x-${String(i).padStart(3, "0")}`);
      expect(many.map(tag => Intl.getCanonicalLocales(tag)[0])).toEqual(many.map(tag => tag.replace("sh", "sr-Latn")));
      expect(Intl.getCanonicalLocales("sh")).toEqual(["sr-Latn"]);
    });

    // uloc_toUnicodeLocaleType() knows "names" since CLDR 42.
    snapshotIf("in the fields of a t extension", () => {
      expect(Intl.getCanonicalLocales(["und-t-iw-m0-names", "en-t-hi-h0-hybrid-d0-fwidth"])).toEqual([
        "und-t-he-m0-prprname",
        "en-t-hi-d0-fwidth-h0-hybrid",
      ]);
    });

    test("tags that differ only in an alias are one locale", () => {
      expect(Intl.getCanonicalLocales(["fr", "fre", "FRE", "fra"])).toEqual(["fr"]);
      expect(Intl.getCanonicalLocales(["sh", "sr-Latn", "en-UK", "en-GB"])).toEqual(["sr-Latn", "en-GB"]);
    });

    test("in the options of Intl.Locale", () => {
      // The tag is canonicalized, the options are applied, and the result is canonicalized again.
      expect([
        new Intl.Locale("en", { region: "uk" }).toString(),
        new Intl.Locale("fre", { region: "uk" }).toString(),
        new Intl.Locale("und", { language: "sh" }).toString(),
        new Intl.Locale("sh", { language: "en" }).toString(),
        new Intl.Locale("sh", { region: "BA" }).toString(),
        new Intl.Locale("und", { script: "Qaai" }).toString(),
        new Intl.Locale("und-Armn-SU", { language: "ru" }).toString(),
        new Intl.Locale("fre", { calendar: "gregory" }).toString(),
      ]).toEqual(["en-GB", "fr-GB", "sr-Latn", "en-Latn", "sr-Latn-BA", "und-Zinh", "ru-Armn-AM", "fr-u-ca-gregory"]);
    });

    test("in what Intl.Locale derives from the tag", () => {
      const { language, script, region, baseName } = new Intl.Locale("sh-YU");
      expect({ language, script, region, baseName }).toEqual({
        language: "sr",
        script: "Latn",
        region: "RS",
        baseName: "sr-Latn-RS",
      });
      expect(new Intl.Locale("iw").language).toBe("he");
      expect(new Intl.Locale("en-uk").region).toBe("GB");
      expect(new Intl.Locale("en-uk").maximize().toString()).toBe("en-Latn-GB");
      expect(new Intl.Locale("sh").maximize().toString()).toBe("sr-Latn-RS");
      expect(new Intl.Locale("iw-Hebr-IL").minimize().toString()).toBe("he");
    });

    test("in what a formatter resolves", () => {
      expect({
        NumberFormat: new Intl.NumberFormat("cmn-TW").resolvedOptions().locale,
        DateTimeFormat: new Intl.DateTimeFormat("sh").resolvedOptions().locale,
        Collator: new Intl.Collator("iw").resolvedOptions().locale,
        PluralRules: new Intl.PluralRules("tl").resolvedOptions().locale,
        RelativeTimeFormat: new Intl.RelativeTimeFormat("mo").resolvedOptions().locale,
        ListFormat: new Intl.ListFormat("fre-CA").resolvedOptions().locale,
        DisplayNames: new Intl.DisplayNames("fre", { type: "region" }).resolvedOptions().locale,
        Segmenter: new Intl.Segmenter("fre").resolvedOptions().locale,
        supportedLocalesOf: Intl.NumberFormat.supportedLocalesOf(["fre", "sh", "en-UK"]),
      }).toEqual({
        NumberFormat: "zh-TW",
        DateTimeFormat: "sr-Latn",
        Collator: "he",
        PluralRules: "fil",
        RelativeTimeFormat: "ro",
        ListFormat: "fr-CA",
        DisplayNames: "fr",
        Segmenter: "fr",
        supportedLocalesOf: ["fr", "sr-Latn", "en-GB"],
      });
      const date = new Date(Date.UTC(2026, 11, 25));
      const options = { timeZone: "UTC" } as const;
      expect(date.toLocaleDateString("en-UK", options)).toBe(date.toLocaleDateString("en-GB", options));
      expect(date.toLocaleDateString("en-UK", options)).not.toBe(date.toLocaleDateString("en-US", options));
      expect((1234.5).toLocaleString("fre")).toBe((1234.5).toLocaleString("fr"));
      expect(new Intl.DisplayNames("en", { type: "language" }).of("en-840")).toBe("American English");
    });

    // A tag of two-letter codes that CLDR never deprecated is answered without the tables. A keyword sends the
    // same tag to the tables, and both must agree.
    test("a tag that needs no table has no alias in the tables", () => {
      const suffix = "-u-nu-latn";
      const letters = "abcdefghijklmnopqrstuvwxyz";
      const tags: string[] = [];
      for (const first of letters) {
        for (const second of letters) {
          tags.push(first + second, "en-" + (first + second).toUpperCase(), "und-" + (first + second).toUpperCase());
        }
      }
      for (const script of ["Arab", "Cyrl", "Deva", "Hans", "Hant", "Latn", "Qaai", "Zinh", "Grek"]) {
        tags.push(`en-${script}`, `en-${script}-US`, `en-${script}-SU`, `sh-${script}`, `sh-${script}-YU`);
      }
      const different = tags.filter(
        tag => Intl.getCanonicalLocales(tag)[0] + suffix !== Intl.getCanonicalLocales(tag + suffix)[0],
      );
      expect(different).toEqual([]);
    });

    // ICU_DATA is read by the ICU that Bun brings, not by the one of macOS. The directories are those of
    // intl-golden/data-files.txt.
    describe.skipIf(isMacOS || process.versions.icu !== SNAPSHOT_ICU_VERSION)(
      "with the alias tables of ICU_DATA",
      () => {
        const tags = ["de", "de-DE", "sh", "en-UK", "iw", "cmn-TW", "eo-AD", "eo-QO", "eo-XB"];
        const dataFiles: Record<string, Record<string, string>> = JSON.parse(
          Buffer.from(
            Bun.gunzipSync(readFileSync(new URL("./intl-golden/data-files.json.gz", import.meta.url))),
          ).toString(),
        );
        const filesOf = (directory: string) =>
          Object.fromEntries(
            Object.entries(dataFiles[directory]).map(([path, bytes]) => [path, Buffer.from(bytes, "base64")]),
          );

        test.concurrent.each([
          // The tables that are linked.
          ["none", () => undefined, ["de", "de-DE", "sr-Latn", "en-GB", "he", "zh-TW", "eo-AD", "eo-QO", "eo-XB"]],
          // A resource bundle without an "alias" table in the place of metadata.res: nothing is replaced.
          [
            "no tables",
            () => ({
              "icudt79l/metadata.res": readFileSync(
                new URL("./intl-golden/zone-files/zoneinfo64.res", import.meta.url),
              ),
            }),
            ["de", "de-DE", "sh", "en-UK", "he", "cmn-TW", "eo-AD", "eo-QO", "eo-XB"],
          ],
          // No "variant" table: nothing is replaced.
          [
            "unit-aliases",
            () => filesOf("unit-aliases"),
            ["de", "de-DE", "sh", "en-UK", "he", "cmn-TW", "eo-AD", "eo-QO", "eo-XB"],
          ],
          // Other tables, in which AD, QO and XB have replacements. The region of "eo-AD" stays: a tag of two-letter
          // codes that CLDR never deprecated reads no table.
          [
            "regions",
            () => filesOf("regions"),
            ["de", "de-DE", "sh", "en-UK", "he", "cmn-TW", "eo-AD", "eo-US", "eo-nowhere"],
          ],
        ] as const)("%s", async (_, files, expected) => {
          using dir = tempDir("intl-aliases", files() ?? {});
          await using proc = Bun.spawn({
            cmd: [
              bunExe(),
              "-e",
              `console.log(JSON.stringify(${JSON.stringify(tags)}.map(tag => new Intl.Locale(tag).toString())))`,
            ],
            env: { ...bunEnv, ICU_DATA: files() ? String(dir) : undefined },
            stderr: "pipe",
          });
          const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
          expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
            stdout: JSON.stringify(expected),
            stderr: "",
            exitCode: 0,
          });
        });
      },
    );
  });

  test("tags of a language, a script and a region", () => {
    const canonical = {
      "EN-us": "en-US",
      "eng": "en",
      "deu-DD": "de-DE",
      "iw-hebr-il": "he-Hebr-IL",
      "fil-PH": "fil-PH",
      "es-419": "es-419",
      "sr-latn-ba": "sr-Latn-BA",
      "und-Latn": "und-Latn",
      "en-US-posix": "en-US-u-va-posix",
      "ca-ES-valencia": "ca-ES-valencia",
    };
    expect(Object.keys(canonical).map(tag => Intl.getCanonicalLocales(tag)[0])).toEqual(Object.values(canonical));
    const available = ["en-US", "fil-PH", "es-419", "sr-Latn-BA", "zh-Hant-HK", "ca-ES-valencia"];
    expect(Intl.ListFormat.supportedLocalesOf([...available, "zz-ZZ"])).toEqual(available);
  });
});

// ---------------------------------------------------------------------------
// Exhaustive sweep — load EVERY compressed item.
//
// icu-locales.txt is the full set of locales present in ICU's display-name
// trees (extracted from the package at build time). Iterating each × the five
// tree-touching APIs forces every region/ lang/ curr/ unit/ zone/ item through
// the decompress hook. A corrupt item surfaces as a throw or empty string;
// "everything fell back to root" surfaces as low distinct-value count.
//
// Regenerate the fixture when WEBKIT_VERSION bumps ICU:
//   icupkg -l icudt<NN>l.dat | grep -E '^(curr|lang|region|unit|zone)/' \
//     | sed -E 's|.*/||; s|\.res$||; s|_|-|g' | sort -u > icu-locales.txt
// ---------------------------------------------------------------------------

import { readFileSync } from "node:fs";

describe("exhaustive locale sweep (every compressed item)", () => {
  const all = readFileSync(new URL("./icu-locales.txt", import.meta.url), "utf8")
    .split("\n")
    .map(s => s.trim())
    .filter(Boolean)
    // ICU's tree includes legacy/alias tags (e.g. no_NO_NY) that aren't valid
    // BCP-47; getCanonicalLocales throws on those, so drop them up front.
    .filter(tag => {
      try {
        Intl.getCanonicalLocales(tag);
        return true;
      } catch {
        return false;
      }
    });

  const locales = Intl.DisplayNames.supportedLocalesOf(all);

  type Tree = "region" | "lang" | "curr" | "unit" | "zone";
  const probe: Record<Tree, (loc: string) => string | undefined> = {
    region: loc => new Intl.DisplayNames(loc, { type: "region" }).of("US"),
    lang: loc => new Intl.DisplayNames(loc, { type: "language" }).of("en"),
    curr: loc => new Intl.DisplayNames(loc, { type: "currency" }).of("USD"),
    unit: loc => new Intl.NumberFormat(loc, { style: "unit", unit: "meter", unitDisplay: "long" }).format(1),
    zone: loc =>
      new Intl.DateTimeFormat(loc, { timeZone: "America/Los_Angeles", timeZoneName: "long" })
        .formatToParts(0)
        .find(p => p.type === "timeZoneName")?.value,
  };

  for (const tree of Object.keys(probe) as Tree[]) {
    test(`${tree}/ — ${locales.length} locales, non-empty + locale-varying`, () => {
      const seen = new Set<string>();
      // One assertion per tree: two expect() calls per locale cost 0.6 s across
      // the five trees on a debug build, and a failure should name every broken
      // locale at once.
      const empty: string[] = [];
      for (const loc of locales) {
        const v = probe[tree](loc);
        if (typeof v !== "string" || v.length === 0) empty.push(loc);
        else seen.add(v);
      }
      expect(empty).toEqual([]);
      // Regional variants (en-GB, ar-AE, …) legitimately share strings with
      // their base locale, so the bar is "many distinct", not "all distinct".
      expect(seen.size).toBeGreaterThan(50);
    });
  }

  test("repeat calls return identical results (cache consistency)", () => {
    for (const loc of ["ko", "ru", "zh-Hant", "yo", "ar-EG"]) {
      const a = new Intl.DisplayNames(loc, { type: "region" }).of("US");
      const b = new Intl.DisplayNames(loc, { type: "region" }).of("US");
      expect(a).toBe(b);
    }
  });
});
