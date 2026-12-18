import { afterAll, describe, expect, test } from "bun:test";
import { execSync } from "child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { bunExe, isWindows, tempDirWithFiles } from "harness";
import { dirname, join } from "path";

// Launches bun inside a real Windows AppContainer (lowbox token) and asserts
// the sandbox-only behaviors: spawn with piped stdio, the LOCAL\ pipe
// namespace, realpath denial, and the rewritten TEMP. No admin rights needed.
//
// The launch is done with bun:ffi (CreateAppContainerProfile +
// PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES); results are written by the
// child to a file, so no stdio plumbing crosses the sandbox boundary.
// Non-interactive sessions (CI services) need the window station granted to
// ALL APPLICATION PACKAGES or user32-importing children die with
// STATUS_DLL_INIT_FAILED; a probe child runs first and the suite skips
// visibly when the host cannot run sandboxed processes at all.

const PROFILE = "bun.test.appcontainer";
let preconditionHolds = false;
let skipReason = "not windows";
let workDir = "";
let containerSidString = "";
let containerTemp = "";
let launchInContainer: ((cmdline: string, cwd: string, timeoutMs: number) => number) | undefined;
let setVariable: ((name: string, value: string | undefined) => void) | undefined;
// UpdateProcThreadAttribute stores raw pointers into these; keep them
// reachable for the life of the module or the GC can reuse the memory.
let keepAlive: Buffer[] = [];

if (isWindows) {
  try {
    const { dlopen, FFIType, ptr } = require("bun:ffi");

    const kernel32 = dlopen("kernel32.dll", {
      InitializeProcThreadAttributeList: {
        args: [FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr],
        returns: FFIType.i32,
      },
      UpdateProcThreadAttribute: {
        args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.ptr, FFIType.u64, FFIType.ptr, FFIType.ptr],
        returns: FFIType.i32,
      },
      CreateProcessW: {
        args: [
          FFIType.ptr,
          FFIType.ptr,
          FFIType.ptr,
          FFIType.ptr,
          FFIType.i32,
          FFIType.u32,
          FFIType.ptr,
          FFIType.ptr,
          FFIType.ptr,
          FFIType.ptr,
        ],
        returns: FFIType.i32,
      },
      WaitForSingleObject: { args: [FFIType.u64, FFIType.u32], returns: FFIType.u32 },
      GetExitCodeProcess: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
      TerminateProcess: { args: [FFIType.u64, FFIType.u32], returns: FFIType.i32 },
      CloseHandle: { args: [FFIType.u64], returns: FFIType.i32 },
      GetLastError: { args: [], returns: FFIType.u32 },
      SetEnvironmentVariableW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    }).symbols;

    const userenv = dlopen("userenv.dll", {
      CreateAppContainerProfile: {
        args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr],
        returns: FFIType.i32,
      },
      DeriveAppContainerSidFromAppContainerName: {
        args: [FFIType.ptr, FFIType.ptr],
        returns: FFIType.i32,
      },
      GetAppContainerFolderPath: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    }).symbols;

    const advapi32 = dlopen("advapi32.dll", {
      ConvertSidToStringSidW: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
      GetSecurityInfo: {
        args: [FFIType.u64, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
        returns: FFIType.u32,
      },
      SetSecurityInfo: {
        args: [FFIType.u64, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.u64, FFIType.ptr],
        returns: FFIType.u32,
      },
      SetEntriesInAclW: { args: [FFIType.u32, FFIType.ptr, FFIType.u64, FFIType.ptr], returns: FFIType.u32 },
    }).symbols;

    const u32sym = dlopen("user32.dll", {
      GetProcessWindowStation: { args: [], returns: FFIType.u64 },
      GetThreadDesktop: { args: [FFIType.u32], returns: FFIType.u64 },
    }).symbols;
    const k32tid = dlopen("kernel32.dll", {
      GetCurrentThreadId: { args: [], returns: FFIType.u32 },
    }).symbols;

    const wstr = (s: string) => Buffer.from(s + "\0", "utf16le");
    // What a child in the container inherits.
    setVariable = (name, value) => {
      kernel32.SetEnvironmentVariableW(ptr(wstr(name)), value === undefined ? null : ptr(wstr(value)));
    };

    // Create (or reuse) the container profile and stringify its SID.
    const sidOut = Buffer.alloc(8);
    const name = wstr(PROFILE);
    const hr = userenv.CreateAppContainerProfile(ptr(name), ptr(name), ptr(name), null, 0, ptr(sidOut)) >>> 0;
    if (hr !== 0) {
      if (hr !== 0x800700b7 /* HRESULT(ERROR_ALREADY_EXISTS) */)
        throw new Error(`CreateAppContainerProfile 0x${hr.toString(16)}`);
      const hr2 = userenv.DeriveAppContainerSidFromAppContainerName(ptr(name), ptr(sidOut)) >>> 0;
      if (hr2 !== 0) throw new Error(`DeriveAppContainerSid 0x${hr2.toString(16)}`);
    }
    const containerSid = sidOut.readBigUInt64LE(0);

    const strOut = Buffer.alloc(8);
    if (advapi32.ConvertSidToStringSidW(containerSid, ptr(strOut)) === 0) throw new Error("ConvertSidToStringSid");
    const { read } = require("bun:ffi");
    const readWide = (pointer: bigint) => {
      const chars: number[] = [];
      for (let i = 0; ; i += 2) {
        const c = read.u16(Number(pointer), i);
        if (c === 0) return String.fromCharCode(...chars);
        chars.push(c);
      }
    };
    containerSidString = readWide(strOut.readBigUInt64LE(0));
    const folderOut = Buffer.alloc(8);
    if (userenv.GetAppContainerFolderPath(ptr(wstr(containerSidString)), ptr(folderOut)) === 0)
      containerTemp = join(readWide(folderOut.readBigUInt64LE(0)), "Temp");

    // SECURITY_CAPABILITIES { PSID; PSID_AND_ATTRIBUTES; DWORD count; DWORD }
    const secCaps = Buffer.alloc(24);
    secCaps.writeBigUInt64LE(containerSid, 0);

    const sizeOut = Buffer.alloc(8);
    kernel32.InitializeProcThreadAttributeList(null, 1, 0, ptr(sizeOut));
    const attrList = Buffer.alloc(Number(sizeOut.readBigUInt64LE(0)));
    keepAlive = [attrList, secCaps, sizeOut];

    launchInContainer = (cmdline: string, cwd: string, timeoutMs: number): number => {
      // The attribute list is rebuilt on each call (same backing buffers):
      // reusing a module-load-time list across later event-loop turns proved
      // fragile (CreateProcessW started returning ERROR_INVALID_PARAMETER).
      if (kernel32.InitializeProcThreadAttributeList(ptr(attrList), 1, 0, ptr(sizeOut)) === 0)
        throw new Error("InitializeProcThreadAttributeList");
      // PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES = 0x20009
      if (
        kernel32.UpdateProcThreadAttribute(ptr(attrList), 0, 0x20009n as any, ptr(secCaps), 24n as any, null, null) ===
        0
      )
        throw new Error("UpdateProcThreadAttribute");
      // STARTUPINFOEXW: 104-byte STARTUPINFOW (cb=112) + lpAttributeList.
      const siex = Buffer.alloc(112);
      siex.writeUInt32LE(112, 0);
      siex.writeBigUInt64LE(BigInt(ptr(attrList) as unknown as number), 104);
      const pi = Buffer.alloc(24);
      const cmd = wstr(cmdline);
      const cwdW = wstr(cwd);
      const ok = kernel32.CreateProcessW(
        null,
        ptr(cmd),
        null,
        null,
        0,
        0x80000 /* EXTENDED_STARTUPINFO_PRESENT */,
        null,
        ptr(cwdW),
        ptr(siex),
        ptr(pi),
      );
      if (ok === 0) throw new Error(`CreateProcessW gle=${kernel32.GetLastError()}`);
      const hProcess = pi.readBigUInt64LE(0);
      const hThread = pi.readBigUInt64LE(8);
      const wait = kernel32.WaitForSingleObject(hProcess, timeoutMs);
      if (wait !== 0) kernel32.TerminateProcess(hProcess, 258);
      const codeOut = Buffer.alloc(4);
      kernel32.GetExitCodeProcess(hProcess, ptr(codeOut));
      kernel32.CloseHandle(hThread);
      kernel32.CloseHandle(hProcess);
      if (wait !== 0) throw new Error("in-container child timed out");
      return codeOut.readUInt32LE(0);
    };

    // Grant the container read+execute on bun and its directory, and modify
    // on the fixture directory the child writes results into.
    workDir = tempDirWithFiles("appcontainer", { "probe.js": "// replaced below" });
    const exeDir = dirname(bunExe());
    execSync(`icacls "${bunExe()}" /grant "*${containerSidString}:(RX)" /Q`, { shell: "cmd.exe" });
    execSync(`icacls "${exeDir}" /grant "*${containerSidString}:(OI)(CI)(RX)" /Q`, { shell: "cmd.exe" });
    execSync(`icacls "${workDir}" /grant "*${containerSidString}:(OI)(CI)(M)" /Q`, { shell: "cmd.exe" });

    // Grant the container SID on the window station and desktop; without
    // this, user32-importing children die at load with 0xC0000142. Works
    // unprivileged because this process owns its winsta/desktop objects.
    const grantWindowObject = (handle: bigint) => {
      // EXPLICIT_ACCESS_W { perms; SET_ACCESS; NO_INHERITANCE; TRUSTEE_W(SID) }
      const ea = Buffer.alloc(48);
      ea.writeUInt32LE(0x10000000 /* GENERIC_ALL */, 0);
      ea.writeUInt32LE(2 /* SET_ACCESS */, 4);
      ea.writeUInt32LE(0, 8);
      ea.writeUInt32LE(0 /* TRUSTEE_IS_SID */, 28);
      ea.writeUInt32LE(5 /* TRUSTEE_IS_WELL_KNOWN_GROUP */, 32);
      ea.writeBigUInt64LE(containerSid, 40);
      const oldDacl = Buffer.alloc(8);
      const psd = Buffer.alloc(8);
      // SE_WINDOW_OBJECT = 7, DACL_SECURITY_INFORMATION = 4
      if (advapi32.GetSecurityInfo(handle, 7, 4, null, null, ptr(oldDacl), null, ptr(psd)) !== 0)
        throw new Error("GetSecurityInfo(window object)");
      const newDacl = Buffer.alloc(8);
      if (advapi32.SetEntriesInAclW(1, ptr(ea), oldDacl.readBigUInt64LE(0), ptr(newDacl)) !== 0)
        throw new Error("SetEntriesInAclW");
      if (advapi32.SetSecurityInfo(handle, 7, 4, null, null, newDacl.readBigUInt64LE(0), null) !== 0)
        throw new Error("SetSecurityInfo(window object)");
    };
    grantWindowObject(u32sym.GetProcessWindowStation() as unknown as bigint);
    grantWindowObject(u32sym.GetThreadDesktop(k32tid.GetCurrentThreadId()) as unknown as bigint);

    // Probe: can this host run a sandboxed child at all? Environments may
    // still forbid lowbox tokens or the window-station grant entirely.
    const probeExit = launchInContainer(`"${bunExe()}" -e "process.exit(42)"`, workDir, 30_000);
    if (probeExit === 42) {
      preconditionHolds = true;
    } else {
      skipReason = `sandboxed child exited 0x${probeExit.toString(16)} (window station not granted?)`;
    }
  } catch (e: any) {
    skipReason = `launcher unavailable: ${e?.message ?? e}`;
  }
  if (!preconditionHolds) console.error("[appcontainer.test] skipping:", skipReason);
}

afterAll(() => {
  // The profile and ACL grants are single and idempotent; only the per-run
  // fixture accumulates, so it is the only thing removed here.
  if (workDir) {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
});

describe.skipIf(!isWindows)("bun inside a Windows AppContainer", () => {
  test.skipIf(!preconditionHolds)(
    `runtime works sandboxed${preconditionHolds ? "" : ` (skipped: ${skipReason})`}`,
    () => {
      const resultsPath = join(workDir, "results.json");
      writeFileSync(
        join(workDir, "probe.js"),
        `
const fs = require("fs");
const net = require("net");
const r = {};
async function main() {
  r.tempRewritten = /\\\\AC\\\\Temp/i.test(process.env.TEMP || "");

  // The NUL device ACL denies AppContainers ("ignore" opens NUL).
  const s = Bun.spawnSync({ cmd: [process.execPath, "-e", "console.log('SPAWN_OK')"], stdio: ["inherit", "pipe", "pipe"] });
  r.spawnPiped = s.exitCode === 0 && s.stdout.toString().includes("SPAWN_OK");

  // realpathSync lstats the drive root (denied). realpathSync.native falls back
  // to the NT path when the mount manager query is denied.
  r.realpath = (() => {
    const errno = fn => { try { fn(); return "OK"; } catch (e) { return e.code || e.name; } };
    return { sync: errno(() => fs.realpathSync(".")), native: errno(() => fs.realpathSync.native(".")) };
  })();

  r.pipeNonLocal = await new Promise(resolve => {
    const srv = net.createServer(() => {});
    srv.once("error", e => resolve(e.code));
    srv.listen("\\\\\\\\.\\\\pipe\\\\bun-test-ac-" + process.pid, () => {
      srv.close();
      resolve("LISTENED");
    });
  });

  r.pipeLocal = await new Promise(resolve => {
    const srv = net.createServer(() => {});
    srv.once("error", e => resolve(e.code));
    srv.listen("\\\\\\\\.\\\\pipe\\\\LOCAL\\\\bun-test-ac-" + process.pid, () => {
      srv.close();
      resolve("LISTENED");
    });
  });

  // The free instance itself ends the wait: a retry would need a timer, not just turns of the loop.
  r.pipeWake = await new Promise(async resolve => {
    const { CreateNamedPipeW } = require("bun:ffi").dlopen("kernel32.dll", {
      CreateNamedPipeW: { args: ["ptr", "u32", "u32", "u32", "u32", "u32", "u32", "ptr"], returns: "i64" },
    }).symbols;
    const name = "\\\\\\\\.\\\\pipe\\\\LOCAL\\\\bun-test-ac-wake-" + process.pid;
    const create = () => CreateNamedPipeW(Buffer.from(name + "\\0", "utf16le"), 3, 0, 2, 0, 0, 0, null);
    const turns = async () => {
      for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    };
    create();
    fs.openSync(name, "r+");
    net.connect(name, () => resolve("connected")).on("error", e => resolve(e.code));
    await turns();
    create();
    await turns();
    resolve("still waiting");
  });

  // More clients at once than the server has free instances. The case of the prefix does not matter.
  r.pipeBusy = await new Promise(resolve => {
    const name = prefix => "\\\\\\\\.\\\\pipe\\\\" + prefix + "\\\\bun-test-ac-busy-" + process.pid;
    let connected = 0;
    const timer = setTimeout(() => resolve(connected), 15000);
    const onConnect = () => {
      if (++connected === 100) { clearTimeout(timer); resolve(connected); }
    };
    const onError = e => resolve(e.code);
    net.createServer(() => {}).on("error", onError).listen(name("LOCAL"), () => {
      for (let i = 0; i < 100; i++) net.connect(name(i % 2 ? "LOCAL" : "local"), onConnect).on("error", onError);
    });
  });

  r.forkIpc = await (async () => {
    fs.writeFileSync("fork-child.js", 'process.send("ping"); process.on("message", () => process.exit(0));');
    const cp = require("child_process");
    return await new Promise(resolve => {
      const child = cp.fork("fork-child.js", [], { stdio: ["inherit", "pipe", "pipe", "ipc"] });
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        resolve("timeout waiting for ipc");
      }, 15000);
      let got = null;
      child.once("error", e => { clearTimeout(timer); resolve("error:" + (e.code || e)); });
      // Registered up front: a child that dies before sending "ping" resolves
      // immediately (classified below) instead of burning the 15s backstop.
      child.once("exit", code => {
        clearTimeout(timer);
        resolve(got === "ping" && code === 0 ? "OK" : got === null ? "ipc-exit:" + code : "bad:" + got + ":" + code);
      });
      child.once("message", m => { got = m; child.send("bye"); });
    });
  })();

  r.serveFetch = await (async () => {
    let srv;
    try {
      srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("AC_SERVE_OK") });
    } catch (e) {
      return "listen:" + (e.code || e);
    }
    try {
      const res = await fetch("http://127.0.0.1:" + srv.port + "/", { signal: AbortSignal.timeout(5000) });
      const text = await res.text();
      return text === "AC_SERVE_OK" ? "OK" : "mismatch:" + text;
    } catch (e) {
      return "fetch:" + (e.code || e.name || e);
    } finally {
      srv.stop(true);
    }
  })();

  // In an AppContainer, any call on a closed handle kills the process (exit 0xC0000008). When a socket
  // is closed in its own data() handler, its poll has to be closed before the socket.
  r.closeInHandler = await (async () => {
    let server;
    try {
      server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data(socket) { socket.terminate(); } } });
    } catch (e) {
      return "listen:" + (e.code || e);
    }
    try {
      const closed = new Promise(resolve => {
        const timer = setTimeout(() => resolve("timeout waiting for the reset"), 15000);
        Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          socket: {
            open(socket) { socket.write("x"); },
            data() {},
            close() { clearTimeout(timer); resolve("OK"); },
          },
        }).catch(e => { clearTimeout(timer); resolve("connect:" + (e.code || e)); });
      });
      return await closed;
    } finally {
      server.stop(true);
    }
  })();

  fs.writeFileSync("results.json", JSON.stringify(r));
}
main().then(
  () => process.exit(0),
  e => {
    try { fs.writeFileSync("results.json", JSON.stringify({ fatal: String(e) })); } catch {}
    process.exit(3);
  },
);
`,
      );

      const exit = launchInContainer!(`"${bunExe()}" "${join(workDir, "probe.js")}"`, workDir, 60_000);
      // Read the child's report before asserting the exit code so a sandbox
      // failure shows its own message, not just "expected 0, received 3".
      const r = existsSync(resultsPath) ? JSON.parse(readFileSync(resultsPath, "utf8")) : {};
      expect(r.fatal ?? "").toBe("");
      expect(exit).toBe(0);
      // The child really ran lowboxed: CreateProcess rewrites TEMP for
      // AppContainer children to the package's AC\Temp.
      expect(r.tempRewritten).toBe(true);
      expect(r.spawnPiped).toBe(true);
      expect(r.realpath).toEqual({ sync: "EPERM", native: "OK" });
      // Namespace denial vs name collision both surface as ERROR_ACCESS_DENIED,
      // which maps to EADDRINUSE as in Node.js.
      expect(["EACCES", "EADDRINUSE"]).toContain(r.pipeNonLocal);
      expect(r.pipeLocal).toBe("LISTENED");
      expect({ wake: r.pipeWake, busy: r.pipeBusy }).toEqual({ wake: "connected", busy: 100 });
      expect(r.forkIpc).toBe("OK");
      // No network capability + no loopback exemption: the probe records a
      // classified outcome; this guards only an unset key, an unclassified
      // crash, or a served wrong body. Pin the value once container CI reports it.
      expect(String(r.serveFetch)).toMatch(/^(OK$|listen:|fetch:)/);
      // Same loopback caveat as serveFetch. The exit code above is the real check,
      // because touching a closed handle on the way out of data() kills the child.
      expect(String(r.closeInHandler)).toMatch(/^(OK$|listen:|connect:)/);
    },
    90_000,
  );

  test.skipIf(!preconditionHolds)(
    `an executable loads a library and starts a program that it embeds${preconditionHolds ? "" : ` (skipped: ${skipReason})`}`,
    () => {
      const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
      copyFileSync(join(system, "version.dll"), join(workDir, "library.dll"));
      copyFileSync(join(system, "cmd.exe"), join(workDir, "tool.exe"));
      writeFileSync(
        join(workDir, "embeds.ts"),
        `
import { dlopen } from "bun:ffi";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import library from "./library.dll" with { type: "file" };
import tool from "./tool.exe" with { type: "file" };

const folder = process.env.TEMP!;
const answer = (action: () => unknown) => {
  try {
    return action();
  } catch (error: any) {
    const { code, syscall, path, dest } = error;
    return { error: String(error), code, syscall, path, dest };
  }
};
const system = Buffer.from("kernel32.dll\\0", "utf16le");
const load = () =>
  dlopen(library, { GetFileVersionInfoSizeW: { args: ["ptr", "ptr"], returns: "u32" } }).symbols.GetFileVersionInfoSizeW(
    system,
    null,
  ) > 0;
const start = (program: string) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync([program, "/d", "/c", "echo started"], {
    // cmd.exe also looks for switches in its own name, and that of an embedded file has slashes in it: B:/~BUN/root/.
    argv0: "tool.exe",
    stdio: ["inherit", "pipe", "pipe"],
  });
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
};
const loaded = [answer(load), answer(load)];
const started = [answer(() => start(tool)), answer(() => start(tool))];
// The same file without being embedded: what cmd.exe itself does in a container isn't the subject here.
const startedDirectly = answer(() => start(join(process.cwd(), "tool.exe")));
const written = readdirSync(folder, { withFileTypes: true }).filter(entry => entry.name.startsWith(".bun-"));
const own = written.filter(entry => entry.isDirectory()).map(entry => entry.name);
writeFileSync(
  "embeds.json",
  JSON.stringify({
    loaded,
    started,
    startedDirectly,
    others: written.length - own.length,
    temporary: folder,
    names: own,
    folders: own.map(name => readdirSync(join(folder, name)).sort()),
  }),
);
`,
      );
      const outfile = join(workDir, "embeds.exe");
      execSync(`"${bunExe()}" build --compile ./embeds.ts --outfile "${outfile}"`, { cwd: workDir, stdio: "pipe" });

      const start = () => {
        rmSync(join(workDir, "embeds.json"), { force: true });
        const exitCode = launchInContainer!(`"${outfile}"`, workDir, 60_000);
        const report = join(workDir, "embeds.json");
        const accessList = execSync(`icacls "${containerTemp}"`, { encoding: "utf8" });
        return { exitCode, accessList, ...(existsSync(report) && JSON.parse(readFileSync(report, "utf8"))) };
      };
      // The container is the same one at each run of this file.
      expect(containerTemp).not.toBe("");
      const namesInTemp = () => readdirSync(containerTemp).filter(name => name.startsWith(".bun-"));
      const removeAll = () => {
        for (const name of namesInTemp()) rmSync(join(containerTemp, name), { recursive: true, force: true });
      };
      const { BUN_TMPDIR } = process.env;
      try {
        removeAll();
        setVariable!("BUN_TMPDIR", undefined);
        const first = start();
        // One folder, whose name stays the same, and which holds one file each.
        expect(first).toMatchObject({
          exitCode: 0,
          loaded: [true, true],
          started: [first.startedDirectly, first.startedDirectly],
          startedDirectly: { exitCode: 0, stdout: expect.stringContaining("started"), stderr: "" },
          others: 0,
          names: [expect.stringMatching(/^\.bun-\d+$/)],
          folders: [[expect.any(String), expect.any(String)]],
        });

        // The next process uses the same ones, also where the variable names a folder that the container can't open. That of
        // the test runner is one.
        setVariable!("BUN_TMPDIR", BUN_TMPDIR ?? dirname(workDir));
        expect(start()).toEqual(first);

        // A process outside the container uses another folder.
        const env = { ...process.env, BUN_TMPDIR: containerTemp };
        execSync(`"${outfile}"`, { cwd: workDir, stdio: "pipe", env });
        expect(namesInTemp()).toEqual(first.names);
        expect(readdirSync(join(containerTemp, first.names[0])).sort()).toEqual(first.folders[0]);
      } finally {
        setVariable!("BUN_TMPDIR", BUN_TMPDIR);
        removeAll();
      }
    },
  );
});
