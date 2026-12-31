import { expect } from "bun:test";
import { chmodSync, copyFileSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isLinux, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { join } from "path";
import { findImages, imageHeader } from "../aot/cli/compiled-image";
import { run as runCommand } from "../aot/harness/run";
import { describe, test, unsupported } from "../aot/supported";

async function build(dir: string, executablePath: string) {
  const { stderr, exitCode } = await runCommand(
    [
      bunExe(),
      "build",
      "--compile",
      "--aot",
      "--compile-executable-path",
      executablePath,
      "entry.ts",
      "--outfile",
      "out",
    ],
    dir,
    { ...bunEnv, NO_COLOR: "1" },
  );
  return { stderr, exitCode };
}

const files = { "entry.ts": `const n: number = 1 + 1;\nconsole.log("answer", n);\n` };

// The note of the linker: name size 4, description size 20, NT_GNU_BUILD_ID, "GNU".
const buildIdNote = Buffer.from([4, 0, 0, 0, 20, 0, 0, 0, 3, 0, 0, 0, 0x47, 0x4e, 0x55, 0]);

describe.concurrent("--compile-executable-path", () => {
  test("--compile-executable-path with --aot takes another path to this Bun", async () => {
    using dir = tempDir("aot-executable-path-same", files);
    if (isWindows) copyFileSync(bunExe(), join(String(dir), "same-bun.exe"));
    else symlinkSync(bunExe(), join(String(dir), "same-bun.exe"));
    const { stderr, exitCode } = await build(String(dir), "./same-bun.exe");
    expect(stderr).not.toContain("error:");
    expect(exitCode).toBe(0);
    const { stdout, stderr: runStderr, exitCode: runExitCode } = await runCommand([join(String(dir), "out")]);
    expect({ stdout, stderr: runStderr }).toEqual({ stdout: "answer 2\n", stderr: "" });
    expect(runExitCode).toBe(0);
  });

  async function expectAnswer(dir: string) {
    const { stdout, stderr, exitCode } = await runCommand([join(dir, "out")]);
    expect({ stdout, stderr }).toEqual({ stdout: "answer 2\n", stderr: "" });
    expect(exitCode).toBe(0);
  }

  function findRuntimeDescription(file: Buffer): number {
    const magic = Buffer.from("BUNAOTRT", "latin1");
    // Bun's own code holds the same eight bytes as an immediate.
    for (let at = file.indexOf(magic); at >= 0; at = file.indexOf(magic, at + 1)) {
      if (at + 32 <= file.length && file.readUInt32LE(at + 8) === 32 + 4 * file.readUInt32LE(at + 12)) return at;
    }
    return -1;
  }

  const thisBun = isLinux && !unsupported ? readFileSync(bunExe()) : Buffer.alloc(0);
  const note = thisBun.indexOf(buildIdNote);
  const description = findRuntimeDescription(thisBun);
  const record = thisBun.indexOf(Buffer.from("BUNAOTHO\x38\0\0\0", "latin1"));
  const revision = record < 0 ? "" : thisBun.latin1Slice(record + 16, record + 56).replace(/\0+$/, "");

  function writeOther(dir: string, name: string, bytes: Buffer) {
    writeFileSync(join(dir, name), bytes);
    chmodSync(join(dir, name), 0o755);
  }

  test.skipIf(note < 0)("--compile-executable-path with --aot takes another link of the same run time", async () => {
    using dir = tempDir("aot-executable-path-another-link", files);
    const other = Buffer.from(thisBun);
    other[note + 16] ^= 0xff;
    writeOther(String(dir), "another-link", other);
    const { stderr, exitCode } = await build(String(dir), "./another-link");
    expect(stderr).not.toContain("error:");
    expect(exitCode).toBe(0);
    const out = readFileSync(join(String(dir), "out"));
    expect(out.subarray(note + 16, note + 32).equals(other.subarray(note + 16, note + 32))).toBe(true);
    await expectAnswer(String(dir));
  });

  test.skipIf(description < 0)(
    "--compile-executable-path with --aot refuses a run time that differs, and says in what",
    async () => {
      using dir = tempDir("aot-executable-path-differs", files);
      const other = Buffer.from(thisBun);
      const entries = description + 32 + 2 * 4;
      const here = other.readUInt32LE(entries);
      other.writeUInt32LE(here + 1, entries);
      writeOther(String(dir), "differs", other);
      const { stderr, exitCode } = await build(String(dir), "./differs");
      expect(stderr).toContain(
        `error: ./differs can't run code compiled by this Bun: the number of entries in the table of the run time is ${here + 1} there and ${here} here`,
      );
      expect(exitCode).toBe(1);
      expect(existsSync(join(String(dir), "out"))).toBe(false);
    },
  );

  test.skipIf(description < 0)(
    "--compile-executable-path with --aot refuses a run time that takes another version of the image format",
    async () => {
      using dir = tempDir("aot-executable-path-format-version", files);
      const other = Buffer.from(thisBun);
      const here = other.readUInt32LE(description + 28);
      other.writeUInt32LE(here + 1, description + 28);
      writeOther(String(dir), "format-version", other);
      const { stderr, exitCode } = await build(String(dir), "./format-version");
      expect(stderr).toContain(
        `error: ./format-version can't run code compiled by this Bun: the version of the image format is ${here + 1} there and ${here} here`,
      );
      expect(exitCode).toBe(1);
      expect(existsSync(join(String(dir), "out"))).toBe(false);
    },
  );

  test.skipIf(description < 0).each([
    ["the table of built-ins", 16],
    ["the table of native functions", 20],
  ])("--compile-executable-path with --aot refuses a Bun that differs in %s", async (name, offset) => {
    using dir = tempDir("aot-executable-path-table", files);
    const other = Buffer.from(thisBun);
    const table = other.indexOf(Buffer.from("BUNAOTTB\x18\0\0\0", "latin1"));
    expect(table).toBeGreaterThan(0);
    const here = other.readUInt32LE(table + offset);
    const there = (here ^ 1) >>> 0;
    other.writeUInt32LE(there, table + offset);
    writeOther(String(dir), "other-table", other);
    const { stderr, exitCode } = await build(String(dir), "./other-table");
    expect(stderr).toContain(
      `error: ./other-table can't run code compiled by this Bun: ${name} is ${there} there and ${here} here`,
    );
    expect(exitCode).toBe(1);
    expect(existsSync(join(String(dir), "out"))).toBe(false);
  });

  test.skipIf(!isLinux)("the description of the run time names the version of the image format", async () => {
    using dir = tempDir("aot-executable-path-names-format-version", files);
    const { stderr, exitCode } = await build(String(dir), bunExe());
    expect(stderr).not.toContain("error:");
    expect(exitCode).toBe(0);
    const out = readFileSync(join(String(dir), "out"));
    const versionsOfImages = findImages(out).map(at => out.readUInt32LE(at + imageHeader.formatVersion));
    const named = out.readUInt32LE(findRuntimeDescription(out) + 28);
    expect(named).toBeGreaterThan(0);
    expect(versionsOfImages).toEqual([named]);
  });

  test.skipIf(!revision)("--compile-executable-path with --aot refuses another revision of Bun", async () => {
    using dir = tempDir("aot-executable-path-revision", files);
    const other = Buffer.from(thisBun);
    const changed = (revision[0] === "f" ? "e" : "f") + revision.slice(1);
    other.write(changed, record + 16, "latin1");
    writeOther(String(dir), "revision", other);
    const { stderr, exitCode } = await build(String(dir), "./revision");
    expect(stderr).toContain(
      `error: ./revision can't run code compiled by this Bun: it is revision ${changed} of Bun and this is ${revision}`,
    );
    expect(stderr).toContain(
      "note: use a Bun built from the same sources with the same configuration. Pass it to --compile-executable-path",
    );
    expect(exitCode).toBe(1);
    expect(existsSync(join(String(dir), "out"))).toBe(false);
  });

  test.skipIf(!revision)("--compile-executable-path with --aot refuses other built-in modules", async () => {
    using dir = tempDir("aot-executable-path-builtin-modules", files);
    const other = Buffer.from(thisBun);
    const offsetOfPortableStamp = 44;
    const header = other.indexOf(Buffer.from("BUNBLTNS\x02\0\0\0", "latin1"));
    expect(header).toBeGreaterThan(0);
    other[header + offsetOfPortableStamp] ^= 0xff;
    writeOther(String(dir), "modules", other);
    const { stderr, exitCode } = await build(String(dir), "./modules");
    expect(stderr).toContain(
      "error: ./modules can't run code compiled by this Bun: its built-in modules have another text",
    );
    expect(exitCode).toBe(1);
    expect(existsSync(join(String(dir), "out"))).toBe(false);
  });

  test.skipIf(!revision)("Bun.build names its own option when it refuses another revision of Bun", async () => {
    using dir = tempDir("aot-executable-path-revision-api", {
      ...files,
      "build.ts": `const { logs } = await Bun.build({
  entrypoints: ["./entry.ts"],
  compile: { aot: true, executablePath: "./revision", outfile: "./out" },
  throw: false,
});
console.log(logs.map(log => log.message).join("\\n"));
`,
    });
    const other = Buffer.from(thisBun);
    other.write((revision[0] === "f" ? "e" : "f") + revision.slice(1), record + 16, "latin1");
    writeOther(String(dir), "revision", other);
    const { stdout, exitCode } = await runCommand([bunExe(), "build.ts"], String(dir));
    expect(stdout).toContain(
      "note: use a Bun built from the same sources with the same configuration. Pass it to compile.executablePath",
    );
    expect(exitCode).toBe(0);
    expect(existsSync(join(String(dir), "out"))).toBe(false);
  });

  test.skipIf(description < 0)(
    "--compile-executable-path with --aot refuses a Bun whose description it cannot read",
    async () => {
      using dir = tempDir("aot-executable-path-unreadable", files);
      const other = Buffer.from(thisBun);
      other[description] ^= 0xff;
      writeOther(String(dir), "unreadable", other);
      const { stderr, exitCode } = await build(String(dir), "./unreadable");
      expect(stderr).toContain(
        "error: ./unreadable can't run code compiled by this Bun: its description of the run time can't be read",
      );
      expect(exitCode).toBe(1);
      expect(existsSync(join(String(dir), "out"))).toBe(false);
    },
  );

  test.skipIf(note < 0)("--compile-executable-path with --aot rejects a Bun that has no build id", async () => {
    using dir = tempDir("aot-executable-path-unidentified", files);
    const other = Buffer.from(thisBun);
    other[note + 8] = 0;
    writeFileSync(join(String(dir), "no-build-id"), other);
    chmodSync(join(String(dir), "no-build-id"), 0o755);
    const { stderr, exitCode } = await build(String(dir), "./no-build-id");
    expect(stderr).toMatch(/^error: .*no-build-id/m);
    expect(exitCode).toBe(1);
    expect(existsSync(join(String(dir), "out"))).toBe(false);
  });

  test("--compile-executable-path with --aot refuses a file that is not a Bun", async () => {
    using dir = tempDir("aot-executable-path-other", { ...files, "no-bun": "#!/bin/sh\nexit 0\n" });
    const { stderr, exitCode } = await build(String(dir), "./no-bun");
    expect(stderr).toContain(
      "error: ./no-bun can't run code compiled by this Bun. It isn't a Bun executable, or it's a different version. Use the same version of Bun",
    );
    expect(exitCode).toBe(1);
    expect(existsSync(join(String(dir), "out"))).toBe(false);
  });

  test("--compile-executable-path with --aot names a file that does not exist", async () => {
    using dir = tempDir("aot-executable-path-missing", files);
    const { stderr, exitCode } = await build(String(dir), "./nothing");
    expect(stderr).toContain("error: failed to read executable for ");
    expect(stderr).toContain("ENOENT");
    expect(exitCode).toBe(1);
    expect(existsSync(join(String(dir), "out"))).toBe(false);
  });
});
