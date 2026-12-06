import { describe, expect, test } from "bun:test";
import { existsSync, promises as fs } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";

// PE optional-header Subsystem values
const IMAGE_SUBSYSTEM_WINDOWS_GUI = 2;
const IMAGE_SUBSYSTEM_WINDOWS_CUI = 3;

// Read the Subsystem field from a PE32+ optional header.
// Layout: e_lfanew at DOS+0x3C points to "PE\0\0" (4 bytes), followed by the
// 20-byte COFF header, then the optional header whose Subsystem is at +68.
// The whole header fits in the first page, so read 4 KiB instead of the full exe.
async function readPESubsystem(path: string): Promise<number> {
  const data = await Bun.file(path).slice(0, 4096).bytes();
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const peOffset = view.getUint32(0x3c, true);
  return view.getUint16(peOffset + 24 + 68, true);
}

// Helper to ensure executable cleanup
function cleanup(outfile: string) {
  return {
    [Symbol.asyncDispose]: async () => {
      try {
        await fs.rm(outfile, { force: true });
      } catch {}
    },
  };
}

// Drain stdout/stderr and assert the build succeeded. These tests run
// concurrently and spawn many `bun build --compile` processes from the same
// cwd; asserting on the combined object means a flake shows the real stderr
// instead of just "Expected: 0, Received: 1".
async function expectBuildOk(proc: Bun.Subprocess<"ignore", "pipe", "pipe">) {
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return { stdout, stderr, exitCode };
}

// Read all VersionInfo fields in a single PowerShell invocation (spawning
// powershell is ~0.5-1s on CI). Forcing [Console]::OutputEncoding makes the
// read independent of the per-console output code page, which another process
// on the same console can flip off UTF-8.
async function readVersionInfo(outfile: string) {
  const fields = [
    "ProductName",
    "CompanyName",
    "FileDescription",
    "LegalCopyright",
    "ProductVersion",
    "FileVersion",
    "OriginalFilename",
  ];
  await using proc = Bun.spawn({
    cmd: [
      "powershell",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ` +
        `(Get-Item -LiteralPath '${outfile.replaceAll("'", "''")}').VersionInfo | ` +
        `Select-Object ${fields.join(",")} | ConvertTo-Json -Compress`,
    ],
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const info = JSON.parse(stdout) as Record<string, string | null>;
  for (const k of fields) info[k] ??= "";
  return info as Record<string, string>;
}

const windowsTarget = process.arch === "arm64" ? "bun-windows-aarch64" : "bun-windows-x64";

// https://github.com/oven-sh/bun/issues/19916
describe.skipIf(!isWindows).concurrent("--windows-hide-console", () => {
  // The default-target console-subsystem baseline is asserted inside
  // "Windows compile metadata > CLI flags > all metadata flags via CLI" to
  // avoid a redundant full --compile.

  test("CLI flag sets GUI subsystem", async () => {
    using dir = tempDir("windows-subsystem-gui-cli", {
      "app.js": `require("fs").writeFileSync(process.argv[2], "ran");`,
    });
    const outfile = join(String(dir), "gui.exe");
    await using _cleanup = cleanup(outfile);

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "build",
        "--compile",
        "--windows-hide-console",
        join(String(dir), "app.js"),
        "--outfile",
        outfile,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    await expectBuildOk(proc);

    expect(await readPESubsystem(outfile)).toBe(IMAGE_SUBSYSTEM_WINDOWS_GUI);

    // The resulting GUI-subsystem exe still has to be a valid, runnable PE.
    // A GUI process has no console, so assert via a file side effect + exit code.
    const marker = join(String(dir), "marker.txt");
    await using run = Bun.spawn({ cmd: [outfile, marker], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [, , runExit] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
    expect(await Bun.file(marker).text()).toBe("ran");
    expect(runExit).toBe(0);
  });

  test("Bun.build() hideConsole sets GUI subsystem", async () => {
    using dir = tempDir("windows-subsystem-gui-api", {
      "app.js": `console.log("gui");`,
    });

    const result = await Bun.build({
      entrypoints: [join(String(dir), "app.js")],
      outdir: String(dir),
      compile: {
        target: windowsTarget,
        outfile: "gui-api.exe",
        windows: { hideConsole: true },
      },
    });
    expect(result.success).toBe(true);

    const outfile = result.outputs[0].path;
    await using _cleanup = cleanup(outfile);
    expect(await readPESubsystem(outfile)).toBe(IMAGE_SUBSYSTEM_WINDOWS_GUI);
  });

  // The "GUI subsystem survives the rescle metadata pass" case is asserted
  // inside "Combined > metadata with --windows-hide-console" below, which
  // builds the same flag combination and checks both Subsystem and VersionInfo.
});

describe.skipIf(!isWindows).concurrent("Windows compile metadata", () => {
  describe("CLI flags", () => {
    test("all metadata flags via CLI", async () => {
      using dir = tempDir("windows-metadata-cli", {
        "app.js": `console.log("Test app with metadata");`,
      });

      const outfile = join(String(dir), "app-with-metadata.exe");

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          join(String(dir), "app.js"),
          "--outfile",
          outfile,
          "--windows-title",
          "My Application",
          "--windows-publisher",
          "Test Company Inc",
          "--windows-version",
          "1.2.3.4",
          "--windows-description",
          "A test application with metadata",
          "--windows-copyright",
          "Copyright © 2024 Test Company Inc",
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      await expectBuildOk(proc);

      // No --windows-hide-console here, so the default build must stay a
      // console (CUI) subsystem even after the rescle metadata pass.
      expect(await readPESubsystem(outfile)).toBe(IMAGE_SUBSYSTEM_WINDOWS_CUI);

      // OriginalFilename must be cleared (not "bun.exe") even with every
      // metadata field set; this is the "Original Filename removal" coverage.
      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductName: "My Application",
        CompanyName: "Test Company Inc",
        FileDescription: "A test application with metadata",
        LegalCopyright: "Copyright © 2024 Test Company Inc",
        ProductVersion: "1.2.3.4",
        FileVersion: "1.2.3.4",
        OriginalFilename: "",
      });
    });

    test("partial metadata flags", async () => {
      using dir = tempDir("windows-metadata-partial", {
        "app.js": `console.log("Partial metadata test");`,
      });

      const outfile = join(String(dir), "app-partial.exe");

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          join(String(dir), "app.js"),
          "--outfile",
          outfile,
          "--windows-title",
          "Simple App",
          "--windows-version",
          "10.20.30.40",
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      await expectBuildOk(proc);

      // OriginalFilename must also be cleared with only a subset of flags.
      // Version input "10.20.30.40" (multi-digit 4-part) round-trips unchanged.
      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductName: "Simple App",
        CompanyName: "Oven",
        ProductVersion: "10.20.30.40",
        FileVersion: "10.20.30.40",
        OriginalFilename: "",
      });
    });

    test("windows flags without --compile should error", async () => {
      using dir = tempDir("windows-no-compile", {
        "app.js": `console.log("test");`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", join(String(dir), "app.js"), "--windows-title", "Should Fail"],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr).toContain("--windows-title requires --compile");
      expect(exitCode).not.toBe(0);
    });

    test("windows flags with non-Windows target should error", async () => {
      using dir = tempDir("windows-wrong-target", {
        "app.js": `console.log("test");`,
      });

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          "--target",
          "bun-linux-x64",
          join(String(dir), "app.js"),
          "--windows-title",
          "Should Fail",
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      // Windows flags require a Windows compile target
      expect(stderr.toLowerCase()).toContain("windows compile target");
      expect(exitCode).not.toBe(0);
    });
  });

  describe("Bun.build() API", () => {
    test("all metadata via Bun.build()", async () => {
      using dir = tempDir("windows-metadata-api", {
        "app.js": `console.log("API metadata test");`,
      });

      const result = await Bun.build({
        entrypoints: [join(String(dir), "app.js")],
        outdir: String(dir),
        compile: {
          target: windowsTarget,
          outfile: "app-api.exe",
          windows: {
            title: "API App",
            publisher: "API Company",
            version: "65535.65535.65535.65535",
            description: "Built with Bun.build API",
            copyright: "© 2024 API Company",
          },
        },
      });

      expect(result.success).toBe(true);
      expect(result.outputs.length).toBe(1);

      const outfile = result.outputs[0].path;
      // Version "65535.65535.65535.65535" (u16 max per part) round-trips; pairs
      // with the invalid "65536.0.0.0" case below as the valid-side fence post.
      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductName: "API App",
        CompanyName: "API Company",
        FileDescription: "Built with Bun.build API",
        LegalCopyright: "© 2024 API Company",
        ProductVersion: "65535.65535.65535.65535",
        FileVersion: "65535.65535.65535.65535",
        OriginalFilename: "",
      });
    });

    test("partial metadata via Bun.build()", async () => {
      using dir = tempDir("windows-metadata-api-partial", {
        "app.js": `console.log("Partial API test");`,
      });

      const result = await Bun.build({
        entrypoints: [join(String(dir), "app.js")],
        outdir: String(dir),
        compile: {
          target: windowsTarget,
          outfile: "partial-api.exe",
          windows: {
            title: "Partial App",
            version: "1.2",
          },
        },
      });

      expect(result.success).toBe(true);

      const outfile = result.outputs[0].path;
      // Version input "1.2" (2-part) is zero-padded to 4 parts.
      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductName: "Partial App",
        ProductVersion: "1.2.0.0",
        FileVersion: "1.2.0.0",
        OriginalFilename: "",
      });
    });

    test("relative outdir with compile", async () => {
      using dir = tempDir("windows-relative-outdir", {
        "app.js": `console.log("Relative outdir test");`,
      });

      const result = await Bun.build({
        entrypoints: [join(String(dir), "app.js")],
        outdir: "./out",
        compile: {
          target: windowsTarget,
          outfile: "relative.exe",
          windows: {
            title: "Relative Path App",
          },
        },
      });

      expect(result.success).toBe(true);
      expect(result.outputs.length).toBe(1);

      const outfile = result.outputs[0].path;
      await using _cleanup = cleanup(outfile);
      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductName: "Relative Path App",
        OriginalFilename: "",
      });
    });
  });

  describe("Version string formats", () => {
    // The normalization of each accepted arity is asserted on the binaries the
    // surrounding tests already build, so only the "--windows-version with no
    // other metadata" path needs its own compile here:
    //   1           -> 1.0.0.0          (this test)
    //   1.2         -> 1.2.0.0          (Bun.build API > partial metadata)
    //   1.2.3       -> 1.2.3.0          (Combined > metadata with --windows-hide-console)
    //   1.2.3.4     -> 1.2.3.4          (CLI flags > all metadata flags via CLI)
    //   10.20.30.40 -> 10.20.30.40      (CLI flags > partial metadata flags)
    //   65535.65535.65535.65535 -> same (Bun.build API > all metadata; u16 max)
    test("--windows-version alone zero-pads to four parts", async () => {
      using dir = tempDir("windows-version-alone", {
        "app.js": `console.log("Version test");`,
      });

      const outfile = join(String(dir), "version-test.exe");

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          join(String(dir), "app.js"),
          "--outfile",
          outfile,
          "--windows-version",
          "1",
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      await expectBuildOk(proc);

      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductVersion: "1.0.0.0",
        FileVersion: "1.0.0.0",
        OriginalFilename: "",
      });
    });

    test.each([
      { version: "not.a.version" },
      { version: "1.2.3.4.5" },
      { version: "1.-2.3.4" },
      { version: "65536.0.0.0" }, // > 65535
      { version: "" },
      { version: ".1" },
    ])("invalid version format should error gracefully: $version", async ({ version }) => {
      // InvalidVersionFormat is raised *before* rescle touches the output, so
      // we can compile against a ~128 KiB minimal PE template instead of
      // cloning the full debug bun.exe.
      using dir = tempDir("windows-invalid-version", {
        "app.js": `console.log("Invalid version test");`,
      });
      const tmplPath = join(String(dir), "template.exe");
      await Bun.write(tmplPath, minimalPE64Template());

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          "--compile-executable-path",
          tmplPath,
          join(String(dir), "app.js"),
          "--outfile",
          join(String(dir), "test.exe"),
          "--windows-version",
          version,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toContain("InvalidVersionFormat");
      expect(exitCode).not.toBe(0);
    });
  });

  describe("Edge cases", () => {
    test("long strings in metadata", async () => {
      using dir = tempDir("windows-long-strings", {
        "app.js": `console.log("Long strings test");`,
      });

      const longString = Buffer.alloc(255, "A").toString();
      const outfile = join(String(dir), "long-strings.exe");

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          join(String(dir), "app.js"),
          "--outfile",
          outfile,
          "--windows-title",
          longString,
          "--windows-description",
          longString,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      await expectBuildOk(proc);

      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductName: longString,
        FileDescription: longString,
      });
    });

    // Every --windows-* string field flows through the same
    // `to_utf16_alloc_for_real` -> `VersionInfo::set_string` wide-string path,
    // so a single build that mixes Latin-1 symbols, ASCII punctuation, BMP CJK
    // and surrogate-pair emoji round-tripping across the four fields covers the
    // same encoding surface as two separate compiles would.
    test("unicode and special characters in metadata", async () => {
      using dir = tempDir("windows-unicode-special", {
        "app.js": `console.log("Unicode + special chars test");`,
      });

      const outfile = join(String(dir), "unicode-special.exe");

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          join(String(dir), "app.js"),
          "--outfile",
          outfile,
          "--windows-title",
          "App™ with® Special© アプリケーション",
          "--windows-publisher",
          "Company & Co. 会社名",
          "--windows-description",
          "Test \"quotes\" and 'apostrophes' 🚀 🎉",
          "--windows-copyright",
          "© 2024 <Company> 世界",
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      await expectBuildOk(proc);

      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductName: "App™ with® Special© アプリケーション",
        CompanyName: "Company & Co. 会社名",
        FileDescription: "Test \"quotes\" and 'apostrophes' 🚀 🎉",
        LegalCopyright: "© 2024 <Company> 世界",
      });
    });

    test("empty strings in metadata", async () => {
      using dir = tempDir("windows-empty-strings", {
        "app.js": `console.log("Empty strings test");`,
      });

      const outfile = join(String(dir), "empty.exe");

      // Empty strings should be treated as not provided
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          join(String(dir), "app.js"),
          "--outfile",
          outfile,
          "--windows-title",
          "",
          "--windows-description",
          "",
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      await expectBuildOk(proc);

      // rescle skips empty title/description but still clears
      // OriginalFilename unconditionally, so asserting on it proves the
      // metadata pass ran (and that the output is a readable PE).
      expect(await readVersionInfo(outfile)).toMatchObject({ OriginalFilename: "" });
    });
  });

  describe("Combined with other compile options", () => {
    test("metadata with --windows-hide-console", async () => {
      using dir = tempDir("windows-metadata-hide-console", {
        "app.js": `console.log("Hidden console test");`,
      });

      const outfile = join(String(dir), "hidden-with-metadata.exe");

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          join(String(dir), "app.js"),
          "--outfile",
          outfile,
          "--windows-hide-console",
          "--windows-title",
          "Hidden Console App",
          "--windows-version",
          "1.2.3",
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      await expectBuildOk(proc);

      // rescle must not undo the GUI subsystem patch inject() applied.
      expect(await readPESubsystem(outfile)).toBe(IMAGE_SUBSYSTEM_WINDOWS_GUI);
      // Version input "1.2.3" (3-part) is zero-padded to 4 parts.
      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductName: "Hidden Console App",
        ProductVersion: "1.2.3.0",
        FileVersion: "1.2.3.0",
      });
    });

    test("metadata with --windows-icon", async () => {
      // Create a simple .ico file (minimal valid ICO header)
      const icoHeader = Buffer.from([
        0x00,
        0x00, // Reserved
        0x01,
        0x00, // Type (1 = ICO)
        0x01,
        0x00, // Count (1 image)
        0x10, // Width (16)
        0x10, // Height (16)
        0x00, // Color count
        0x00, // Reserved
        0x01,
        0x00, // Color planes
        0x20,
        0x00, // Bits per pixel
        0x68,
        0x01,
        0x00,
        0x00, // Size
        0x16,
        0x00,
        0x00,
        0x00, // Offset
      ]);

      using dir = tempDir("windows-metadata-icon", {
        "app.js": `console.log("Icon test");`,
        "icon.ico": icoHeader,
      });

      const outfile = join(String(dir), "icon-with-metadata.exe");

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          join(String(dir), "app.js"),
          "--outfile",
          outfile,
          "--windows-icon",
          join(String(dir), "icon.ico"),
          "--windows-title",
          "App with Icon",
          "--windows-version",
          "2.0.0.0",
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      await expectBuildOk(proc);

      expect(await readVersionInfo(outfile)).toMatchObject({
        ProductName: "App with Icon",
        ProductVersion: "2.0.0.0",
      });

      const group = Buffer.concat([icoHeader.subarray(0, 18), u16(1)]);
      const resources = readResources(await fs.readFile(outfile));
      expect(resources.filter(([type]) => type === RT_ICON || type === RT_GROUP_ICON)).toEqual([
        [RT_ICON, 1, 1033, Buffer.alloc(0x168)], // The file ends before the image.
        [RT_GROUP_ICON, "IDI_MYICON", 1033, group],
        [RT_GROUP_ICON, 1, 1033, group],
      ]);
    });
  });
});

const RT_ICON = 3;
const RT_STRING = 6;
const RT_RCDATA = 10;
const RT_GROUP_ICON = 14;
const RT_VERSION = 16;

type Resource = [type: number | string, name: number | string, language: number, data: Buffer];

const u16 = (...values: number[]) => Buffer.from(new Uint16Array(values).buffer);
const u32 = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
const utf16 = (text: string) => Buffer.from(text, "utf16le");
const aligned = (bytes: Buffer, to: number) => Buffer.concat([bytes, Buffer.alloc(-bytes.length & (to - 1))]);

// `minimalPE64Template()` and a .rsrc section. `resources` is sorted like a resource directory: strings, then numbers.
function templateWith(resources: Resource[]): Buffer {
  const pe = minimalPE64Template();
  const optOff = 64 + 24;
  const rva = pe.readUInt32LE(optOff + 240 + 12) + pe.readUInt32LE(optOff + 240 + 8); // the end of .text
  let section = Buffer.alloc(0);
  const append = (bytes: Buffer) => {
    const offset = section.length;
    section = aligned(Buffer.concat([section, bytes]), 8);
    return offset;
  };
  const directory = (rows: Resource[], level: 0 | 1 | 2): number => {
    const keys = [...new Set(rows.map(row => row[level]))];
    const strings = keys.filter(key => typeof key === "string").length;
    const offset = append(
      Buffer.concat([u32(0, 0, 0), u16(strings, keys.length - strings), Buffer.alloc(8 * keys.length)]),
    );
    keys.forEach((key, i) => {
      const below = rows.filter(row => row[level] === key);
      const name = typeof key === "string" ? 2 ** 31 + append(Buffer.concat([u16(key.length), utf16(key)])) : key;
      const target =
        level === 2
          ? append(u32(rva + append(below[0][3]), below[0][3].length, 0, 0))
          : 2 ** 31 + directory(below, (level + 1) as 1 | 2);
      u32(name, target).copy(section, offset + 16 + 8 * i);
    });
    return offset;
  };
  directory(resources, 0);

  const raw = aligned(section, 512);
  const header = optOff + 240 + 40;
  pe.writeUInt16LE(2, 64 + 6); // NumberOfSections
  pe.writeUInt32LE(rva + aligned(raw, 4096).length, optOff + 56); // SizeOfImage
  u32(rva, section.length).copy(pe, optOff + 112 + 2 * 8); // Resource directory
  pe.write(".rsrc", header, "latin1");
  u32(section.length, rva, raw.length, pe.length, 0, 0, 0, 0x40000040).copy(pe, header + 8);
  return Buffer.concat([pe, raw]);
}

function readResources(pe: Buffer): Resource[] {
  const peOff = pe.readUInt32LE(0x3c);
  const shOff = peOff + 24 + pe.readUInt16LE(peOff + 20);
  const toOffset = (rva: number) => {
    for (let o = shOff + 40 * (pe.readUInt16LE(peOff + 6) - 1); ; o -= 40) {
      if (pe.readUInt32LE(o + 12) <= rva) return rva - pe.readUInt32LE(o + 12) + pe.readUInt32LE(o + 20);
    }
  };
  const section = pe.subarray(toOffset(pe.readUInt32LE(peOff + 24 + 112 + 2 * 8)));
  const entries = (offset: number) =>
    Array.from({ length: section.readUInt16LE(offset + 12) + section.readUInt16LE(offset + 14) }, (_, i) => {
      const name = section.readUInt32LE(offset + 16 + 8 * i);
      const text = name - 2 ** 31 + 2;
      return {
        key: text > 0 ? section.toString("utf16le", text, text + 2 * section.readUInt16LE(text - 2)) : name,
        target: section.readUInt32LE(offset + 20 + 8 * i) % 2 ** 31,
      };
    });
  return entries(0).flatMap(type =>
    entries(type.target).flatMap(name =>
      entries(name.target).map(({ key, target }): Resource => {
        const start = toOffset(section.readUInt32LE(target));
        const data = Buffer.from(pe.subarray(start, start + section.readUInt32LE(target + 4)));
        return [type.key, name.key, key as number, data];
      }),
    ),
  );
}

function versionNode(key: string, type: number, valueLength: number, ...parts: Buffer[]): Buffer {
  let node = Buffer.concat([u16(0, valueLength, type), utf16(key + "\0")]);
  for (const part of parts) node = Buffer.concat([aligned(node, 4), part]);
  node.writeUInt16LE(node.length);
  return node;
}

function versionInfo(strings: Record<string, string>, translations = u16(0x409, 1200), version = [1, 2]): Buffer {
  const nodes = Object.entries(strings).map(([key, value]) => versionNode(key, 1, value.length, utf16(value)));
  const value = translations.length ? [translations] : [];
  return versionNode(
    "VS_VERSION_INFO",
    0,
    52,
    u32(0xfeef04bd, 0x10000, ...version, ...version, 0x3f, 0, 4, 1, 0, 0, 0),
    versionNode("StringFileInfo", 1, 0, versionNode("040904b0", 1, 0, ...nodes)),
    versionNode("VarFileInfo", 1, 0, versionNode("Translation", 0, translations.length, ...value)),
  );
}

// An .ico file, and the RT_GROUP_ICON that describes it.
function icon(...images: Buffer[]) {
  const entry = (i: number) =>
    Buffer.concat([Buffer.from([16 << i, 16 << i, 0, 0]), u16(1, 32), u32(images[i].length)]);
  let offset = 6 + 16 * images.length;
  const offsets = images.map(image => (offset += image.length) - image.length);
  const header = u16(0, 1, images.length);
  return {
    file: Buffer.concat([header, ...images.flatMap((_, i) => [entry(i), u32(offsets[i])]), ...images]),
    group: Buffer.concat([header, ...images.flatMap((_, i) => [entry(i), u16(i + 1)])]),
  };
}

// What ties an executable to its en-US .mui file, as in where.exe, with RT_VERSION in both.
function muiConfig(file: "exe" | "mui"): Resource {
  const types = Buffer.concat([utf16("MUI"), Buffer.alloc(10), u32(RT_VERSION, 0)]);
  const lists = file === "exe" ? [0xa0, 14, 0xb0, 4, 0, 0, 0xb8, 12] : [0, 0, 0, 0, 0xa0, 12, 0, 0];
  const config = Buffer.concat([
    u32(0xfecdfecd, 0, 0x10000, 0, file === "exe" ? 0x11 : 0x12, 0, file === "exe" ? 2 : 0),
    Buffer.alloc(32, 1), // checksums
    Buffer.alloc(24),
    u32(0x88, 14, 0x98, 4, ...lists, 0),
    ...(file === "exe" ? [types, types] : [types]),
    utf16("en-US\0\0\0"),
  ]);
  config.writeUInt32LE(config.length, 4);
  return ["MUI", 1, 1033, config];
}

describe.skipIf(!isWindows).concurrent("resources of the template", () => {
  async function compile(resources: Resource[], flags: string[], files: Record<string, Buffer> = {}) {
    using dir = tempDir("windows-resources", { "app.js": "", "template.exe": templateWith(resources), ...files });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "--compile-executable-path=template.exe", "app.js", ...flags],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    const exe = join(String(dir), "app.exe");
    return { stderr, exitCode, resources: existsSync(exe) ? readResources(await fs.readFile(exe)) : [] };
  }

  const plain: Resource = [RT_VERSION, 1, 1033, versionInfo({})];
  const titled: Resource = [RT_VERSION, 1, 1033, versionInfo({ ProductName: "T\0", OriginalFilename: "\0" })];

  test("the first language is edited, and every string that stays gets a second NUL", async () => {
    const result = await compile(
      [
        [RT_VERSION, 1, 1031, versionInfo({ Comments: "a\0", FileVersion: "0\0", OriginalFilename: "b\0" })],
        [RT_VERSION, 1, 1033, versionInfo({ CompanyName: "c\0" })],
      ],
      ["--windows-publisher=P", "--windows-version=3.4.5"],
    );
    const edited = {
      Comments: "a\0\0",
      FileVersion: "3.4.5.0\0",
      OriginalFilename: "\0",
      CompanyName: "P\0",
      ProductVersion: "3.4.5.0\0",
    };
    expect(result).toEqual({
      stderr: "",
      exitCode: 0,
      resources: [
        [RT_VERSION, 1, 1031, versionInfo(edited, undefined, [0x3_0004, 0x5_0000])],
        [RT_VERSION, 1, 1033, versionInfo({ CompanyName: "c\0\0" })],
      ],
    });
  });

  test("a template without a version gets one", async () => {
    const data: Resource = [RT_RCDATA, 1, 1031, Buffer.from("data")];
    const version = versionInfo({ ProductName: "T\0", OriginalFilename: "\0" });
    u32(0xfeef04bd, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0).copy(version, 40);
    expect(await compile([data], ["--windows-title=T"])).toEqual({
      stderr: "",
      exitCode: 0,
      resources: [data, [RT_VERSION, 1, 1033, version]],
    });
  });

  test("the version is read from the .mui file that Windows picks", async () => {
    const mui = templateWith([muiConfig("mui"), [RT_VERSION, 1, 1033, versionInfo({ Comments: "a\0" })]]);
    expect(await compile([muiConfig("exe"), plain], ["--windows-title=T"], { "en-US/app.exe.mui": mui })).toEqual({
      stderr: "",
      exitCode: 0,
      resources: [
        muiConfig("exe"),
        [RT_VERSION, 1, 1033, versionInfo({ Comments: "a\0\0", ProductName: "T\0", OriginalFilename: "\0" })],
      ],
    });
  });

  test("the icon goes to the first language that has an image or a group", async () => {
    const old = icon(Buffer.from("old")).group;
    const { file, group } = icon(Buffer.from("new"));
    const template: Resource[] = [
      [RT_ICON, 1, 1031, Buffer.from("alt")],
      [RT_ICON, 1, 1033, Buffer.from("old")],
      [RT_GROUP_ICON, 5, 1033, old],
      [RT_GROUP_ICON, 6, 1031, old],
      plain,
    ];
    expect(await compile(template, ["--windows-icon=a.ico", "--windows-title=T"], { "a.ico": file })).toEqual({
      stderr: "",
      exitCode: 0,
      resources: [
        [RT_ICON, 1, 1031, Buffer.from("new")],
        template[1],
        template[2],
        [RT_GROUP_ICON, 6, 1031, group],
        titled,
      ],
    });
  });

  test.each([
    { count: 0, translations: u16() },
    { count: 3, translations: u16(0x409, 1200, 0x407, 1252, 0x411, 932) },
  ])("$count translations stay", async ({ translations }) => {
    expect(await compile([[RT_VERSION, 1, 1033, versionInfo({}, translations)]], ["--windows-title=T"])).toEqual({
      stderr: "",
      exitCode: 0,
      resources: [[RT_VERSION, 1, 1033, versionInfo({ ProductName: "T\0", OriginalFilename: "\0" }, translations)]],
    });
  });

  test("string tables and RCDATA are left alone", async () => {
    const others: Resource[] = [
      [RT_STRING, 1, 1033, Buffer.concat([u16(4), utf16("a\0b\0"), Buffer.alloc(30)])],
      [RT_RCDATA, 1, 1031, Buffer.from("deutsch")],
      [RT_RCDATA, 1, 1033, Buffer.from("english")],
    ];
    expect(await compile([...others, plain], ["--windows-title=T"])).toEqual({
      stderr: "",
      exitCode: 0,
      resources: [...others, titled],
    });
  });

  test("the group has all 32 bits of the size of an image", async () => {
    const images = [Buffer.alloc(100, 1), Buffer.alloc(70_000, 2)];
    const { file, group } = icon(...images);
    const template: Resource[] = [
      [RT_ICON, 1, 1033, Buffer.from("old")],
      [RT_GROUP_ICON, 7, 1033, icon(Buffer.from("old")).group],
      plain,
    ];
    expect(await compile(template, ["--windows-icon=a.ico", "--windows-title=T"], { "a.ico": file })).toEqual({
      stderr: "",
      exitCode: 0,
      resources: [
        [RT_ICON, 1, 1033, images[0]],
        [RT_ICON, 2, 1033, images[1]],
        [RT_GROUP_ICON, 7, 1033, group],
        titled,
      ],
    });
  });

  // https://github.com/oven-sh/bun/issues/32428
  // https://github.com/oven-sh/bun/issues/49683
  test.each([
    { before: ["IDI_MYICON"], after: { IDI_MYICON: "new", 1: "new" } },
    { before: ["IDI_MYICON", 0], after: { IDI_MYICON: "new", 0: "new" } },
    { before: ["A", "B", 2, 3], after: { A: "new", B: "old", 2: "new", 3: "old" } },
    { before: [], after: { 1: "new" } },
  ])("--windows-icon with the groups $before", async ({ before, after }) => {
    const old = icon(Buffer.from("old")).group;
    const { file, group } = icon(Buffer.from("small"), Buffer.from("large"));
    const template = before.map((name): Resource => [RT_GROUP_ICON, name, 1033, old]);
    const { resources, ...rest } = await compile(
      [[RT_ICON, 1, 1033, Buffer.from("old")], ...template, plain],
      ["--windows-icon=a.ico"],
      { "a.ico": file },
    );
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    const groups = resources.filter(([type]) => type === RT_GROUP_ICON);
    const which = (data: Buffer) => (data.equals(group) ? "new" : data.equals(old) ? "old" : data);
    expect(Object.fromEntries(groups.map(([, name, , data]) => [name, which(data)]))).toEqual(after);
  });

  test.each([
    { image: 1031, name: 5, language: 1033, written: [1, 1031] },
    { image: 1031, name: "A", language: 1033, written: [1, 1031] },
    { image: 1033, name: 5, language: 1031, written: [5, 1031] },
  ])("--windows-icon with an image in $image and the group $name in $language", async row => {
    const old: Resource = [RT_GROUP_ICON, row.name, row.language, icon(Buffer.from("old")).group];
    const { file, group } = icon(Buffer.from("small"), Buffer.from("large"));
    const { resources, ...rest } = await compile(
      [[RT_ICON, 1, row.image, Buffer.from("old")], old, plain],
      ["--windows-icon=a.ico"],
      { "a.ico": file },
    );
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    const written = resources.filter(([type, , , data]) => type === RT_GROUP_ICON && data.equals(group));
    expect(written.map(([, name, language]) => [name, language])).toEqual([row.written]);
  });

  test.each([
    { images: [Buffer.from("small"), Buffer.from("large")], shown: "new" },
    { images: [], shown: "old" },
  ])("Bun.build() with an icon leaves the $shown group first", async ({ images, shown }) => {
    const old = icon(Buffer.from("old")).group;
    const { file, group } = icon(...images);
    using dir = tempDir("windows-resources-api-icon", {
      "app.js": "",
      "a.ico": file,
      "template.exe": templateWith([
        [RT_ICON, 1, 1033, Buffer.from("old")],
        [RT_GROUP_ICON, "IDI_MYICON", 1033, old],
        plain,
      ]),
    });
    const outfile = join(String(dir), "app.exe");
    await Bun.build({
      entrypoints: [join(String(dir), "app.js")],
      compile: {
        executablePath: join(String(dir), "template.exe"),
        outfile,
        windows: { icon: join(String(dir), "a.ico") },
      },
    });
    expect(readResources(await fs.readFile(outfile)).filter(([type]) => type === RT_GROUP_ICON)).toEqual([
      [RT_GROUP_ICON, "IDI_MYICON", 1033, shown === "new" ? group : old],
      [RT_GROUP_ICON, 1, 1033, group],
    ]);
  });

  test.each([
    { node: "StringFileInfo", offset: 92, length: 0 },
    { node: "040904b0", offset: 128, length: 8 },
    { node: "Comments", offset: 152, length: 8 },
    { node: "Translation", offset: 212, length: 8 },
  ])("$node with a length of $length is an error", async ({ node, offset, length }) => {
    const damaged = versionInfo({ Comments: "a\0" });
    expect(damaged.indexOf(utf16(node))).toBe(offset + 6);
    damaged.writeUInt16LE(length, offset);
    const { stderr, ...rest } = await compile([[RT_VERSION, 1, 1033, damaged]], ["--windows-title=T"]);
    expect(stderr).toContain("Failed to set Windows metadata: InvalidVersionInfo");
    expect(rest).toEqual({ exitCode: 1, resources: [[RT_VERSION, 1, 1033, damaged]] });
  });

  test("a version that claims to go on past the end of the file is not read there", async () => {
    const version = versionInfo({});
    version.writeUInt16LE(0xffff, 0);
    version.writeUInt16LE(0xf000, version.indexOf(utf16("VarFileInfo")) - 6);
    const template = templateWith([[RT_VERSION, 1, 1033, version]]);
    template.writeUInt32LE(0xffff, template.lastIndexOf(u32(version.length, 0, 0)));
    // The missing icon ends the build before Windows is asked to copy the resource.
    const { stderr, exitCode } = await compile([], ["--windows-icon=a.ico"], { "template.exe": template });
    expect(stderr).toStartWith("Cannot open icon file 'a.ico'\nFailed to set Windows metadata: FailedToSetIcon\n");
    expect(exitCode).toBe(1);
  });

  test.each([
    { file: undefined, error: "Cannot open icon file '日本.ico'" },
    { file: Buffer.from("\x89PNG\r\n"), error: "Reserved header is not 0 or image type is not icon for '日本.ico'" },
  ])("$error", async ({ file, error }) => {
    const { stderr, ...rest } = await compile([plain], ["--windows-icon=日本.ico"], file && { "日本.ico": file });
    expect(stderr).toStartWith(`${error}\nFailed to set Windows metadata: FailedToSetIcon\n`);
    expect(rest).toEqual({ exitCode: 1, resources: [plain] });
  });

  test("the error has the code that Windows reports", async () => {
    // An empty image asks to delete RT_ICON 1, which the template does not have.
    const { stderr, ...rest } = await compile([plain], ["--windows-icon=a.ico"], {
      "a.ico": icon(Buffer.alloc(0)).file,
    });
    expect(stderr).toMatch(/^Failed to set Windows metadata: FailedToCommit \(Windows error [1-9]\d*\)\n$/);
    expect(rest).toEqual({ exitCode: 1, resources: [plain] });
  });

  test.each([
    { length: 32617, logs: [] },
    { length: 32618, logs: ["Failed to set Windows metadata: VersionInfoTooLarge"] },
  ])("Bun.build() with a title of $length characters", async ({ length, logs }) => {
    using dir = tempDir("windows-resources-api", { "app.js": "", "template.exe": templateWith([plain]) });
    const title = Buffer.alloc(length, "T").toString();
    const result = await Bun.build({
      entrypoints: [join(String(dir), "app.js")],
      compile: {
        executablePath: join(String(dir), "template.exe"),
        outfile: join(String(dir), "app.exe"),
        windows: { title },
      },
      throw: false,
    });
    expect(result.logs.map(log => log.message)).toEqual(logs);
    expect(readResources(await fs.readFile(join(String(dir), "app.exe")))).toEqual([
      logs.length ? plain : [RT_VERSION, 1, 1033, versionInfo({ ProductName: title + "\0", OriginalFilename: "\0" })],
    ]);
  });
});

// Build a minimal PE32+ image with one .text section and an optional Authenticode
// overlay past it. Large enough that the correct CheckSum exceeds 0xffff.
function minimalPE64Template(certSize = 0): Buffer {
  const fileAlign = 512;
  const sectAlign = 4096;
  const peOff = 64;
  const optOff = peOff + 24;
  const optSize = 240;
  const shOff = optOff + optSize;
  const textRaw = 512;
  const textRawSize = 128 * 1024;
  const textVA = sectAlign;
  const lastRawEnd = textRaw + textRawSize;

  const tmpl = Buffer.alloc(lastRawEnd + certSize);
  // DOS header
  tmpl.writeUInt16LE(0x5a4d, 0); // "MZ"
  tmpl.writeUInt32LE(peOff, 0x3c); // e_lfanew
  // COFF header
  tmpl.writeUInt32LE(0x00004550, peOff); // "PE\0\0"
  tmpl.writeUInt16LE(0x8664, peOff + 4); // machine = AMD64
  tmpl.writeUInt16LE(1, peOff + 6); // NumberOfSections
  tmpl.writeUInt16LE(optSize, peOff + 20); // SizeOfOptionalHeader
  tmpl.writeUInt16LE(0x0022, peOff + 22); // Characteristics
  // Optional header (PE32+)
  tmpl.writeUInt16LE(0x020b, optOff); // Magic
  tmpl.writeUInt32LE(textVA, optOff + 16); // AddressOfEntryPoint
  tmpl.writeUInt32LE(textVA, optOff + 20); // BaseOfCode
  tmpl.writeBigUInt64LE(0x140000000n, optOff + 24); // ImageBase
  tmpl.writeUInt32LE(sectAlign, optOff + 32); // SectionAlignment
  tmpl.writeUInt32LE(fileAlign, optOff + 36); // FileAlignment
  tmpl.writeUInt16LE(6, optOff + 40); // MajorOSVersion
  tmpl.writeUInt16LE(6, optOff + 48); // MajorSubsystemVersion
  tmpl.writeUInt32LE(textVA + sectAlign, optOff + 56); // SizeOfImage
  tmpl.writeUInt32LE(512, optOff + 60); // SizeOfHeaders
  tmpl.writeUInt16LE(3, optOff + 68); // Subsystem = CUI
  tmpl.writeUInt32LE(16, optOff + 108); // NumberOfRvaAndSizes
  if (certSize > 0) {
    // Security directory (index 4): VirtualAddress is a file offset for this entry.
    const secDir = optOff + 112 + 4 * 8;
    tmpl.writeUInt32LE(lastRawEnd, secDir);
    tmpl.writeUInt32LE(certSize, secDir + 4);
  }
  // Section header: .text
  tmpl.write(".text\0\0\0", shOff, 8, "latin1");
  tmpl.writeUInt32LE(textRawSize, shOff + 8); // VirtualSize
  tmpl.writeUInt32LE(textVA, shOff + 12); // VirtualAddress
  tmpl.writeUInt32LE(textRawSize, shOff + 16); // SizeOfRawData
  tmpl.writeUInt32LE(textRaw, shOff + 20); // PointerToRawData
  tmpl.writeUInt32LE(0x60000020, shOff + 36); // Characteristics
  tmpl.fill(0xcc, textRaw, lastRawEnd); // .text body
  if (certSize > 0) tmpl.fill(0xab, lastRawEnd); // cert overlay marker
  return tmpl;
}

// Recompute the reference PE CheckSum over `bytes` with the CheckSum field zeroed.
function peChecksum(bytes: Buffer): { stored: number; expected: number } {
  const peOff = bytes.readUInt32LE(0x3c);
  const ckOff = peOff + 24 + 64;
  const stored = bytes.readUInt32LE(ckOff);
  const copy = Buffer.from(bytes);
  copy.writeUInt32LE(0, ckOff);
  let sum = 0;
  for (let i = 0; i + 1 < copy.length; i += 2) {
    sum += copy[i] | (copy[i + 1] << 8);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  if (copy.length & 1) sum += copy[copy.length - 1];
  sum = (sum & 0xffff) + (sum >>> 16);
  sum = (sum & 0xffff) + (sum >>> 16);
  return { stored, expected: (sum + copy.length) >>> 0 };
}

function lastSectionEnd(bytes: Buffer): number {
  const peOff = bytes.readUInt32LE(0x3c);
  const nSect = bytes.readUInt16LE(peOff + 6);
  const shOff = peOff + 24 + bytes.readUInt16LE(peOff + 20);
  let end = 0;
  for (let i = 0; i < nSect; i++) {
    const o = shOff + i * 40;
    const rawEnd = bytes.readUInt32LE(o + 20) + bytes.readUInt32LE(o + 16);
    if (rawEnd > end) end = rawEnd;
  }
  return end;
}

async function compileWindowsTemplate(dir: string, tmpl: Buffer): Promise<Buffer> {
  const tmplPath = join(dir, "template.exe");
  const outPath = join(dir, "out.exe");
  await Bun.write(tmplPath, tmpl);
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "build",
      "--compile",
      "--target=bun-windows-x64",
      "--compile-executable-path",
      tmplPath,
      join(dir, "entry.js"),
      "--outfile",
      outPath,
    ],
    env: bunEnv,
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  await expectBuildOk(proc);
  return Buffer.from(await Bun.file(outPath).arrayBuffer());
}

// The PE OptionalHeader.CheckSum field is defined as `fold16(word_sum) + file_length`
// (the same algorithm Windows' MapFileAndCheckSum uses).
//
// These tests craft a minimal PE64 template and cross-compile via
// `--compile-executable-path`, so they run on every platform without downloading
// a real bun.exe.
test.concurrent("bun build --compile writes a valid PE OptionalHeader.CheckSum", async () => {
  using dir = tempDir("pe-checksum", { "entry.js": `console.log("hi");` });
  const out = await compileWindowsTemplate(String(dir), minimalPE64Template());
  const { stored, expected } = peChecksum(out);
  // Guard against the template shrinking to where the checksum fits in 16 bits
  // and the assertion below becomes vacuous.
  expect(expected).toBeGreaterThan(0xffff);
  expect(stored).toBe(expected);
});

test.concurrent("bun build --compile truncates the PE output when Authenticode strip shrinks it", async () => {
  // 16 KiB cert overlay: larger than the .bun section a trivial entry produces, so
  // strip_authenticode makes the in-memory PE shorter than the cloned base file.
  const certSize = 16 * 1024;
  const tmpl = minimalPE64Template(certSize);
  using dir = tempDir("pe-truncate", { "entry.js": `console.log("hi");` });
  const out = await compileWindowsTemplate(String(dir), tmpl);

  const lastEnd = lastSectionEnd(out);
  expect({ fileSize: out.length, lastEnd }).toEqual({ fileSize: lastEnd, lastEnd });
  expect(out.length).toBeLessThan(tmpl.length);

  const { stored, expected } = peChecksum(out);
  expect(stored).toBe(expected);
});
