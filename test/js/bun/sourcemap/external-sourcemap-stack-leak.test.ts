import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, MAX_PATH_BYTES, tempDir, withoutAsanQuarantine } from "harness";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

// Formatting a stack trace hands one ZigStackFrame per frame to
// Bun__remapStackFramePositions. When the frame's file has an external source
// map (here a `// @bun` file with a sidecar .map, the shape `bun build
// --target=bun --sourcemap` produces), the remap replaces each frame's
// source_url with a freshly allocated string naming the original file. The C++
// callers used to drop their frames without releasing it, so every read of
// `.stack` leaked one string per remapped frame. With a long `sources` entry the
// unfixed leak grows RSS by about FRAMES * SOURCE_NAME_LENGTH bytes per read:
// 44 to 50 MB over ITERATIONS reads on release and debug ASAN builds alike,
// while a fixed build moved by -5 to +3 MB over the same loop on both.

const FRAMES = 10;
// Stays well under the 4096-byte path buffer the remap joins the name into,
// even with the temp dir prefixed.
const SOURCE_NAME_LENGTH = 3000;
const WARMUP = 200;
const ITERATIONS = 1500;
const MAX_GROWTH_MB = 24;
// Formatting WARMUP + ITERATIONS ten-frame stacks takes the child a few seconds
// on debug and ASAN builds.
const CHILD_TIMEOUT_MS = 30_000;

const sourceName = Buffer.alloc(SOURCE_NAME_LENGTH - 3, "s").toString() + ".ts";
// Only present in stack output once the remap swapped the original file name in.
const remappedMarker = Buffer.alloc(64, "s").toString() + ".ts";

// `const error = ...; return error;` keeps every fN on the stack: module code is
// strict, so `return fN()` would be a proper tail call and JSC would drop the frame.
const framesSource =
  [
    "// @bun",
    ...Array.from({ length: FRAMES }, (_, i) => {
      const callee = i === FRAMES - 1 ? 'new Error("boom")' : `f${i + 1}()`;
      return `function f${i}() { const error = ${callee}; return error; }`;
    }),
    "export function makeError() { const error = f0(); return error; }",
    "//# sourceMappingURL=frames.js.map",
  ].join("\n") + "\n";

// One segment per generated line, each advancing one line into sources[0], so
// every frame in frames.js has a mapping and gets remapped.
const framesSourceMap = JSON.stringify({
  version: 3,
  sources: [sourceName],
  sourcesContent: [""],
  names: [],
  mappings: "AAAA" + ";AACA".repeat(framesSource.split("\n").length),
});

// "stack" reads through the default error.stack formatter; "prepareStackTrace"
// reads through the Error.prepareStackTrace path, which remaps into CallSites.
// Both modes count how many frames of each read came back remapped, so a map
// that silently failed to load cannot make the growth check pass vacuously.
const mainSource = /* js */ `
  import { makeError } from "./frames.js";

  const mode = process.argv[2];
  const marker = ${JSON.stringify(remappedMarker)};
  Error.stackTraceLimit = ${FRAMES};
  const rss = process.memoryUsage.rss;

  let remappedFrames = 0;
  if (mode === "prepareStackTrace") {
    Error.prepareStackTrace = (error, callSites) => {
      for (const callSite of callSites) {
        if (callSite.getFileName().includes(marker)) remappedFrames++;
      }
      return "";
    };
  }

  function run(count) {
    for (let i = 0; i < count; i++) {
      const stack = makeError().stack;
      if (mode === "stack") {
        // One marker per remapped frame line; indexOf keeps the count free of
        // per-read garbage that would add noise to the RSS delta.
        for (let at = stack.indexOf(marker); at !== -1; at = stack.indexOf(marker, at + 1)) remappedFrames++;
      }
    }
  }

  run(${WARMUP});
  Bun.gc(true);
  const before = rss();
  run(${ITERATIONS});
  Bun.gc(true);
  const after = rss();

  console.log(JSON.stringify({ remappedFrames, growthMB: Math.round((after - before) / 1024 / 1024) }));
`;

describe.concurrent("error.stack with an external source map does not leak the remapped file names", () => {
  test.each(["stack", "prepareStackTrace"])(
    "%s",
    async mode => {
      using dir = tempDir("external-sourcemap-stack-leak", {
        "frames.js": framesSource,
        "frames.js.map": framesSourceMap,
        "main.js": mainSource,
      });

      // --smol: each read also makes ~FRAMES * SOURCE_NAME_LENGTH bytes of
      // garbage, the default heap sizes how much of it piles up between
      // collections by machine RAM, and what the final Bun.gc(true) just freed
      // is still resident when RSS is sampled. The small heap keeps that residue
      // to a few MB on any machine; the leaked strings are never freed at all.
      await using proc = Bun.spawn({
        cmd: [bunExe(), "--smol", "main.js", mode],
        cwd: String(dir),
        env: withoutAsanQuarantine(bunEnv),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      const { remappedFrames, growthMB } = JSON.parse(stdout);
      expect(remappedFrames).toBe((WARMUP + ITERATIONS) * FRAMES);
      expect(growthMB, `RSS grew by ${growthMB} MB over ${ITERATIONS} .stack reads`).toBeLessThan(MAX_GROWTH_MB);
    },
    CHILD_TIMEOUT_MS,
  );
});

// A frame's path is the `sources` entry joined onto the file's directory. Without `sourcesContent`, the source preview
// for an uncaught error reads that path from disk.
test("prints the stack trace when a `sources` entry is longer than a path buffer", async () => {
  const sourceName = Buffer.alloc(MAX_PATH_BYTES + 104, "x").toString() + ".ts";
  const code = `// @bun\nfunction t() {\n  return new Error("LONGSRC");\n}\nthrow t();\n//# sourceMappingURL=entry.js.map\n`;
  using dir = tempDir("sourcemap-long-source", {
    "entry.js": code,
    "entry.js.map": JSON.stringify({
      version: 3,
      sources: [sourceName],
      sourcesContent: [""],
      names: [],
      mappings: "AAAA" + ";AACA".repeat(code.split("\n").length - 1),
    }),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  expect(stderr).toContain("LONGSRC");
  expect(stderr).toContain(`at t (${join(String(dir), sourceName)}:`);
  expect(exitCode).toBe(1);
});

// A `// @bun` file names its map in a `//# sourceMappingURL=` comment. The map is that file, resolved from the directory
// of the `// @bun` file. `<file>.map` is the map only when the comment names no file that is a map.
describe("the map that the sourceMappingURL comment names", () => {
  // The frame of show() is on the third line. Each generated line maps to the same line of sources[0].
  const mapOf = (source: string, more: object = {}) =>
    JSON.stringify({
      version: 3,
      sources: [source],
      sourcesContent: [`${source} 1\n${source} 2\n${source} 3\n${source} 4\n`],
      names: [],
      mappings: "AAAA;AACA;AACA;AACA;AACA;AACA",
      ...more,
    });
  const codeWith = (...comments: string[]) =>
    `// @bun\nexport function show() {\n  return new Error("x").stack;\n}\n${comments.map(it => it + "\n").join("")}`;
  const linkedTo = (url: string) => codeWith(`//# sourceMappingURL=${url}`);
  const run = /* js */ `
    const { show } = await import(process.argv[2]);
    console.log(show().split("\\n")[1].trim().replaceAll(process.cwd(), "<dir>").replaceAll("\\\\", "/"));
  `;
  const fileId = "A81135DCE63EB12A64756E2164756E21";

  type Files = Record<string, string | ((dir: string) => string)>;
  const cases: [name: string, files: Files, frame: string, stderr?: string][] = [
    [
      "a copy of a built file reads the map of the original",
      { "file.mjs": linkedTo("index.mjs.map"), "index.mjs.map": mapOf("right.ts") },
      "at show (<dir>/right.ts:3:1)",
    ],
    [
      "a map in another directory, whose sources are relative to the map",
      { "file.mjs": linkedTo("./maps/x.map"), "maps/x.map": mapOf("right.ts") },
      "at show (<dir>/maps/right.ts:3:1)",
    ],
    [
      "sources that go up from the directory of the map",
      { "file.mjs": linkedTo("maps/deep/x.map"), "maps/deep/x.map": mapOf("../../src/right.ts") },
      "at show (<dir>/src/right.ts:3:1)",
    ],
    [
      "the comment wins over an unrelated <file>.map",
      {
        "file.mjs": linkedTo("./maps/x.map"),
        "maps/x.map": mapOf("right.ts"),
        "file.mjs.map": mapOf("wrong.ts"),
      },
      "at show (<dir>/maps/right.ts:3:1)",
    ],
    [
      "an absolute path",
      { "file.mjs": dir => linkedTo(join(dir, "maps", "x.map")), "maps/x.map": mapOf("right.ts") },
      "at show (<dir>/maps/right.ts:3:1)",
    ],
    [
      "a file: URL",
      { "file.mjs": dir => linkedTo(pathToFileURL(join(dir, "maps", "x.map")).href), "maps/x.map": mapOf("right.ts") },
      "at show (<dir>/maps/right.ts:3:1)",
    ],
    [
      "a URL with percent escapes, a query and a fragment",
      { "file.mjs": linkedTo("my%20maps/x%20y.map?v=1#top"), "my maps/x y.map": mapOf("right.ts") },
      "at show (<dir>/my maps/right.ts:3:1)",
    ],
    [
      "a name that is not ASCII",
      { "file.mjs": linkedTo("地図/café.map"), "地図/café.map": mapOf("right.ts") },
      "at show (<dir>/地図/right.ts:3:1)",
    ],
    [
      "the same debug id in another spelling",
      {
        "file.mjs": codeWith(`//# debugId=${fileId}`, "//# sourceMappingURL=maps/x.map"),
        "maps/x.map": mapOf("right.ts", { debugId: "a81135dc-e63e-b12a-6475-6e2164756e21" }),
        "file.mjs.map": mapOf("wrong.ts"),
      },
      "at show (<dir>/maps/right.ts:3:1)",
    ],
    // `publicPath: "./"` writes `./sub/a.js.map` into `sub/a.js`. From `sub/`, that names the map of `sub/sub/a.js`.
    [
      "a map with the debug id of another file is not the map",
      {
        "file.mjs": codeWith(`//# debugId=${fileId}`, "//# sourceMappingURL=maps/x.map"),
        "maps/x.map": mapOf("wrong.ts", { debugId: "37636DA4E63EB12A64756E2164756E21" }),
        "file.mjs.map": mapOf("right.ts", { debugId: fileId }),
      },
      "at show (<dir>/right.ts:3:1)",
    ],
    [
      "<file>.map when the comment has an https: URL",
      { "file.mjs": linkedTo("https://cdn.example.com/file.mjs.map"), "file.mjs.map": mapOf("right.ts") },
      "at show (<dir>/right.ts:3:1)",
    ],
    [
      "<file>.map when the file that the comment names does not exist",
      { "file.mjs": linkedTo("/assets/file.mjs.map"), "file.mjs.map": mapOf("right.ts") },
      "at show (<dir>/right.ts:3:1)",
    ],
    [
      "<file>.map when the comment names a file that is not a map",
      { "file.mjs": linkedTo("notes.txt"), "notes.txt": "not a map", "file.mjs.map": mapOf("right.ts") },
      "at show (<dir>/right.ts:3:1)",
    ],
    [
      "<file>.map when the comment names a directory",
      { "file.mjs": linkedTo("./maps/"), "maps/x.map": mapOf("wrong.ts"), "file.mjs.map": mapOf("right.ts") },
      "at show (<dir>/right.ts:3:1)",
    ],
    [
      "<file>.map when there is no comment",
      { "file.mjs": codeWith(), "file.mjs.map": mapOf("right.ts") },
      "at show (<dir>/right.ts:3:1)",
    ],
    ["no map at all", { "file.mjs": linkedTo("maps/x.map") }, "at show (<dir>/file.mjs:3:19)"],
    [
      "a warning when the only map there is cannot be parsed",
      { "file.mjs": linkedTo("maps/x.map"), "maps/x.map": "not a map" },
      "at show (<dir>/file.mjs:3:19)",
      "warn: Could not decode sourcemap in '<dir>/file.mjs': InvalidJSON\n",
    ],
  ];

  test.concurrent.each(cases)("%s", async (_, files, frame, expectedStderr = "") => {
    using dir = tempDir("sourcemap-linked", { "run.mjs": run });
    const cwd = realpathSync(String(dir));
    for (const [name, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, name)), { recursive: true });
      writeFileSync(join(cwd, name), typeof contents === "string" ? contents : contents(cwd));
    }
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run.mjs", "./file.mjs"],
      env: bunEnv,
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({
      stdout: stdout.trim(),
      stderr: stderr.replaceAll(cwd, "<dir>").replaceAll("\\", "/"),
      exitCode,
    }).toEqual({ stdout: frame, stderr: expectedStderr, exitCode: 0 });
  });

  // The preview of an uncaught error reads the map a second time, for the text of the source.
  test.concurrent.each([
    ["sourcesContent of the map", mapOf("right.ts"), "right.ts 3"],
    ["the file that the map names", mapOf("right.ts", { sourcesContent: [""] }), "on disk 3"],
  ])("the source preview is from %s", async (_, map, line) => {
    using dir = tempDir("sourcemap-linked-preview", {
      "file.mjs": `// @bun\nfunction fail() {\n  throw new Error("x");\n}\nfail();\n//# sourceMappingURL=./maps/x.map\n`,
      "file.mjs.map": mapOf("wrong.ts"),
      "maps/x.map": map,
      "maps/right.ts": "on disk 1\non disk 2\non disk 3\non disk 4\n",
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "file.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("");
    expect(stderr).toContain(`3 | ${line}\n`);
    expect(stderr).not.toContain("wrong.ts");
    expect(stderr).toContain(`${join("maps", "right.ts")}:3:1`);
    expect(exitCode).toBe(1);
  });

  test("each file of a build with a relative publicPath keeps its own map", async () => {
    using dir = tempDir("sourcemap-linked-public-path", {
      "src/a.ts": `export function show() {\n  return new Error("top").stack;\n}\n`,
      "src/sub/a.ts": `export function show() {\n\n  return new Error("sub").stack;\n}\n`,
      "src/sub/sub/a.ts": `export function show() {\n\n\n  return new Error("sub/sub").stack;\n}\n`,
      "run.mjs": run,
    });
    const cwd = realpathSync(String(dir));
    const built = await Bun.build({
      entrypoints: ["src/a.ts", "src/sub/a.ts", "src/sub/sub/a.ts"].map(it => join(cwd, it)),
      root: join(cwd, "src"),
      outdir: join(cwd, "out"),
      publicPath: "./",
      target: "bun",
      sourcemap: "linked",
    });
    expect(built.success).toBe(true);
    expect(readFileSync(join(cwd, "out/sub/a.js"), "utf8")).toContain("\n//# sourceMappingURL=./sub/a.js.map\n");

    const frames: string[] = [];
    for (const file of ["./out/a.js", "./out/sub/a.js", "./out/sub/sub/a.js"]) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "run.mjs", file],
        env: bunEnv,
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      frames.push(stdout.trim().replace(/:\d+\)$/, ")"));
    }
    expect(frames).toEqual([
      "at show (<dir>/src/a.ts:2)",
      "at show (<dir>/src/sub/a.ts:3)",
      "at show (<dir>/src/sub/sub/a.ts:4)",
    ]);
  });

  // Code that a plugin returns has no directory, so a path in its comment names no file.
  test("a module from a plugin does not read the file that its comment names", async () => {
    using dir = tempDir("sourcemap-linked-plugin", {
      "maps/x.map": mapOf("wrong.ts"),
      "main.mjs": /* js */ `
        Bun.plugin({
          setup(build) {
            build.onResolve({ filter: /^virt$/ }, () => ({ path: "virt", namespace: "v" }));
            build.onLoad({ filter: /.*/, namespace: "v" }, () => ({
              contents: ${JSON.stringify(linkedTo("maps/x.map"))},
              loader: "js",
            }));
          },
        });
        const { show } = await import("virt");
        console.log(show().split("\\n")[1].trim());
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: "at show (v:virt:3:19)",
      stderr: "",
      exitCode: 0,
    });
  });
});
