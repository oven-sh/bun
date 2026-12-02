// --trim keeps the data of the locales that the program passes as constants. One that is no constant, or that is left to the system, keeps every language.
import { expect } from "bun:test";
import { bunEnv, bunExe, isMacOS, isWindows, tempDir } from "harness";
import "../bundler/compile-trim-features";
import { without } from "./harness/capabilities";
import { describe, test } from "./supported";

// The text of a program starts in line 2.
async function localesOf(text: string) {
  using dir = tempDir("aot-trim-report-locales", { "main.ts": "// @ts-nocheck\n" + text });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "check", "--aot", "--no-pretty", "--explain=trim", "main.ts"],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr] = await Promise.all([proc.stderr.text(), proc.exited]);
  const prefix = "aot: trim: locales: ";
  return stderr
    .split("\n")
    .filter(line => line.startsWith(prefix))
    .map(line => line.slice(prefix.length));
}
const notConstant = "all, because the locale isn't a constant";
const listsValues = "all, because a call lists values that can come from any locale";
const leftOut = "all, because a call passes no locale, so the system's applies";

describe.concurrent("locales", () => {
  test("a program that formats nothing", async () => {
    expect(await localesOf(`console.log(1);`)).toEqual(["none"]);
  });

  // One program. No two parts pass the same locale.
  const constants = [
    ["toLocaleString of a number", `console.log((1234.5).toLocaleString("de"));`, "de"],
    ["toLocaleString of a BigInt", `console.log(10n.toLocaleString("de-AT"));`, "de-AT"],
    ["toLocaleDateString", `console.log(new Date(0).toLocaleDateString("fr"));`, "fr"],
    [
      "toLocaleTimeString with options",
      `console.log(new Date(0).toLocaleTimeString("ja", { hour: "numeric" }));`,
      "ja",
    ],
    ["localeCompare", `console.log("a".localeCompare("b", "sv"));`, "sv"],
    ["toLocaleUpperCase", `console.log("i".toLocaleUpperCase("tr"));`, "tr"],
    ["new Intl.NumberFormat", `console.log(typeof new Intl.NumberFormat("it"));`, "it"],
    ["a call of Intl.DateTimeFormat", `console.log(typeof Intl.DateTimeFormat("es"));`, "es"],
    ["new Intl.Collator", `console.log(typeof new Intl.Collator("fi"));`, "fi"],
    ["new Intl.PluralRules", `console.log(typeof new Intl.PluralRules("pl"));`, "pl"],
    ["new Intl.ListFormat", `console.log(typeof new Intl.ListFormat("nl"));`, "nl"],
    ["new Intl.RelativeTimeFormat", `console.log(typeof new Intl.RelativeTimeFormat("pt-BR"));`, "pt-BR"],
    ["new Intl.DisplayNames", `console.log(typeof new Intl.DisplayNames("ko", { type: "region" }));`, "ko"],
    ["new Intl.Segmenter", `console.log(typeof new Intl.Segmenter("th"));`, "th"],
    ["a list", `console.log(typeof new Intl.NumberFormat(["da", "en-GB"]));`, "da, en-GB"],
    ["a tag in another spelling", `console.log((1).toLocaleString("EN-us"));`, "en-US"],
    [
      "several calls",
      `console.log((1).toLocaleString("cs"), "a".localeCompare("b", "el"), (2).toLocaleString("cs"));`,
      "cs, el",
    ],
    ["either arm of a choice", `console.log((1).toLocaleString(process.argv[2] ? "hu" : "ro"));`, "hu, ro"],
    [
      "a constant of the module, read in a function",
      `const locale = "uk";\nfunction show(value) {\n  return value.toLocaleString(locale);\n}\nconsole.log(show(1));`,
      "uk",
    ],
  ];
  test(`constants: ${constants.map(([what]) => what).join(", ")}`, async () => {
    const [locales, ...more] = await localesOf(constants.map(([, text]) => text).join("\n"));
    expect(more).toEqual([]);
    const listed = locales.split(", ");
    expect(constants.filter(([, , passed]) => !passed.split(", ").every(tag => listed.includes(tag)))).toEqual([]);
    expect(listed.length).toBe(constants.flatMap(([, , passed]) => passed.split(", ")).length);
  });

  test.each([
    [
      "an argument of the program",
      `console.log((1).toLocaleString(process.argv[2]));`,
      `${notConstant} (Number.prototype.toLocaleString) at main.ts:2:40`,
    ],
    [
      "one constant and one that is none",
      `console.log((1).toLocaleString("de"));\nconsole.log((1).toLocaleString(process.argv[2]));`,
      `${notConstant} (Number.prototype.toLocaleString) at main.ts:3:40`,
    ],
    [
      "a variable that is assigned twice",
      `let locale = "de";\nif (process.argv[2]) locale = process.argv[2];\nconsole.log((1).toLocaleString(locale));`,
      `${notConstant} (Number.prototype.toLocaleString) at main.ts:4:17`,
    ],
    [
      "a parameter",
      `function show(value, locale) {\n  return value.toLocaleString(locale);\n}\nconsole.log(show(1, "de"));`,
      `${notConstant} (Number.prototype.toLocaleString) at main.ts:3:16`,
    ],
    [
      "a list that something is pushed into",
      `const locales = ["de"];\nlocales.push(process.argv[2]);\nconsole.log(typeof new Intl.NumberFormat(locales));`,
      `${notConstant} (Intl.NumberFormat) at main.ts:2:17`,
    ],
    [
      "a list with an element that is no constant",
      `console.log(typeof new Intl.NumberFormat(["de", process.argv[2]]));`,
      `${notConstant} (Intl.NumberFormat) at main.ts:2:42`,
    ],
    [
      "an Intl.Locale",
      `console.log((1).toLocaleString(new Intl.Locale("de")));`,
      `${notConstant} (Number.prototype.toLocaleString) at main.ts:2:41`,
    ],
    [
      "a text that is no tag",
      `console.log(Intl.supportedValuesOf("collation").length);`,
      `${listsValues} (Intl.supportedValuesOf) at main.ts:2:36`,
    ],
    [
      "a key that looks like a tag",
      `console.log(Intl.supportedValuesOf("calendar").length);`,
      `${listsValues} (Intl.supportedValuesOf) at main.ts:2:36`,
    ],
    [
      "arguments that are spread",
      `console.log((1).toLocaleString(...process.argv.slice(2)));`,
      `${notConstant} (Number.prototype.toLocaleString) at main.ts:2:17`,
    ],
    [
      "a method that another built-in calls",
      `console.log(["b", "a"].sort(String.prototype.localeCompare));`,
      `${notConstant} (String.prototype.localeCompare) at main.ts:2:29`,
    ],
    [
      "code from a string",
      `console.log(new Function(process.argv[2])());`,
      `${notConstant} (Function) at main.ts:2:17`,
    ],
  ])("all with %s", async (_, text, locales) => {
    expect(await localesOf(text)).toEqual([locales]);
  });

  test.each([
    [
      "toLocaleString without arguments",
      `console.log((1234.5).toLocaleString());`,
      `${leftOut} (Number.prototype.toLocaleString) at main.ts:2:22`,
    ],
    [
      "localeCompare without a locale",
      `console.log("a".localeCompare("b"));`,
      `${leftOut} (String.prototype.localeCompare) at main.ts:2:17`,
    ],
    [
      "undefined",
      `console.log(new Date(0).toLocaleDateString(undefined, { year: "numeric" }));`,
      `${leftOut} (Date.prototype.toLocaleDateString) at main.ts:2:44`,
    ],
    [
      "an empty list",
      `console.log(typeof new Intl.NumberFormat([]));`,
      `${leftOut} (Intl.NumberFormat) at main.ts:2:42`,
    ],
    [
      "new Intl.DateTimeFormat()",
      `console.log(typeof new Intl.DateTimeFormat());`,
      `${leftOut} (Intl.DateTimeFormat) at main.ts:2:20`,
    ],
  ])("all with %s", async (_, text, locales) => {
    expect(await localesOf(text)).toEqual([locales]);
  });

  // The default locale of Intl takes the place of these: the display language of Windows, en-US elsewhere.
  const allFor = (service: string, tag: string) =>
    `all, because ${service} can use the system's locale in place of ${tag}`;
  test.skipIf(!!without("a Bun that trims") || isMacOS).each([
    [
      "that Intl doesn't support",
      `console.log(process.pid.toLocaleString("tl"), process.pid.toLocaleString("de"));`,
      (isWindows ? allFor("Intl", "tl") : "de, tl, and en because Intl can use en-US in place of tl") +
        " (Number.prototype.toLocaleString) at main.ts:2:40",
    ],
    [
      "that Intl doesn't support, beside English",
      `console.log(process.pid.toLocaleString("tl"), process.pid.toLocaleString("en-GB"));`,
      isWindows ? allFor("Intl", "tl") + " (Number.prototype.toLocaleString) at main.ts:2:40" : "en-GB, tl",
    ],
    [
      "without data",
      `console.log(process.pid.toLocaleString("zh-hakka"));`,
      "all, because there's no data for a locale named hak (Number.prototype.toLocaleString) at main.ts:2:40",
    ],
    [
      "without a collator",
      `console.log(String(process.pid).localeCompare("b", "eu"));`,
      isWindows ? allFor("Intl.Collator stays and", "eu") + " (String.prototype.localeCompare) at main.ts:2:52" : "eu",
    ],
    ["without a collator, where nothing is compared", `console.log(process.pid.toLocaleString("eu"));`, "eu"],
    ["with a collator", `console.log(String(process.pid).localeCompare("b", "sv"));`, "sv"],
  ])("a locale %s", async (_, text, locales) => {
    expect(await localesOf(text)).toEqual([locales]);
  });
});
