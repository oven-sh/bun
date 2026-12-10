import { fileURLToPath, pathToFileURL } from "bun";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { MiB, outcome, outOfMemory, repeated, withStringLimit } from "../../web/url/string-limit";

describe("pathToFileURL", () => {
  it("should convert a path to a file url", () => {
    expect(pathToFileURL("/path/to/file.js").href).toBe("file:///path/to/file.js");
  });

  it("should handle relative paths longer than PATH_MAX", () => {
    const long = Buffer.alloc(6000, "a").toString();
    const url = pathToFileURL(long);
    expect(url.href.endsWith("/" + long)).toBe(true);
  });

  it("should normalize long relative paths with .. segments", () => {
    const input = Buffer.alloc(14000, "abcdef/").toString() + Buffer.alloc(6000, "../").toString() + "final";
    const url = pathToFileURL(input);
    expect(url.href).toBe(`${pathToFileURL(process.cwd())}/final`);
  });

  // The URL parser writes at most 1 MiB of characters here, and it writes three for each "<" of a path. Bun writes six
  // characters for each U+00E9 of a path before the parser sees it, so the parser writes nothing for such a path, and
  // this limit does not hold it.
  it("throws a RangeError for a path that is too long for a URL", () => {
    withStringLimit(MiB, () => {
      expect({
        encodedByTheParser: outcome(() => pathToFileURL("/" + repeated(400_000, "<")).href),
        fits: outcome(() => pathToFileURL("/" + repeated(100_000, "<")).href),
      }).toEqual({
        encodedByTheParser: outOfMemory,
        fits: 300_008,
      });
    });
  });
});

describe("fileURLToPath", () => {
  const absoluteErrorMessage = "File URL path must be an absolute";
  it("should convert a file url to a path", () => {
    if (isWindows) {
      expect(() => fileURLToPath("file:///path/to/file.js")).toThrow(absoluteErrorMessage);
    } else {
      expect(fileURLToPath("file:///path/to/file.js")).toBe("/path/to/file.js");
    }
  });

  it("should convert a URL to a path", () => {
    if (isWindows) {
      expect(() => fileURLToPath(new URL("file:///path/to/file.js"))).toThrow(absoluteErrorMessage);
    } else {
      expect(fileURLToPath(new URL("file:///path/to/file.js"))).toBe("/path/to/file.js");
    }
  });

  it("should fail on non-file: URLs", () => {
    expect(() => fileURLToPath(new URL("http:///path/to/file.js"))).toThrow();
  });

  describe("should fail on non URLs", () => {
    const fuzz = [1, true, Symbol("foo"), {}, [], () => {}, null, undefined, NaN, Infinity, -Infinity, new Boolean()];
    fuzz.forEach(value => {
      it(`${String(value)}`, () => {
        expect(() => fileURLToPath(value)).toThrow();
      });
    });
  });

  it("should add absolute part to relative file (#6456)", () => {
    const url = pathToFileURL("foo.txt");
    expect(url.href).toBe(`${pathToFileURL(process.cwd())}/foo.txt`);
  });

  it.skipIf(isWindows)("a backslash is part of the file name", () => {
    const url = pathToFileURL("a\\b/..\\c");
    expect(url.href).toBe(`${pathToFileURL(process.cwd())}/a%5Cb/..%5Cc`);
    expect(fileURLToPath(url)).toBe(`${process.cwd()}/a\\b/..\\c`);
  });

  it("should roundtrip", () => {
    const url = pathToFileURL(import.meta.path);
    expect(fileURLToPath(url)).toBe(import.meta.path);
    expect(fileURLToPath(import.meta.url)).toBe(import.meta.path);
  });

  // The same with the limit lowered to 1 MiB of characters. Each U+00E9 is six characters in a URL.
  it("throws a RangeError for a string that is too long for a URL", () => {
    withStringLimit(MiB, () => {
      const root = isWindows ? "file:///C:/" : "file:///";
      expect({
        tooLong: outcome(() => fileURLToPath(root + repeated(200_000))),
        fits: outcome(() => fileURLToPath(root + repeated(100_000))),
      }).toEqual({ tooLong: outOfMemory, fits: isWindows ? 100_003 : 100_001 });
    });
  });
});

// fetch() makes the URL of its response from the path of the file. The limit of a string is 1,000 characters in the
// child, which is also the most that the URL parser writes then: three for each "{" of a path. The parser writes
// nothing for the escapes of the URL that fetch() is given.
it("fetch() rejects with a RangeError for a file whose URL is too long", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const outcome = url => fetch(url).then(() => "a response", error => error.name + ": " + error.message.slice(0, 13));
        console.log(JSON.stringify({
          tooLong: await outcome("file:///" + "%7B".repeat(400)),
          fits: await outcome("file:///" + "%7B".repeat(100)),
        }));
      `,
    ],
    env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: "1000" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ tooLong: "RangeError: Out of memory", fits: "TypeError: ENOENT: no su" }) + "\n",
    stderr: "",
    exitCode: 0,
  });
});
