import { $ } from "bun";
import { beforeAll, describe, expect, test } from "bun:test";
import { isLinux, isPosix, isRoot, isWindows, tempDir, tempDirWithFiles } from "harness";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createTestBuilder } from "../util";
const TestBuilder = createTestBuilder(import.meta.path);

const fileExists = async (path: string): Promise<boolean> =>
  $`ls -d ${path}`.then(o => o.stdout.toString() === `${path}\n`);

$.nothrow();

test.skipIf(!isWindows)("a file below a device path is not a directory", async () => {
  using dir = tempDir("ls-device-path", { "a.txt": "" });
  const file = `\\\\.\\${dir}\\a.txt`;
  expect(await $`ls ${file}`.text()).toBe(`${file}\n`);
  expect((await $`cd ${file}`.quiet()).stderr.toString()).toBe(`cd: not a directory: ${file}\n`);
});

let tempdir: string;
let allFiles: string[] = [];

const sortedLsOutput = (s: string) =>
  s
    .split("\n")
    .map(s => s.trim().replaceAll("\\", "/"))
    .filter(
      s =>
        s.length > 0 &&
        // GNU coreutils prints out the current directory like:
        //
        // ```
        // .:
        // a b c
        // ```
        //
        // We probably should match this
        s !== ".:",
    )
    .sort();

describe.concurrent("bunshell ls", () => {
  beforeAll(async () => {
    tempdir = tempDirWithFiles("ls", {});
    await $`touch a b c; mkdir foo; touch foo/a foo/b foo/c`.quiet().throws(true).cwd(tempdir);

    allFiles = ["./foo:", "a", "a", "b", "b", "c", "c", "foo"];
  });

  describe("recursive", () => {
    test.if(isPosix)("node_modules", async () => {
      using dir = tempDir("ls-node_modules", {});
      const allNodeModuleFiles = makeNodeModules(String(dir));
      // The pool tasks of `ls -R` finish in a different order on each run. Each run has to print every line once.
      for (let run = 0; run < 2; run++) {
        const s = await Bun.$`ls -RA .`.quiet().throws(true).cwd(String(dir)).text();
        expect(sortedLsOutput(s)).toEqual(allNodeModuleFiles);
      }
    });

    test("basic", async () => {
      const s = await Bun.$`ls -RA .`.quiet().throws(true).cwd(tempdir).text();
      const lines = sortedLsOutput(s);
      expect(lines).toEqual(allFiles);
    });
  });

  describe("basic flags", () => {
    test("no arguments (current directory)", async () => {
      await TestBuilder.command`ls`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toEqual(["a", "b", "c", "foo"].sort()))
        .run();
    });

    test("-a flag shows all files including . and ..", async () => {
      await using tempdir = tempDir("ls-show-all", {});
      await $`touch .hidden regular; mkdir .hidden-dir`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls -a`
        .setTempdir(tempdir)
        .stdout(s => {
          expect(sortedLsOutput(s)).toContain(".");
          expect(sortedLsOutput(s)).toContain("..");
          expect(sortedLsOutput(s)).toContain(".hidden");
          expect(sortedLsOutput(s)).toContain(".hidden-dir");
        })
        .run();
    });

    test("-A flag shows almost all (excludes . and ..)", async () => {
      await using tempdir = tempDir("ls-almost-all", {});
      await $`touch .hidden regular`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls -A`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).not.toContain("."))
        .stdout(s => expect(sortedLsOutput(s)).not.toContain(".."))
        .stdout(s => expect(sortedLsOutput(s)).toContain(".hidden"))
        .stdout(s => expect(sortedLsOutput(s)).toContain("regular"))
        .run();
    });

    test("-d flag lists directories themselves", async () => {
      await TestBuilder.command`ls -d foo`.setTempdir(tempdir).stdout("foo\n").run();
    });

    // test("-1 flag lists one file per line", async () => {
    //   await TestBuilder.command`ls -1`
    //     .setTempdir(tempdir)
    //     .stdout(s => expect(s.split("\n").filter(l => l.trim())).toEqual(["a", "b", "c", "foo"]))
    //     .run();
    // });
  });

  describe("multiple arguments", () => {
    test("multiple files", async () => {
      await TestBuilder.command`ls a b c`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toEqual(["a", "b", "c"]))
        .run();
    });

    test("multiple directories", async () => {
      await using tempdir = tempDir("ls-multi-dirs", {});
      await $`mkdir dir1 dir2; touch dir1/file1 dir2/file2`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls dir1 dir2`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toEqual(["dir1:", "dir2:", "file1", "file2"]))
        .run();
    });

    test("mixed files and directories", async () => {
      await TestBuilder.command`ls a foo`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toEqual(["a", "foo:", "a", "b", "c"].sort()))
        .run();
    });
  });

  describe("edge cases", () => {
    test("empty directory", async () => {
      await using tempdir = tempDir("ls-empty", {});
      await $`mkdir empty`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls empty`.setTempdir(tempdir).stdout("").run();
    });

    test("directory with only hidden files using -a", async () => {
      await using tempdir = tempDir("ls-hidden-only-a", {});
      await $`mkdir hidden-only; touch hidden-only/.hidden1 hidden-only/.hidden2`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls -a hidden-only`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toEqual([".", "..", ".hidden1", ".hidden2"]))
        .run();
    });

    test("very long filename", async () => {
      await using tempdir = tempDir("ls-long-name", {});
      const longName = "a".repeat(100);
      await $`touch ${longName}`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toContain(longName))
        .run();
    });

    test("filename with spaces", async () => {
      await using tempdir = tempDir("ls-spaces", {});
      await $`touch "file with spaces"`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toContain("file with spaces"))
        .run();
    });

    test.if(isPosix)("filename with special characters", async () => {
      await using tempdir = tempDir("ls-special", {});
      await $`touch "file-with-!@#$%^&*()"`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toContain("file-with-!@#$%^&*()"))
        .run();
    });
  });

  describe("flag combinations", () => {
    test("-Ra flag (recursive + show all)", async () => {
      await using tempdir = tempDir("ls-ra", {});
      await $`mkdir sub; touch .hidden sub/.hidden-sub`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls -Ra`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toContain(".hidden"))
        .stdout(s => expect(sortedLsOutput(s)).toContain(".hidden-sub"))
        .run();
    });

    test("-RA flag (recursive + almost all)", async () => {
      await using tempdir = tempDir("ls-ra-caps", {});
      await $`mkdir sub; touch .hidden sub/.hidden-sub`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls -RA`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toContain(".hidden"))
        .stdout(s => expect(sortedLsOutput(s)).toContain(".hidden-sub"))
        .stdout(s => expect(sortedLsOutput(s)).not.toContain("."))
        .run();
    });

    test("-a and -A: last one wins (separate args)", async () => {
      using tempdir = tempDir("ls-aA-order", {
        ".hidden": "",
        "visible": "",
      });
      await TestBuilder.command`ls -a -A`
        .setTempdir(String(tempdir))
        .stdout(s => expect(sortedLsOutput(s)).toEqual([".hidden", "visible"]))
        .run();
      await TestBuilder.command`ls -A -a`
        .setTempdir(String(tempdir))
        .stdout(s => expect(sortedLsOutput(s)).toEqual([".", "..", ".hidden", "visible"]))
        .run();
    });

    test("-a and -A: last one wins (combined arg)", async () => {
      using tempdir = tempDir("ls-aA-combined", {
        ".hidden": "",
        "visible": "",
      });
      await TestBuilder.command`ls -aA`
        .setTempdir(String(tempdir))
        .stdout(s => expect(sortedLsOutput(s)).toEqual([".hidden", "visible"]))
        .run();
      await TestBuilder.command`ls -Aa`
        .setTempdir(String(tempdir))
        .stdout(s => expect(sortedLsOutput(s)).toEqual([".", "..", ".hidden", "visible"]))
        .run();
    });

    test("-d with multiple directories", async () => {
      await using tempdir = tempDir("ls-d-multi", {});
      await $`mkdir dir1 dir2`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls -d dir1 dir2`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toEqual(["dir1", "dir2"]))
        .run();
    });
  });

  // BSD systems refuse the sticky bit on a file.
  test.if(isLinux)("-l shows the setuid, setgid and sticky bits", async () => {
    const expected = {
      "4755": "-rwsr-xr-x",
      "2755": "-rwxr-sr-x",
      "1755": "-rwxr-xr-t",
      "7644": "-rwSr-Sr-T",
    };
    using dir = tempDir("ls-modes", Object.fromEntries(Object.keys(expected).map(mode => [mode, ""])));
    const seen = {};
    for (const mode in expected) {
      chmodSync(join(String(dir), mode), parseInt(mode, 8));
      seen[mode] = (await $`ls -l ${mode}`.cwd(String(dir)).text()).slice(0, 10);
    }
    expect(seen).toEqual(expected);
  });

  describe("errors", () => {
    TestBuilder.command`ls lskdjflksdjf`
      .stderr("ls: lskdjflksdjf: No such file or directory\n")
      .exitCode(1)
      .runAsTest("ls -R lskdjflksdjf");

    test("multiple non-existent files", async () => {
      await TestBuilder.command`ls nonexistent1 nonexistent2`
        .exitCode(1)
        .stderr(s => {
          expect(s).toContain("nonexistent1: No such file or directory");
          expect(s).toContain("nonexistent2: No such file or directory");
        })
        .ensureTempDir()
        .run();
    });

    test("mixed existent and non-existent files", async () => {
      await TestBuilder.command`ls a nonexistent`
        .setTempdir(tempdir)
        .exitCode(1)
        .stdout(s => expect(sortedLsOutput(s)).toContain("a"))
        .stderr(s => expect(s).toContain("nonexistent: No such file or directory"))
        .run();
    });

    test("invalid flag", async () => {
      await TestBuilder.command`ls -z`
        .exitCode(1)
        .stderr(s => expect(s).toContain("illegal option"))
        .run();
    });

    test("invalid combined flags", async () => {
      await TestBuilder.command`ls -az`
        .exitCode(1)
        .stderr(s => expect(s).toContain("illegal option"))
        .run();
    });

    test.if(isPosix && !isRoot)("permission denied directory", async () => {
      await using tempdir = tempDir("ls-permission", {});
      await $`mkdir restricted; chmod 000 restricted; ln -s restricted link-to-restricted`
        .quiet()
        .throws(true)
        .cwd(tempdir);
      await TestBuilder.command`ls restricted`
        .setTempdir(tempdir)
        .exitCode(1)
        .stderr(s => expect(s).toContain("Permission denied"))
        .run();
      // A symlink to a directory that cannot be opened reports the open
      // error. It is not listed by name like a symlink to a file.
      await TestBuilder.command`ls link-to-restricted`
        .setTempdir(tempdir)
        .exitCode(1)
        .stdout("")
        .stderr(s => expect(s).toContain("Permission denied"))
        .run();
      await $`chmod 755 restricted`.quiet().throws(true).cwd(tempdir); // cleanup
    });

    test.if(isPosix && !isRoot)("permission denied directory recursive", async () => {
      await using tempdir = tempDir("ls-permission-recursive", {});
      // Create 3-level deep directory structure with 3+ items per level
      await $`mkdir -p level1/level2/level3; 
               touch level1/file1 level1/file2 level1/file3;
               touch level1/level2/file4 level1/level2/file5 level1/level2/file6;
               touch level1/level2/level3/file7 level1/level2/level3/file8 level1/level2/level3/file9;
               chmod 000 level1/level2`
        .quiet()
        .throws(true)
        .cwd(tempdir);

      await TestBuilder.command`ls -R level1`
        .setTempdir(tempdir)
        .exitCode(1)
        .stdout(s => expect(sortedLsOutput(s)).toContain("file1"))
        .stdout(s => expect(sortedLsOutput(s)).toContain("file2"))
        .stdout(s => expect(sortedLsOutput(s)).toContain("file3"))
        .stderr(s => expect(s).toContain("Permission denied"))
        .run();

      await $`chmod 755 level1/level2`.quiet().throws(true).cwd(tempdir); // cleanup
    });

    // A dangling symlink named on the command line is listed by name, like
    // GNU and BSD ls. Only `ls` of a nonexistent path is an error.
    test.if(isPosix)("broken symlink file", async () => {
      await using tempdir = tempDir("ls-broken-symlink", {});
      await $`touch will-remove; ln -s will-remove broken-link; rm will-remove`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls broken-link`
        .exitCode(0)
        .stdout("broken-link\n")
        .stderr("")
        .setTempdir(tempdir)
        .run();
      await TestBuilder.command`ls -l broken-link`
        .exitCode(0)
        .stdout(s => {
          // symlink perms differ between Linux (0777) and macOS (0755)
          expect(s).toStartWith("lrwx");
          expect(s).toEndWith(" broken-link\n");
        })
        .stderr("")
        .setTempdir(tempdir)
        .run();
    });

    test.if(isPosix)("broken symlink directory", async () => {
      await using tempdir = tempDir("ls-broken-symlink", {});
      await $`mkdir will-remove; ln -s will-remove broken-link; rm -rf will-remove`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls broken-link`
        .exitCode(0)
        .stdout("broken-link\n")
        .stderr("")
        .setTempdir(tempdir)
        .run();
    });

    test.if(isPosix)("symlink loop", async () => {
      await using tempdir = tempDir("ls-symlink-loop", {});
      await $`ln -s loop loop`.quiet().throws(true).cwd(tempdir);
      await TestBuilder.command`ls loop`.exitCode(0).stdout("loop\n").stderr("").setTempdir(tempdir).run();
      await TestBuilder.command`ls loop/x`
        .exitCode(1)
        .stdout("")
        .stderr("ls: loop/x: Too many levels of symbolic links\n")
        .setTempdir(tempdir)
        .run();
    });

    test("operand whose path goes through a regular file", async () => {
      using tempdir = tempDir("ls-enotdir", { "f": "hello", "sub/a": "" });
      const notADirectory = (operand: string) => (s: string) => {
        expect(s).toStartWith(`ls: ${operand}: `);
        if (isPosix) expect(s).toBe(`ls: ${operand}: Not a directory\n`);
      };
      await TestBuilder.command`ls f/x`
        .exitCode(1)
        .stdout("")
        .stderr(notADirectory("f/x"))
        .setTempdir(String(tempdir))
        .run();
      await TestBuilder.command`ls -l f/x`
        .exitCode(1)
        .stdout("")
        .stderr(notADirectory("f/x"))
        .setTempdir(String(tempdir))
        .run();
      await TestBuilder.command`ls -d f/x`
        .exitCode(1)
        .stdout("")
        .stderr(notADirectory("f/x"))
        .setTempdir(String(tempdir))
        .run();
      await TestBuilder.command`ls f/x/y/z`
        .exitCode(1)
        .stdout("")
        .stderr(notADirectory("f/x/y/z"))
        .setTempdir(String(tempdir))
        .run();
      // The other operands are still listed.
      await TestBuilder.command`ls sub f/x`
        .exitCode(1)
        .stdout(s => expect(sortedLsOutput(s)).toEqual(["a", "sub:"]))
        .stderr(notADirectory("f/x"))
        .setTempdir(String(tempdir))
        .run();
      await TestBuilder.command`ls f f/x`
        .exitCode(1)
        .stdout("f\n")
        .stderr(notADirectory("f/x"))
        .setTempdir(String(tempdir))
        .run();
    });

    test("operand starting with a dot is not hidden", async () => {
      using tempdir = tempDir("ls-dot-operand", { ".hidden": "", "f": "hello" });
      await TestBuilder.command`ls .hidden`
        .exitCode(0)
        .stdout(".hidden\n")
        .stderr("")
        .setTempdir(String(tempdir))
        .run();
      await TestBuilder.command`ls -d .hidden`
        .exitCode(0)
        .stdout(".hidden\n")
        .stderr("")
        .setTempdir(String(tempdir))
        .run();
      await TestBuilder.command`ls ./f`.exitCode(0).stdout("./f\n").stderr("").setTempdir(String(tempdir)).run();
      await TestBuilder.command`ls -l ./f`
        .exitCode(0)
        .stdout(s => expect(s).toEndWith(" ./f\n"))
        .stderr("")
        .setTempdir(String(tempdir))
        .run();
    });

    test.if(isPosix)("broken symlink directory recursive", async () => {
      await using tempdir = tempDir("ls-broken-symlink", {});
      console.log("TEMPDIR", tempdir);
      await $`mkdir foo; cd foo; touch a b c; mkdir will-remove; ln -s will-remove broken-link; rm -rf will-remove`
        .quiet()
        .throws(true)
        .cwd(tempdir);
      await TestBuilder.command`ls -RA .`
        .setTempdir(tempdir)
        .stdout(s => expect(sortedLsOutput(s)).toEqual(["./foo:", "a", "b", "broken-link", "c", "foo"]))
        .run();
    });
  });
});

// Makes a tree like an installed node_modules folder: 164 packages, 504 folders (a pool task of `ls -R` each),
// 4118 files and 13 links, 8 levels deep. Returns the sorted lines that `ls -RA .` prints for it.
function makeNodeModules(root: string): string[] {
  const lines: string[] = [];
  const add = (path: string) => {
    lines.push(basename(path));
    return join(root, path);
  };
  const folder = (path: string, files: string[] = []) => {
    mkdirSync(add(path));
    lines.push(`./${path}:`);
    for (const name of files) writeFileSync(add(`${path}/${name}`), "");
  };
  const numbered = (count: number, name: string) => Array.from({ length: count }, (_, i) => `${name}-${i}.js`);
  const addPackage = (path: string, nested = 0) => {
    folder(path, ["package.json", "index.js", "README.md", "LICENSE", ".npmignore"]);
    folder(`${path}/lib`, numbered(12, "module"));
    folder(`${path}/dist`, numbered(6, "chunk"));
    if (nested > 0) {
      folder(`${path}/node_modules`);
      addPackage(`${path}/node_modules/dependency`, nested - 1);
    }
  };

  for (const name of ["package.json", "bun.lock"]) writeFileSync(add(name), "");
  folder("node_modules");
  folder("node_modules/.bin");
  folder("node_modules/@scope");
  for (let i = 0; i < 140; i++) addPackage(`node_modules/package-${i}`, i < 4 ? 2 : 0);
  for (let i = 0; i < 16; i++) addPackage(`node_modules/@scope/package-${i}`);
  for (let i = 0; i < 13; i++) symlinkSync(`../package-${i}/index.js`, add(`node_modules/.bin/package-${i}`));
  // `bun_sys::dir_iterator` reads 8192 bytes at a time and an entry takes 32 or more, so this folder takes two reads.
  folder("node_modules/package-0/lib/rules", numbered(344, "rule"));
  return lines.sort();
}
