// Each row of the fixtures gives a built-in a promise that another thread settles.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

// The rows of each group run in one process.
const tables = {
  native: {
    compiled: [
      "^(text|json|bytes)\\(",
      "^(Response|readableStreamTo)",
      "^(for await|tee|pipe|readMany)",
      "^(stream|reader|iterator|textStream)",
    ],
    fromSourceOnly: ["^(Bun\\.(build|plugin|ModuleGraph)|vm\\.|import|WebAssembly)"],
  },
  node: {
    compiled: ["^(Readable|Writable|Duplex|readable)", "^(createZip|Zip|zip)", "^quic", "^sql"],
    fromSourceOnly: ["^(iter|zlib/iter|FileHandle\\.(pull|writer))", "^node:test", "^(bun |repl)"],
  },
};

async function run(...cmd: string[]) {
  using dir = tempDir("threads-settled-elsewhere", {});
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, NODE_NO_WARNINGS: "1" }, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const lines = stdout.trim().split("\n");
  return { last: lines.at(-1), hasRows: lines.length > 1, stderr, exitCode };
}
const passed = { last: "done", hasRows: true, stderr: "", exitCode: 0 };

describe.each(Object.entries(tables))("%s", (table, { compiled, fromSourceOnly }) => {
  const fixture = join(import.meta.dir, `settled-elsewhere-${table}-fixture.cjs`);
  const others = `^(?!${[...compiled, ...fromSourceOnly].join("|")})`;

  test.concurrent.each([...compiled, ...fromSourceOnly, others])("from source: %s", async rows => {
    expect(await run(bunExe(), "--useJSThreads", "--experimental-stream-iter", fixture, rows)).toEqual(passed);
  });

  describe("compiled", () => {
    let dir: ReturnType<typeof tempDir>;
    let executable: string;

    beforeAll(async () => {
      dir = tempDir("threads-settled-elsewhere", {});
      executable = join(String(dir), isWindows ? "rows.exe" : "rows");
      expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
    }, 240_000);

    afterAll(() => dir[Symbol.dispose]());

    test.concurrent.each([...compiled, others])("%s", async rows => {
      expect(await run(executable, rows)).toEqual(passed);
    });
  });
});
