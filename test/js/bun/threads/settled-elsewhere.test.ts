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

// The other rows run once more, on a Thread that has ended when the promise settles.
const needTheirThread = [
  // A server, a socket, a build or an import keeps the Thread alive.
  "fetch\\(\\) body|Bun\\.serve|S3|quic|captureRejections: .*[sS]erver|undici|node-fetch: next",
  "Bun\\.plugin|import|Bun\\.build\\(\\): (setup|onStart|onResolve|onLoad)|WebAssembly.*chunk",
  "vm\\.Module.*(top-level await|importModuleDynamically)",
  // The row goes on using what only its Thread may use.
  "sql|iter\\.(share: a consumer's|Broadcast: a consumer's|broadcast: the producer)",
  // It needs a main thread.
  "node:test|bun |Bun\\.ModuleGraph|.*while the stream closes",
].join("|");
const withoutTheirThread = (groups: string[]) =>
  groups
    .filter(rows => !["^quic", "^sql", "^node:test"].includes(rows))
    .map(rows => [rows, `^(?!${needTheirThread})${rows}`]);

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

  test.concurrent.each(withoutTheirThread([...compiled, ...fromSourceOnly, others]))(
    "from source, after the Thread has ended: %s",
    async (_, rows) => {
      const flags = ["--useJSThreads", "--experimental-stream-iter"];
      expect(await run(bunExe(), ...flags, fixture, rows, "ended")).toEqual(passed);
    },
  );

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

    test.concurrent.each(withoutTheirThread([...compiled, others]))(
      "after the Thread has ended: %s",
      async (_, rows) => {
        expect(await run(executable, rows, "ended")).toEqual(passed);
      },
    );
  });
});
