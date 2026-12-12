import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import assert from "node:assert";
import fs from "node:fs";
// import child from "node:child_process";
import path from "node:path";
// import fixtures from "./common/fixtures.js";

describe("path.resolve", () => {
  test.each([
    [
      "default",
      path.resolve,
      isWindows ? "C:\\virtual\\cwd" : "/virtual/cwd",
      isWindows ? "C:\\virtual\\cwd\\child" : "/virtual/cwd/child",
      isWindows ? "C:\\absolute\\child" : "/absolute/child",
    ],
    ["posix", path.posix.resolve, "/virtual/cwd", "/virtual/cwd/child", "/absolute/child"],
    ["win32", path.win32.resolve, "C:\\virtual\\cwd", "C:\\virtual\\cwd\\child", "C:\\absolute\\child"],
  ])("%s uses a replaced process.cwd for relative paths", (_, resolve, cwd, expectedRelative, absolute) => {
    const originalCwd = process.cwd;
    let calls = 0;
    process.cwd = () => {
      calls++;
      return cwd;
    };
    try {
      expect(resolve("child")).toBe(expectedRelative);
      expect(calls).toBe(1);

      calls = 0;
      expect(resolve(absolute)).toBe(absolute);
      expect(calls).toBe(0);
    } finally {
      process.cwd = originalCwd;
    }
  });

  test("supports a replaced cwd longer than the platform path limit", () => {
    const originalCwd = process.cwd;
    const drive = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].find(letter => !process.env["=" + letter + ":"]);
    expect(drive).toBeDefined();
    const segment = Buffer.alloc(40000, "a").toString();
    const cwd = `/${segment}`;
    let calls = 0;
    process.cwd = () => {
      calls++;
      return cwd;
    };
    try {
      expect(path.posix.resolve("child")).toBe(`${cwd}/child`);
      expect(calls).toBe(1);

      calls = 0;
      process.cwd = () => {
        calls++;
        return `${drive}:\\${segment}`;
      };
      expect(path.win32.resolve(drive + ":child")).toBe(`${drive}:\\${segment}\\child`);
      expect(calls).toBe(1);

      const cwdBufferLimit = isWindows ? 32767 * 3 + 1 : 32767;
      const boundarySegment = Buffer.alloc(cwdBufferLimit - 3, "b").toString();
      calls = 0;
      process.cwd = () => {
        calls++;
        return `${drive}:\\${boundarySegment}`;
      };
      expect(path.win32.resolve(drive + ":child")).toBe(`${drive}:\\${boundarySegment}\\child`);
      expect(calls).toBe(1);
    } finally {
      process.cwd = originalCwd;
    }
  });

  test("normalizes a replaced cwd", () => {
    const originalCwd = process.cwd;
    process.cwd = () => "/virtual/a/../cwd/";
    try {
      expect(path.posix.resolve()).toBe("/virtual/a/../cwd/");
      expect(path.posix.resolve("./")).toBe("/virtual/cwd");
    } finally {
      process.cwd = originalCwd;
    }
  });

  test("uses an accessor replacement for process.cwd", () => {
    const original = Object.getOwnPropertyDescriptor(process, "cwd");
    let getterCalls = 0;
    Object.defineProperty(process, "cwd", {
      configurable: true,
      get() {
        getterCalls++;
        return () => "/virtual/cwd";
      },
    });
    try {
      expect(path.posix.resolve("child")).toBe("/virtual/cwd/child");
      expect(getterCalls).toBe(1);
      getterCalls = 0;
      expect(path.posix.resolve("/virtual/世界", "..", "é")).toBe("/virtual/é");
      expect(getterCalls).toBe(0);
    } finally {
      Object.defineProperty(process, "cwd", original);
    }
  });

  test("honors deletion and restoring the original cwd descriptor", () => {
    const original = Object.getOwnPropertyDescriptor(process, "cwd");
    const expected = process.cwd();
    try {
      expect(delete process.cwd).toBe(true);
      expect(() => path.resolve("child")).toThrow(TypeError);
      Object.defineProperty(process, "cwd", original);
      expect(path.resolve("child")).toBe(path.join(expected, "child"));
    } finally {
      Object.defineProperty(process, "cwd", original);
    }
  });

  test("uses an inherited replacement for process.cwd", () => {
    const original = Object.getOwnPropertyDescriptor(process, "cwd");
    const prototype = Object.getPrototypeOf(process);
    const inherited = Object.getOwnPropertyDescriptor(prototype, "cwd");
    delete process.cwd;
    Object.defineProperty(prototype, "cwd", {
      configurable: true,
      value: () => "/virtual/cwd",
    });
    try {
      expect(path.posix.resolve("child")).toBe("/virtual/cwd/child");
    } finally {
      if (inherited) Object.defineProperty(prototype, "cwd", inherited);
      else delete prototype.cwd;
      Object.defineProperty(process, "cwd", original);
    }
  });

  test("preserves a lone UTF-16 surrogate in the resolved path", () => {
    const originalCwd = process.cwd;
    process.cwd = () => (isWindows ? "C:😀" : "\ude00");
    try {
      expect(path.posix.resolve("child")).toBe("\ude00/child");
    } finally {
      process.cwd = originalCwd;
    }
  });

  test.skipIf(isWindows)("preserves a lone surrogate in the win32 cwd shortcut", () => {
    const originalCwd = process.cwd;
    process.cwd = () => "/virtual/\ud800";
    try {
      expect(path.win32.resolve()).toBe("\\virtual\\\ud800");
    } finally {
      process.cwd = originalCwd;
    }
  });

  test("does not hold path scratch across a reentrant process.cwd", () => {
    const originalCwd = process.cwd;
    let calls = 0;
    let nested;
    process.cwd = () => {
      calls++;
      if (calls === 1) {
        nested = path.posix.resolve("nested");
        return "/outer";
      }
      return "/inner";
    };
    try {
      expect(path.posix.resolve("child")).toBe("/outer/child");
      expect(nested).toBe("/inner/nested");
      expect(calls).toBe(2);
    } finally {
      process.cwd = originalCwd;
    }
  });

  test("general", () => {
    const failures = [];
    const slashRE = /\//g;
    const backslashRE = /\\/g;

    const posixyCwd = isWindows
      ? (() => {
          const _ = process.cwd().replaceAll(path.sep, path.posix.sep);
          return _.slice(_.indexOf(path.posix.sep));
        })()
      : process.cwd();

    const resolveTests = [
      [
        path.win32.resolve,
        // Arguments                               result
        [
          [["c:/blah\\blah", "d:/games", "c:../a"], "c:\\blah\\a"],
          [["c:/ignore", "d:\\a/b\\c/d", "\\e.exe"], "d:\\e.exe"],
          [["c:/ignore", "c:/some/file"], "c:\\some\\file"],
          [["d:/ignore", "d:some/dir//"], "d:\\ignore\\some\\dir"],
          [["."], process.cwd()],
          [["//server/share", "..", "relative\\"], "\\\\server\\share\\relative"],
          [["c:/", "//"], "c:\\"],
          [["c:/", "//dir"], "c:\\dir"],
          [["c:/", "//server/share"], "\\\\server\\share\\"],
          [["c:/", "//server//share"], "\\\\server\\share\\"],
          [["c:/", "///some//dir"], "c:\\some\\dir"],
          [["C:\\foo\\tmp.3\\", "..\\tmp.3\\cycles\\root.js"], "C:\\foo\\tmp.3\\cycles\\root.js"],
        ],
      ],
      [
        path.posix.resolve,
        // Arguments                    result
        [
          [["/var/lib", "../", "file/"], "/var/file"],
          [["/var/lib", "/../", "file/"], "/file"],
          [["a/b/c/", "../../.."], posixyCwd],
          [["."], posixyCwd],
          [["/some/dir", ".", "/absolute/"], "/absolute"],
          [["/foo/tmp.3/", "../tmp.3/cycles/root.js"], "/foo/tmp.3/cycles/root.js"],
        ],
      ],
    ];
    resolveTests.forEach(([resolve, tests]) => {
      tests.forEach(([test, expected]) => {
        const actual = resolve.apply(null, test);
        let actualAlt;
        const os = resolve === path.win32.resolve ? "win32" : "posix";
        if (resolve === path.win32.resolve && !isWindows) actualAlt = actual.replace(backslashRE, "/");
        else if (resolve !== path.win32.resolve && isWindows) actualAlt = actual.replace(slashRE, "\\");

        const message = `path.${os}.resolve(${test.map(JSON.stringify).join(",")})\n  expect=${JSON.stringify(
          expected,
        )}\n  actual=${JSON.stringify(actual)}`;
        if (actual !== expected && actualAlt !== expected) failures.push(message);
      });
    });
    assert.strictEqual(failures.length, 0, failures.join("\n"));

    // TODO: Enable test once spawnResult.stdout works on Windows.
    // if (isWindows) {
    //   // Test resolving the current Windows drive letter from a spawned process.
    //   // See https://github.com/nodejs/node/issues/7215
    //   const currentDriveLetter = path.parse(process.cwd()).root.substring(0, 2);
    //   const relativeFixture = fixtures.path("path-resolve.js");

    //   const spawnResult = child.spawnSync(process.argv[0], [relativeFixture, currentDriveLetter]);
    //   const resolvedPath = spawnResult.stdout.toString().trim();
    //   assert.strictEqual(resolvedPath.toLowerCase(), process.cwd().toLowerCase());
    // }

    // TODO: Enable once support for customizing process.cwd lands.
    // if (!isWindows) {
    //   // Test handling relative paths to be safe when process.cwd() fails.
    //   const cwd = process.cwd;
    //   process.cwd = () => "";
    //   try {
    //     assert.strictEqual(process.cwd(), "");
    //     const resolved = path.resolve();
    //     const expected = ".";
    //     assert.strictEqual(resolved, expected);
    //   } finally {
    //     process.cwd = cwd;
    //   }
    // }
  });

  test("UNC path before drive-relative path does not corrupt resolvedDevice", () => {
    // Parsing the UNC root reused the buffer backing the already-resolved `C:`
    // device, which corrupted it from `C:` to `\\`. The UNC arg is on a
    // different device so it should be ignored entirely.
    //
    // With the corruption, the `C:/base` arg is wrongly skipped because its
    // device no longer matches, and the i=-1 cwd fallback produces garbage (on
    // Windows it panicked reading uninitialized memory).
    expect(path.win32.resolve("C:/base", "//server/share", "C:relative")).toBe("C:\\base\\relative");
    expect(path.win32.resolve("C:/base", "//a/b", "//c/d", "C:foo")).toBe("C:\\base\\foo");
    // These depend on cwd / =C: env on the right-hand side, so just check that
    // the UNC arg is a no-op.
    expect(path.win32.resolve("//server/share", "C:relative")).toBe(path.win32.resolve("C:relative"));
    expect(path.win32.resolve("//server/share", "C:")).toBe(path.win32.resolve("C:"));
    expect(path.win32.resolve("//a/b", "//c/d", "C:foo")).toBe(path.win32.resolve("C:foo"));
  });

  // Drive-relative paths ("C:foo") resolve against the per-drive cwd in `=C:`.
  // Spawn a child with a known `=C:` so the expected output is deterministic.
  test.skipIf(!isWindows)("win32 drive-relative input resolves against the per-drive cwd (=X: env var)", async () => {
    const script = `const p = require("path");
      console.log(JSON.stringify([
        p.resolve("C:foo"),
        p.resolve("C:"),
        p.resolve("C:", "foo"),
        p.resolve("C:foo/bar"),
        p.resolve("c:foo"),
        p.win32.resolve("C:foo"),
        p.toNamespacedPath("C:foo"),
      ]));`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, "=C:": "C:\\known\\dir" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: JSON.parse(stdout.trim()), stderr, exitCode }).toEqual({
      stdout: [
        "C:\\known\\dir\\foo",
        "C:\\known\\dir",
        "C:\\known\\dir\\foo",
        "C:\\known\\dir\\foo\\bar",
        "c:\\known\\dir\\foo",
        "C:\\known\\dir\\foo",
        "\\\\?\\C:\\known\\dir\\foo",
      ],
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(isWindows)(
    "win32 drive-relative input resolves when the working directory is the filesystem root",
    async () => {
      const script = `const p = require("path");
      console.log(JSON.stringify([
        p.win32.resolve("C:foo"),
        p.win32.resolve("C:"),
      ]));`;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        cwd: "/",
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout.trim()).toBe(JSON.stringify(["C:\\foo", "C:\\"]));
      expect(exitCode).toBe(0);
    },
  );

  test.skipIf(!isWindows)("win32 drive-relative input on another drive resolves against that drive's root", () => {
    const drive = process.cwd()[0].toUpperCase() === "Z" ? "Y:" : "Z:";
    expect(path.resolve(drive + "foo")).toBe(drive + "\\foo");
    expect(path.resolve(drive + "a", "b")).toBe(drive + "\\a\\b");
  });

  test("undefined argument are ignored if absolute path comes first (reverse loop through args)", () => {
    expect(() => {
      return path.posix.resolve(undefined, "hi");
    }).toThrow('The "paths[0]" property must be of type string, got undefined');
    expect(() => {
      return path.posix.resolve(undefined, "/hi");
    }).not.toThrow();
  });

  test("very long paths", () => {
    // Regression test: buffer overflow with very long paths
    // This used to panic because the buffer didn't account for the null terminator
    for (const len of [4096, 10000, 50000, 98340, 100000]) {
      // Use platform-specific absolute path prefix
      const prefix = isWindows ? "C:\\" : "/";
      const longPath = prefix + "a".repeat(len);
      const result = path.resolve(longPath);
      // Should return an absolute path with the repeated 'a' characters
      assert.ok(result.includes("a"));
      assert.ok(path.isAbsolute(result));
      // Length should be prefix length + repeated characters
      assert.strictEqual(result.length, prefix.length + len);
    }

    // Test with multiple paths that concatenate to a very long path
    const longSegment = "b".repeat(50000);
    const pathPrefix = isWindows ? "C:\\" : "/";
    const result = path.resolve(pathPrefix, longSegment, "c");
    assert.ok(result.includes("b"));
    // On Windows, paths use backslash; on POSIX, forward slash
    const expectedEnding = isWindows ? "\\c" : "/c";
    assert.ok(result.endsWith(expectedEnding));
  });

  // 32766 and 98301 (on Windows) are the size of the buffer for the working directory, less 2.
  test.concurrent.each([32765, 32766, 98301, 100000])("a UNC server name of %d characters", async length => {
    const script = `const { resolve, relative, toNamespacedPath } = require("node:path").win32;
      const sep = "\\\\";
      for (const unit of ["a", "\\u4e2d"]) {
        const root = sep + sep + Buffer.alloc(${length * 2}, unit, "utf16le").toString("utf16le") + sep + "share" + sep;
        console.log(
          resolve(root + "a", ".." + sep + "b") === root + "b",
          relative(root + "a", root + "b") === ".." + sep + "b",
          toNamespacedPath(root + "a") === sep + sep + "?" + sep + "UNC" + root.slice(1) + "a",
        );
      }`;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "true true true\ntrue true true\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(isWindows)("a backslash at the end of the cwd is part of its name", async () => {
    using dir = tempDir("resolve-backslash-cwd", { "e\\/z": "" });

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const path = require("node:path");
         console.log(JSON.stringify([path.resolve("z"), path.resolve("."), path.relative("..", "z")]));`,
      ],
      env: bunEnv,
      cwd: path.join(String(dir), "e\\"),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    const cwd = fs.realpathSync(String(dir)) + "/e\\";
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([cwd + "/z", cwd, "e\\/z"]);
    expect(exitCode).toBe(0);
  });
});

test.skipIf(isWindows)("resolve cwd shortcuts throw when the working directory was removed", async () => {
  const script = `
    const assert = require("node:assert/strict");
    const fs = require("node:fs");
    const os = require("node:os");
    const path = require("node:path");
    const previous = process.cwd();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resolve-deleted-cwd-"));
    try {
      process.chdir(dir);
      fs.rmdirSync(dir);
      for (const args of [[], ["."], ["./"], ["", ""]]) {
        assert.throws(() => path.posix.resolve(...args), { code: "ENOENT" });
      }
      console.log("ok");
    } finally { process.chdir(previous); }
  `;
  await using child = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
});

test("a replaced cwd on another drive preserves the win32 relative tail", () => {
  const previous = process.cwd;
  // A per-drive cwd takes precedence on Windows, so use a drive without one.
  const drive = [..."CEFGHIJKLMNOPQRSTUVWXYZAB"].find(letter => !process.env["=" + letter + ":"]);
  expect(drive).toBeDefined();
  process.cwd = () => "D:\\base";
  try {
    expect(path.win32.resolve(drive + ":child")).toBe(drive + ":\\child");
  } finally {
    process.cwd = previous;
  }
});

test("a relative replaced cwd retains Node's two calls for a dot shortcut", () => {
  const previous = process.cwd;
  let calls = 0;
  process.cwd = () => {
    calls++;
    return "relative";
  };
  try {
    // On Windows, Node slices the POSIX cwd at the first slash (-1 when absent).
    expect(path.posix.resolve(".")).toBe(isWindows ? "e" : "relative");
    expect(calls).toBe(2);
  } finally {
    process.cwd = previous;
  }
});

test("relative compares both resolved paths without adding the native cwd", () => {
  const originalCwd = process.cwd;
  process.cwd = () => "virtual";
  try {
    expect(path.posix.relative("child", "/out")).toBe("../../out");
    expect(path.win32.relative("child", "/out")).toBe("\\out");
  } finally {
    process.cwd = originalCwd;
  }
});
