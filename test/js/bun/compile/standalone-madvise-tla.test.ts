// PR #29320: hintSourcePagesDontNeed() must be reached even when the
// entrypoint has top-level await. loadEntryPoint() returns a promise without
// blocking, so the call site at bun.js.zig:466 is hit synchronously before the
// main event loop spins — TLA resolution happens later in that loop.
// BUN_FEATURE_FLAG_DISABLE_STANDALONE_MADVISE, read by the compiled binary at
// runtime, skips the hint.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import path from "node:path";

// Relies on the StandaloneModuleGraph scoped logger which is compiled out in
// release builds.
test.concurrent.skipIf(isWindows || !isDebug)(
  "standalone madvise hint fires with top-level await entrypoint",
  async () => {
    using dir = tempDir("standalone-madvise-tla", {
      "entry.ts": `
      console.log("before-await");
      await new Promise<void>(r => setTimeout(r, 0));
      console.log("after-await");
    `,
    });

    const out = path.join(String(dir), "compiled");
    const build = Bun.spawnSync({
      cmd: [bunExe(), "build", "--compile", path.join(String(dir), "entry.ts"), "--outfile", out],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });
    expect(build.stderr.toString()).not.toContain("error:");
    expect(build.exitCode).toBe(0);

    // BUN_FEATURE_FLAG_DISABLE_STANDALONE_MADVISE is read by the compiled
    // executable at runtime (the binary above was built without it); a falsy
    // value leaves the hint enabled. With the flag set, the function returns
    // before logging anything, so the only evidence is the missing line.
    for (const [flag, hinted] of [
      [undefined, true],
      ["0", true],
      ["1", false],
    ] as const) {
      await using proc = Bun.spawn({
        cmd: [out],
        env: {
          ...bunEnv,
          BUN_DEBUG_StandaloneModuleGraph: "1",
          BUN_FEATURE_FLAG_DISABLE_STANDALONE_MADVISE: flag,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stdout).toContain("before-await");
      expect(stdout).toContain("after-await");
      // Scoped loggers write to the debug-writer stream (stdout by default).
      // Either the success or failure variant proves the call site is reached.
      if (hinted) {
        expect(stdout).toContain("hintSourcePagesDontNeed:");
      } else {
        expect(stdout).not.toContain("hintSourcePagesDontNeed:");
      }
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
    }

    // The scope is declared hidden, so without opting in the log must not
    // appear even when BUN_DEBUG_QUIET_LOGS is unset.
    {
      await using proc = Bun.spawn({
        cmd: [out],
        env: { ...bunEnv, BUN_DEBUG_QUIET_LOGS: undefined },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stdout).not.toContain("hintSourcePagesDontNeed:");
      expect(stdout).toContain("before-await");
      expect(stdout).toContain("after-await");
      expect(stderr).not.toContain("hintSourcePagesDontNeed:");
      expect(exitCode).toBe(0);
    }
  },
  30_000,
);

// The hint must cover only the source text, not the bytecode JSC keeps
// decoding from. The string literal below lands in both the source and the
// bytecode cache, so a hint spanning both reports at least double its size.
test.concurrent.skipIf(isWindows || !isDebug)(
  "standalone madvise hint covers only the embedded source text",
  async () => {
    const literalBytes = 64 * 1024;
    using dir = tempDir("standalone-madvise-range", {
      "entry.ts": `const s = "${Buffer.alloc(literalBytes, "a").toString()}";\nconsole.log("len=" + s.length);\n`,
    });

    const out = path.join(String(dir), "compiled");
    const build = Bun.spawnSync({
      cmd: [bunExe(), "build", "--compile", "--bytecode", path.join(String(dir), "entry.ts"), "--outfile", out],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });
    expect(build.stderr.toString()).not.toContain("error:");
    expect(build.exitCode).toBe(0);

    await using proc = Bun.spawn({
      cmd: [out],
      env: { ...bunEnv, BUN_DEBUG_StandaloneModuleGraph: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout).toContain(`len=${literalBytes}`);
    const hinted = stdout.match(/hintSourcePagesDontNeed: MADV_DONTNEED (\d+) bytes/);
    expect(hinted).not.toBeNull();
    const bytes = Number(hinted![1]);
    // Whole pages inside the source run: at most the literal plus the small
    // bundler wrapper around it, never the bytecode as well.
    expect(bytes).toBeLessThan(literalBytes + 16 * 1024);
    expect(bytes).toBeGreaterThan(literalBytes / 2);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  },
  30_000,
);

// https://github.com/oven-sh/bun/issues/42509
// A packer such as UPX unpacks the executable into anonymous memory, which reads as zeros after MADV_DONTNEED.
// The entry point puts such a copy in place of the .bun section, or of a part of it, before the hint runs.
// With PART=none nothing is moved, and the hint must still be given.
test.concurrent.skipIf(!isLinux).each([
  ["source", []],
  ["bytecode", ["--bytecode", "--format=esm"]],
])(
  "standalone madvise hint is given only for memory that is mapped from a file (%s)",
  async (_, flags) => {
    const [line, lines] = ["total += 1;\n", 8192];
    const assetBytes = 5 * 1024 * 1024;
    using dir = tempDir("standalone-madvise-anonymous", {
      "asset.txt": Buffer.alloc(assetBytes, "a").toString(),
      "entry.js": `
        import { dlopen, ptr, toArrayBuffer } from "bun:ffi";
        import { closeSync, openSync, readFileSync, readSync } from "node:fs";
        import asset from "./asset.txt" with { type: "file" };

        // [address, length] of .bun, by the ELF64 file header and section headers.
        function sectionOfProgram() {
          const fd = openSync(process.execPath, "r");
          const read = (position, length) => {
            const bytes = Buffer.alloc(length);
            readSync(fd, bytes, 0, length, Number(position));
            return bytes;
          };
          const header = read(0, 64);
          const size = header.readUInt16LE(58);
          const table = read(header.readBigUInt64LE(40), size * header.readUInt16LE(60));
          const sections = Array.from({ length: table.length / size }, (_, i) => table.subarray(i * size));
          const namesSection = sections[header.readUInt16LE(62)];
          const names = read(namesSection.readBigUInt64LE(24), Number(namesSection.readBigUInt64LE(32)));
          closeSync(fd);
          const section = sections.find(it => names.toString("latin1", it.readUInt32LE(0)).startsWith(".bun\\0"));
          const [offset, length] = [section.readBigUInt64LE(24), section.readBigUInt64LE(32)].map(Number);
          for (const line of readFileSync("/proc/self/maps", "utf8").split("\\n")) {
            if (!line.endsWith(process.execPath)) continue;
            const [low, high, mapped] = line.match(/^(\\w+)-(\\w+) \\S+ (\\w+)/).slice(1).map(it => parseInt(it, 16));
            if (mapped <= offset && offset < mapped + high - low) return [low + offset - mapped, length];
          }
          throw new Error(".bun is not mapped from " + process.execPath);
        }

        const library = dlopen(${JSON.stringify(libcPathForDlopen())}, {
          prctl: { args: ["int", "usize", "ptr", "usize", "usize"], returns: "int" },
          getpagesize: { args: [], returns: "int" },
          mmap: { args: ["ptr", "usize", "int", "int", "int", "i64"], returns: "ptr" },
          mremap: { args: ["ptr", "usize", "usize", "int", "ptr"], returns: "ptr" },
        });
        const libc = library.symbols;
        const page = libc.getpagesize();
        const [address, length] = sectionOfProgram();
        const up = (value, to) => Math.ceil(value / to) * to;
        const end = Math.floor((address + length) / page) * page;
        const program = Buffer.from(toArrayBuffer(address, 0, length));
        const assetOffset = program.indexOf(Buffer.alloc(4096, "a"));
        const huge = 2 * 1024 * 1024;
        const middle = up(address + assetOffset + page, huge);
        const part = {
          all: [up(address, page), end],
          start: [up(address, page), up(address + assetOffset, page)],
          middle: [middle, middle + huge],
          end: [end - 256 * 1024, end],
        }[process.env.PART];
        if (part) {
          const [start, size] = [part[0], part[1] - part[0]];
          const copy = libc.mmap(null, size, 3 /* read, write */, 0x22 /* private, anonymous */, -1, 0);
          new Uint8Array(toArrayBuffer(copy, 0, size)).set(new Uint8Array(toArrayBuffer(start, 0, size)));
          if (libc.mremap(copy, size, size, 3 /* may move, fixed */, start) !== start) throw new Error("mremap");
        } else {
          // The hint drops this write, and the asset reads as in the file.
          program[assetOffset + huge] = 0;
        }

        if (process.env.OLD_KERNEL) {
          // A seccomp filter: madvise(MADV_WIPEONFORK) fails with EINVAL, as before Linux 4.14.
          const [load, jumpIfEqual, answer] = [0x20, 0x15, 0x06];
          const madvise = process.arch === "x64" ? 28 : 233;
          const code = [
            [load, 0, 0, 0 /* system call */],
            [jumpIfEqual, 0, 3, madvise],
            [load, 0, 0, 32 /* third argument */],
            [jumpIfEqual, 0, 1, 18],
            [answer, 0, 0, 0x50000 | 22],
            [answer, 0, 0, 0x7fff0000 /* allow */],
          ];
          const filter = Buffer.alloc(8 * code.length);
          code.forEach(([op, yes, no, value], i) => {
            filter.set([op, 0, yes, no], i * 8);
            filter.writeUInt32LE(value, i * 8 + 4);
          });
          const header = new BigUint64Array([BigInt(code.length), BigInt(ptr(filter))]);
          // Where the host refuses the filter, this is an ordinary run.
          libc.prctl(38 /* no new privileges */, 1, null, 0, 0);
          libc.prctl(22 /* seccomp */, 2, header, 0, 0);
        }
        library.close();

        function late(total) {
          ${Buffer.alloc(lines * line.length, line).toString()}
          return total;
        }
        setTimeout(() => {
          console.log("text", late.toString().includes("\\0") ? "lost" : "kept");
          console.log("asset", readFileSync(asset).includes(0) ? "lost" : "kept");
          console.log("late", late(0));
        }, 0);
      `,
    });

    const out = path.join(String(dir), "compiled");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", ...flags, "entry.js", "--outfile", out],
      cwd: String(dir),
      env: bunEnv,
      stdout: "ignore",
      stderr: "inherit",
    });
    expect(await build.exited).toBe(0);

    const runs = ["all", "start", "middle", "end", "none"].flatMap(PART => [{ PART }, { PART, OLD_KERNEL: "1" }]);
    const results = await Promise.all(
      runs.map(async run => {
        await using proc = Bun.spawn({ cmd: [out], env: { ...bunEnv, ...run }, stdout: "pipe", stderr: "pipe" });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { ...run, stdout, stderr, exitCode };
      }),
    );
    const stdout = `text kept\nasset kept\nlate ${lines}\n`;
    expect(results).toEqual(runs.map(run => ({ ...run, stdout, stderr: "", exitCode: 0 })));
  },
  30_000,
);
