import { describe, test } from "bun:test";
import assert from "node:assert";
import path from "node:path";

describe("path.normalize", () => {
  test("win32", () => {
    assert.strictEqual(path.win32.normalize("./fixtures///b/../b/c.js"), "fixtures\\b\\c.js");
    assert.strictEqual(path.win32.normalize("/foo/../../../bar"), "\\bar");
    assert.strictEqual(path.win32.normalize("a//b//../b"), "a\\b");
    assert.strictEqual(path.win32.normalize("a//b//./c"), "a\\b\\c");
    assert.strictEqual(path.win32.normalize("a//b//."), "a\\b");
    assert.strictEqual(path.win32.normalize("//server/share/dir/file.ext"), "\\\\server\\share\\dir\\file.ext");
    assert.strictEqual(path.win32.normalize("/a/b/c/../../../x/y/z"), "\\x\\y\\z");
    assert.strictEqual(path.win32.normalize("C:"), "C:.");
    assert.strictEqual(path.win32.normalize("C:..\\abc"), "C:..\\abc");
    assert.strictEqual(path.win32.normalize("C:..\\..\\abc\\..\\def"), "C:..\\..\\def");
    assert.strictEqual(path.win32.normalize("C:\\."), "C:\\");
    assert.strictEqual(path.win32.normalize("file:stream"), "file:stream");
    assert.strictEqual(path.win32.normalize("bar\\foo..\\..\\"), "bar\\");
    assert.strictEqual(path.win32.normalize("bar\\foo..\\.."), "bar");
    assert.strictEqual(path.win32.normalize("bar\\foo..\\..\\baz"), "bar\\baz");
    assert.strictEqual(path.win32.normalize("bar\\foo..\\"), "bar\\foo..\\");
    assert.strictEqual(path.win32.normalize("bar\\foo.."), "bar\\foo..");
    assert.strictEqual(path.win32.normalize("..\\foo..\\..\\..\\bar"), "..\\..\\bar");
    assert.strictEqual(path.win32.normalize("..\\...\\..\\.\\...\\..\\..\\bar"), "..\\..\\bar");
    assert.strictEqual(path.win32.normalize("../../../foo/../../../bar"), "..\\..\\..\\..\\..\\bar");
    assert.strictEqual(path.win32.normalize("../../../foo/../../../bar/../../"), "..\\..\\..\\..\\..\\..\\");
    assert.strictEqual(path.win32.normalize("../foobar/barfoo/foo/../../../bar/../../"), "..\\..\\");
    assert.strictEqual(path.win32.normalize("../.../../foobar/../../../bar/../../baz"), "..\\..\\..\\..\\baz");
    assert.strictEqual(path.win32.normalize("foo/bar\\baz"), "foo\\bar\\baz");
  });

  test("win32: a relative path does not become a path on a drive", () => {
    const { normalize, join } = path.win32;
    assert.strictEqual(normalize("test/../C:/Windows"), ".\\C:\\Windows");
    assert.strictEqual(normalize("test/../C:Windows"), ".\\C:Windows");
    assert.strictEqual(normalize("./upload/../C:/Windows"), ".\\C:\\Windows");
    assert.strictEqual(normalize("test/C:foo/../../F:"), ".\\F:");
    assert.strictEqual(normalize("./c:/../c:/foo"), ".\\c:\\foo");
    assert.strictEqual(normalize("a/../é:/b"), ".\\é:\\b");
    assert.strictEqual(normalize("a/../☃:/b"), ".\\☃:\\b");
    assert.strictEqual(normalize("a/b:/c"), ".\\a\\b:\\c");
    assert.strictEqual(join("./upload", "/../C:/Windows"), ".\\C:\\Windows");
    assert.strictEqual(join("test", "..", "D:"), ".\\D:");
    // Neither names a drive.
    assert.strictEqual(normalize("a/b:c"), "a\\b:c");
    assert.strictEqual(normalize("/test/../D:/Test"), "\\D:\\Test");
    assert.strictEqual(normalize("C:/a/../D:/b"), "C:\\D:\\b");
    // Longer than the buffer that a short path gets.
    const long = Buffer.alloc(70_000, "x").toString();
    assert.strictEqual(normalize("C:/../" + "a/../C:/" + long), "C:\\C:\\" + long);
    assert.strictEqual(normalize("C;:/" + long), ".\\C;:\\" + long);
    assert.strictEqual(join("C;:", long), ".\\C;:\\" + long);
  });

  test("win32 names with a colon", () => {
    const { join, normalize } = path.win32;
    const wide = text => ("\u65e5" + text).slice(1);
    const long = Buffer.alloc(600, "n").toString();
    for (const [input, expected] of [
      ["ab:", ".\\ab:"],
      ["ab:/c", ".\\ab:\\c"],
      ["ab:c", "ab:c"],
      ["ab:c/d:", ".\\ab:c\\d:"],
      ["ab:/../c", ".\\c"],
      ["ab:c/../d", "d"],
      ["./C:a", ".\\C:a"],
      ["a\\\\bc:d", "a\\bc:d"],
      ["c:ab:", "c:ab:"],
      ["C:\\a\\.\\bc:", "C:\\a\\bc:"],
      ["\\a\\bc:", "\\a\\bc:"],
      ["\\\\a\\b\\cd:\\e", "\\\\a\\b\\cd:\\e"],
      ["\\\\.\\ab:", "\\\\.\\ab:"],
      ["\\\\?\\ab:c", "\\\\?\\ab:c"],
    ]) {
      for (const form of [input, wide(input)]) {
        assert.strictEqual(normalize(form), expected);
        assert.strictEqual(join(form), expected);
      }
      assert.strictEqual(join("x", input), normalize(`x\\${input}`));
      assert.strictEqual(join(input, long), normalize(`${input}\\${long}`));
    }
  });

  test("win32 reserved device names", () => {
    const { join, normalize } = path.win32;
    const check = (input, expected) => {
      for (const form of [input, ("\u65e5" + input).slice(1)]) assert.strictEqual(normalize(form), expected);
    };
    const long = Buffer.alloc(70_000, "n").toString();
    for (const name of ["CON", "prn", "Aux", "NUL", "COM1", "lpt9", "COM\xb9", "LPT\xb2", "com\xb3"]) {
      for (const tail of [".", "a", "a\\b\\", "::a", long]) check(`${name}:${tail}`, `.\\${name}:${tail}`);
      check(`${name}:a//b`, `.\\${name}:a\\b`);
      assert.strictEqual(join(normalize(`${name}:\\a`), "b"), `.\\${name}:\\a\\b`);
    }
    for (const input of ["CON", "CON.txt", "COM:a", "COM0:a", "COM10:a", "CON1:a", "\u0143ON:a", "a\\CON:b"]) {
      check(input, input);
    }
  });

  test("win32 devices", () => {
    const { join, normalize, resolve } = path.win32;
    for (const [base, up, expected] of [
      ["\\\\.\\pipe\\", "..\\C:\\s", "\\\\.\\pipe\\C:\\s"],
      ["\\\\.\\pipe\\a", "..\\..\\C:\\s", "\\\\.\\pipe\\C:\\s"],
      ["\\\\?\\Volume{x}\\a", "../../../UNC/host/share", "\\\\?\\Volume{x}\\UNC\\host\\share"],
      ["\\\\?\\.\\\\pipe", ".././../PhysicalDrive0", "\\\\?\\pipe\\PhysicalDrive0"],
      ["\\\\?\\pipe", "..\\?\\..\\C:\\s", "\\\\?\\pipe\\C:\\s"],
      ["\\\\.\\pipe\\a", "..\\..", "\\\\.\\pipe"],
      ["\\\\.\\pipe\\a", "..\\b", "\\\\.\\pipe\\b"],
    ]) {
      for (const form of [base, ("\u65e5" + base).slice(1)]) {
        const results = [join(form, up), normalize(`${form}\\${up}`), resolve(form, up)];
        assert.deepStrictEqual(results, [expected, expected, expected]);
      }
    }
  });

  test("win32 server names", () => {
    const { dirname, join, normalize, parse, resolve } = path.win32;
    for (const [input, expected] of [
      ["//a/b/c", ["//a/b/", "//a/b/", "\\\\a\\b\\c", "\\\\a\\b\\c"]],
      ["//.../b/c", ["//.../b/", "//.../b/", "\\\\...\\b\\c", "\\\\...\\b\\c"]],
      ["//..a/b/c", ["//..a/b/", "//..a/b/", "\\\\..a\\b\\c", "\\\\..a\\b\\c"]],
      ["//./b/c", ["//./b/", "//./b/", "\\\\.\\b\\c", "\\\\.\\b\\c"]],
      ["///b/c", ["/", "///b", "\\b\\c", "C:\\b\\c"]],
    ]) {
      for (const form of [input, ("\u65e5" + input).slice(1)]) {
        assert.deepStrictEqual([parse(form).root, dirname(form), normalize(form), resolve("C:\\x", form)], expected);
        assert.strictEqual(join(form), normalize(form));
      }
    }
    assert.strictEqual(join("//a", "b"), "\\\\a\\b\\");
  });

  test("posix", () => {
    assert.strictEqual(path.posix.normalize("./fixtures///b/../b/c.js"), "fixtures/b/c.js");
    assert.strictEqual(path.posix.normalize("/foo/../../../bar"), "/bar");
    assert.strictEqual(path.posix.normalize("a//b//../b"), "a/b");
    assert.strictEqual(path.posix.normalize("a//b//./c"), "a/b/c");
    assert.strictEqual(path.posix.normalize("a//b//."), "a/b");
    assert.strictEqual(path.posix.normalize("/a/b/c/../../../x/y/z"), "/x/y/z");
    assert.strictEqual(path.posix.normalize("///..//./foo/.//bar"), "/foo/bar");
    assert.strictEqual(path.posix.normalize("bar/foo../../"), "bar/");
    assert.strictEqual(path.posix.normalize("bar/foo../.."), "bar");
    assert.strictEqual(path.posix.normalize("bar/foo../../baz"), "bar/baz");
    assert.strictEqual(path.posix.normalize("bar/foo../"), "bar/foo../");
    assert.strictEqual(path.posix.normalize("bar/foo.."), "bar/foo..");
    assert.strictEqual(path.posix.normalize("../foo../../../bar"), "../../bar");
    assert.strictEqual(path.posix.normalize("../.../.././.../../../bar"), "../../bar");
    assert.strictEqual(path.posix.normalize("../../../foo/../../../bar"), "../../../../../bar");
    assert.strictEqual(path.posix.normalize("../../../foo/../../../bar/../../"), "../../../../../../");
    assert.strictEqual(path.posix.normalize("../foobar/barfoo/foo/../../../bar/../../"), "../../");
    assert.strictEqual(path.posix.normalize("../.../../foobar/../../../bar/../../baz"), "../../../../baz");
    assert.strictEqual(path.posix.normalize("foo/bar\\baz"), "foo/bar\\baz");
  });

  test("first segment of exactly 4 chars ending in '..' followed by '..'", () => {
    // normalizeString's lastSegmentLength for the FIRST segment must be `i`
    // (Node's lastSlash starts at -1), not `i - 2`: a 4-char first segment
    // ending in ".." was misrecorded as a literal ".." and never popped.
    assert.strictEqual(path.posix.normalize("bb../../x"), "x");
    assert.strictEqual(path.win32.normalize("bb..\\..\\x"), "x");
    assert.strictEqual(path.win32.normalize("bb../../x"), "x");
    assert.strictEqual(path.posix.normalize("..../../x"), "x");
    assert.strictEqual(path.posix.normalize("bb../.."), ".");
    assert.strictEqual(path.posix.normalize("bb../../"), "./");
    assert.strictEqual(path.posix.join("bb..", "..", "x"), "x");
    assert.strictEqual(path.win32.join("bb..", "..", "x"), "x");
    // Other first-segment shapes are unaffected.
    assert.strictEqual(path.posix.normalize("b../../x"), "x");
    assert.strictEqual(path.posix.normalize("abc../../x"), "x");
    assert.strictEqual(path.posix.normalize("abcd/../x"), "x");
    // A real ".." first segment still can't be popped, and absolute paths
    // never start a segment at lastSlash === -1.
    assert.strictEqual(path.posix.normalize("../../x"), "../../x");
    assert.strictEqual(path.posix.normalize("/bb../../x"), "/x");
  });

  test("very long paths", () => {
    // Regression test: buffer overflow with paths longer than PATH_SIZE
    // This used to panic with "index out of bounds" because the buffer
    // didn't account for the null terminator
    for (const len of [4096, 10000, 50000, 98340, 100000]) {
      const longPath = "a".repeat(len);
      assert.strictEqual(path.normalize(longPath), longPath);
      assert.strictEqual(path.normalize(longPath).length, len);
    }
  });
});

test("posix.normalize of the shortest paths", () => {
  const paths = ["", ".", "..", "./", "/", "/.", "a"];
  assert.deepStrictEqual(paths.map(path.posix.normalize), [".", ".", "..", "./", "/", "/", "a"]);
});
