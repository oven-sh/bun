import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./supported";

// encodeURI, encodeURIComponent, decodeURI and decodeURIComponent answer a text that they do not change in compiled code, without a
// call of the host. The answer was the argument itself. A part of a longer text holds that text, so a program that kept the answer
// of each call kept every text that an argument was cut out of.
const program = `const { heapStats } = require("bun:jsc");
const size = 8 << 20;
const cut = () => Buffer.alloc(size, "a").toString("latin1").slice(10, 40);
const roads = {
  encodeURIComponent: () => encodeURIComponent(cut()),
  encodeURI: () => encodeURI(cut()),
  decodeURIComponent: () => decodeURIComponent(cut()),
  decodeURI: () => decodeURI(cut()),
};
const held = () => {
  Bun.gc(true);
  Bun.gc(true);
  return heapStats().extraMemorySize;
};
const kept = [];
for (const [name, take] of Object.entries(roads)) {
  const before = held();
  for (let i = 0; i < 12; i++) kept.push(take());
  const texts = Math.round((held() - before) / size);
  // A program whose answers are the parts keeps all twelve texts. The limit is half of that.
  console.log(name, kept.length, kept.at(-1).length, texts < 6 ? "keeps no text" : "keeps " + texts + " texts");
}
`;

test("the kept answers of URI functions for parts of twelve texts of 8 MB hold none of the texts", async () => {
  using dir = tempDir("aot-uri-function-of-a-part", { "main.cjs": program });
  const folder = String(dir);
  const executable = join(folder, "main" + (isWindows ? ".exe" : ""));
  await using built = Bun.spawn({
    cmd: [bunExe(), "build", "--compile", "--aot", "./main.cjs", "--outfile", executable],
    cwd: folder,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [buildErrors, buildExitCode] = await Promise.all([built.stderr.text(), built.exited]);
  expect({ errors: buildErrors.split("\n").filter(line => line.startsWith("error")), exitCode: buildExitCode }).toEqual(
    {
      errors: [],
      exitCode: 0,
    },
  );

  await using ran = Bun.spawn({ cmd: [executable], cwd: folder, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, exitCode] = await Promise.all([ran.stdout.text(), ran.exited]);
  expect(stdout.trim().split("\n")).toEqual([
    "encodeURIComponent 12 30 keeps no text",
    "encodeURI 24 30 keeps no text",
    "decodeURIComponent 36 30 keeps no text",
    "decodeURI 48 30 keeps no text",
  ]);
  expect(exitCode).toBe(0);
});
