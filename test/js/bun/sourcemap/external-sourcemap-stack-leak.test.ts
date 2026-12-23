import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, MAX_PATH_BYTES, tempDir, withoutAsanQuarantine } from "harness";
import { mkfifo } from "mkfifo";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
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

// A `// @bun` file names its map in a `//# sourceMappingURL=` comment on its last line. The map is that file, resolved from the directory
// of the `// @bun` file, and `<file>.map` if that file is missing or is not a map. `bun build` writes `<file>.map` in the
// URL after a `publicPath` that is not relative to the file: for a file of that name in another directory, `<file>.map`
// goes first. A map with the debug id of another file is not the map, if there is another one.
describe("the map that the sourceMappingURL comment names", () => {
  // Each generated line maps to the same line of sources[0].
  const mapOf = (source: string, more: object = {}) =>
    JSON.stringify({
      version: 3,
      sources: [source],
      sourcesContent: [`${source} 1\n${source} 2\n${source} 3\n${source} 4\n`],
      names: [],
      mappings: "AAAA" + ";AACA".repeat(8),
      ...more,
    });
  // The frame of show() is on the third line.
  const show = `// @bun\nexport function show() {\n  return new Error("x").stack;\n}\n`;
  const linkedTo = (url: string) => `${show}//# sourceMappingURL=${url}\n`;
  // `bun build` writes the same id into the file, above the comment, and into the map.
  const id = "A81135DCE63EB12A64756E2164756E21";
  const otherId = "37636DA4E63EB12A64756E2164756E21";
  const builtAs = (debugId: string, url: string) => `${show}//# debugId=${debugId}\n//# sourceMappingURL=${url}\n`;
  const run = /* js */ `
    const { show } = await import(process.argv[2]);
    console.log(show().split("\\n")[1].trim().replaceAll(process.cwd(), "<dir>").replaceAll("\\\\", "/"));
  `;
  const right = "at show (<dir>/right.ts:3:1)";
  const unmapped = "at show (<dir>/file.mjs:3:19)";

  type Files = Record<string, string | ((dir: string) => string | void)>;
  const cases: [name: string, files: Files, frame: string, stderr?: string][] = [
    [
      "a copy of a built file reads the map of the original",
      { "file.mjs": linkedTo("index.mjs.map"), "index.mjs.map": mapOf("right.ts") },
      right,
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
      "a file with CRLF line ends",
      {
        "file.mjs": linkedTo("./maps/x.map").replaceAll("\n", "\r\n"),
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
      { "file.mjs": linkedTo("my%20maps%23/x%20y.map?v=1#top"), "my maps#/x y.map": mapOf("right.ts") },
      "at show (<dir>/my maps#/right.ts:3:1)",
    ],
    [
      "a name that is not ASCII",
      { "file.mjs": linkedTo("地図/café.map"), "地図/café.map": mapOf("right.ts") },
      "at show (<dir>/地図/right.ts:3:1)",
    ],
    [
      "a URL that ends with the name of the file, when there is no <file>.map",
      { "file.mjs": linkedTo("maps/file.mjs.map"), "maps/file.mjs.map": mapOf("right.ts") },
      "at show (<dir>/maps/right.ts:3:1)",
    ],
    // What `publicPath: "./"` writes into `sub/file.mjs`. From `sub/`, that names the map of `sub/sub/file.mjs`.
    [
      "<file>.map when the URL ends with the name of the file",
      {
        "file.mjs": linkedTo("./sub/file.mjs.map"),
        "sub/file.mjs.map": mapOf("wrong.ts"),
        "file.mjs.map": mapOf("right.ts"),
      },
      right,
    ],
    // A copy whose name ends with the name of another file, beside the map of that file.
    [
      "the comment wins when the name of <file>.map is only the end of the name in the URL",
      {
        "file.mjs": linkedTo("dev-file.mjs.map"),
        "dev-file.mjs.map": mapOf("right.ts"),
        "file.mjs.map": mapOf("wrong.ts"),
      },
      right,
    ],
    // A file that was renamed with its map still names the old map. Another build can have that name now.
    [
      "<file>.map when the map that the comment names has the debug id of another file",
      {
        "file.mjs": builtAs(id, "index.mjs.map"),
        "index.mjs.map": mapOf("wrong.ts", { debugId: otherId }),
        "file.mjs.map": mapOf("right.ts", { debugId: id }),
      },
      right,
    ],
    [
      "the same, in a file with CRLF line ends",
      {
        "file.mjs": builtAs(id, "index.mjs.map").replaceAll("\n", "\r\n"),
        "index.mjs.map": mapOf("wrong.ts", { debugId: otherId }),
        "file.mjs.map": mapOf("right.ts", { debugId: id }),
      },
      right,
    ],
    [
      "the comment wins over a <file>.map with the debug id of another file",
      {
        "file.mjs": builtAs(id, "./sub/file.mjs.map"),
        "sub/file.mjs.map": mapOf("right.ts", { debugId: "a81135dc-e63e-b12a-6475-6e2164756e21" }),
        "file.mjs.map": mapOf("wrong.ts", { debugId: otherId }),
      },
      "at show (<dir>/sub/right.ts:3:1)",
    ],
    [
      "a warning when the only map is the one that the comment names, with the debug id of another file",
      { "file.mjs": builtAs(id, "index.mjs.map"), "index.mjs.map": mapOf("wrong.ts", { debugId: otherId }) },
      unmapped,
      "warn: Could not decode sourcemap in '<dir>/file.mjs': DebugIdMismatch\n",
    ],
    // The old name of a renamed file can be the name of a map that another tool wrote.
    [
      "<file>.map with the debug id of the file wins over a named map with no debug id",
      {
        "file.mjs": builtAs(id, "index.mjs.map"),
        "index.mjs.map": mapOf("wrong.ts"),
        "file.mjs.map": mapOf("right.ts", { debugId: id }),
      },
      right,
    ],
    [
      "the comment wins when no map has a debug id",
      {
        "file.mjs": builtAs(id, "maps/x.map"),
        "maps/x.map": mapOf("right.ts"),
        "file.mjs.map": mapOf("wrong.ts"),
      },
      "at show (<dir>/maps/right.ts:3:1)",
    ],
    [
      "the comment wins when the debug id line of the file has no id",
      { "file.mjs": builtAs("", "maps/x.map"), "maps/x.map": mapOf("right.ts", { debugId: otherId }) },
      "at show (<dir>/maps/right.ts:3:1)",
    ],
    // As before: this change does not decide what a `<file>.map` of another build is when it is the only map.
    [
      "<file>.map with the debug id of another file, when there is no other map",
      { "file.mjs": builtAs(id, "maps/x.map"), "file.mjs.map": mapOf("right.ts", { debugId: otherId }) },
      right,
    ],
    [
      "<file>.map when the comment has an https: URL",
      { "file.mjs": linkedTo("https://cdn.example.com/x.map"), "file.mjs.map": mapOf("right.ts") },
      right,
    ],
    [
      "<file>.map when the file that the comment names does not exist",
      { "file.mjs": linkedTo("/assets/x.map"), "file.mjs.map": mapOf("right.ts") },
      right,
    ],
    [
      "<file>.map when the comment names a file that is not a map",
      { "file.mjs": linkedTo("notes.txt"), "notes.txt": "not a map", "file.mjs.map": mapOf("right.ts") },
      right,
    ],
    [
      "<file>.map when the comment names a directory",
      { "file.mjs": linkedTo("./maps/"), "maps/x.map": mapOf("wrong.ts"), "file.mjs.map": mapOf("right.ts") },
      right,
    ],
    [
      "<file>.map when the URL has a NUL after the name of a map",
      { "file.mjs": linkedTo("maps/x.map%00"), "maps/x.map": mapOf("wrong.ts"), "file.mjs.map": mapOf("right.ts") },
      right,
    ],
    ["<file>.map when there is no comment", { "file.mjs": show, "file.mjs.map": mapOf("right.ts") }, right],
    // A line that looks like the comment is text here, and names no file.
    ...[
      ["a template literal", "export const text = `\n//# sourceMappingURL=maps/x.map\n`;\n"],
      [
        "a template literal that ends with a line of //",
        "export const text = `\n//# sourceMappingURL=maps/x.map\n//`;\n",
      ],
      ["a block comment", "/*\n//# sourceMappingURL=maps/x.map\n*/\n"],
      ["a string that a backslash continues", 'export const text = "\\\n//# sourceMappingURL=maps/x.map\\\n//";\n'],
    ].map(([where, text]): (typeof cases)[number] => [
      `<file>.map when the line is in ${where}`,
      { "file.mjs": show + text, "maps/x.map": mapOf("wrong.ts"), "file.mjs.map": mapOf("right.ts") },
      right,
    ]),
    // `bun build` writes its comment on the last line, with the debug id of the file on the line above.
    [
      "<file>.map when a line follows the comment",
      {
        "file.mjs": linkedTo("maps/x.map") + "// built by CI\n",
        "maps/x.map": mapOf("wrong.ts"),
        "file.mjs.map": mapOf("right.ts"),
      },
      right,
    ],
    // A `banner` can hold a comment that is for another file.
    [
      "<file>.map when code follows the comment",
      {
        "file.mjs": show.replace("\n", "\n//# sourceMappingURL=maps/x.map\n"),
        "maps/x.map": mapOf("wrong.ts"),
        "file.mjs.map": mapOf("right.ts"),
      },
      "at show (<dir>/right.ts:4:1)",
    ],
    ["no map at all", { "file.mjs": linkedTo("maps/x.map") }, unmapped],
    [
      "a warning when the only map there is cannot be parsed",
      { "file.mjs": linkedTo("maps/x.map"), "maps/x.map": "not a map" },
      unmapped,
      "warn: Could not decode sourcemap in '<dir>/file.mjs': InvalidJSON\n",
    ],
    // To open a named pipe waits for a writer, and to read a device does not end.
    ...(isWindows
      ? []
      : ([
          [
            "<file>.map when the comment names a named pipe",
            {
              "file.mjs": linkedTo("pipe"),
              "pipe": dir => mkfifo(join(dir, "pipe")),
              "file.mjs.map": mapOf("right.ts"),
            },
            right,
          ],
          [
            "<file>.map when the comment names a device",
            { "file.mjs": linkedTo("/dev/zero"), "file.mjs.map": mapOf("right.ts") },
            right,
          ],
          [
            "no map when <file>.map is a named pipe",
            { "file.mjs": show, "file.mjs.map": dir => mkfifo(join(dir, "file.mjs.map")) },
            unmapped,
          ],
        ] satisfies typeof cases)),
  ];

  test.concurrent.each(cases)("%s", async (_, files, frame, expectedStderr = "") => {
    using dir = tempDir("sourcemap-linked", { "run.mjs": run });
    const cwd = realpathSync(String(dir));
    for (const [name, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, name)), { recursive: true });
      const text = typeof contents === "string" ? contents : contents(cwd);
      if (text !== undefined) writeFileSync(join(cwd, name), text);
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

  // The source preview of an error needs the text of the source. `throw` asks for it with the position. After
  // `.stack`, the map is known, and the preview reads the map file a second time for the text.
  const fail = `// @bun\nfunction fail() {\n  return new Error("x");\n}\n`;
  test.concurrent.each([
    ["sourcesContent of the map", "throw fail();\n", mapOf("right.ts"), "right.ts 3"],
    ["sourcesContent of the map, read again", "fail().stack;\nthrow fail();\n", mapOf("right.ts"), "right.ts 3"],
    ["the file that the map names", "throw fail();\n", mapOf("right.ts", { sourcesContent: [""] }), "on disk 3"],
  ])("the source preview is from %s", async (name, code, map, line) => {
    using dir = tempDir("sourcemap-linked-preview", {
      "file.mjs": `${fail}${code}//# sourceMappingURL=./maps/x.map\n`,
      "file.mjs.map": mapOf("wrong.ts"),
      "maps/x.map": map,
      ...(name === "the file that the map names" && {
        "maps/right.ts": "on disk 1\non disk 2\non disk 3\non disk 4\n",
      }),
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

  // After `.stack`, the map is known to be the file that the comment names. If that file is gone, the preview has no
  // text: `<file>.map` is another map.
  test.concurrent("the source preview is not from <file>.map when the map that was read is gone", async () => {
    using dir = tempDir("sourcemap-linked-gone", {
      "file.mjs": `${fail}fail().stack;\n(await import("node:fs")).rmSync(import.meta.dir + "/maps/x.map");\nthrow fail();\n//# sourceMappingURL=./maps/x.map\n`,
      "file.mjs.map": mapOf("wrong.ts"),
      "maps/x.map": mapOf("right.ts"),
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
    expect(stderr).not.toContain("wrong.ts");
    expect(stderr).toContain(`${join("maps", "right.ts")}:3:1`);
    expect(exitCode).toBe(1);
  });

  // The map that was read can be written again by a later build. The preview then has no text from it.
  test.concurrent("the source preview is not from a map that another build wrote after the map was read", async () => {
    using dir = tempDir("sourcemap-linked-rebuilt", {
      "file.mjs": `${fail}fail().stack;\n(await import("node:fs")).copyFileSync(import.meta.dir + "/later.map", import.meta.dir + "/maps/x.map");\nthrow fail();\n//# debugId=${id}\n//# sourceMappingURL=./maps/x.map\n`,
      "maps/x.map": mapOf("right.ts", { debugId: id }),
      "later.map": mapOf("wrong.ts", { debugId: otherId }),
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
    expect(stderr).not.toContain("wrong.ts");
    expect(stderr).toContain("DebugIdMismatch");
    expect(stderr).toContain(`${join("maps", "right.ts")}:3:1`);
    expect(exitCode).toBe(1);
  });

  test.concurrent("each file of a build with a relative publicPath keeps its own map", async () => {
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

  // The comment of a renamed file still names the old map, and a later build can write a map of that name.
  test.concurrent("a built file that was renamed with its map keeps that map", async () => {
    using dir = tempDir("sourcemap-linked-renamed", {
      "a.ts": `export function show() {\n  return new Error("a").stack;\n}\n`,
      "b.ts": `export function show() {\n\n\n  return new Error("b").stack;\n}\n`,
      "run.mjs": run,
    });
    const cwd = realpathSync(String(dir));
    const build = async (entry: string) => {
      const built = await Bun.build({
        entrypoints: [join(cwd, entry)],
        outdir: join(cwd, "dist"),
        naming: "index.js",
        target: "bun",
        sourcemap: "linked",
      });
      expect(built.success).toBe(true);
    };
    await build("a.ts");
    renameSync(join(cwd, "dist/index.js"), join(cwd, "dist/index.mjs"));
    renameSync(join(cwd, "dist/index.js.map"), join(cwd, "dist/index.mjs.map"));
    await build("b.ts");
    expect(readFileSync(join(cwd, "dist/index.mjs"), "utf8")).toEndWith("\n//# sourceMappingURL=index.js.map\n");

    await using proc = Bun.spawn({
      cmd: [bunExe(), "run.mjs", "./dist/index.mjs"],
      env: bunEnv,
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().replace(/:\d+\)$/, ")"), stderr, exitCode }).toEqual({
      stdout: "at show (<dir>/a.ts:2)",
      stderr: "",
      exitCode: 0,
    });
  });

  // A bundle can hold a built file as text. The comment of that file is in a string of the bundle.
  test.concurrent("a bundle that holds a built file as text keeps its own map", async () => {
    using dir = tempDir("sourcemap-linked-embedded", {
      "worker.ts": `export function handle(text: string) {\n  return text.toUpperCase();\n}\n`,
      "a.ts": `export function show() {\n  return new Error("x").stack;\n}\n`,
      "entry.ts": `import worker from "./dist/worker.js" with { type: "text" };\nexport { show } from "./a";\nexport const text = worker;\n`,
      "run.mjs": run,
    });
    const cwd = realpathSync(String(dir));
    for (const [entry, sourcemap] of [
      ["worker.ts", "linked"],
      ["entry.ts", "external"],
    ] as const) {
      const built = await Bun.build({
        entrypoints: [join(cwd, entry)],
        outdir: join(cwd, "dist"),
        target: "bun",
        sourcemap,
      });
      expect(built.success).toBe(true);
    }
    expect(readFileSync(join(cwd, "dist/entry.js"), "utf8")).toContain("\n//# sourceMappingURL=worker.js.map\n");

    await using proc = Bun.spawn({
      cmd: [bunExe(), "run.mjs", "./dist/entry.js"],
      env: bunEnv,
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().replace(/:\d+\)$/, ")"), stderr, exitCode }).toEqual({
      stdout: "at show (<dir>/a.ts:2)",
      stderr: "",
      exitCode: 0,
    });
  });

  // Code that a plugin returns has no directory, so a path in its comment names no file.
  test.concurrent("a module from a plugin does not read the file that its comment names", async () => {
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
