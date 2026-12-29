// What the runtime asks ICU itself. Bun links either the system's ICU or its own, which has fewer functions and less data.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

const LOCALES =
  "en en-US en-GB en-IN de de-CH fr fr-CA es pl ru uk sv da cs tr az lt el ar he fa hi th ja ko zh zh-TW vi pt-BR cy bo am";
const ZONES =
  "UTC Asia/Tokyo America/New_York Europe/Dublin Australia/Lord_Howe Asia/Calcutta asia/tokyo GMT GMT0 GMT+3 Etc/GMT Etc/Greenwich Etc/GMT-5 EST5EDT JST-9 Nowhere/Land :europe/berlin right/asia/tokyo asia/calcutta japan gmt est5edt cet-1cest SystemV/PST8";
const PROGRAMS = {
  collators: `const words = ["a", "B", "\\xe4", "z", "ch", "h", "cote", "c\\xf4te", "cot\\xe9", "a-b", "ab", "a10", "a9", "\\u0131", "I", "\\u044f", "\\u03b1", "\\u05d0", "\\u3042", "\\u4e00", "\\u1200", "_"];
for (const locale of locales)
  console.log(locale, words.toSorted(new Intl.Collator(locale).compare).join(), words.toSorted((a, b) => a.localeCompare(b, locale, { numeric: true, sensitivity: "base" })).join());
console.log(words.toSorted((a, b) => a.localeCompare(b)).join());`,
  plurals: `for (const locale of locales)
  console.log(locale, numbers.map(x => new Intl.PluralRules(locale).select(x) + new Intl.PluralRules(locale, { type: "ordinal" }).select(x)).join());`,
  numbers: `for (const locale of locales)
  for (const x of numbers)
    console.log(locale, x.toLocaleString(locale), x.toLocaleString(locale, { style: "percent" }), x.toLocaleString(locale, { style: "currency", currency: "EUR" }), new Intl.NumberFormat(locale, { notation: "compact" }).format(x), new Intl.NumberFormat(locale, { style: "percent", notation: "compact" }).format(x), x.toLocaleString());`,
  "relative times": `for (const locale of locales)
  console.log(locale, numbers.filter(isFinite).map(x => new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(x, "day") + new Intl.RelativeTimeFormat(locale, { style: "narrow" }).format(x, "hour")).join());`,
  cases: `const text = "iI\\u0130\\u0131\\xcc i\\u0307 \\u03ac\\u03a3 \\xdf";
for (const locale of [...locales, "tr-TR", "ltg"]) console.log(locale, text.toLocaleUpperCase(locale), text.toLocaleLowerCase(locale));
let found = "";
// U+1C89 is from Unicode 16. On such letters ICU differs from one of the two tables of the engine, whatever its version.
for (let code = 65; code < 0x2200 + locales.length; code += code === 0x1c88 ? 2 : 1)
  for (const other of [code + 1, code + 8, code + 9, code + 32, 0x69, 0x73, 0x6b, 0x3c3]) {
    const pair = String.fromCharCode(code, other);
    if (/^(.)\\1$/i.test(pair)) found += pair;
    if (/^(.)\\1$/iu.test(pair)) found += pair + "u";
  }
console.log(found, text.normalize("NFKD"), [...new Intl.Segmenter().segment(text + locales[0])].length);`,
  dates: `for (const time of [0, 1.7e12, 1.72e12, -3e12, 5e12]) {
  const date = new Date(time + locales.length);
  console.log(String(date), date.getTimezoneOffset(), new Date(date.getFullYear(), 2, 10, 2, 30).getTime(), date.toLocaleString());
  for (const timeZone of ["PST8PDT", "est5edt", "US/Central", "Etc/GMT"])
    console.log(date.toLocaleTimeString("en-US", { timeZone }), date.toLocaleTimeString("en-US", { timeZone, timeZoneName: "short" }));
  for (const locale of locales)
    console.log(date.toLocaleDateString(locale, { month: "long", day: "numeric", weekday: "short" }), date.toLocaleTimeString(locale, { timeZoneName: "short" }));
}
console.log(Intl.DateTimeFormat().resolvedOptions().timeZone, Intl.DateTimeFormat().resolvedOptions().locale);`,
};

describe.concurrent.skipIf(!hasTier || isASAN).each([[[]], [["--without", "inference"]]])(
  "as in Bun, with %j",
  flags => {
    test.each(Object.entries(PROGRAMS))("%s", async (name, source) => {
      const start = `const locales = process.argv[2].split(" "), numbers = [0, -0, 1, -1, 2, 3, 1.5, 1.0004, 0.9996, 0.0005, 11, 22, 1000, 12345.678, 1e6, 1e21, NaN, Infinity];\n`;
      using cwd = tempDir("bun-static-locales", { "main.mjs": start + source });
      async function run(env: {}, ...cmd: string[]) {
        await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "ignore", env: { ...bunEnv, ...env } });
        return { env, lines: (await proc.stdout.text()).split("\n"), exitCode: await proc.exited };
      }
      expect(
        await run({}, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...flags),
      ).toMatchObject({ exitCode: 0 });
      const zones = name === "dates" ? [...ZONES.split(" "), undefined].map(TZ => ({ TZ })) : [];
      for (const env of [{}, { LC_ALL: "sv_SE.UTF-8" }, { LC_ALL: "C" }, ...zones])
        expect(await run(env, "./main", LOCALES)).toEqual({
          ...(await run(env, bunExe(), "main.mjs", LOCALES)),
          exitCode: 0,
        });
    });
  },
);
