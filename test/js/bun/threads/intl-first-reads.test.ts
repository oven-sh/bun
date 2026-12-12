import { describe, expect, test } from "bun:test";
import { compiled, interpreted, run } from "./schedules";

const env = { TZ: "America/Los_Angeles" };

describe.each([
  ["interpreted", interpreted],
  ["compiled", compiled],
])("the first readers of ICU's data and objects get what one thread gets, %s", (_, prepare) => {
  const command = prepare("intl-first-reads-fixture.js");

  // Not concurrent: the races need their cores.
  test.each([
    "Collator",
    "NumberFormat",
    "DateTimeFormat",
    "RelativeTimeFormat",
    "DurationFormat",
    "PluralRules",
    "ListFormat",
    "DisplayNames",
    "Locale",
    "Segmenter",
    "localeCompare",
    "normalize",
    "Date",
  ])("%s", async group => {
    const { stdout, ...rest } = await run([...command(), "alone", group], { env });
    expect({ lines: stdout.split("\n").length - 1, ...rest }).toEqual({ lines: 240, stderr: "", exitCode: 0 });
    expect(await run([...command(), "together", group], { env })).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});
