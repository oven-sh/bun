import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tls } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fixture = join(import.meta.dir, "nodejs-fixture.cjs");
const cases = Array.from(readFileSync(fixture, "utf8").matchAll(/^  async "(.+)"\(\) \{/gm), ([, name]) => name);
const silent = { stdout: "", stderr: "", exitCode: 0 };

async function run(cmd: string[], files: Record<string, string> = {}) {
  using dir = tempDir("threads-nodejs", files);
  await using proc = Bun.spawn({
    cmd,
    env: { ...bunEnv, TLS_OPTIONS: JSON.stringify(tls), DATABASE_URL: ":memory:" },
    cwd: String(dir),
    stdin: Buffer.from("input"),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function testCases(command: () => string[]) {
  test.concurrent.each(cases.filter(name => !/stdout|stderr/.test(name)))("%s", async name => {
    expect(await run([...command(), name])).toEqual(silent);
  });

  test.concurrent("stdout outlives the thread that made it", async () => {
    expect(await run([...command(), "stdout outlives the thread that made it"])).toEqual({
      ...silent,
      stdout: "abcde",
    });
  });

  test.concurrent.each(["stdout", "stderr"] as const)("no write to %s is lost or torn", async name => {
    const result = await run([...command(), `writes to ${name}`]);
    expect(result[name === "stdout" ? "stderr" : "stdout"]).toBe("");
    const lines = result[name].split("\n");
    for (const id of "0123") {
      const long = Buffer.alloc(300_000, id).toString();
      expect(lines.filter(line => line[0] === id).map(line => (line === long ? "long" : line.slice(0, 20)))).toEqual([
        ...Array(4).fill("long"),
        ...Array.from({ length: 200 }, (_, i) => `${id}:${i}`),
        `${id}:end`,
      ]);
    }
    expect(result.exitCode).toBe(0);
  });
}

describe("bun --useJSThreads", () => {
  testCases(() => [bunExe(), "--useJSThreads", fixture]);
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-nodejs", {});
    executable = join(String(dir), isWindows ? "nodejs.exe" : "nodejs");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 240_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable]);
});
