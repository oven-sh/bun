import { expect } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// The garbage collector runs as often as the memory that it knows of asks for, and what a pattern is compiled to takes some kilobytes.
// The numbers in the patterns come from the command line: the build prepares the patterns that it can foresee.
const files = {
  "main.mjs": `
    import { heapStats } from "bun:jsc";
    const kinds = {
      "new RegExp": i => {
        const pattern = new RegExp("^(?<word>\\\\p{L}+)-" + i + "$", "u");
        return pattern.exec("abc-" + i) && pattern;
      },
      "a literal in new Function": i => {
        const pattern = new Function("return /^(\\\\p{L}+)-" + i + "$/u")();
        return pattern.exec("abc-" + i) && pattern;
      },
      "URLPattern": i => {
        const pattern = new URLPattern({ pathname: "/a" + i + "/:id" });
        return pattern.exec("https://h/a" + i + "/7") && pattern;
      },
    };
    function extraMemory() {
      Bun.gc(true);
      return heapStats().extraMemorySize;
    }
    const make = kinds[process.argv[2]];
    const first = Number(process.argv[3]);
    const before = extraMemory();
    const held = [];
    for (let i = first; i < first + 500; i++) held.push(make(i));
    const bytesOfEach = (extraMemory() - before) / held.length;
    console.log(held.every(Boolean) ? Math.round(bytesOfEach) : "no match");
  `,
};

test("the garbage collector counts what regular expressions made at run time are compiled to", async () => {
  using dir = tempDir("aot-regexps-are-extra-memory", files);
  const executable = join(String(dir), "main" + (isWindows ? ".exe" : ""));
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", executable], String(dir));
  expect({
    stderr: built.stderr.split("\n").filter(line => line.startsWith("error")),
    exitCode: built.exitCode,
  }).toEqual({ stderr: [], exitCode: 0 });
  // The ranges of \p{L} take more than five thousand bytes. A URLPattern has none of them.
  const least = { "new RegExp": 5000, "a literal in new Function": 5000, "URLPattern": 1000 };
  for (const [kind, bytes] of Object.entries(least)) {
    const ran = await run([executable, kind, "1000"], String(dir));
    expect({ kind, stderr: ran.stderr, exitCode: ran.exitCode }).toEqual({ kind, stderr: "", exitCode: 0 });
    expect(Number(ran.stdout), kind).toBeGreaterThan(bytes);
  }
}, 240_000);
