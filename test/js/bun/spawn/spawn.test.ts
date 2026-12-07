import { ArrayBufferSink, readableStreamToText, spawn, spawnSync } from "bun";
import { dlopen } from "bun:ffi";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  gcTick as _gcTick,
  bunEnv,
  bunExe,
  getMaxFD,
  isAndroid,
  isDebug,
  isLinux,
  isMacOS,
  isPosix,
  isRoot,
  isWindows,
  libcPathForDlopen,
  shellExe,
  tempDir,
  tmpdirSync,
  withoutAggressiveGC,
} from "harness";
import { mkfifo } from "mkfifo";
import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import path, { join } from "path";

let tmp: string;

beforeAll(() => {
  tmp = tmpdirSync();
});

function createHugeString() {
  const buf = Buffer.allocUnsafe("hello".length * 100 * 500 + "hey".length);
  buf.fill("hello");
  buf.write("hey", buf.length - "hey".length);
  return buf.toString();
}

for (let [gcTick, label] of [
  [_gcTick, "gcTick"],
  // [() => {}, "no gc tick"],
] as const) {
  Bun.gc(true);
  describe(label, () => {
    describe("spawnSync", () => {
      const hugeString = "hello".repeat(50000).slice();

      it("as an array", () => {
        const { stdout } = spawnSync(["node", "-e", "console.log('hi')"]);
        gcTick();
        // stdout is a Buffer
        const text = stdout!.toString();
        expect(text).toBe("hi\n");
        gcTick();
      });

      it("Uint8Array works as stdin", async () => {
        const { stdout, stderr } = spawnSync({
          cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
          stdin: new TextEncoder().encode(hugeString),
        });
        gcTick();
        const text = stdout!.toString();
        if (text !== hugeString) {
          expect(text).toHaveLength(hugeString.length);
          expect(text).toBe(hugeString);
        }
        expect(stderr!.byteLength).toBe(0);
        gcTick();
      });

      it("check exit code", async () => {
        const { exitCode: exitCode1 } = spawnSync({
          cmd: [bunExe(), "-e", "process.exit(0)"],
        });
        gcTick();
        const { exitCode: exitCode2 } = spawnSync({
          cmd: [bunExe(), "-e", "process.exit(1)"],
        });
        gcTick();
        expect(exitCode1).toBe(0);
        expect(exitCode2).toBe(1);
        gcTick();
      });

      it("throws errors for invalid arguments", async () => {
        expect(() => {
          spawnSync({
            cmd: ["node", "-e", "console.log('hi')"],
            cwd: "./this-should-not-exist",
          });
        }).toThrow("no such file or directory");
      });
    });

    describe("spawn", () => {
      const hugeString = createHugeString();

      it("as an array", async () => {
        gcTick();
        await (async () => {
          const { stdout } = spawn(["node", "-e", "console.log('hello')"], {
            stdout: "pipe",
            stderr: "ignore",
            stdin: "ignore",
          });
          gcTick();
          const text = await stdout.text();
          expect(text).toBe("hello\n");
        })();
        gcTick();
      });

      it("as an array with options object", async () => {
        gcTick();
        const { stdout } = spawn({
          cmd: [bunExe(), "-e", "console.log(process.env.FOO)"],
          cwd: tmp,
          env: {
            ...process.env,
            FOO: "bar",
          },
          stdin: null,
          stdout: "pipe",
          stderr: null,
        });
        gcTick();
        const text = await stdout.text();
        expect(text).toBe("bar\n");
        gcTick();
      });

      it("Uint8Array works as stdin", async () => {
        const stdinPath = join(tmpdirSync(), "stdin.txt");
        gcTick();
        const { exited } = spawn({
          cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
          stdin: new TextEncoder().encode(hugeString),
          stdout: Bun.file(stdinPath),
        });
        gcTick();
        await exited;
        expect(readFileSync(stdinPath, "utf8")).toBe(hugeString);
        gcTick();
      });

      it("check exit code", async () => {
        const exitCode1 = await spawn({
          cmd: [bunExe(), "-e", "process.exit(0)"],
        }).exited;
        gcTick();
        const exitCode2 = await spawn({
          cmd: [bunExe(), "-e", "process.exit(1)"],
        }).exited;
        gcTick();
        expect(exitCode1).toBe(0);
        expect(exitCode2).toBe(1);
        gcTick();
      });

      it("nothing to stdout and sleeping doesn't keep process open 4ever", async () => {
        const proc = spawn({
          cmd: [shellExe(), "-c", "sleep 0.1"],
        });
        gcTick();
        for await (const _ of proc.stdout) {
          throw new Error("should not happen");
        }
        gcTick();
      });

      it("check exit code from onExit", async () => {
        const count = isWindows || isDebug ? 100 : 1000;
        // Bounded concurrency: 25 pairs (50 children) at a time keeps this from
        // being 1000 strictly-serial spawn pairs without overwhelming CI runners.
        const batchSize = 25;

        const runPair = () =>
          new Promise<[number | null, number | null]>(resolve => {
            let exitCode1: number | null = null;
            let exitCode2: number | null = null;
            let counter = 0;
            spawn({
              cmd: [bunExe(), "-e", "process.exit(0)"],
              stdin: "ignore",
              stdout: "ignore",
              stderr: "ignore",
              onExit(subprocess, code) {
                exitCode1 = code;
                counter++;
                if (counter === 2) {
                  resolve([exitCode1, exitCode2]);
                }
              },
            });

            spawn({
              cmd: [bunExe(), "-e", "process.exit(1)"],
              stdin: "ignore",
              stdout: "ignore",
              stderr: "ignore",
              onExit(subprocess, code) {
                exitCode2 = code;
                counter++;

                if (counter === 2) {
                  resolve([exitCode1, exitCode2]);
                }
              },
            });
          });

        for (let i = 0; i < count; i += batchSize) {
          const batch = Math.min(batchSize, count - i);
          const results = await Promise.all(Array.from({ length: batch }, runPair));
          for (const [exitCode1, exitCode2] of results) {
            expect(exitCode1).toBe(0);
            expect(exitCode2).toBe(1);
          }
        }
      }, 60_000_0);

      // FIXME: fix the assertion failure
      it.skip("Uint8Array works as stdout", () => {
        gcTick();
        const stdout_buffer = new Uint8Array(11);
        const { stdout } = spawnSync(["node", "-e", "console.log('hello world')"], {
          stdout: stdout_buffer,
          stderr: null,
          stdin: null,
        });
        gcTick();
        const text = new TextDecoder().decode(stdout);
        const text2 = new TextDecoder().decode(stdout_buffer);
        expect(text).toBe("hello world");
        expect(text2).toBe("hello world");
        gcTick();
      });

      it.skip("Uint8Array works as stdout when is smaller than output", () => {
        gcTick();
        const stdout_buffer = new Uint8Array(5);
        const { stdout } = spawnSync(["node", "-e", "console.log('hello world')"], {
          stdout: stdout_buffer,
          stderr: null,
          stdin: null,
        });
        gcTick();
        const text = new TextDecoder().decode(stdout);
        const text2 = new TextDecoder().decode(stdout_buffer);
        expect(text).toBe("hello");
        expect(text2).toBe("hello");
        gcTick();
      });

      it.skip("Uint8Array works as stdout when is the exactly size than output", () => {
        gcTick();
        const stdout_buffer = new Uint8Array(12);
        const { stdout } = spawnSync(["node", "-e", "console.log('hello world')"], {
          stdout: stdout_buffer,
          stderr: null,
          stdin: null,
        });
        gcTick();
        const text = new TextDecoder().decode(stdout);
        const text2 = new TextDecoder().decode(stdout_buffer);
        expect(text).toBe("hello world\n");
        expect(text2).toBe("hello world\n");
        gcTick();
      });

      it.skip("Uint8Array works as stdout when is larger than output", () => {
        gcTick();
        const stdout_buffer = new Uint8Array(15);
        const { stdout } = spawnSync(["node", "-e", "console.log('hello world')"], {
          stdout: stdout_buffer,
          stderr: null,
          stdin: null,
        });
        gcTick();
        const text = new TextDecoder().decode(stdout);
        const text2 = new TextDecoder().decode(stdout_buffer);
        expect(text).toBe("hello world\n");
        expect(text2).toBe("hello world\n\u0000\u0000\u0000");
        gcTick();
      });

      it("Blob works as stdin", async () => {
        const stdinPath = join(tmpdirSync(), "stdin.txt");
        gcTick();
        const { exited } = spawn({
          cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
          stdin: new Blob([new TextEncoder().encode(hugeString)]),
          stdout: Bun.file(stdinPath),
        });

        await exited;
        expect(readFileSync(stdinPath, "utf8")).toBe(hugeString);
      });

      it("Bun.file() works as stdout", async () => {
        rmSync(tmp + "out.123.txt", { force: true });
        gcTick();
        const { exited } = spawn({
          cmd: ["node", "-e", "console.log('hello')"],
          stdout: Bun.file(tmp + "out.123.txt"),
        });

        await exited;
        gcTick();
        expect(await Bun.file(tmp + "out.123.txt").text()).toBe("hello\n");
      });

      it("Bun.file() works as stdin", async () => {
        const stdinPath = join(tmpdirSync(), "stdin.txt");
        writeFileSync(stdinPath, "hello there!");
        gcTick();
        const { stdout } = spawn({
          cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
          stdout: "pipe",
          stdin: Bun.file(stdinPath),
        });
        gcTick();
        expect(await readableStreamToText(stdout!)).toBe("hello there!");
      });

      it("Bun.file() works as stdin and stdout", async () => {
        const stdinPath = join(tmpdirSync(), "stdout.txt");
        writeFileSync(stdinPath, "hello!");
        gcTick();
        const stdoutPath = join(tmpdirSync(), "stdin.txt");
        writeFileSync(stdoutPath, "wrong!");
        gcTick();

        const { exited } = spawn({
          cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
          stdout: Bun.file(stdoutPath),
          stdin: Bun.file(stdinPath),
        });
        gcTick();
        await exited;
        expect(await Bun.file(stdinPath).text()).toBe("hello!");
        gcTick();
        expect(await Bun.file(stdoutPath).text()).toBe("hello!");
      });

      describe("Bun.file() as stdin is opened for reading only", () => {
        // Every stdin value that gives the child a path to read.
        const stdinForms: Record<string, (path: string) => object> = {
          "Bun.file(path)": path => ({ stdin: Bun.file(path) }),
          "stdio[0]": path => ({ stdio: [Bun.file(path), "ignore", "ignore"] }),
          "Bun.file(path).slice()": path => ({ stdin: Bun.file(path).slice(0, 1) }),
          "Bun.file(path).stream()": path => ({ stdin: Bun.file(path).stream() }),
          "new Response(Bun.file(path))": path => ({ stdin: new Response(Bun.file(path)) }),
          "new Request(url, { body: Bun.file(path) })": path => ({
            stdin: new Request("http://localhost/", { method: "POST", body: Bun.file(path) }),
          }),
          "Bun.file(path) with detached": path => ({ stdin: Bun.file(path), detached: true }),
        };

        // What the spawn throws, or "spawned".
        async function spawnError(api: "spawn" | "spawnSync", options: object) {
          const cmd = [bunExe(), "-e", ""];
          try {
            if (api === "spawn") await spawn({ cmd, env: bunEnv, ...options }).exited;
            else spawnSync({ cmd, env: bunEnv, ...options });
          } catch (e: any) {
            return { code: e.code, syscall: e.syscall, path: e.path };
          }
          return "spawned";
        }

        // Runs a script in a bun of its own: the script blocks, or needs its own cwd or descriptor table.
        async function runScript(script: string, cwd?: string) {
          await using proc = spawn({
            cmd: [bunExe(), "-e", script],
            env: bunEnv,
            cwd,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "inherit",
          });
          const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
          return { stdout, exitCode };
        }

        describe.each(["spawn", "spawnSync"] as const)("%s", api => {
          it.concurrent.each(Object.keys(stdinForms))("a missing %s throws ENOENT and creates nothing", async form => {
            using dir = tempDir("spawn-stdin-missing", {});
            const missing = join(String(dir), "missing.txt");
            const error = await spawnError(api, stdinForms[form](missing));
            expect({ error, exists: existsSync(missing) }).toEqual({
              error: { code: "ENOENT", syscall: "open", path: missing },
              exists: false,
            });
          });

          it.concurrent("a file in a missing directory throws ENOENT for the file, not for the command", async () => {
            using dir = tempDir("spawn-stdin-missing-dir", {});
            const missing = join(String(dir), "missing-dir", "missing.txt");
            expect(await spawnError(api, { stdin: Bun.file(missing) })).toEqual({
              code: "ENOENT",
              syscall: "open",
              path: missing,
            });
          });

          // Windows needs a privilege to make a symlink.
          it.concurrent.skipIf(isWindows)(
            "a dangling symlink throws ENOENT and its target is not created",
            async () => {
              using dir = tempDir("spawn-stdin-dangling", {});
              const target = join(String(dir), "target.txt");
              const link = join(String(dir), "link.txt");
              symlinkSync(target, link);
              const error = await spawnError(api, { stdin: Bun.file(link) });
              expect({ error, exists: existsSync(target) }).toEqual({
                error: { code: "ENOENT", syscall: "open", path: link },
                exists: false,
              });
            },
          );

          // Windows reports ENOENT for a path under a file.
          it.concurrent.skipIf(isWindows)("a path under a file throws ENOTDIR for that path", async () => {
            using dir = tempDir("spawn-stdin-enotdir", { "file.txt": "" });
            const path = join(String(dir), "file.txt", "under");
            expect(await spawnError(api, { stdin: Bun.file(path) })).toEqual({
              code: "ENOTDIR",
              syscall: "open",
              path,
            });
          });

          // root can read a file of any mode, and Windows has no such mode.
          it.concurrent.skipIf(!isPosix || isRoot)(
            "a file without read permission throws EACCES for the file",
            async () => {
              using dir = tempDir("spawn-stdin-eacces", { "secret.txt": "" });
              const path = join(String(dir), "secret.txt");
              chmodSync(path, 0o000);
              expect(await spawnError(api, { stdin: Bun.file(path) })).toEqual({
                code: "EACCES",
                syscall: "open",
                path,
              });
            },
          );
        });

        it.concurrent("a missing path as stdout or stderr is still created", async () => {
          using dir = tempDir("spawn-stdio-created", {});
          const path = (name: string) => join(String(dir), name);
          await using proc = spawn({
            cmd: [bunExe(), "-e", `for (const fd of [1, 2]) require("fs").writeSync(fd, "fd " + fd);`],
            env: bunEnv,
            stdio: ["ignore", Bun.file(path("stdout")), Bun.file(path("stderr"))],
          });
          expect(await proc.exited).toBe(0);
          expect(readFileSync(path("stdout"), "utf8")).toBe("fd 1");
          // A sanitizer build can add its own warnings to stderr.
          expect(readFileSync(path("stderr"), "utf8")).toContain("fd 2");
        });

        // On POSIX the child opens a path at stdout, and an open that fails there still names the command.
        it.concurrent.skipIf(!isWindows)(
          "a stdout path in a missing directory throws ENOENT for the file, not for the command",
          async () => {
            using dir = tempDir("spawn-stdout-missing-dir", {});
            const missing = join(String(dir), "missing-dir", "out.txt");
            expect(await spawnError("spawn", { stdout: Bun.file(missing) })).toEqual({
              code: "ENOENT",
              syscall: "open",
              path: missing,
            });
          },
        );

        // A shell `cmd < dir` and node with `fs.openSync(dir, "r")` in `stdio` do the same.
        it.concurrent("a directory is opened, and the read in the child fails", async () => {
          using dir = tempDir("spawn-stdin-directory", {});
          await using proc = spawn({
            cmd: [
              bunExe(),
              "-e",
              `try { require("fs").readSync(0, Buffer.alloc(1)); console.log("read"); } catch (e) { console.log(e.code); }`,
            ],
            env: bunEnv,
            stdin: Bun.file(String(dir)),
            stdout: "pipe",
            stderr: "inherit",
          });
          const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
          expect({ stdout, exitCode }).toEqual({ stdout: "EISDIR\n", exitCode: 0 });
        });

        // With `uid`, macOS spawns through fork() as Linux does through vfork(): that child changes directory before it opens
        // the paths in `stdio`. The other spawns of macOS open them first, and Windows opens them in this process.
        describe.each(isPosix ? [{}, { uid: process.getuid!() }] : [{}])("spawned with %j", extra => {
          const changesDirectoryFirst = !isWindows && (!isMacOS || "uid" in extra);

          it.concurrent("a relative path resolves against the same directory as a relative stdout path", async () => {
            using dir = tempDir("spawn-stdin-relative", {
              "process-cwd/in.txt": "process-cwd",
              "cwd-option/in.txt": "cwd-option",
            });
            const { exitCode } = await runScript(
              `const child = Bun.spawn({
                 cmd: [process.execPath, "-e", "process.stdin.pipe(process.stdout)"],
                 cwd: "../cwd-option",
                 stdin: Bun.file("in.txt"),
                 stdout: Bun.file("out.txt"),
                 ...${JSON.stringify(extra)},
               });
               process.exit(await child.exited);`,
              join(String(dir), "process-cwd"),
            );
            const outputs = Object.fromEntries(
              ["process-cwd", "cwd-option"].map(name => {
                const out = join(String(dir), name, "out.txt");
                return [name, existsSync(out) ? readFileSync(out, "utf8") : null];
              }),
            );
            const expected = changesDirectoryFirst ? "cwd-option" : "process-cwd";
            expect({ exitCode, outputs }).toEqual({
              exitCode: 0,
              outputs: { "process-cwd": null, "cwd-option": null, [expected]: expected },
            });
          });

          // The path is opened before the child changes directory, so the error of the open comes first.
          it.concurrent("a missing cwd with a missing relative path throws ENOENT for the path", async () => {
            using dir = tempDir("spawn-stdin-missing-cwd", {});
            const cwd = join(String(dir), "missing-cwd");
            const { stdout, exitCode } = await runScript(
              `try {
                 Bun.spawnSync({ cmd: [process.execPath, "-e", ""], cwd: ${JSON.stringify(cwd)}, stdin: Bun.file("missing.txt"), ...${JSON.stringify(extra)} });
                 console.log("spawned");
               } catch (e) {
                 console.log(JSON.stringify({ code: e.code, syscall: e.syscall, path: e.path }));
               }`,
              String(dir),
            );
            expect({ error: JSON.parse(stdout), exitCode }).toEqual({
              error: {
                code: "ENOENT",
                syscall: "open",
                path: changesDirectoryFirst ? join(cwd, "missing.txt") : "missing.txt",
              },
              exitCode: 0,
            });
          });

          // The open takes the free fd 0 of this process. After the spawn, fd 0 is closed or something else took the number.
          it.concurrent.skipIf(isWindows)(
            "with fd 0 closed, the child reads the file and this process closes it",
            async () => {
              using dir = tempDir("spawn-stdin-closed-fd", { "in.txt": "from the file" });
              const { stdout, exitCode } = await runScript(
                `const fs = require("fs");
               const identity = stat => stat.dev + ":" + stat.ino;
               fs.closeSync(0);
               const child = Bun.spawn({
                 cmd: [process.execPath, "-e", "process.stdin.pipe(process.stdout)"],
                 stdin: Bun.file("in.txt"),
                 stdout: "pipe",
                 ...${JSON.stringify(extra)},
               });
               const read = await child.stdout.text();
               await child.exited;
               let fd0IsTheFile = false;
               try {
                 fd0IsTheFile = identity(fs.fstatSync(0)) === identity(fs.statSync("in.txt"));
               } catch {}
               console.log(JSON.stringify({ read, fd0IsTheFile }));`,
                String(dir),
              );
              expect({ result: JSON.parse(stdout), exitCode }).toEqual({
                result: { read: "from the file", fd0IsTheFile: false },
                exitCode: 0,
              });
            },
          );
        });

        // The open takes the lowest free number, which is the one that the script closed.
        it.concurrent.skipIf(isWindows)("a closed descriptor in stdio still fails the spawn with EBADF", async () => {
          using dir = tempDir("spawn-stdin-closed-descriptor", { "in.txt": "" });
          const { stdout, exitCode } = await runScript(
            `const fs = require("fs");
             const closed = fs.openSync("in.txt", "r");
             fs.closeSync(closed);
             try {
               await Bun.spawn({ cmd: [process.execPath, "--version"], stdio: [Bun.file("in.txt"), closed, "inherit"] }).exited;
               console.log("spawned");
             } catch (e) {
               console.log(e.code);
             }`,
            String(dir),
          );
          expect({ stdout, exitCode }).toEqual({ stdout: "EBADF\n", exitCode: 0 });
        });

        it.concurrent.skipIf(!isLinux && !isMacOS)(
          "this process keeps no descriptor of the file after the spawn",
          async () => {
            using dir = tempDir("spawn-stdin-descriptors", { "in.txt": "" });
            const { stdout, exitCode } = await runScript(
              `const fs = require("fs");
             const count = () => fs.readdirSync(process.platform === "darwin" ? "/dev/fd" : "/proc/self/fd").length;
             const options = cmd => ({ cmd, stdin: Bun.file("in.txt"), stdout: "ignore", stderr: "ignore" });
             const version = [process.execPath, "--version"];
             const missing = ["/nonexistent/program"];
             const kinds = [
               async () => await Bun.spawn(options(version)).exited,
               () => Bun.spawnSync(options(version)),
               () => Bun.spawn(options(missing)),
               () => Bun.spawnSync(options(missing)),
             ];
             const runAll = async () => {
               for (const kind of kinds) {
                 try {
                   await kind();
                 } catch {}
               }
             };
             await runAll();
             const before = count();
             for (let i = 0; i < 4; i++) await runAll();
             console.log(JSON.stringify({ leaked: count() - before }));`,
              String(dir),
            );
            expect({ result: JSON.parse(stdout), exitCode }).toEqual({ result: { leaked: 0 }, exitCode: 0 });
          },
        );

        // The spawn blocks until the FIFO has a writer, as a shell `cmd < fifo` does. The script says that it is about to
        // spawn, and only then does the writer start. The writer makes the marker before it opens the FIFO.
        it.concurrent.skipIf(isWindows)("a FIFO blocks the spawn until its writer opens it", async () => {
          using dir = tempDir("spawn-stdin-fifo", {});
          const fifo = join(String(dir), "fifo");
          const marker = join(String(dir), "writer-started");
          mkfifo(fifo);
          await using reader = spawn({
            cmd: [
              bunExe(),
              "-e",
              `const fs = require("fs");
               fs.writeSync(1, "spawning\\n");
               const child = Bun.spawn({
                 cmd: [process.execPath, "-e", "process.stdin.pipe(process.stdout)"],
                 stdin: Bun.file(${JSON.stringify(fifo)}),
                 stdout: "pipe",
               });
               const writerStarted = fs.existsSync(${JSON.stringify(marker)});
               const read = await child.stdout.text();
               await child.exited;
               console.log(JSON.stringify({ writerStarted, read }));`,
            ],
            env: bunEnv,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "inherit",
          });
          const output = reader.stdout.getReader();
          const decoder = new TextDecoder();
          let stdout = "";
          while (!stdout.includes("\n")) {
            const { value, done } = await output.read();
            if (done) break;
            stdout += decoder.decode(value, { stream: true });
          }
          expect(stdout).toBe("spawning\n");
          await using writer = spawn({
            cmd: [
              bunExe(),
              "-e",
              `const fs = require("fs");
               fs.writeFileSync(${JSON.stringify(marker)}, "");
               fs.writeFileSync(${JSON.stringify(fifo)}, "from the writer");`,
            ],
            env: bunEnv,
            stdio: ["ignore", "ignore", "inherit"],
          });
          while (true) {
            const { value, done } = await output.read();
            if (done) break;
            stdout += decoder.decode(value, { stream: true });
          }
          expect(JSON.parse(stdout.slice("spawning\n".length))).toEqual({
            writerStarted: true,
            read: "from the writer",
          });
          expect([await reader.exited, await writer.exited]).toEqual([0, 0]);
        });

        // Linux gives a session leader the terminal that it opens without O_NOCTTY as its controlling terminal.
        // `detached` makes a session leader of both processes.
        it.concurrent.skipIf(!isLinux)("a terminal becomes the controlling terminal of neither process", async () => {
          const libc = dlopen(libcPathForDlopen(), {
            posix_openpt: { args: ["i32"], returns: "i32" },
            grantpt: { args: ["i32"], returns: "i32" },
            unlockpt: { args: ["i32"], returns: "i32" },
            ptsname: { args: ["i32"], returns: "cstring" },
          }).symbols;
          const O_RDWR = 0o2;
          const O_NOCTTY = 0o400;
          const master = libc.posix_openpt(O_RDWR | O_NOCTTY);
          expect(master).toBeGreaterThan(2);
          try {
            expect([libc.grantpt(master), libc.unlockpt(master)]).toEqual([0, 0]);
            const terminal = libc.ptsname(master).toString();
            await using proc = spawn({
              cmd: [
                bunExe(),
                "-e",
                `const { readFileSync } = require("fs");
                 // tty_nr, the controlling terminal, is the fifth field after the command name. 0 means none.
                 const controllingTerminal = stat => Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[4]);
                 const child = Bun.spawn({
                   cmd: [process.execPath, "-e", "process.stdout.write(require('fs').readFileSync('/proc/self/stat', 'utf8'))"],
                   detached: true,
                   stdin: Bun.file(${JSON.stringify(terminal)}),
                   stdout: "pipe",
                 });
                 const childStat = await child.stdout.text();
                 await child.exited;
                 console.log(JSON.stringify({
                   child: controllingTerminal(childStat),
                   parent: controllingTerminal(readFileSync("/proc/self/stat", "utf8")),
                 }));`,
              ],
              env: bunEnv,
              detached: true,
              stdin: "ignore",
              stdout: "pipe",
              stderr: "inherit",
            });
            const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
            expect(JSON.parse(stdout)).toEqual({ child: 0, parent: 0 });
            expect(exitCode).toBe(0);
          } finally {
            closeSync(master);
          }
        });
      });

      it("stdout can be read", async () => {
        const filePath = join(tmpdirSync(), "out.txt");
        await Bun.write(filePath, hugeString);
        gcTick();
        const promises = new Array(10);
        const statusCodes = new Array(10);
        for (let i = 0; i < promises.length; i++) {
          const { stdout, exited } = spawn({
            cmd: [bunExe(), "-e", `require('fs').createReadStream(${JSON.stringify(filePath)}).pipe(process.stdout)`],
            stdout: "pipe",
            stdin: "ignore",
            stderr: "inherit",
          });

          gcTick();

          promises[i] = readableStreamToText(stdout!);
          statusCodes[i] = exited;
          gcTick();
        }

        const outputs = await Promise.all(promises);
        const statuses = await Promise.all(statusCodes);

        withoutAggressiveGC(() => {
          for (let i = 0; i < outputs.length; i++) {
            const output = outputs[i];
            const status = statuses[i];
            expect(status).toBe(0);
            if (output !== hugeString) {
              expect(output.length).toBe(hugeString.length);
            }
            expect(output).toBe(hugeString);
          }
        });
      });

      it("kill(SIGKILL) works", async () => {
        const process = spawn({
          cmd: [shellExe(), "-c", "sleep 1000"],
          stdout: "pipe",
        });
        gcTick();
        const prom = process.exited;
        process.kill("SIGKILL");
        await prom;
      });

      it("kill() works", async () => {
        const process = spawn({
          cmd: [shellExe(), "-c", "sleep 1000"],
          stdout: "pipe",
        });
        gcTick();
        const prom = process.exited;
        process.kill();
        await prom;
      });

      it("kill() rejects String objects", async () => {
        const process = spawn({
          cmd: [shellExe(), "-c", "sleep 1000"],
          stdout: "pipe",
        });
        try {
          expect(() => process.kill(String.prototype as any)).toThrow(TypeError);
          expect(() => process.kill(new String("SIGKILL") as any)).toThrow(TypeError);
        } finally {
          process.kill();
          await process.exited;
        }
      });

      it("stdin can be read and stdout can be written", async () => {
        const proc = spawn({
          cmd: ["node", "-e", "process.stdin.setRawMode?.(true); process.stdin.pipe(process.stdout)"],
          stdout: "pipe",
          stdin: "pipe",
          lazy: true,
          stderr: "inherit",
        });

        var stdout = proc.stdout;
        var reader = stdout.getReader();
        proc.stdin!.write("hey\n");
        await proc.stdin!.end();
        var text = "";

        reader;
        var done = false,
          value;

        while (!done) {
          ({ value, done } = await reader.read());
          if (value) text += new TextDecoder().decode(value);
          if (done && text.length === 0) {
            reader.releaseLock();
            reader = stdout.getReader();
            done = false;
          }
        }
        expect(text.trim().length).toBe("hey".length);

        expect(text.trim()).toBe("hey");
        gcTick();
        await proc.exited;
      });

      it("stdin.end() rejects with EPIPE when the child exits before consuming the write", async () => {
        // The parent queues 16MB on stdin (comfortably larger than
        // kern.ipc.maxsockbuf on macOS and the 64KB named-pipe buffer on
        // Windows) so end() is still draining when the read end closes. A child
        // that exits while write() runs would reject write() instead.
        await using proc = spawn({
          cmd: [bunExe(), "-e", `process.on("message", () => process.exit(0));`],
          env: bunEnv,
          stdin: "pipe",
          stdout: "ignore",
          stderr: "ignore",
          ipc() {},
        });
        proc.stdin!.write(Buffer.alloc(16 * 1024 * 1024, 0x41));
        const ended = proc.stdin!.end();
        proc.send("exit");
        let caught: any;
        try {
          await ended;
        } catch (e) {
          caught = e;
        }
        expect(caught?.code).toBe("EPIPE");
        await proc.exited;
      });

      describe("pipe", () => {
        function huge() {
          return spawn({
            cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
            stdout: "pipe",
            stdin: new Blob([hugeString + "\n"]),
            stderr: "inherit",
          });
        }

        function helloWorld() {
          return spawn({
            cmd: ["node", "-e", "console.log('hello')"],
            stdout: "pipe",
            stdin: "ignore",
          });
        }

        const fixtures = [
          [helloWorld, "hello"],
          [huge, hugeString],
        ] as const;

        for (const [callback, fixture] of fixtures) {
          describe(fixture.slice(0, 12), () => {
            describe("should allow reading stdout", () => {
              it("before exit", async () => {
                const process = callback();
                const output = await process.stdout.text();
                await process.exited;
                const expected = fixture + "\n";

                expect(output.length).toBe(expected.length);
                expect(output).toBe(expected);
              });

              it("before exit (chunked)", async () => {
                const process = callback();
                var sink = new ArrayBufferSink();
                var any = false;
                var { resolve, promise } = Promise.withResolvers();

                (async function () {
                  var reader = process.stdout?.getReader();

                  var done = false,
                    value;
                  while (!done && resolve) {
                    ({ value, done } = await reader!.read());

                    if (value) {
                      any = true;
                      sink.write(value);
                    }
                  }

                  resolve && resolve();
                  // @ts-expect-error
                  resolve = undefined;
                })();
                await promise;
                expect(any).toBe(true);

                const expected = fixture + "\n";

                const output = await new Response(sink.end()).text();
                expect(output.length).toBe(expected.length);
                await process.exited;
                expect(output).toBe(expected);
              });

              it("after exit", async () => {
                const process = callback();
                await process.exited;
                const output = await process.stdout.text();
                const expected = fixture + "\n";
                expect(output.length).toBe(expected.length);
                expect(output).toBe(expected);
              });
            });
          });
        }

        it.skipIf(isWindows)("lazy: true releases an unread pipe after the child exits", async () => {
          // With lazy the reader is paused until JS pulls. If a slot is never
          // read, on_process_exit must still drain it so the fd and the
          // Subprocess wrapper are released.
          const refs: WeakRef<any>[] = [];
          for (let i = 0; i < 50; i++) {
            const p = spawn({
              cmd: ["sh", "-c", "echo out; echo err >&2"],
              stdout: "pipe",
              stderr: "pipe",
              lazy: true,
            });
            expect(await p.stdout.text()).toBe("out\n");
            await p.exited;
            refs.push(new WeakRef(p));
          }
          Bun.gc(true);
          await Bun.sleep(0);
          Bun.gc(true);
          const alive = refs.filter(r => r.deref() !== undefined).length;
          // Allow a couple of stragglers for GC timing; the regression kept
          // all 50 Strong-rooted.
          expect(alive).toBeLessThan(5);
        });

        it("should allow reading stdout after a few milliseconds", async () => {
          for (let i = 0; i < 50; i++) {
            const proc = Bun.spawn({
              cmd: ["git", "--version"],
              stdout: "pipe",
              stderr: "ignore",
              stdin: "ignore",
            });
            await Bun.sleep(1);
            const out = await proc.stdout.text();
            expect(out).not.toBe("");
          }
        });
      });

      it("throws errors for invalid arguments", async () => {
        expect(() => {
          spawnSync({
            cmd: ["node", "-e", "console.log('hi')"],
            cwd: "./this-should-not-exist",
          });
        }).toThrow("no such file or directory");
      });
    });
  });
}

// The waiter thread is the Linux fallback for kernels/sandboxes without pidfd;
// kqueue platforms (macOS, FreeBSD) always have EVFILT_PROC and its non-Linux
// loop has no wakeup for processes appended after it starts.
it.skipIf(Boolean(process.env.BUN_FEATURE_FLAG_FORCE_WAITER_THREAD) || (!isLinux && !isAndroid))(
  "with BUN_FEATURE_FLAG_FORCE_WAITER_THREAD",
  async () => {
    const result = spawnSync({
      cmd: [bunExe(), "test", path.resolve(import.meta.path)],
      env: {
        ...bunEnv,
        // Both flags are necessary to force this condition
        "BUN_FEATURE_FLAG_FORCE_WAITER_THREAD": "1",
        "BUN_GARBAGE_COLLECTOR_LEVEL": "1",
      },
      stderr: "inherit",
      stdout: "inherit",
      stdin: "inherit",
    });
    expect(result.exitCode).toBe(0);
  },
  192_000,
);

describe("spawn unref and kill should not hang", () => {
  const cmd = [shellExe(), "-c", "sleep 0.001"];

  it("kill and await exited", async () => {
    const promises = new Array(10);
    for (let i = 0; i < promises.length; i++) {
      const proc = spawn({
        cmd,
        stdout: "ignore",
        stderr: "ignore",
        stdin: "ignore",
      });
      proc.kill();
      promises[i] = proc.exited;
    }

    await Promise.all(promises);

    expect().pass();
  });
  it("unref", async () => {
    for (let i = 0; i < 10; i++) {
      const proc = spawn({
        cmd,
        stdout: "ignore",
        stderr: "ignore",
        stdin: "ignore",
      });
      proc.unref();
      await proc.exited;
    }

    expect().pass();
  });
  it("kill and unref", async () => {
    for (let i = 0; i < (isWindows ? 10 : 100); i++) {
      const proc = spawn({
        cmd,
        stdout: "ignore",
        stderr: "ignore",
        stdin: "ignore",
      });

      proc.kill();
      proc.unref();

      await proc.exited;
      console.count("Finished");
    }

    expect().pass();
  });
  it("unref and kill", async () => {
    for (let i = 0; i < (isWindows ? 10 : 100); i++) {
      const proc = spawn({
        cmd,
        stdout: "ignore",
        stderr: "ignore",
        stdin: "ignore",
      });
      proc.unref();
      proc.kill();
      await proc.exited;
    }

    expect().pass();
  });

  it("should not hang after unref", async () => {
    const proc = spawn({
      cmd: [bunExe(), path.join(import.meta.dir, "does-not-hang.js")],
      env: bunEnv,
      stdin: "pipe",
    });

    const exitCode = await proc.exited;
    await proc.stdin.end();
    expect(exitCode).toBe(0);
  });
});

async function runTest(sleep: string, order = ["sleep", "kill", "unref", "exited"]) {
  console.log("running", order.join(","), "x 100");
  const total = isWindows ? 10 : 100;
  // Iterations are independent; run a few at a time instead of strictly
  // serially. Kept small (5) because all 16 orders run in parallel.
  const batchSize = 5;

  async function runOne() {
    const proc = spawn({
      cmd: [shellExe(), "-c", `sleep ${sleep}`],
      stdout: "ignore",
      stderr: "ignore",
      stdin: "ignore",
    });
    for (let action of order) {
      switch (action) {
        case "sleep": {
          await Bun.sleep(1);
          break;
        }

        case "kill": {
          proc.kill();
          break;
        }

        case "unref": {
          proc.unref();
          break;
        }

        case "exited": {
          expect(await proc.exited).toBeNumber();
          break;
        }

        default: {
          throw new Error("unknown action");
        }
      }
    }
  }

  for (let i = 0; i < total; i += batchSize) {
    await Promise.all(Array.from({ length: Math.min(batchSize, total - i) }, runOne));
  }
  expect().pass();
}

describe("should not hang", () => {
  for (let sleep of ["0", "0.1"]) {
    it(
      "sleep " + sleep,
      async () => {
        const runs: Promise<void>[] = [];

        const baselineMaxFD = getMaxFD();
        for (const order of [
          ["sleep", "kill", "unref", "exited"],
          ["sleep", "unref", "kill", "exited"],
          ["kill", "sleep", "unref", "exited"],
          ["kill", "unref", "sleep", "exited"],
          ["unref", "sleep", "kill", "exited"],
          ["unref", "kill", "sleep", "exited"],
          ["exited", "sleep", "kill", "unref"],
          ["exited", "sleep", "unref", "kill"],
          ["exited", "kill", "sleep", "unref"],
          ["exited", "kill", "unref", "sleep"],
          ["exited", "unref", "sleep", "kill"],
          ["exited", "unref", "kill", "sleep"],
          ["unref", "exited"],
          ["exited", "unref"],
          ["kill", "exited"],
          ["exited"],
        ]) {
          runs.push(
            runTest(sleep, order).catch(err => {
              console.error("For order", JSON.stringify(order, null, 2));
              throw err;
            }),
          );
        }

        return await Promise.all(runs).then(ret => {
          // Assert we didn't leak file descriptors: a real leak here compounds
          // over 1600 iterations. The buffer accounts for the ~80 children that
          // are transiently alive at once (16 orders x 5 concurrent iterations)
          // plus any fds released lazily after `exited` resolves.
          expect(getMaxFD()).toBeLessThanOrEqual(baselineMaxFD + 256);
          return ret;
        });
      },
      128_000,
    );
  }
});

// What keeps a process alive whose only handle is a child's stdout reader (the
// child itself is unref'd): a read that can still deliver something does, a
// reader stopped at its highwater mark does not. Stopped, the pipe reader's
// poll is unregistered until the next pull, so it could not even observe the
// child going away. Node: readStop() at the highWaterMark leaves the handle
// inactive, and a pending read keeps it active.
describe("stdout reader of an unref'd child and process lifetime", () => {
  async function run(script: string) {
    await using proc = spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    return stdout;
  }

  // "saturating" fills the pipe faster than the parent reads it; "trickling"
  // lets most parent reads end in EAGAIN, the path that used to re-arm the
  // poll regardless of the highwater stop.
  const producers = {
    saturating: `const chunk = Buffer.alloc(8192, 120); for (;;) require("fs").writeSync(1, chunk);`,
    trickling: `const chunk = Buffer.alloc(2048, 120); setInterval(() => require("fs").writeSync(1, chunk), 1);`,
  };
  for (const [kind, producer] of Object.entries(producers)) {
    it.concurrent(
      `an idle reader stopped at the highwater mark does not keep the process alive (${kind} writer)`,
      async () => {
        const stdout = await run(`
        const producer = Bun.spawn({
          cmd: [process.execPath, "-e", ${JSON.stringify(producer)}],
          stdin: "ignore",
          stdout: "pipe",
          stderr: "inherit",
        });
        const reader = producer.stdout.getReader();
        // The running child no longer counts; only its stdout reader can keep this process alive now.
        producer.unref();
        let firstLength = -1;
        process.on("exit", () => {
          console.log(JSON.stringify({ gotFirstChunk: firstLength > 0, producerExitCode: producer.exitCode }));
          producer.kill("SIGKILL");
        });
        firstLength = (await reader.read()).value.length;
        // The reader stays locked and idle while the child keeps writing: the pipe
        // reader fills to its highwater mark and stops, and then nothing is pending.
      `);
        expect(JSON.parse(stdout)).toEqual({ gotFirstChunk: true, producerExitCode: null });
      },
    );
  }

  it.concurrent("a pending read keeps the process alive until the child writes", async () => {
    const child = `const fs = require("fs"); fs.readSync(0, Buffer.alloc(4)); fs.writeSync(1, "pong");`;
    // Not top-level await: an unsettled entry-module promise keeps the process
    // running on its own and would hide a read that does not.
    const stdout = await run(`
      const child = Bun.spawn({
        cmd: [process.execPath, "-e", ${JSON.stringify(child)}],
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      const reader = child.stdout.getReader();
      child.unref();
      (async () => {
        const pending = reader.read();
        child.stdin.write("ping");
        child.stdin.end();
        // Only this read is left to wait for. It must hold the process until "pong" arrives.
        const { value } = await pending;
        console.log(new TextDecoder().decode(value));
      })();
    `);
    expect(stdout).toBe("pong\n");
  });

  // node:child_process pause() stops the pipe reader (the poll is unregistered)
  // and resume() arms it again; the re-armed poll must hold the loop like the
  // first one did. The writer starts only once the parent is reading ("s"),
  // overfills the paused Readable, and sends "END" after a pause the parent has
  // to sit through idle on the pipe with nothing else pending.
  it.concurrent("a child_process stdout resumed after pause() keeps the process alive again", async () => {
    const writer = `
      const fs = require("fs");
      const chunk = Buffer.alloc(65536, "x");
      const waitForParent = () => fs.readSync(0, Buffer.alloc(1), 0, 1, null);
      waitForParent();
      for (let i = 0; i < 16; i++) fs.writeSync(1, chunk);
      waitForParent();
      setTimeout(() => fs.writeSync(1, "END"), 100);
    `;
    const stdout = await run(`
      const { spawn } = require("node:child_process");
      const child = spawn(process.execPath, ["-e", ${JSON.stringify(writer)}], { stdio: ["pipe", "pipe", "inherit"] });
      child.unref();
      let received = 0;
      let paused = false;
      let drained = false;
      child.stdout.on("data", chunk => {
        received += chunk.length;
        if (!paused) {
          paused = true;
          child.stdout.pause();
          const resumeWhenFull = () => {
            if (child.stdout.readableLength >= child.stdout.readableHighWaterMark) {
              console.log("resume");
              child.stdout.resume();
            } else {
              setImmediate(resumeWhenFull);
            }
          };
          setImmediate(resumeWhenFull);
        } else if (!drained && received >= 16 * 65536) {
          drained = true;
          child.stdin.end("g");
        }
      });
      child.stdout.on("end", () => console.log("end " + received));
      setImmediate(() => child.stdin.write("s"));
    `);
    expect(stdout).toBe("resume\nend " + (16 * 65536 + 3) + "\n");
  });
});

describe("unref() + .exited with nothing else ref'd (Windows)", () => {
  for (const [name, body] of [
    ["unref() then await .exited", `const p = Bun.spawn(opts); p.unref(); await p.exited;`],
    [".exited then unref() then await", `const p = Bun.spawn(opts); const done = p.exited; p.unref(); await done;`],
    [
      "onExit then unref()",
      `const { promise, resolve } = Promise.withResolvers();
       const p = Bun.spawn({ ...opts, onExit: resolve }); p.unref(); await promise;`,
    ],
  ] as const) {
    it(name, async () => {
      await using child = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const opts = { cmd: [${JSON.stringify(bunExe())}, "-e", ""], stdio: ["ignore", "ignore", "ignore"] };
           ${body}
           console.log("resolved");`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
      expect({ stdout, stderr, exitCode, signalCode: child.signalCode }).toEqual({
        stdout: "resolved\n",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });
  }
});

it("#3480", async () => {
  {
    using server = Bun.serve({
      port: 0,
      fetch: (req, res) => {
        Bun.spawnSync(["node", "-e", "console.log('1')"], {});
        return new Response("Hello world!");
      },
    });

    const response = await fetch("http://" + server.hostname + ":" + server.port);
    expect(await response.text()).toBe("Hello world!");
    expect(response.ok);
  }
});

describe("close handling", () => {
  var testNumber = 0;
  for (let stdin_ of [() => openSync(import.meta.path, "r"), "ignore", Bun.stdin, undefined as any] as const) {
    const stdinFn = typeof stdin_ === "function" ? stdin_ : () => stdin_;
    for (let stdout of [1, "ignore", Bun.stdout, undefined as any] as const) {
      for (let stderr of [2, "ignore", Bun.stderr, undefined as any] as const) {
        const thisTest = testNumber++;
        it(`#${thisTest} [ ${typeof stdin_ === "function" ? "fd" : stdin_}, ${stdout}, ${stderr} ]`, async () => {
          const stdin = stdinFn();

          function getExitPromise() {
            const { exited: proc1Exited } = spawn({
              cmd: ["node", "-e", "console.log('" + "Executing test " + thisTest + "')"],
              stdin,
              stdout,
              stderr,
            });

            const { exited: proc2Exited } = spawn({
              cmd: ["node", "-e", "console.log('" + "Executing test " + thisTest + "')"],
              stdin,
              stdout,
              stderr,
            });

            return Promise.all([proc1Exited, proc2Exited]);
          }

          // We do this to try to force the GC to finalize the Subprocess objects.
          await (async function () {
            let exitPromise = getExitPromise();

            if (typeof stdin === "number") {
              expect(() => fstatSync(stdin)).not.toThrow();
            }

            if (typeof stdout === "number") {
              expect(() => fstatSync(stdout)).not.toThrow();
            }

            if (typeof stderr === "number") {
              expect(() => fstatSync(stderr)).not.toThrow();
            }

            await exitPromise;
          })();

          Bun.gc(false);
          await Bun.sleep(0);

          if (typeof stdin === "number") {
            expect(() => fstatSync(stdin)).not.toThrow();
          }

          if (typeof stdout === "number") {
            expect(() => fstatSync(stdout)).not.toThrow();
          }

          if (typeof stderr === "number") {
            expect(() => fstatSync(stderr)).not.toThrow();
          }

          if (typeof stdin === "number") {
            closeSync(stdin);
          }
        });
      }
    }
  }

  it.skipIf(isWindows)("does not close caller-owned fds passed as extra stdio", async () => {
    const fd = openSync(import.meta.path, "r");
    try {
      await (async function () {
        const procs = Array.from({ length: 8 }, () =>
          spawn({
            cmd: [bunExe(), "-e", ""],
            env: bunEnv,
            stdio: ["ignore", "ignore", "ignore", fd],
          }),
        );
        // The caller-supplied fd should be exposed on stdio[N] (not null) while
        // still not being closed by the subprocess.
        expect(procs[0].stdio).toEqual([null, null, null, fd]);
        await Promise.all(procs.map(p => p.exited));
      })();

      Bun.gc(true);
      await Bun.sleep(0);
      Bun.gc(true);

      expect(() => fstatSync(fd)).not.toThrow();

      const { exited } = spawn({
        cmd: [bunExe(), "-e", `require("fs").fstatSync(3)`],
        env: bunEnv,
        stdio: ["ignore", "ignore", "inherit", fd],
      });
      expect(await exited).toBe(0);
    } finally {
      try {
        closeSync(fd);
      } catch {}
    }
  });

  it.skipIf(isWindows)("stdio[N] for non-fd extra slots is null", async () => {
    const fd = openSync(import.meta.path, "r");
    try {
      await using proc = spawn({
        cmd: [bunExe(), "-e", ""],
        env: bunEnv,
        stdio: ["ignore", "ignore", "ignore", "ignore", fd],
      });
      expect(proc.stdio).toEqual([null, null, null, null, fd]);
      await proc.exited;
    } finally {
      try {
        closeSync(fd);
      } catch {}
    }
  });

  for (const [label, makeStdio] of [
    ["undefined", () => ["ignore", "pipe", "inherit", undefined, undefined]],
    // eslint-disable-next-line no-sparse-arrays
    ["a hole", () => ["ignore", "pipe", "inherit", , "ignore"]],
  ] as const) {
    it(`stdio[N>=3] = ${label} is treated as ignore`, async () => {
      await using proc = spawn({
        cmd: [bunExe(), "-e", "process.stdout.write('ok')"],
        env: bunEnv,
        stdio: makeStdio() as any,
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("ok");
      expect(proc.stdio).toEqual([null, null, null, null, null]);
      expect(exitCode).toBe(0);
    });

    it(`spawnSync stdio[N>=3] = ${label} is treated as ignore`, () => {
      const { stdout, exitCode } = spawnSync({
        cmd: [bunExe(), "-e", "process.stdout.write('ok')"],
        env: bunEnv,
        stdio: makeStdio() as any,
      });
      expect(stdout.toString()).toBe("ok");
      expect(exitCode).toBe(0);
    });
  }

  describe("stdio[N>=3] blob-like inputs", () => {
    const readFd3 = `const fs = require("fs"); const b = Buffer.alloc(64); const n = fs.readSync(3, b); process.stdout.write(b.subarray(0, n));`;

    it("Bun.file(path) at index >= 3 is readable in the child", async () => {
      const file = join(tmp, "stdio-extra-bunfile.txt");
      writeFileSync(file, "from-bun-file");
      await using proc = spawn({
        cmd: [bunExe(), "-e", readFd3],
        env: bunEnv,
        stdio: ["ignore", "pipe", "pipe", Bun.file(file)],
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "from-bun-file", stderr: "", exitCode: 0 });
    });

    it("Bun.file(fd) at index >= 3 is readable in the child", async () => {
      const file = join(tmp, "stdio-extra-bunfile-fd.txt");
      writeFileSync(file, "from-bun-file-fd");
      const fd = openSync(file, "r");
      try {
        await using proc = spawn({
          cmd: [bunExe(), "-e", readFd3],
          env: bunEnv,
          stdio: ["ignore", "pipe", "pipe", Bun.file(fd)],
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, stderr, exitCode }).toEqual({ stdout: "from-bun-file-fd", stderr: "", exitCode: 0 });
      } finally {
        closeSync(fd);
      }
    });

    it("empty Blob at index >= 3 is treated as ignore", async () => {
      await using proc = spawn({
        cmd: [bunExe(), "-e", "process.stdout.write('ok')"],
        env: bunEnv,
        stdio: ["ignore", "pipe", "pipe", new Blob([]) as any],
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok", stderr: "", exitCode: 0 });
    });

    const pullStream = () =>
      new ReadableStream({
        pull(c) {
          c.enqueue(new Uint8Array([1]));
          c.close();
        },
      });
    for (const [label, make, msg] of [
      ["Blob", () => new Blob(["from-blob"]), "Blob cannot be used for stdio[3] yet"],
      ["Response", () => new Response("from-response"), "Blob cannot be used for stdio[3] yet"],
      [
        "Request",
        () => new Request("http://x", { method: "POST", body: "from-request" }),
        "Blob cannot be used for stdio[3] yet",
      ],
      ["ReadableStream", () => pullStream(), "ReadableStream cannot be used for stdio[3] yet"],
      ["Response(ReadableStream)", () => new Response(pullStream()), "ReadableStream cannot be used for stdio[3] yet"],
      [
        "Request(ReadableStream)",
        () => new Request("http://x", { method: "POST", body: pullStream() }),
        "ReadableStream cannot be used for stdio[3] yet",
      ],
    ] as const) {
      it(`${label} at index >= 3 throws instead of panicking`, () => {
        expect(() =>
          spawn({
            cmd: [bunExe(), "-e", ""],
            env: bunEnv,
            stdio: ["ignore", "pipe", "pipe", make() as any],
          }),
        ).toThrow(msg);
      });
    }

    it("'socket-fd' at index < 3 throws", () => {
      expect(() =>
        spawn({
          cmd: [bunExe(), "-e", ""],
          env: bunEnv,
          // intentionally invalid at index 0
          stdio: ["socket-fd" as any, "pipe", "pipe"],
        }),
      ).toThrow("'socket-fd' is only supported at indices >= 3");
    });

    it("'socket-fd' with spawnSync throws", () => {
      // SyncSubprocess has no .stdio, so the caller could never receive
      // the fd to close; reject rather than leak it.
      expect(() =>
        spawnSync({
          cmd: [bunExe(), "-e", ""],
          env: bunEnv,
          stdio: ["ignore", "ignore", "ignore", "socket-fd"],
        }),
      ).toThrow("'socket-fd' cannot be used with spawnSync");
    });

    it.skipIf(isWindows)(
      "'socket-fd' at index >= 3 exposes a caller-owned fd the subprocess does not close",
      async () => {
        await using proc = spawn({
          cmd: [bunExe(), "-e", "require('fs').writeSync(3, 'hello-from-child')"],
          env: bunEnv,
          stdio: ["ignore", "ignore", "ignore", "socket-fd"],
        });
        const fd = proc.stdio[3];
        expect(typeof fd).toBe("number");
        try {
          await proc.exited;
          // fd is UnownedFd: still open and readable here (process exit does
          // not touch stdio_pipes), and finalize_streams on later GC will skip
          // this slot. The caller owns the close.
          const buf = Buffer.alloc(64);
          const n = readSync(fd as number, buf);
          expect(buf.subarray(0, n).toString()).toBe("hello-from-child");
        } finally {
          // Caller is responsible for closing it.
          closeSync(fd as number);
        }
        expect(() => fstatSync(fd as number)).toThrow(expect.objectContaining({ code: "EBADF" }));
      },
    );

    it.skipIf(isWindows)("'pipe' at index >= 3: reading .stdio transfers fd ownership to the caller", async () => {
      // Once .stdio exposes the raw fd number, JS owns it; the Subprocess
      // finalizer must not close that number again at GC time (the kernel may
      // have recycled it). Run in a child so a debug abort shows as exit != 0.
      const fixture = /* js */ `
        const fs = require("node:fs");
        let hits = 0;
        for (let i = 0; i < 4; i++) {
          let p = Bun.spawn({
            cmd: ["/bin/sh", "-c", "printf hi >&3"],
            stdio: ["ignore", "ignore", "ignore", "pipe"],
          });
          await p.exited;
          const fd = p.stdio[3];
          if (typeof fd !== "number") throw new Error("stdio[3] not a number: " + fd);
          const b = Buffer.alloc(8);
          if (fs.readSync(fd, b) !== 2 || b.subarray(0, 2).toString() !== "hi")
            throw new Error("stdio[3] unreadable");
          fs.closeSync(fd);
          const victim = fs.openSync(process.execPath, "r");
          p = null;
          Bun.gc(true);
          await Bun.sleep(0);
          Bun.gc(true);
          try { fs.fstatSync(victim); } catch { hits++; }
          try { fs.closeSync(victim); } catch {}
        }
        if (hits) throw new Error("finalizer closed " + hits + "/4 recycled fds");
        console.log("PASS");
      `;
      await using proc = spawn({
        cmd: [bunExe(), "-e", fixture],
        env: bunEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "PASS", stderr: "", exitCode: 0 });
    });

    it.if(isWindows)("'pipe' at index >= 3: the handle .stdio exposes is not closed again at GC", async () => {
      // On Windows .stdio[3] is a HANDLE value. net.connect({fd}) adopts it
      // and closes it with the socket. The getter used to expose the handle
      // of its own pipe and close that handle again when the Subprocess
      // was GC'd. Windows reuses a closed handle value at once, so the second
      // close destroyed whatever owned the value by then (a worker thread's
      // handle, in the crash reports). Here the new owner is an event we put
      // into the value on purpose: it stays signaled unless something closes
      // it out from under us.
      const fixture = /* js */ `
        import { dlopen } from "bun:ffi";
        import { connect } from "node:net";
        const k32 = dlopen("kernel32.dll", {
          CreateEventW: { args: ["ptr", "i32", "i32", "ptr"], returns: "ptr" },
          SetHandleInformation: { args: ["ptr", "u32", "u32"], returns: "i32" },
          WaitForSingleObject: { args: ["ptr", "u32"], returns: "u32" },
          CloseHandle: { args: ["ptr"], returns: "i32" },
        }).symbols;
        const WAIT_OBJECT_0 = 0;
        const isOpen = handle => k32.SetHandleInformation(handle, 0, 0) !== 0;

        // Returns the handle value .stdio[3] exposed, now occupied by our
        // event, or null when something else took the value first. The
        // Subprocess is unreachable once this returns.
        async function spawnReadAndReoccupy() {
          const proc = Bun.spawn({
            cmd: [process.execPath, "-e", "require('fs').writeSync(3, 'hi')"],
            stdio: ["ignore", "ignore", "ignore", "pipe"],
          });
          const handle = proc.stdio[3];
          if (typeof handle !== "number") throw new Error("stdio[3] is " + String(handle));
          if (proc.stdio[3] !== handle) throw new Error("stdio[3] changed between reads");
          const socket = connect({ fd: handle });
          let data = "";
          socket.on("data", chunk => (data += chunk));
          // EOF when the child exits; the socket closes the handle.
          await new Promise(resolve => socket.once("close", resolve));
          await proc.exited;
          if (data !== "hi") throw new Error("read " + JSON.stringify(data) + " through stdio[3]");
          if (isOpen(handle)) return null;

          // Allocate until the kernel gives the value back to us.
          const misses = [];
          let occupied = false;
          for (let i = 0; i < 4096 && !occupied && !isOpen(handle); i++) {
            const event = Number(k32.CreateEventW(null, 1, 1, null));
            if (event === handle) occupied = true;
            else misses.push(event);
          }
          for (const event of misses) k32.CloseHandle(event);
          return occupied ? handle : null;
        }

        const events = [];
        for (let i = 0; i < 3; i++) {
          const handle = await spawnReadAndReoccupy();
          if (handle !== null) events.push(handle);
        }
        for (let i = 0; i < 8; i++) {
          Bun.gc(true);
          await Bun.sleep(0);
        }
        const closedAgain = events.filter(event => k32.WaitForSingleObject(event, 0) !== WAIT_OBJECT_0);
        for (const event of events) k32.CloseHandle(event);
        if (closedAgain.length) {
          throw new Error("the Subprocess finalizer closed " + closedAgain.length + "/" + events.length + " handle values it had handed out");
        }
        console.log("PASS");
      `;
      await using proc = spawn({
        cmd: [bunExe(), "-e", fixture],
        env: bunEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "PASS", stderr: "", exitCode: 0 });
    });
  });
});

it("resourceUsage has records with no prototype", () => {
  const usage = spawnSync({ cmd: [bunExe(), "-e", "1"], env: bunEnv }).resourceUsage;
  const shape = (record: object) => [
    Object.getPrototypeOf(record),
    Object.entries(record).map(([name, value]) => `${name}: ${typeof value}`),
  ];
  expect(shape(usage.contextSwitches)).toEqual([null, ["voluntary: number", "involuntary: number"]]);
  expect(shape(usage.cpuTime)).toEqual([null, ["user: bigint", "system: bigint", "total: bigint"]]);
  expect(shape(usage.messages)).toEqual([null, ["sent: number", "received: number"]]);
  expect(shape(usage.ops)).toEqual([null, ["in: number", "out: number"]]);
  expect(usage.cpuTime.total).toBe(usage.cpuTime.user + usage.cpuTime.system);
});

it("dispose keyword works", async () => {
  let captured;
  {
    await using proc = spawn({
      cmd: [bunExe(), "-e", "await Bun.sleep(100000)"],
    });
    captured = proc;
    await Bun.sleep(100);
  }
  await Bun.sleep(0);
  expect(captured.killed).toBe(true);
  expect(captured.exitCode).toBe(null);
  expect(captured.signalCode).toBe("SIGTERM");
});

it("error does not UAF", async () => {
  let emsg = "";
  try {
    Bun.spawnSync({ cmd: ["command-is-not-found-uh-oh"] });
  } catch (e) {
    emsg = (e as Error).message;
  }
  expect(emsg).toInclude(" ");
});

it("throws when an ArrayBufferView is used for stdout or stderr", async () => {
  const fixture = `
    const results = [];
    for (const key of ["stdout", "stderr"]) {
      for (const fn of ["spawn", "spawnSync"]) {
        try {
          Bun[fn]({ cmd: [process.execPath, "-e", ""], [key]: new Uint8Array(8) });
          results.push(fn + ":" + key + ":spawned");
        } catch (err) {
          results.push(fn + ":" + key + ":" + err.message);
        }
      }
    }
    console.log(JSON.stringify(results));
  `;
  await using proc = spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const message = "ArrayBufferView cannot be used for stdout/stderr yet";
  expect(JSON.parse(stdout.trim())).toEqual([
    `spawn:stdout:${message}`,
    `spawnSync:stdout:${message}`,
    `spawn:stderr:${message}`,
    `spawnSync:stderr:${message}`,
  ]);
  expect(exitCode).toBe(0);
});

it("leaves a caller-supplied stdout fd open when stdin stream setup fails", async () => {
  const file = join(tmp, "stdin-setup-failure.txt");
  const fixture = `
    const { openSync, fstatSync, writeSync, closeSync } = require("node:fs");
    const fd = openSync(process.env.OUT_FILE, "w");
    // The stdin sink invokes pull() synchronously while Bun.spawn wires up stdin.
    const stream = new ReadableStream({
      type: "direct",
      pull() {
        throw new Error("pull unavailable");
      },
    });
    let message = "did not throw";
    try {
      Bun.spawn({ cmd: [process.execPath, "-e", "0"], stdio: [stream, fd, "ignore"] });
    } catch (err) {
      message = err.message;
    }
    fstatSync(fd);
    writeSync(fd, "still-open");
    closeSync(fd);
    Bun.gc(true);
    console.log(message);
    process.exit(0);
  `;
  await using proc = spawn({
    cmd: [bunExe(), "-e", fixture],
    env: { ...bunEnv, OUT_FILE: file },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("pull unavailable");
  expect(readFileSync(file, "utf8")).toContain("still-open");
  expect(exitCode).toBe(0);
});

it("leaves a Bun.file(fd) stdout open when stdin stream setup fails", async () => {
  // Bun.file(fd) as stdout is an fd-backed Blob; extract_blob lowers it to
  // Stdio::Fd before spawn, so the error-path cleanup must recognise it as
  // caller-owned via the Fd variant and leave it open.
  const file = join(tmp, "stdin-setup-failure-blob.txt");
  const fixture = `
    const { openSync, fstatSync, writeSync, closeSync } = require("node:fs");
    const fd = openSync(process.env.OUT_FILE, "w");
    // The stdin sink invokes pull() synchronously while Bun.spawn wires up stdin.
    const stream = new ReadableStream({
      type: "direct",
      pull() {
        throw new Error("pull unavailable");
      },
    });
    let message = "did not throw";
    try {
      Bun.spawn({ cmd: [process.execPath, "-e", "0"], stdio: [stream, Bun.file(fd), "ignore"] });
    } catch (err) {
      message = err.message;
    }
    fstatSync(fd);
    writeSync(fd, "still-open");
    closeSync(fd);
    Bun.gc(true);
    console.log(message);
    process.exit(0);
  `;
  await using proc = spawn({
    cmd: [bunExe(), "-e", fixture],
    env: { ...bunEnv, OUT_FILE: file },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("pull unavailable");
  expect(readFileSync(file, "utf8")).toContain("still-open");
  expect(exitCode).toBe(0);
});

// The child opens a path at the slot for "ignore", for "inherit" of a slot that
// is closed in the parent (both /dev/null), and for Bun.file(path) at fd 1 or 2. open()
// returns the lowest free fd, so with the slot free it returns the slot itself, and the
// open + dup2 + close sequence closed it again. The parent opens a Bun.file(path) at
// fd 0: its open takes the free fd 0, and the child gets a duplicate from above the slots.
describe.if(isLinux)("a stdio slot that is closed in the parent", () => {
  // In a fresh bun: closes `fd`, spawns a child with `stdio`, and reports what the
  // child has at `fd`. The child is not bun, because bun reopens closed stdio as
  // /dev/null at startup.
  async function childTarget(fd: number, stdio: string) {
    const fixture = `
      import { closeSync, readlinkSync } from "node:fs";
      closeSync(${fd});
      const child = Bun.spawn({ cmd: ["sleep", "1000"], stdio: ${stdio} });
      let target;
      try {
        target = readlinkSync("/proc/" + child.pid + "/fd/${fd}");
      } catch (e) {
        target = e.code;
      }
      child.kill();
      await child.exited;
      // Print to a slot that is still open.
      (${fd} === 1 ? console.error : console.log)("target: " + target);
    `;
    await using proc = spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // Match the line: a sanitizer build can add its own warnings to stderr.
    const target = (fd === 1 ? stderr : stdout).match(/^target: (.*)$/m)?.[1];
    return { target: target ?? stdout + stderr, exitCode };
  }

  describe.each([0, 1, 2])("fd %d", fd => {
    it.concurrent.each(["ignore", "inherit", "Bun.file"])("with %s is open in the child", async mode => {
      // No "pipe": its socketpair would take the free slot before the spawn.
      const stdio = [`"inherit"`, `"inherit"`, `"inherit"`];
      let expected = "/dev/null";
      if (mode === "Bun.file") {
        expected = join(realpathSync(tmp), `closed-slot-${fd}.txt`);
        writeFileSync(expected, "");
        stdio[fd] = `Bun.file(${JSON.stringify(expected)})`;
      } else {
        stdio[fd] = JSON.stringify(mode);
      }
      expect(await childTarget(fd, `[${stdio.join(", ")}]`)).toEqual({ target: expected, exitCode: 0 });
    });
  });

  // The child's end of the stdin socketpair takes the free fd 1 in the parent. The
  // child closes it after the dup2 onto fd 0, so fd 1 is free when it opens /dev/null.
  it.concurrent("fd 1 with ignore next to a pipe is open in the child", async () => {
    expect(await childTarget(1, `["pipe", "ignore", "inherit"]`)).toEqual({ target: "/dev/null", exitCode: 0 });
  });
});

// Runs a command under a seccomp filter that fails, with EACCES, every open(2) flavour that carries
// O_CREAT. `skip` means this host cannot do that (no C compiler, no kernel headers, or a kernel or
// sandbox that refuses the filter). `error` is a bug in the helper itself.
const denyCreat: { bin: string } | { skip: true } | { error: string } = (() => {
  const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
  if (!isLinux || !cc) return { skip: true };
  const dir = tempDir("deny-creat", {
    "kernel-headers.c": "#include <linux/filter.h>\n#include <linux/seccomp.h>\n",
    "deny-creat.c": `
#include <errno.h>
#include <fcntl.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <stddef.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>

/* usage: deny-creat <command> [args...]
          deny-creat --probe    exit 0 when the filter works on this host, else 77 */
int main(int argc, char **argv) {
  struct sock_filter filter[] = {
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
#ifdef __NR_open
    /* x86_64: glibc's open() is the openat syscall, musl's is the open syscall. */
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_openat, 3, 0),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_open, 4, 0),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_creat, 5, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[2])), /* openat flags */
    BPF_JUMP(BPF_JMP | BPF_JA, 1, 0, 0),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[1])), /* open flags */
#else
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_openat, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[2])), /* openat flags */
#endif
    BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, O_CREAT, 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EACCES),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
  };
  struct sock_fprog prog = { sizeof(filter) / sizeof(filter[0]), filter };
  if (argc < 2) return 2;
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) return 77;
  if (prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &prog) != 0) return 77;
  if (strcmp(argv[1], "--probe") == 0) {
    /* libc's own open() must now fail with O_CREAT and still work without it. */
    int denied = open("/dev/null", O_WRONLY | O_CREAT, 0600) < 0 && errno == EACCES;
    return denied && open("/dev/null", O_RDONLY) >= 0 ? 0 : 77;
  }
  execvp(argv[1], argv + 1);
  return 127;
}
`,
  });
  const result = ((): typeof denyCreat => {
    const bin = join(String(dir), "deny-creat");
    try {
      const compile = spawnSync({ cmd: [cc, "-O0", "-o", bin, join(String(dir), "deny-creat.c")], stderr: "pipe" });
      if (compile.exitCode !== 0) {
        // A host without the kernel headers (a separate package on some distros) skips. Any other failure is a bug.
        const headers = spawnSync({
          cmd: [cc, "-E", join(String(dir), "kernel-headers.c")],
          stdout: "ignore",
          stderr: "ignore",
        });
        return headers.exitCode === 0 ? { error: compile.stderr.toString() } : { skip: true };
      }
      return spawnSync({ cmd: [bin, "--probe"] }).exitCode === 0 ? { bin } : { skip: true };
    } catch {
      // spawnSync throws when the host cannot run the binary it built.
      return { skip: true };
    }
  })();
  // The test needs the binary until the file ends. Every other outcome is done with the directory now.
  if ("bin" in result) afterAll(() => dir[Symbol.dispose]());
  else dir[Symbol.dispose]();
  return result;
})();

// stdio "ignore" and an inherited slot whose fd is closed open /dev/null, and a Bun.file() as stdin is
// only read. None of these opens may carry O_CREAT: where the path does not exist, it creates a regular file.
it.skipIf("skip" in denyCreat)("a stdio open that does not write to a Bun.file() has no O_CREAT", async () => {
  if ("error" in denyCreat) throw new Error("failed to compile deny-creat.c:\n" + denyCreat.error);
  using dir = tempDir("spawn-stdio-no-creat", { "in.txt": "" });
  await using proc = spawn({
    cmd: [
      (denyCreat as { bin: string }).bin,
      bunExe(),
      "-e",
      `import { spawnSync } from "node:child_process";
       import { closeSync, openSync } from "node:fs";
       const exit = code => [process.execPath, "-e", "process.exit(" + code + ")"];
       const result = {};
       try {
         closeSync(openSync("created-by-the-test", "w"));
         result.create = "allowed";
       } catch (e) {
         result.create = e.code;
       }
       try {
         result.ignore = Bun.spawnSync({ cmd: exit(7), stdio: ["ignore", "ignore", "ignore"] }).exitCode;
       } catch (e) {
         result.ignore = String(e);
       }
       const node = spawnSync(process.execPath, ["-e", "process.exit(8)"], { stdio: "ignore" });
       result.node = node.error ? String(node.error) : node.status;
       try {
         result.file = Bun.spawnSync({ cmd: exit(9), stdio: [Bun.file("in.txt"), "ignore", "ignore"] }).exitCode;
       } catch (e) {
         result.file = String(e);
       }
       // An inherited slot whose fd is closed gets /dev/null too.
       closeSync(0);
       try {
         const child = Bun.spawn({ cmd: exit(10), stdio: ["inherit", "ignore", "ignore"] });
         result.closedStdin = await child.exited;
       } catch (e) {
         result.closedStdin = String(e);
       }
       console.log(JSON.stringify(result));`,
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual({ create: "EACCES", ignore: 7, node: 8, file: 9, closedStdin: 10 });
  expect(exitCode).toBe(0);
});

// Bun.file(fd).stream() (like the shell's stdio and cwd handles) works on a
// dup() of the descriptor. POSIX dup() uses F_DUPFD_CLOEXEC; the Windows side must match.
it.if(isWindows)("handles duplicated for Bun.file(fd).stream() are not inherited by children", async () => {
  const N = 64;
  // Bigger than the stream's high-water mark, so each reader parks on its
  // duplicate instead of reading to EOF and closing it.
  using dir = tempDir("spawn-dup-inherit", { "data.bin": Buffer.alloc(1024 * 1024) });

  const k32 = dlopen("kernel32.dll", {
    GetCurrentProcess: { args: [], returns: "ptr" },
    GetProcessHandleCount: { args: ["ptr", "ptr"], returns: "i32" },
  });
  const ownHandleCount = () => {
    const out = new Uint32Array(1);
    if (k32.symbols.GetProcessHandleCount(k32.symbols.GetCurrentProcess(), out) === 0) {
      throw new Error("GetProcessHandleCount failed");
    }
    return out[0];
  };

  // The child reports how many handles it was started with.
  const spawnHandleCounter = () =>
    spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { dlopen } from "bun:ffi";
        const k32 = dlopen("kernel32.dll", {
          GetCurrentProcess: { args: [], returns: "ptr" },
          GetProcessHandleCount: { args: ["ptr", "ptr"], returns: "i32" },
        });
        const out = new Uint32Array(1);
        if (k32.symbols.GetProcessHandleCount(k32.symbols.GetCurrentProcess(), out) === 0) {
          throw new Error("GetProcessHandleCount failed");
        }
        console.log(out[0]);
        `,
      ],
      env: bunEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
  const reportedHandleCount = async (proc: ReturnType<typeof spawnHandleCounter>) => {
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    return Number(stdout.trim());
  };

  const fds = Array.from({ length: N }, () => openSync(join(String(dir), "data.bin"), "r"));
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  try {
    // Plain descriptors are already non-inheritable; this child is the baseline.
    await using control = spawnHandleCounter();

    const before = ownHandleCount();
    for (const fd of fds) readers.push(Bun.file(fd).stream().getReader() as ReadableStreamDefaultReader<Uint8Array>);
    // getReader() starts the stream, which dup()s the descriptor: the
    // duplicates exist in this process while the next child is created.
    expect(ownHandleCount() - before).toBeGreaterThanOrEqual(N);
    await using withDuplicates = spawnHandleCounter();

    const [controlCount, withDuplicatesCount] = await Promise.all([
      reportedHandleCount(control),
      reportedHandleCount(withDuplicates),
    ]);
    // An inheritable dup() hands every one of the N duplicates to the child,
    // so the difference used to be exactly N.
    expect(withDuplicatesCount - controlCount).toBeLessThan(N / 2);
  } finally {
    await Promise.all(readers.map(reader => reader.cancel()));
    for (const fd of fds) closeSync(fd);
  }
});

it.if(isWindows)("throws a spawn error for a cwd longer than the maximum path length", async () => {
  const fixture = `
    try {
      Bun.spawnSync({ cmd: [process.execPath, "-e", ""], cwd: Buffer.alloc(200000, 97).toString() });
      console.log("spawned");
    } catch (err) {
      console.log(err instanceof Error ? "threw" : String(err));
    }
  `;
  await using proc = spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe("threw");
  expect(exitCode).toBe(0);
});

describe("onDisconnect", () => {
  it("ipc delivers message", async () => {
    const msg = Promise.withResolvers<void>();

    let ipcMessage: unknown;

    await using proc = spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          process.send("hello");
          Promise.resolve().then(() => process.exit(0));
        `,
      ],
      ipc: message => {
        ipcMessage = message;
        msg.resolve();
      },
      stdio: ["inherit", "inherit", "inherit"],
      env: bunEnv,
    });

    await msg.promise;
    expect(ipcMessage).toBe("hello");
    expect(await proc.exited).toBe(0);
  });

  it("onDisconnect callback is called when IPC disconnects", async () => {
    const disc = Promise.withResolvers<void>();

    let disconnectCalled = false;

    await using proc = spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          Promise.resolve().then(() => {
            process.disconnect();
            process.exit(0);
          });
        `,
      ],
      // Ensure IPC channel is opened without relying on a message
      ipc: () => {},
      onDisconnect: () => {
        disconnectCalled = true;
        disc.resolve();
      },
      stdio: ["inherit", "inherit", "inherit"],
      env: bunEnv,
    });

    await disc.promise;
    expect(disconnectCalled).toBe(true);
    expect(await proc.exited).toBe(0);
  });

  it("onDisconnect is not called when IPC is not used", async () => {
    await using proc = spawn({
      cmd: [bunExe(), "-e", "console.log('hello')"],
      onDisconnect: () => {
        expect().fail("onDisconnect was called()");
      },
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
    });
    expect(await proc.exited).toBe(0);
  });
});

describe("argv0", () => {
  it("argv0 option changes process.argv0 but not executable", async () => {
    await using proc = spawn({
      cmd: [bunExe(), "-e", "console.log(process.argv0); console.log(process.execPath)"],
      argv0: "custom-argv0",
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
      env: bunEnv,
    });

    const output = await proc.stdout.text();
    const lines = output.trim().split(/\r?\n/);
    expect(lines[0]).toBe("custom-argv0");
    expect(path.normalize(lines[1])).toBe(path.normalize(bunExe()));
    await proc.exited;
  });

  it("argv0 option works with spawnSync", () => {
    const argv0 = "custom-argv0-sync";

    const proc = spawnSync({
      cmd: [bunExe(), "-e", "console.log(JSON.stringify({ argv0: process.argv0, execPath: process.execPath }))"],
      argv0,
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
      env: bunEnv,
    });

    const output = JSON.parse(proc.stdout.toString().trim());
    expect(output).toEqual({ argv0, execPath: path.normalize(bunExe()) });
  });

  it("argv0 defaults to cmd[0] when not specified", async () => {
    await using proc = spawn({
      cmd: [bunExe(), "-e", "console.log(process.argv0)"],
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
      env: bunEnv,
    });

    const output = await proc.stdout.text();
    expect(output.trim()).toBe(bunExe());
    await proc.exited;
  });
});

describe("option combinations", () => {
  it("detached + argv0 works together", async () => {
    await using proc = spawn({
      cmd: [bunExe(), "-e", "console.log(process.argv0)"],
      detached: true,
      argv0: "custom-name",
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
      env: bunEnv,
    });

    const output = await proc.stdout.text();
    expect(output.trim()).toBe("custom-name");
    await proc.exited;
  });

  it("onDisconnect + ipc + serialization works together", async () => {
    let messageReceived = false;
    let disconnectCalled = false;

    const msg = Promise.withResolvers<void>();
    const disc = Promise.withResolvers<void>();

    await using proc = spawn({
      cmd: [
        bunExe(),
        "-e",
        `
         process.send({type: "hello", data: "world"});
         Promise.resolve().then(() => {
           process.disconnect();
           process.exit(0);
         });
        `,
      ],
      ipc: message => {
        expect(message).toEqual({ type: "hello", data: "world" });
        messageReceived = true;
        msg.resolve();
      },
      onDisconnect: () => {
        disconnectCalled = true;
        disc.resolve();
      },
      serialization: "advanced",
      stdio: ["inherit", "inherit", "inherit"],
      env: bunEnv,
    });

    await Promise.all([msg.promise, disc.promise]);
    expect(messageReceived).toBe(true);
    expect(disconnectCalled).toBe(true);
    expect(await proc.exited).toBe(0);
  });
});

describe("uid/gid", () => {
  it.if(isPosix && isRoot)("applies uid and gid to the child", async () => {
    await using proc = spawn({ cmd: ["id", "-u"], uid: 65534, gid: 65534, stdout: "pipe" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("65534");
    expect(exitCode).toBe(0);
  });

  it.if(isPosix && isRoot)("omitting uid/gid leaves the child's ids unchanged", async () => {
    await using proc = spawn({ cmd: ["id", "-u"], stdout: "pipe" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("0");
    expect(exitCode).toBe(0);
  });

  it.if(isPosix && !isRoot)("throws EPERM for a uid the process cannot set", () => {
    let thrown: any;
    try {
      spawn({ cmd: ["id"], uid: 0 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown?.code).toBe("EPERM");
  });
});

// The allocator opts its own mappings out of THP; it must not use
// prctl(PR_SET_THP_DISABLE), which children inherit across execve. Gate on our
// parent so an environment (or older bun) that disabled THP itself skips.
function thpEnabled(status: string) {
  return status.match(/^THP_enabled:\s*(\d)/m)?.[1];
}
function parentThp() {
  if (!isLinux) return undefined;
  try {
    return thpEnabled(readFileSync(`/proc/${process.ppid}/status`, "utf8"));
  } catch {
    return undefined; // hidepid mount: cannot tell, skip
  }
}
it.if(parentThp() === "1")("spawned children keep the system THP policy", async () => {
  await using proc = spawn({ cmd: ["cat", "/proc/self/status"], stdout: "pipe", stderr: "inherit" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(thpEnabled(stdout)).toBe("1");
  expect(thpEnabled(readFileSync("/proc/self/status", "utf8"))).toBe("1");
  expect(exitCode).toBe(0);
});

// Runs a script in a fresh bun process, so its fd numbers are low and known and a blocked spawnSync cannot block this runner.
async function runInFreshProcess(script: string) {
  await using proc = spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// A socketpair end that bun hands to a child keeps the file status flags bun gave it. A child that
// is not bun or node does a plain write(2) on the IPC fd, which is short or fails with EAGAIN when the fd is O_NONBLOCK.
describe.skipIf(!isPosix)("file status flags handed to the child", () => {
  const probe = join(import.meta.dir, "fixtures", "fd-nonblock-probe.js");

  it.concurrent("the ipc fd is blocking", async () => {
    await using proc = spawn({
      cmd: [bunExe(), probe, "3"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      ipc() {},
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("3:blocking\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

describe.skipIf(!isPosix)("stdio source fds that are also slot numbers", () => {
  // File actions run in slot order in the child. The source fd of a later
  // slot must survive the actions of the slots before it (the close of an
  // "ignore" slot, the dup2 onto another slot) even when its fd number is one
  // of those slots. Each case runs in a fresh process so the source fds are
  // low, known numbers.
  it.concurrent("a pipe after many ignore slots", async () => {
    const slots = 60;
    const result = await runInFreshProcess(`
      const fs = require("fs");
      const proc = Bun.spawn({
        cmd: [process.execPath, "-e", "require('fs').writeSync(${slots}, 'hi')"],
        stdio: ["ignore", "inherit", "inherit", ...Array(${slots - 3}).fill("ignore"), "pipe"],
      });
      const fd = proc.stdio[${slots}];
      const exitCode = await proc.exited;
      const buf = Buffer.alloc(16);
      const n = fs.readSync(fd, buf);
      console.log(JSON.stringify({ sourceBelowSlot: fd < ${slots}, exitCode, data: buf.toString("utf8", 0, n) }));
    `);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({ sourceBelowSlot: true, exitCode: 0, data: "hi" });
    expect(result.exitCode).toBe(0);
  });

  it.concurrent("a caller fd after many ignore slots", async () => {
    using dir = tempDir("spawn-high-slot", {});
    const slots = 60;
    const file = join(String(dir), "out.txt");
    const result = await runInFreshProcess(`
      const fs = require("fs");
      const fd = fs.openSync(${JSON.stringify(file)}, "w");
      const proc = Bun.spawn({
        cmd: [process.execPath, "-e", "require('fs').writeSync(${slots}, 'hi')"],
        stdio: ["ignore", "inherit", "inherit", ...Array(${slots - 3}).fill("ignore"), fd],
      });
      console.log(JSON.stringify({ sourceBelowSlot: fd < ${slots}, exitCode: await proc.exited }));
    `);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({ sourceBelowSlot: true, exitCode: 0 });
    expect(readFileSync(file, "utf8")).toBe("hi");
    expect(result.exitCode).toBe(0);
  });

  it.concurrent("fd 2 at stdout and fd 1 at stderr swap them", async () => {
    const result = await runInFreshProcess(`
      const proc = Bun.spawn({
        cmd: [process.execPath, "-e", "require('fs').writeSync(1, 'to-fd-1,'); require('fs').writeSync(2, 'to-fd-2,')"],
        stdio: ["ignore", 2, 1],
      });
      await proc.exited;
    `);
    expect({ stdout: result.stdout, stderr: result.stderr }).toEqual({ stdout: "to-fd-2,", stderr: "to-fd-1," });
    expect(result.exitCode).toBe(0);
  });

  // The child reports which of its fds 1 and 2 is /dev/null. It writes the report to the other one.
  const reportDevNull = (reportFd: 1 | 2) => `
    const fs = require("fs");
    const devNull = fs.statSync("/dev/null").rdev;
    const isDevNull = fd => { const s = fs.fstatSync(fd); return s.isCharacterDevice() && s.rdev === devNull; };
    fs.writeSync(${reportFd}, JSON.stringify({ stdoutIsDevNull: isDevNull(1), stderrIsDevNull: isDevNull(2) }));
  `;

  it.concurrent(
    "a closed stdout slot that is inherited gets /dev/null, not the stdin pipe end that took fd 1",
    async () => {
      const result = await runInFreshProcess(`
      require("fs").closeSync(1);
      // stdin "pipe" makes a socketpair, and its child end lands on the free fd 1.
      const proc = Bun.spawn({
        cmd: [process.execPath, "-e", ${JSON.stringify(reportDevNull(2))}],
        stdio: ["pipe", "inherit", "inherit"],
      });
      process.exitCode = await proc.exited;
    `);
      expect(JSON.parse(result.stderr)).toEqual({ stdoutIsDevNull: true, stderrIsDevNull: false });
      expect(result.exitCode).toBe(0);
    },
  );

  it.concurrent(
    "a closed stderr slot that is inherited gets /dev/null, not the stdout pipe end that took fd 2",
    async () => {
      const result = await runInFreshProcess(`
      require("fs").closeSync(2);
      // stdout "pipe" makes a socketpair, and the parent's end lands on the free fd 2.
      const proc = Bun.spawn({
        cmd: [process.execPath, "-e", ${JSON.stringify(reportDevNull(1))}],
        stdio: ["ignore", "pipe", "inherit"],
      });
      const [report, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      console.log(report);
      process.exitCode = exitCode;
    `);
      expect(JSON.parse(result.stdout)).toEqual({ stdoutIsDevNull: false, stderrIsDevNull: true });
      expect(result.exitCode).toBe(0);
    },
  );

  it.concurrent(
    "an extra inherit slot that is closed in the parent fails with EBADF, not with the pipe end that took its number",
    async () => {
      const result = await runInFreshProcess(`
      const fs = require("fs");
      const free = fs.openSync("/dev/null", "r"); // the lowest free fd number
      fs.closeSync(free);
      let outcome;
      try {
        // stdin "pipe" makes a socketpair, and its child end lands on that free number.
        const proc = Bun.spawn({
          cmd: ["true"],
          stdio: ["pipe", "inherit", "inherit", ...Array(free - 3).fill("ignore"), "inherit"],
        });
        await proc.exited;
        outcome = "spawned";
      } catch (e) {
        outcome = e.code;
      }
      console.log(JSON.stringify({ freeIsExtraSlot: free >= 3, outcome }));
    `);
      expect(result.stderr).toBe("");
      expect(JSON.parse(result.stdout)).toEqual({ freeIsExtraSlot: true, outcome: "EBADF" });
      expect(result.exitCode).toBe(0);
    },
  );
});

// A descriptor gets the lowest free number, which is 0, 1 or 2 once user code has closed one of
// them. bun never closes its own descriptor at such a number, and a child that inherits the slot
// gets that descriptor as its stdio. So a socketpair, memfd, pidfd or eventfd that bun creates
// (a "pipe" slot, a Blob stdin, the exit watcher) must not take one.
describe.skipIf(!isPosix)("a spawn while fd 0, 1 or 2 is closed", () => {
  const prelude = `
    const fs = require("node:fs");
    // What this process has at the number.
    const at = fd => {
      try {
        fs.fstatSync(fd);
      } catch (e) {
        return e.code === "EBADF" ? "closed" : e.code;
      }
      try {
        return fs.readlinkSync("/proc/self/fd/" + fd);
      } catch {
        return "open";
      }
    };
    const report = (fd, value) => fs.writeSync(fd, "REPORT " + JSON.stringify(value) + "\\n");
    // A stdio slot given as a number makes the child dup2 it: no descriptor is created for it.
    const nul = fs.openSync("/dev/null", "r+");
  `;

  // The script closes some of its own fds 0-2, so it passes its result to `report(fd, value)`
  // with a `fd` that is still open.
  async function run(script: string) {
    const { stdout, stderr, exitCode } = await runInFreshProcess(prelude + script);
    // Match the line: a sanitizer build can add its own warnings to stderr.
    const line = (stdout + "\n" + stderr).match(/^REPORT (.*)$/m)?.[1];
    return { report: line ? JSON.parse(line) : { stdout, stderr }, exitCode };
  }

  it.concurrent.each([0, 1, 2])('"pipe" at every slot leaves the closed fd %d closed', async fd => {
    // The first socketpair is for stdin, and the child's end of it is the lower number.
    const result = await run(`
      fs.closeSync(${fd});
      const proc = Bun.spawn({ cmd: ["cat"], stdio: ["pipe", "pipe", "pipe"] });
      const during = at(${fd});
      proc.stdin.write("hi");
      await proc.stdin.end();
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      report(${fd === 2 ? 1 : 2}, { during, stdout, stderr, exitCode, after: at(${fd}) });
    `);
    expect(result).toEqual({
      report: { during: "closed", stdout: "hi", stderr: "", exitCode: 0, after: "closed" },
      exitCode: 0,
    });
  });

  it.concurrent("the parent's end of a stdout pipe does not take the closed fd 2", async () => {
    // Without a stdin pipe, the first socketpair is for stdout, and the parent's end of it is the lower number.
    const result = await run(`
      fs.closeSync(2);
      const proc = Bun.spawn({ cmd: ["sh", "-c", "echo out; echo err >&2"], stdio: [nul, "pipe", "pipe"] });
      const during = at(2);
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      report(1, { during, stdout, stderr, exitCode, after: at(2) });
    `);
    expect(result).toEqual({
      report: { during: "closed", stdout: "out\n", stderr: "err\n", exitCode: 0, after: "closed" },
      exitCode: 0,
    });
  });

  it.concurrent('"pipe" at an extra slot does not take the closed fd 1', async () => {
    const result = await run(`
      fs.closeSync(1);
      const proc = Bun.spawn({ cmd: ["sh", "-c", "echo hi >&3"], stdio: [nul, nul, nul, "pipe"] });
      const extra = proc.stdio[3];
      const during = at(1);
      const exitCode = await proc.exited;
      const buf = Buffer.alloc(16);
      const data = buf.toString("utf8", 0, fs.readSync(extra, buf));
      fs.closeSync(extra);
      report(2, { extraIsAboveStdio: extra > 2, during, data, exitCode, after: at(1) });
    `);
    expect(result).toEqual({
      report: { extraIsAboveStdio: true, during: "closed", data: "hi\n", exitCode: 0, after: "closed" },
      exitCode: 0,
    });
  });

  it.concurrent("the ipc channel does not take the closed fd 1", async () => {
    const result = await run(`
      fs.closeSync(1);
      const { promise, resolve } = Promise.withResolvers();
      const proc = Bun.spawn({
        // The child stays alive until the parent has its message.
        cmd: [process.execPath, "-e", "process.send('hello'); process.on('message', () => process.exit(0));"],
        stdio: [nul, nul, "inherit"],
        ipc: resolve,
      });
      const during = at(1);
      const message = await promise;
      proc.send("bye");
      const exitCode = await proc.exited;
      report(2, { during, message, exitCode, after: at(1) });
    `);
    expect(result).toEqual({
      report: { during: "closed", message: "hello", exitCode: 0, after: "closed" },
      exitCode: 0,
    });
  });

  it.concurrent("the descriptor that watches for the child's exit does not take the closed fd 1", async () => {
    // No slot creates a descriptor. On Linux the first one is the pidfd, or the eventfd of the
    // waiter thread when BUN_FEATURE_FLAG_FORCE_WAITER_THREAD runs this file again.
    const result = await run(`
      fs.closeSync(1);
      const proc = Bun.spawn({ cmd: ["true"], stdio: [nul, nul, nul] });
      const during = at(1);
      const exitCode = await proc.exited;
      report(2, { during, exitCode, after: at(1) });
    `);
    expect(result).toEqual({ report: { during: "closed", exitCode: 0, after: "closed" }, exitCode: 0 });
  });

  it.concurrent("a stdout pipe reaches EOF when fds 0 and 1 are closed", async () => {
    // Both ends of the stdout socketpair took the closed numbers. The child's end stayed open in
    // the parent, so the parent's end never saw EOF.
    const result = await run(`
      fs.closeSync(0);
      fs.closeSync(1);
      const proc = Bun.spawn({ cmd: ["sh", "-c", "echo out"], stdio: [nul, "pipe", nul] });
      const during = [at(0), at(1)];
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      report(2, { during, stdout, exitCode, after: [at(0), at(1)] });
    `);
    expect(result).toEqual({
      report: { during: ["closed", "closed"], stdout: "out\n", exitCode: 0, after: ["closed", "closed"] },
      exitCode: 0,
    });
  });

  it.concurrent("a failed exec is still reported when fds 0 and 1 are closed", async () => {
    // With uid, macOS spawns through fork() and a pipe reports a failed exec. The write end took
    // fd 1, and the child's file action for slot 1 replaced it: the spawn looked like a success.
    const result = await run(`
      fs.closeSync(0);
      fs.closeSync(1);
      const outcomes = [];
      for (const stdout of [nul, "pipe"]) {
        try {
          const proc = Bun.spawn({ cmd: ["/nonexistent/program"], uid: process.getuid(), stdio: [nul, stdout, nul] });
          outcomes.push("spawned, exit " + (await proc.exited));
        } catch (e) {
          outcomes.push("threw " + e.code);
        }
      }
      report(2, { outcomes });
    `);
    expect(result).toEqual({ report: { outcomes: ["threw ENOENT", "threw ENOENT"] }, exitCode: 0 });
  });

  it.concurrent("a child's stdout does not overwrite a large Blob made while fd 1 was closed", async () => {
    // On Linux a Blob of 8 MiB or more lives in a memfd, and the Blob maps it.
    const result = await run(`
      fs.closeSync(1);
      const blob = new Blob([Buffer.alloc(9 * 1024 * 1024, "a")]);
      const afterBlob = at(1);
      const proc = Bun.spawn({ cmd: ["sh", "-c", "echo OVERWRITE"], stdio: [nul, "inherit", "inherit"] });
      const exitCode = await proc.exited;
      report(2, { afterBlob, exitCode, blob: await blob.slice(0, 9).text() });
    `);
    expect(result).toEqual({ report: { afterBlob: "closed", exitCode: 0, blob: "aaaaaaaaa" }, exitCode: 0 });
  });

  // The closed number now stays free, so the child opens /dev/null on the slot itself at every spawn.
  it.concurrent.skipIf(!isLinux)("each child that ignores or inherits the closed fd 1 gets /dev/null", async () => {
    const result = await run(`
      fs.closeSync(1);
      const targets = [];
      for (const stdout of ["ignore", "ignore", "inherit", "inherit"]) {
        // Not bun: bun reopens a closed stdio fd as /dev/null when it starts.
        const child = Bun.spawn({ cmd: ["sleep", "1000"], stdio: [nul, stdout, nul] });
        try {
          targets.push(fs.readlinkSync("/proc/" + child.pid + "/fd/1"));
        } catch (e) {
          targets.push(e.code);
        }
        child.kill();
        await child.exited;
      }
      report(2, { targets, after: at(1) });
    `);
    expect(result).toEqual({
      report: { targets: ["/dev/null", "/dev/null", "/dev/null", "/dev/null"], after: "closed" },
      exitCode: 0,
    });
  });

  it.concurrent.skipIf(!isLinux)("a stdin memfd that is moved off fd 1 keeps its close-on-exec state", async () => {
    // /proc/self/fdinfo shows FD_CLOEXEC of the parent's memfd as O_CLOEXEC in "flags".
    const stdinMemfd = (closeFirst: boolean) =>
      run(`
        ${closeFirst ? "fs.closeSync(1);" : ""}
        const proc = Bun.spawn({ cmd: ["cat"], stdin: new Blob(["hi"]), stdout: "pipe", stderr: "pipe" });
        const memfd = { aboveStdio: "no memfd", cloexec: "no memfd" };
        for (let fd = 0; fd < 64; fd++) {
          let link = "";
          try {
            link = fs.readlinkSync("/proc/self/fd/" + fd);
          } catch {}
          if (!link.startsWith("/memfd:spawn_stdio_stdin")) continue;
          const flags = fs.readFileSync("/proc/self/fdinfo/" + fd, "utf8").match(/^flags:\\s*([0-7]+)/m)[1];
          memfd.aboveStdio = fd > 2;
          memfd.cloexec = (parseInt(flags, 8) & 0o2000000) !== 0;
        }
        await proc.exited;
        report(2, memfd);
      `);
    const [moved, inPlace] = await Promise.all([stdinMemfd(true), stdinMemfd(false)]);
    expect(inPlace).toEqual({ report: { aboveStdio: true, cloexec: expect.any(Boolean) }, exitCode: 0 });
    expect(moved).toEqual(inPlace);
  });

  it.concurrent.skipIf(!isLinux)(
    "at the descriptor limit a spawn still works when only the closed fd 1 is free",
    async () => {
      // No number at 3 or above is free, so the pidfd (or the waiter thread's eventfd) cannot move.
      // It stays at fd 1. A move that fails instead would kill the child or stop the process.
      const fixture = `
        ${prelude}
        const held = [];
        for (;;) {
          try {
            held.push(fs.openSync("/dev/null", "r"));
          } catch {
            break;
          }
        }
        fs.closeSync(1);
        let outcome;
        try {
          const proc = Bun.spawn({ cmd: ["true"], stdio: [nul, nul, nul] });
          outcome = "exit " + (await proc.exited);
        } catch (e) {
          outcome = "threw " + e.code;
        }
        // LeakSanitizer opens /proc files when the process exits, and aborts when it cannot.
        for (const fd of held) fs.closeSync(fd);
        report(2, { atTheLimit: held.length > 0, outcome });
      `;
      await using proc = spawn({
        cmd: ["sh", "-c", 'ulimit -n 64 && exec "$@"', "sh", bunExe(), "-e", fixture],
        env: bunEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const line = (stdout + "\n" + stderr).match(/^REPORT (.*)$/m)?.[1];
      expect({ report: line ? JSON.parse(line) : { stdout, stderr }, exitCode }).toEqual({
        report: { atTheLimit: true, outcome: "exit 0" },
        exitCode: 0,
      });
    },
  );

  // On Linux a Blob, string or buffer stdin travels in a memfd. It is created before the socketpairs.
  describe.each(["spawn", "spawnSync"])("a Blob stdin with Bun.%s", method => {
    // The first spawnSync of a process creates its event loop in usockets, and those descriptors
    // still take the lowest free number (#43844). Create the loop before the fd is closed.
    const setup = method === "spawnSync" ? `Bun.spawnSync({ cmd: ["true"], stdio: [nul, nul, nul] });` : "";
    // spawnSync returns buffers and the exit code. Bun.spawn returns streams and a promise.
    const collect =
      method === "spawnSync"
        ? `[proc.stdout?.toString(), proc.stderr?.toString(), proc.exitCode]`
        : `await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])`;

    it.concurrent("leaves the closed fd 1 closed", async () => {
      const result = await run(`
        ${setup}
        fs.closeSync(1);
        const proc = Bun.${method}({ cmd: ["cat"], stdin: new Blob(["hi"]), stdout: "pipe", stderr: "pipe" });
        const during = at(1);
        const [stdout, stderr, exitCode] = ${collect};
        report(2, { during, stdout, stderr, exitCode, after: at(1) });
      `);
      expect(result).toEqual({
        report: { during: "closed", stdout: "hi", stderr: "", exitCode: 0, after: "closed" },
        exitCode: 0,
      });
    });

    it.concurrent("a bun child that inherits the closed fd 1 sees /dev/null, not the stdin memfd", async () => {
      // The child reports its own stdio to fd 2.
      const child = `
        const fs = require("node:fs");
        const devNull = fs.statSync("/dev/null").rdev;
        const stdout = fs.fstatSync(1);
        const stdoutIsDevNull = stdout.isCharacterDevice() && stdout.rdev === devNull;
        fs.writeSync(2, "REPORT " + JSON.stringify({ stdin: fs.readFileSync(0, "utf8"), stdoutIsDevNull }) + "\\n");
      `;
      const result = await run(`
        ${setup}
        fs.closeSync(1);
        const proc = Bun.${method}({
          cmd: [process.execPath, "-e", ${JSON.stringify(child)}],
          stdin: new Blob(["hi"]),
          stdout: "inherit",
          stderr: "inherit",
        });
        process.exitCode = ${method === "spawnSync" ? "proc.exitCode" : "await proc.exited"};
      `);
      expect(result).toEqual({ report: { stdin: "hi", stdoutIsDevNull: true }, exitCode: 0 });
    });
  });
});

// At startup, bun opens /dev/null on fd 0, 1 or 2 if it's closed. Like node, it doesn't replace an O_PATH descriptor.
describe.skipIf(!isPosix)("startup with a closed or an O_PATH stdio fd", () => {
  const O_PATH = 0o10000000;
  // Writes a report to fd 3: what fds 0-2 point to after startup, and the result of writing to fds 1 and 2.
  const script = `
    const fs = require("node:fs");
    const devNull = fs.statSync("/dev/null").rdev;
    const at = fd => {
      const stat = fs.fstatSync(fd);
      if (stat.isCharacterDevice() && stat.rdev === devNull) return "/dev/null";
      if (stat.isDirectory()) return "directory";
      return stat.isFIFO() || stat.isSocket() ? "pipe" : "other";
    };
    const write = fd => {
      try {
        return fs.writeSync(fd, "x");
      } catch (e) {
        return e.code;
      }
    };
    console.log("out");
    console.error("err");
    fs.writeSync(3, JSON.stringify({ fds: [at(0), at(1), at(2)], writes: [write(1), write(2)] }));
  `;
  const after = { opath: "directory", closed: "/dev/null", pipe: "pipe" };
  type Slot = keyof typeof after;
  const closed: Slot[][] = [["closed", "closed", "closed"]];
  const opath: Slot[][] = [
    ["pipe", "opath", "pipe"],
    ["opath", "closed", "closed"],
  ];

  it.concurrent.each<Slot[]>([...closed, ...(isLinux ? opath : [])])("fd 0 %s, fd 1 %s, fd 2 %s", async (...slots) => {
    const directory = slots.includes("opath") ? openSync("/", O_PATH) : undefined;
    let reportFd: number | undefined;
    try {
      // Bun.spawn can't leave a stdio fd closed, so sh closes it and then execs bun.
      const closes = slots.flatMap((slot, fd) => (slot === "closed" ? [`${fd}>&-`] : [])).join(" ");
      await using proc = spawn({
        cmd: closes ? ["sh", "-c", `exec "$0" "$@" ${closes}`, bunExe(), "-e", script] : [bunExe(), "-e", script],
        env: bunEnv,
        stdio: [...slots.map(slot => (slot === "opath" ? directory! : "pipe")), "pipe"],
      });
      reportFd = proc.stdio[3] as number;
      const exitCode = await proc.exited;
      const buf = Buffer.alloc(256);
      const report = buf.toString("utf8", 0, readSync(reportFd, buf));
      expect({ report: report ? JSON.parse(report) : null, exitCode, signalCode: proc.signalCode }).toEqual({
        report: {
          fds: slots.map(slot => after[slot]),
          writes: slots.slice(1).map(slot => (slot === "opath" ? "EBADF" : 1)),
        },
        exitCode: 0,
        signalCode: null,
      });
    } finally {
      if (directory !== undefined) closeSync(directory);
      if (reportFd !== undefined) closeSync(reportFd);
    }
  });
});

async function collectOutput(proc: Bun.Subprocess<any, "pipe", "pipe">) {
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent("file descriptors shared between parent and child", () => {
  it("stdout, stderr and the parent share one file position", async () => {
    using dir = tempDir("spawn-shared-position", {});
    const file = join(String(dir), "out.txt");
    const fd = openSync(file, "w");
    try {
      writeSync(fd, "<");
      await using proc = spawn({
        cmd: [bunExe(), "-e", `for (let i = 0; i < 6; i++) require("fs").writeSync(1 + (i % 2), String(i))`],
        env: bunEnv,
        stdio: ["ignore", fd, fd],
      });
      expect(await proc.exited).toBe(0);
      writeSync(fd, ">");
      expect(readFileSync(file, "utf8")).toBe("<012345>");
    } finally {
      closeSync(fd);
    }
  });

  it("stdin shares its file position with the parent", async () => {
    using dir = tempDir("spawn-shared-position", { "in.txt": "0123456789" });
    const fd = openSync(join(String(dir), "in.txt"), "r");
    try {
      const buffer = Buffer.alloc(3);
      readSync(fd, buffer);
      await using proc = spawn({
        cmd: [bunExe(), "-e", `const b = Buffer.alloc(4); require("fs").readSync(0, b); console.log(b.toString())`],
        env: bunEnv,
        stdio: [fd, "pipe", "pipe"],
      });
      expect(await collectOutput(proc)).toEqual({ stdout: "3456\n", stderr: "", exitCode: 0 });
      readSync(fd, buffer);
      expect(buffer.toString()).toBe("789");
    } finally {
      closeSync(fd);
    }
  });

  it.skipIf(!isWindows)("children do not share the file behind ignored stdio", async () => {
    const script = `
      const { GetStdHandle, SetFilePointerEx } = require("bun:ffi").dlopen("kernel32.dll", {
        GetStdHandle: { args: ["i32"], returns: "i64" },
        SetFilePointerEx: { args: ["i64", "i64", "ptr", "u32"], returns: "i32" },
      }).symbols;
      const position = new BigInt64Array(1);
      SetFilePointerEx(GetStdHandle(-11 /* STD_OUTPUT_HANDLE */), 5n, position, 1 /* FILE_CURRENT */);
      console.error(String(position[0]));`;
    for (let i = 0; i < 2; i++) {
      await using proc = spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdio: ["ignore", "ignore", "pipe"] });
      expect(await proc.stderr.text()).toBe("5\n");
      expect(await proc.exited).toBe(0);
    }
  });

  it("extra fds keep their index when the slots in between are ignored", async () => {
    using dir = tempDir("spawn-sparse", { "4.txt": "four", "9.txt": "nine" });
    const fd4 = openSync(join(String(dir), "4.txt"), "r");
    const fd9 = openSync(join(String(dir), "9.txt"), "r");
    try {
      await using proc = spawn({
        cmd: [bunExe(), "-e", `console.log([4, 9].map(fd => require("fs").readFileSync(fd, "utf8")).join())`],
        env: bunEnv,
        stdio: ["ignore", "pipe", "pipe", "ignore", fd4, "ignore", "ignore", "ignore", "ignore", fd9] as any,
      });
      expect(await collectOutput(proc as any)).toEqual({ stdout: "four,nine\n", stderr: "", exitCode: 0 });
    } finally {
      closeSync(fd4);
      closeSync(fd9);
    }
  });
});

it("stdin.end() resolves when the child reads everything and exits before the next event loop iteration", async () => {
  await using proc = spawn({
    cmd: [
      bunExe(),
      "-e",
      `console.log(); for await (const line of console) { require("fs").writeFileSync(line, ""); process.exit(0); }`,
    ],
    env: bunEnv,
    stdio: ["pipe", "pipe", "inherit"],
  });
  using dir = tempDir("spawn-end-order", {});
  const marker = join(String(dir), "read");
  await proc.stdout.getReader().read();
  proc.stdin.write(marker + "\n");
  proc.stdin.flush();
  const endResult = proc.stdin.end();
  for (const deadline = Date.now() + 10_000; !existsSync(marker) && Date.now() < deadline;) Bun.sleepSync(1);
  // Gives the child time to exit, which cannot be observed without running the event loop.
  Bun.sleepSync(100);
  expect(await endResult).toBeNumber();
  expect(await proc.exited).toBe(0);
});

describe.concurrent("a child's stdio pipes reach EOF", () => {
  const idleCmd = [bunExe(), "-e", "setInterval(() => {}, 1e6)"];

  it.each(["ignore", "inherit", "pipe"] as const)("while a sibling with stdio %s is running", async stdio => {
    await using proc = spawn({
      cmd: [bunExe(), "-e", "console.log((await Bun.stdin.text()).length)"],
      env: bunEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
    await using sibling = spawn({ cmd: idleCmd, env: bunEnv, stdio: ["ignore", stdio, stdio] });
    proc.stdin.write("12345");
    await proc.stdin.end();
    expect(await collectOutput(proc)).toEqual({ stdout: "5\n", stderr: "", exitCode: 0 });
    expect(sibling.exitCode).toBeNull();
  });

  it("after failed spawns", async () => {
    using dir = tempDir("spawn-failures", {});
    await using proc = spawn({
      cmd: [bunExe(), "-e", "console.log((await Bun.stdin.text()).length)"],
      env: bunEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const codes = new Set<string>();
    for (let i = 0; i < 100; i++) {
      for (const options of [{ cmd: [`${dir}/missing`] }, { cmd: idleCmd, cwd: `${dir}/missing` }]) {
        try {
          spawn({ ...options, env: bunEnv, stdio: ["pipe", "pipe", "pipe"] }).kill();
          codes.add("started");
        } catch (error: any) {
          codes.add(error.code);
        }
      }
    }
    expect([...codes]).toEqual(["ENOENT"]);
    proc.stdin.write("123");
    await proc.stdin.end();
    expect(await collectOutput(proc)).toEqual({ stdout: "3\n", stderr: "", exitCode: 0 });
  });
});

// Comes with winget and runs until it is killed. The processes of a package share a job.
const packagedAlias = join(process.env.LOCALAPPDATA ?? "", "Microsoft/WindowsApps/WindowsPackageManagerServer.exe");
describe.skipIf(!isWindows || !existsSync(packagedAlias))("a packaged app that is spawned by its full path", () => {
  const spawnUnrelated = () =>
    spawn({ cmd: [packagedAlias], detached: true, stdio: ["ignore", "ignore", "ignore"], windowsHide: true });

  it("starts while another process of its package is running", async () => {
    await using _ = spawnUnrelated();
    await using child = spawn({ cmd: [readlinkSync(packagedAlias)], stdio: ["ignore", "ignore", "ignore"] });
    child.kill();
    expect(await child.exited).toBe(143);
  });

  it("does not make later processes of its package end with the parent", async () => {
    await using parent = spawn({
      cmd: [
        bunExe(),
        "-e",
        `console.write(String(Bun.spawn([process.argv[1]], { stderr: "ignore" }).pid))`,
        readlinkSync(packagedAlias),
      ],
      env: bunEnv,
      stdio: ["ignore", "pipe", "inherit"],
    });
    const childPid = Number(new TextDecoder().decode((await parent.stdout.getReader().read()).value));
    expect(childPid).toBeGreaterThan(0);
    try {
      await using unrelated = spawnUnrelated();
      parent.kill();
      await parent.exited;
      unrelated.kill();
      expect(await unrelated.exited).toBe(143);
    } finally {
      try {
        process.kill(childPid);
      } catch {}
    }
  });
});

describe.concurrent.skipIf(!isWindows)("Windows child processes", () => {
  const handleCountSource = `
    const k32 = require("bun:ffi").dlopen("kernel32.dll", {
      GetCurrentProcess: { args: [], returns: "ptr" },
      GetProcessHandleCount: { args: ["ptr", "ptr"], returns: "i32" },
    }).symbols;
    function handleCount() {
      const out = new Uint32Array(1);
      if (!k32.GetProcessHandleCount(k32.GetCurrentProcess(), out)) throw new Error("GetProcessHandleCount failed");
      return out[0];
    }
  `;
  async function run(files: Record<string, string>, ...args: string[]) {
    using dir = tempDir("spawn-windows", files);
    await using proc = spawn({
      cmd: [bunExe(), "main.js", ...args],
      env: bunEnv,
      cwd: String(dir),
      stdio: ["ignore", "pipe", "pipe"],
      // With no inherited stdio this gives the child its own console, whether or not the test runner has one.
      windowsHide: true,
    });
    const { stdout, stderr, exitCode } = await collectOutput(proc);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout);
  }

  it.each([
    ["files", `for (let i = 0; i < N; i++) fs.openSync("main.js", i % 2 ? "r" : "r+")`],
    ["FileHandles", `for (let i = 0; i < N; i++) keepAlive.push(await fs.promises.open("main.js"))`],
    ["directories", `for (let i = 0; i < N; i++) keepAlive.push(fs.opendirSync("."), fs.openSync(".", "r"))`],
    ["FileSinks", `for (let i = 0; i < N; i++) keepAlive.push(Bun.file("out" + i).writer())`],
    ["watchers", `for (let i = 0; i < N; i++) { fs.mkdirSync("d" + i); keepAlive.push(fs.watch("d" + i, () => {})); }`],
    [
      "listeners",
      `for (let i = 0; i < N; i++) keepAlive.push(Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }))`,
    ],
    ["servers", `for (let i = 0; i < N; i++) keepAlive.push(Bun.serve({ port: 0, fetch() {} }))`],
    ["UDP sockets", `for (let i = 0; i < N; i++) keepAlive.push(await Bun.udpSocket({ hostname: "127.0.0.1" }))`],
    ["connected and accepted sockets", `await openConnections({ hostname: "127.0.0.1", port: 0 })`],
    ["named pipes", `await openConnections({ unix: "\\\\\\\\.\\\\pipe\\\\" + crypto.randomUUID() })`],
    [
      "other children",
      `for (let i = 0; i < N / 4; i++)
         keepAlive.push(Bun.spawn([process.env.ComSpec, "/d", "/c", "set /p line="], { stdio: ["pipe", "pipe", "pipe", "pipe"] }))`,
    ],
    [
      "Workers",
      `for (let i = 0; i < N / 8; i++) {
         const worker = new Worker("data:text/javascript,setInterval(() => {}, 1e6); postMessage(0)");
         await new Promise(resolve => (worker.onmessage = resolve));
         keepAlive.push(worker);
       }`,
    ],
  ])("do not inherit the handles of %s", async (_, setup) => {
    const { openedCount, inheritedCount } = await run({
      "handle-count.js": handleCountSource + "console.log(handleCount());",
      "main.js": `
        ${handleCountSource}
        const fs = require("fs");
        const N = 64, keepAlive = [];
        async function openConnections(address) {
          let acceptedCount = 0, allAccepted = Promise.withResolvers();
          const server = Bun.listen({ ...address, socket: { data() {}, open() { if (++acceptedCount === N) allAccepted.resolve(); } } });
          for (let i = 0; i < N; i++)
            keepAlive.push(await Bun.connect({ ...address, ...(server.port && { port: server.port }), socket: { data() {} } }));
          await allAccepted.promise;
        }
        const countChildHandles = async () =>
          Number(await Bun.spawn([process.execPath, "handle-count.js"], { stdio: ["ignore", "pipe", "inherit"] }).stdout.text());
        (async () => {
          const childBaseline = await countChildHandles();
          const parentBaseline = handleCount();
          ${setup};
          const openedCount = handleCount() - parentBaseline;
          console.log(JSON.stringify({ openedCount, inheritedCount: (await countChildHandles()) - childBaseline }));
          process.exit(0);
        })();
      `,
    });
    expect(openedCount).toBeGreaterThanOrEqual(32);
    // The handle count of a starting process varies by a few.
    expect(inheritedCount).toBeLessThan(16);
  });

  it.each([
    ["a missing executable", `{ cmd: ["./missing.exe"] }`],
    ["a missing cwd", `{ cmd: [process.execPath], cwd: "./missing" }`],
    ["an invalid executable", `{ cmd: ["./empty.exe"] }`],
    ["an invalid file descriptor", `{ cmd: [process.execPath], stdio: ["pipe", "pipe", "pipe", "pipe", 999] }`],
    ["an overlong command line", `{ cmd: [process.execPath, Buffer.alloc(40000, "a").toString()] }`],
  ])("a spawn that fails on %s closes its handles", async (_, options) => {
    const { failureCount, handleGrowth } = await run({
      "empty.exe": "",
      "main.js": `
        ${handleCountSource}
        let failureCount = 0;
        async function runRound() {
          for (let i = 0; i < 50; i++) {
            try { Bun.spawn({ stdio: ["pipe", "pipe", "pipe", "pipe"], ...${options} }); } catch { failureCount++; }
          }
          await new Promise(setImmediate);
          return handleCount();
        }
        (async () => {
          const baseline = await runRound();
          console.log(JSON.stringify({ handleGrowth: (await runRound()) - baseline, failureCount }));
        })();
      `,
    });
    expect(failureCount).toBe(100);
    expect(handleGrowth).toBeLessThan(10);
  });

  it("accept a command line of at most 32766 characters", async () => {
    // The command line is `x -e 0 <filler>`.
    const spawnWithLength = (length: number) =>
      spawn({ cmd: [bunExe(), "-e", "0", Buffer.alloc(length - 7, "a").toString()], argv0: "x", env: bunEnv });
    await using proc = spawnWithLength(32766);
    expect(await proc.exited).toBe(0);
    expect(() => spawnWithLength(32767)).toThrow(expect.objectContaining({ code: "ENAMETOOLONG" }));
  });

  it("accept 255 file descriptors", async () => {
    using dir = tempDir("spawn-many-fds", { "last.txt": "last" });
    const fd = openSync(join(String(dir), "last.txt"), "r");
    try {
      await using proc = spawn({
        cmd: [bunExe(), "-e", `console.log(require("fs").readFileSync(254, "utf8"))`],
        env: bunEnv,
        stdio: ["ignore", "pipe", "pipe", ...Array(251).fill("ignore"), fd] as any,
      });
      expect(await collectOutput(proc as any)).toEqual({ stdout: "last\n", stderr: "", exitCode: 0 });
    } finally {
      closeSync(fd);
    }
  });

  it.each([
    ["default options", {}, "pipe", { showWindow: 10, console: "inherited" }],
    ["windowsHide", { windowsHide: true }, "pipe", { showWindow: 0, console: "own" }],
    ["windowsHide with inherited stderr", { windowsHide: true }, "inherit", { showWindow: 0, console: "inherited" }],
    ["detached", { detached: true }, "pipe", { showWindow: 10, console: "none" }],
    ["detached and windowsHide", { detached: true, windowsHide: true }, "pipe", { showWindow: 0, console: "none" }],
  ])("get the expected show state and console: %s", async (_, options, stderr, expected) => {
    const result = await run(
      {
        "child.js": `
          const k32 = require("bun:ffi").dlopen("kernel32.dll", {
            GetStartupInfoW: { args: ["ptr"], returns: "void" },
            GetConsoleProcessList: { args: ["ptr", "u32"], returns: "u32" },
          }).symbols;
          const startupInfo = new DataView(new ArrayBuffer(104));
          k32.GetStartupInfoW(startupInfo);
          const pids = new Uint32Array(64);
          const attachedPids = pids.subarray(0, k32.GetConsoleProcessList(pids, pids.length));
          console.log(JSON.stringify({
            showWindow: startupInfo.getUint16(64, true),
            console: attachedPids.length === 0 ? "none" : attachedPids.includes(process.ppid) ? "inherited" : "own",
          }));
        `,
        "main.js": `
          const [options, stderr] = JSON.parse(process.argv[2]);
          const child = Bun.spawn([process.execPath, "child.js"], { ...options, stdio: ["ignore", "pipe", stderr] });
          console.log(await child.stdout.text());
        `,
      },
      JSON.stringify([options, stderr]),
    );
    expect(result).toEqual(expected);
  });

  describe.each([
    ["is killed", "setInterval(() => {}, 1e6)"],
    ["calls process.exit()", "process.stdin.once('data', () => process.exit(0))"],
    ["exits normally", "process.stdin.once('data', () => process.stdin.destroy())"],
  ])("when the parent %s", (scenario, tail) => {
    const isAlive = (pid: number) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    it("are terminated unless detached", async () => {
      await using parent = spawn({
        cmd: [
          bunExe(),
          "-e",
          `const pids = [false, true].map(detached => {
             const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 60_000)"], {
               detached,
               stdio: ["ignore", "ignore", "ignore"],
             });
             child.unref();
             return child.pid;
           });
           console.log(JSON.stringify(pids));
           ${tail}`,
        ],
        env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: undefined },
        stdio: ["pipe", "pipe", "inherit"],
      });
      let line = "";
      for await (const chunk of parent.stdout) {
        line += Buffer.from(chunk);
        if (line.includes("\n")) break;
      }
      const [attachedPid, detachedPid] = JSON.parse(line);
      try {
        expect([isAlive(attachedPid), isAlive(detachedPid)]).toEqual([true, true]);
        if (scenario === "is killed") {
          parent.kill("SIGKILL");
        } else {
          parent.stdin.write("go");
          parent.stdin.flush();
        }
        await parent.exited;
        for (const deadline = Date.now() + 3000; isAlive(attachedPid) && Date.now() < deadline;) await Bun.sleep(5);
        expect([isAlive(attachedPid), isAlive(detachedPid)]).toEqual([false, true]);
      } finally {
        for (const pid of [attachedPid, detachedPid]) if (isAlive(pid)) process.kill(pid);
      }
    });
  });

  // A GUI subsystem program launched from Explorer has no standard handles.
  it("can inherit stdio from a parent that has no standard handles", async () => {
    const result = await run({
      "child.js": `console.log("discarded"); console.error("discarded"); require("fs").writeFileSync("child.txt", "ran");`,
      "no-stdio.js": `
        const fs = require("fs");
        const options = { stdio: ["inherit", "inherit", "inherit"] };
        const syncExitCode = Bun.spawnSync([process.execPath, "child.js"], options).exitCode;
        const asyncExitCode = await Bun.spawn([process.execPath, "child.js"], options).exited;
        const pipedStdout = await Bun.spawn([process.execPath, "-p", "1 + 1"], { stdio: ["inherit", "pipe", "inherit"] }).stdout.text();
        fs.writeFileSync("result.json", JSON.stringify({ syncExitCode, asyncExitCode, pipedStdout, childFile: fs.readFileSync("child.txt", "utf8") }));
      `,
      "main.js": `
        const k32 = require("bun:ffi").dlopen("kernel32.dll", {
          CreateProcessW: { args: ["ptr", "ptr", "ptr", "ptr", "i32", "u32", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
          WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
        }).symbols;
        const toWide = text => Buffer.from(text + "\\0", "utf16le");
        const startupInfo = new DataView(new ArrayBuffer(104));
        startupInfo.setUint32(0, 104, true);
        startupInfo.setUint32(60, 0x100 /* STARTF_USESTDHANDLES, all three NULL */, true);
        const processInfo = new BigUint64Array(3);
        const DETACHED_PROCESS = 8;
        if (!k32.CreateProcessW(toWide(process.execPath), toWide("bun no-stdio.js"), null, null, 0, DETACHED_PROCESS, null, null, startupInfo, processInfo))
          throw new Error("CreateProcessW failed");
        k32.WaitForSingleObject(processInfo[0], 20_000);
        console.log(require("fs").readFileSync("result.json", "utf8"));
      `,
    });
    expect(result).toEqual({ syncExitCode: 0, asyncExitCode: 0, pipedStdout: "2\n", childFile: "ran" });
  });
});

it.skipIf(!isWindows)("resourceUsage() works while the process is running", async () => {
  await using proc = spawn({ cmd: [bunExe(), "-e", "console.log(); setInterval(() => {}, 1000)"], env: bunEnv });
  await proc.stdout.getReader().read();
  expect(proc.resourceUsage()!.maxRSS).toBeGreaterThan(0);
});

it.concurrent.skipIf(!isWindows)("large output is read in 128 KiB chunks", async () => {
  const createSequence = () => Uint32Array.from({ length: 1 << 18 }, (_, i) => i);
  await using proc = spawn({
    cmd: [bunExe(), "-e", `require("fs").writeSync(1, (${createSequence})())`],
    env: bunEnv,
    stdout: "pipe",
  });
  const chunks = await Array.fromAsync(proc.stdout);
  expect(Buffer.concat(chunks).equals(new Uint8Array(createSequence().buffer))).toBe(true);
  expect(chunks.map(chunk => chunk.length)).toContain(128 * 1024);
  expect(await proc.exited).toBe(0);
});
