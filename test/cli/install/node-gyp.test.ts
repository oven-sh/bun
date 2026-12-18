import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  expiredTls,
  isAndroid,
  isFreeBSD,
  isLinux,
  isMacOS,
  isRoot,
  isWindows,
  tempDir,
  tls,
} from "harness";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { basename, delimiter, dirname, join } from "node:path";

// The tests read the commands from `--verbose`. What it "links" writes a C file when it runs.
const fakeCompiler = `#!/bin/sh
[ -z "$PARENTS" ] || { ${isMacOS || isFreeBSD ? "/bin/ps -ww -o args= -p $PPID" : "cat /proc/$PPID/cmdline; echo"}; } >> "$PARENTS"
for arg; do
  case "$previous" in -o) out=$arg ;; -MF) depfile=$arg ;; esac
  case "$arg" in -dM) echo "$PREDEFINES"; exit 0 ;; -*) ;; *.c | *.cc) source=$arg ;; esac
  previous=$arg
done
if [ -n "$source" ]; then
  printf '%s: %s' "$out" "$source" > "$depfile"
  while read -r directive header; do
    case "$directive" in
      "#error") echo "$source: error: $header" >&2; exit 1 ;;
      "#include") printf ' \\\\\\n  ../%s' "$header" >> "$depfile" ;;
      "#run") sh -c "$header" || exit 1 ;;
    esac
  done < "$source"
fi
rm -f "$out"
printf '#!/bin/sh\\necho > "$1"\\n' > "$out"
chmod +x "$out"
`;

const headers = {
  "include/node/node_api.h": "",
  "include/node/config.gypi": "# Do not edit.\n{ 'variables': { 'from': 'head'\n  'ers', \"yes\": true } }",
  "include/node/common.gypi": `{ 'target_defaults': {
    'cflags': ['-Wall'], 'defines': ['BUILDING_V8_SHARED=1'], 'msvs_cygwin_shell': 0,
    'conditions': [['target_arch in "x64 arm64"', { 'msvs_configuration_platform': '<(target_arch)' }]],
    'configurations': { 'Debug': { 'cflags': ['-O0'] }, 'Release': { 'cflags': ['-O3'] } } } }`,
};
const simple = { "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'sources': ['a.c'] }] }`, "a.c": "" };
const target = (extra: string) => `{ 'targets': [{ 'target_name': 'a', 'sources': ['a.c'], ${extra} }] }`;
/** The key of a target that has flags for the C compiler. */
const cflags = (list: string) => (isMacOS ? `'xcode_settings': { 'OTHER_CFLAGS': ${list} }` : `'cflags': ${list}`);
const osName = isMacOS ? "mac" : isWindows ? "win" : isFreeBSD ? "freebsd" : "linux";
const exceptOnWindows = <T>(row: T) => (isWindows ? [] : [row]);
const define = (text: string) => (isWindows ? ` /D ${text} ` : ` '-D${text}' `);
const emptyFiles = (...names: string[]) => Object.fromEntries(names.map(name => [name, ""]));

function write(root: string, files: Record<string, string>, mode?: number) {
  for (const [name, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), contents, { mode });
  }
}

const filesIn = (directory: string) =>
  existsSync(directory) ? [...new Bun.Glob("**").scanSync(directory)].map(it => it.replaceAll("\\", "/")).sort() : [];

const cachePath = isMacOS ? "home/Library/Caches/node-gyp" : isWindows ? "cache/node-gyp/Cache" : "cache/node-gyp";

function addTools(root: string) {
  write(root, { "project/node_modules/.bin/node-gyp": `#!/bin/sh\necho "the package: $*"\n` }, 0o755);
  write(
    join(root, "bin"),
    {
      "cc": fakeCompiler,
      "g++": fakeCompiler,
      "c++": fakeCompiler,
      "ar": `#!/bin/sh\nout=$2; shift 2; case "$1" in @*) cat "\${1#@}" ;; *) for arg; do echo "$arg"; done ;; esac >> "$out"\n`,
      "libtool": `#!/bin/sh\nwhile [ "$1" != -o ]; do shift; done; out=$2; shift 2; for arg; do echo "$arg"; done >> "$out"\n`,
      "xcodebuild": "#!/bin/sh\necho Xcode 16.4\necho Build version 16F6\n",
      "xcrun": `#!/bin/sh\n[ "$2" != nope ] && echo "/SDKs/$2.sdk"\n`,
    },
    0o755,
  );
  for (const tool of [
    "sh",
    "ln",
    "rm",
    "cp",
    "touch",
    "mkdir",
    "cat",
    "echo",
    "chmod",
    "basename",
    "mkfifo",
    "sleep",
  ]) {
    symlinkSync(Bun.which(tool)!, join(root, "bin", tool));
  }
}

let windowsTool: ReturnType<typeof tempDir> | undefined;
beforeAll(async () => {
  if (!isWindows) return;
  windowsTool = tempDir("node-gyp-tool", {});
  await Bun.build({
    entrypoints: [join(import.meta.dir, "fixtures/node-gyp/windows-tool-fixture.ts")],
    compile: { outfile: join(String(windowsTool), "tool.exe"), autoloadBunfig: false, autoloadDotenv: false },
  });
});
afterAll(() => windowsTool?.[Symbol.dispose]());

function addWindowsTool(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  linkSync(join(String(windowsTool), "tool.exe"), path);
}

const nativeHost = process.arch === "arm64" ? "arm64" : "x64";
function addVisualStudio(directory: string, toolset = "v143", version = "14.44.1") {
  write(directory, {
    "MSBuild/Current/Bin/MSBuild.exe": "",
    [`VC/Auxiliary/Build/Microsoft.VCToolsVersion.${toolset}.default.props`]: `<VCToolsVersion Condition="">${version}</VCToolsVersion>`,
  });
  for (const target of ["x64", "x86", "arm64"]) {
    mkdirSync(join(directory, "VC/Tools/MSVC", version, "lib", target), { recursive: true });
    for (const tool of ["cl", "link", "lib", "ml", "ml64", "armasm64"]) {
      addWindowsTool(join(directory, "VC/Tools/MSVC", version, `bin/Host${nativeHost}`, target, tool + ".exe"));
    }
  }
}

function addWindowsTools(root: string) {
  addWindowsTool(join(root, "project/node_modules/.bin/node-gyp.exe"));
  addVisualStudio(join(root, "vs"));
  addWindowsTool(join(root, "sdk/bin/10.0.1.0", nativeHost, "rc.exe"));
  write(root, emptyFiles("sdk/Include/10.0.1.0/shared/sdkddkver.h", "bin/.keep"));
  write(root, emptyFiles("headers/Debug/node.lib", "headers/Release/node.lib"));
  for (const target of ["x64", "x86", "arm64"]) {
    mkdirSync(join(root, "sdk/Lib/10.0.1.0/um", target), { recursive: true });
  }
}

/** It prints `output`, whatever it is asked. */
function addNode(directory: string, output: string) {
  if (!isWindows) return write(directory, { node: `#!/bin/sh\necho '${output}'\n` }, 0o755);
  addWindowsTool(join(directory, "node.exe"));
  write(directory, { "node.txt": output });
}

function addNodeGyp(directory: string, sh: string, cmd: string) {
  const files = isWindows ? { "node-gyp.cmd": `@echo off\r\n${cmd}\r\n` } : { "node-gyp": `#!/bin/sh\n${sh}\n` };
  write(join(directory, "node_modules/.bin"), files, 0o755);
}

/** PATH has no Python, make or Node.js. The project has a node-gyp package that only says how it was run. */
function project(files: Record<string, string>, fixture?: string) {
  const dir = tempDir("node-gyp", {});
  const root = String(dir);
  const cwd = join(root, "project");
  if (fixture) cpSync(join(import.meta.dir, "fixtures", "node-gyp", fixture), cwd, { recursive: true });
  write(cwd, { "package.json": "{}", ...files });
  write(join(root, "headers"), headers);
  (isWindows ? addWindowsTools : addTools)(root);

  const baseEnv = {
    ...Object.fromEntries(
      Object.entries(bunEnv).filter(
        ([name]) =>
          !/^(npm_|GYP_|BUN_JSC_|MAKE|JOBS$|V$|PYTHON$|.*FLAGS$|(NODE|BUN)_OPTIONS$|.*_PROXY$|CC$|CXX$|AR$|LINK$)/i.test(
            name,
          ) &&
          !/^(PATH$|ProgramData$|USERPROFILE$|LOCALAPPDATA$|VC|VS|WindowsSDK|UniversalCRT|NETFX|Preferred|ProgramW6432$|ProgramFiles\(|NODE_EXTRA_CA_CERTS$)/i.test(
            name,
          ),
      ),
    ),
    PATH: join(root, "bin") + (isWindows ? ";" + join(process.env.SystemRoot!, "System32") : ""),
    HOME: join(root, "home"),
    USERPROFILE: join(root, "home"),
    ProgramData: join(root, "ProgramData"),
    ProgramW6432: join(root, "64"),
    "ProgramFiles(x86)": join(root, "32"),
    VCINSTALLDIR: join(root, "vs/VC/"),
    VSCMD_VER: "17.14.0",
    WindowsSDKVersion: "10.0.1.0\\",
    WindowsSdkDir_10: join(root, "sdk/"),
    UniversalCRTSdkDir_10: join(root, "ucrt/"),
    NETFXKitsDir: join(root, "netfx/"),
    BUN_EXE: bunExe(),
    JOBS: isWindows ? "1" : undefined,
    XDG_CACHE_HOME: join(root, "cache"),
    LOCALAPPDATA: join(root, "cache"),
    BUN_FEATURE_FLAG_EXPERIMENTAL_NODE_GYP: "1",
    BUN_FEATURE_FLAG_NO_ORPHANS: undefined,
    BUN_CONFIG_REGISTRY: "http://127.0.0.1:1",
    npm_config_nodedir: join(root, "headers"),
  };
  async function bun(args: string[], env: Record<string, string | undefined> = {}) {
    await using proc = Bun.spawn({ cmd: [bunExe(), ...args], cwd, env: { ...baseEnv, ...env }, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const normalize = (text: string) =>
      text
        .replaceAll(root, "<dir>")
        .replaceAll(JSON.stringify(root).slice(1, -1), "<dir>")
        .replaceAll(/<dir>[^\s"']*/g, path => (isWindows ? path.replaceAll("\\", "/") : path))
        .replaceAll(`Host${nativeHost}/`, "Host/")
        .replaceAll("\r\n", "\n")
        .replace(/(?<=\S) +/g, " ")
        .trimEnd();
    const result = { stdout: normalize(stdout), stderr: normalize(stderr), exitCode };
    return Object.defineProperty(result, "pid", { value: proc.pid }) as typeof result & { pid: number };
  }
  return {
    root,
    cwd,
    env: baseEnv,
    cache: join(root, cachePath),
    bun,
    install: (args: string[], env?: Record<string, string | undefined>) =>
      bun(["install", ...args], { BUN_INSTALL_CACHE_DIR: join(root, "install-cache"), ...env }),
    gyp: (args: string[], env?: Record<string, string | undefined>) => bun(["x", "node-gyp", ...args], env),
    read: (name: string) => readFileSync(join(cwd, name), "utf8"),
    config: () => JSON.parse(readFileSync(join(cwd, "build/config.gypi"), "utf8").replace(/#.*/, "")),
    built: () => filesIn(join(cwd, "build")).filter(name => !name.endsWith("ar-file-list")),
    /** Makes a file newer than everything that was built. */
    touch(name: string) {
      const later = new Date(Date.now() + 60_000);
      utimesSync(join(cwd, name), later, later);
    },
    [Symbol.dispose]: () => dir[Symbol.dispose](),
  };
}

type Package = Record<string, string> & { scripts?: string; bin?: string };

/** `scripts` is the install script. `bin` is the name of a program that says that it ran. */
async function addDependencies(p: { cwd: string }, packages: Record<string, Package>, manifest: object = {}) {
  rmSync(join(p.cwd, "node_modules"), { recursive: true, force: true });
  rmSync(join(p.cwd, "binding.gyp"), { force: true });
  for (const [name, { scripts, bin, ...files }] of Object.entries(packages)) {
    const own = { name, version: "1.0.0", scripts: scripts && { install: scripts }, bin: bin && { [bin]: "bin.sh" } };
    const all = { "package.json": JSON.stringify(own), ...files };
    const entries = Object.entries(all).map(([path, contents]) => ["package/" + path, contents]);
    writeFileSync(
      join(p.cwd, name + ".tgz"),
      await new Bun.Archive(Object.fromEntries(entries), { compress: "gzip" }).bytes(),
    );
  }
  const names = Object.keys(packages);
  const dependencies = Object.fromEntries(names.map(name => [name, `file:${name}.tgz`]));
  write(p.cwd, { "package.json": JSON.stringify({ dependencies, trustedDependencies: names, ...manifest }) });
}

/** Returns when nothing has the pipe any more. */
async function killOnceStarted(proc: Bun.Subprocess<"ignore", "pipe", "ignore">, signal: NodeJS.Signals) {
  let stdout = "";
  for await (const chunk of proc.stdout) {
    stdout += Buffer.from(chunk);
    if (stdout.includes("started")) proc.kill(signal);
  }
  return stdout;
}

async function mkfifo(...paths: string[]) {
  expect(await Bun.spawn(["mkfifo", ...paths]).exited).toBe(0);
}

const parents = (p: { root: string }) =>
  readFileSync(join(p.root, "parents"), "utf8").replaceAll("\0", " ").replaceAll(/ +$/gm, "");

/** For cmd. */
const waitFor = (path: string) =>
  `call "%BUN_EXE%" -e "while (!require('fs').existsSync(process.argv[1])) process.uptime() < 20 ? Bun.sleepSync(5) : process.exit(1)" "${path}"`;

const taskset = isLinux ? Bun.which("taskset") : null;
/** On macOS and FreeBSD, nothing ends a process with its parent, so a compiler that is running finishes. */
const signalsOrphans = !isMacOS && !isFreeBSD;

/** Nothing signals that a compiler does not start, so each gives one too many some time to. */
const countRunning = (root: string, limit: number) =>
  `#run cd ${root}/running; touch $$; for i in 1 2 3 4 5 6 7 8 9 10; do set -- *; echo $# >> ../counts; ` +
  `[ $# -gt ${limit} ] && break; sleep 0.02; done; rm $$\n`;

async function mostRunningOnOneCore(p: ReturnType<typeof project>, args: string[], env: object) {
  mkdirSync(join(p.root, "running"));
  const core = /Cpus_allowed_list:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))![1];
  const cmd = [taskset!, "-c", core, bunExe(), ...args];
  await using proc = Bun.spawn({ cmd, cwd: p.cwd, env: { ...p.env, ...env }, stdout: "ignore", stderr: "ignore" });
  expect(await proc.exited).toBe(0);
  return Math.max(...readFileSync(join(p.root, "counts"), "utf8").split("\n").map(Number));
}

const tooLarge = "note: using the node-gyp package: a build that expands to this size is not supported";
const long = "-" + Buffer.alloc(60_000, "x");
const numbered = (length: number, suffix: string) => Array.from({ length }, (_, i) => i + suffix);
/** The entries `a`, `aa` and so on, each of which names the next one twice. */
const doubling = (entry: (name: string) => string, last: string, names = Buffer.alloc(40, "a").toString()) =>
  Array.from({ length: 39 }, (_, i) => entry(names.slice(0, i + 1))).join(", ") + `, '${names}': ${last}`;

/** Refuses every request. */
function recordingServer() {
  const firstLines: string[] = [];
  const server = Bun.listen({
    port: 0,
    hostname: "127.0.0.1",
    socket: {
      data(socket, data) {
        firstLines.push(data.toString().split("\r\n")[0]);
        socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      },
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, firstLines, [Symbol.dispose]: () => server.stop(true) };
}

/** Without what addon.gypi adds to every compile. */
const withoutBoilerplate = (stdout: string) =>
  stdout
    .replaceAll(
      / '-D(USING_UV_SHARED=1|USING_V8_SHARED=1|V8_DEPRECATION_WARNINGS=1|_LARGEFILE_SOURCE|_FILE_OFFSET_BITS=64)'/g,
      "",
    )
    .replaceAll(/ -I<dir>\/headers\S+| -MMD -MF \S+| -arch (arm64|x86_64)| '-D_DARWIN_USE_64_BIT_INODE=1'/g, "")
    .replaceAll(/LD_LIBRARY_PATH=\S+ export LD_LIBRARY_PATH; /g, "");

describe.concurrent("built-in node-gyp", () => {
  // The fixtures give the commands that node-gyp 13.1.0 gives to make.
  describe.skipIf(isWindows)("commands", () => {
    test.skipIf(!isLinux && !isMacOS)("one target", async () => {
      using p = project(simple);
      const result = await p.gyp(["rebuild", "--verbose", "--arch=x64"]);
      if (isMacOS)
        expect(result).toMatchInlineSnapshot(`
        {
          "exitCode": 0,
          "stderr": "",
          "stdout": 
        "  cc -o Release/obj.target/a/a.o ../a.c '-DNODE_GYP_MODULE_NAME=a' '-DUSING_UV_SHARED=1' '-DUSING_V8_SHARED=1' '-DV8_DEPRECATION_WARNINGS=1' '-D_DARWIN_USE_64_BIT_INODE=1' '-D_LARGEFILE_SOURCE' '-D_FILE_OFFSET_BITS=64' '-DBUILDING_NODE_EXTENSION' -I<dir>/headers/include/node -I<dir>/headers/src -I<dir>/headers/deps/openssl/config -I<dir>/headers/deps/openssl/openssl/include -I<dir>/headers/deps/uv/include -I<dir>/headers/deps/zlib -I<dir>/headers/deps/v8/include -fasm-blocks -mpascal-strings -Os -gdwarf-2 -arch x86_64 -MMD -MF Release/obj.target/a/a.o.d -c
          c++ -bundle -undefined dynamic_lookup -arch x86_64 -L./Release -o Release/a.node Release/obj.target/a/a.o"
        ,
        }
      `);
      else
        expect(result).toMatchInlineSnapshot(`
        {
          "exitCode": 0,
          "stderr": "",
          "stdout": 
        "  cc -o Release/obj.target/a/a.o ../a.c '-DNODE_GYP_MODULE_NAME=a' '-DUSING_UV_SHARED=1' '-DUSING_V8_SHARED=1' '-DV8_DEPRECATION_WARNINGS=1' '-D_LARGEFILE_SOURCE' '-D_FILE_OFFSET_BITS=64' '-DBUILDING_NODE_EXTENSION' -I<dir>/headers/include/node -I<dir>/headers/src -I<dir>/headers/deps/openssl/config -I<dir>/headers/deps/openssl/openssl/include -I<dir>/headers/deps/uv/include -I<dir>/headers/deps/zlib -I<dir>/headers/deps/v8/include -Wall -fPIC -O3 -MMD -MF Release/obj.target/a/a.o.d -c
          g++ -o Release/obj.target/a.node -shared -Wl,-soname=a.node -Wl,--start-group Release/obj.target/a/a.o -Wl,--end-group 
          ln -f "Release/obj.target/a.node" "Release/a.node" 2>/dev/null || (rm -rf "Release/a.node" && cp -af "Release/obj.target/a.node" "Release/a.node")"
        ,
        }
      `);
      if (isMacOS)
        expect(p.built()).toMatchInlineSnapshot(`
        [
          "Release/a.node",
          "Release/obj.target/a/a.o",
          "bun-gyp.json",
          "config.gypi",
        ]
      `);
      else
        expect(p.built()).toMatchInlineSnapshot(`
        [
          "Release/a.node",
          "Release/obj.target/a.node",
          "Release/obj.target/a/a.o",
          "bun-gyp.json",
          "config.gypi",
        ]
      `);
    });

    test.skipIf(!isLinux && !isMacOS)("variables, conditions, merging and filters", async () => {
      using p = project(
        { ...emptyFiles("a.c", "b.c", "d_win.c"), "inc/late.gypi": "{'defines': ['LA\\\r\nTE']}\r\n" },
        "language",
      );
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild", "-v"]);
      expect(stderr).toBe("");
      const lines = withoutBoilerplate(stdout).split("\n");
      if (isMacOS)
        expect(lines[0].split(" '-DZ=.' ")[1]).toMatchInlineSnapshot(
          `"'-DC3' '-DC4' '-DC7' '-DC8' '-DC10' '-DC11' '-DC13' '-DC14' '-DC17' '-DC18' '-DBUILDING_NODE_EXTENSION' '-DT1' '-DT2' '-DBASE' '-DREL' -I/abs -I../inc/here -I../up -I../depth -I../7 -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c"`,
        );
      else
        expect(lines[0].split(/ (?='?-)/)).toMatchInlineSnapshot(`
        [
          "  cc",
          "-o Release/obj.target/language/a.o ../a.c",
          "'-DNODE_GYP_MODULE_NAME=language'",
          "'-DINCLUDED'",
          "'-DSECOND'",
          "'-DLATE'",
          "'-DC19'",
          "'-DS=triple'",
          "'-DA=xoney'",
          "'-DB=one'",
          "'-DC="quoted"'",
          "'-DD='\\''single'\\'''",
          "'-DE=$HOME'",
          "'-DF=#hash'",
          "'-DL1'",
          "'-DL 2'",
          "'-DG=L1 "L 2"'",
          "'-DH=hi'",
          "'-DI'",
          "'-DJ'",
          "'-DK'",
          "'-DL=a b $HOME'",
          "'-DM=language'",
          "'-DN=language'",
          "'-DO=7'",
          "'-DP=yes'",
          "'-DQ=inc'",
          "'-DR=AAA\\q'",
          "'-DT=sum'",
          "'-DU=paren'",
          "'-DV=one 7'",
          "'-DW=hint'",
          "'-DX=12345678901234567890'",
          "'-Dq'",
          "'-DAA=L1 "L 2"'",
          "'-DAB=inc/sub/'",
          "'-DAC=inc/f.txt'",
          "'-DAD=c_win.c'",
          "'-DAE=.'",
          "'-DAF=x'",
          "'-DAG=x'",
          "'-DAH=set'",
          "'-DTWICE'",
          "'-DY=.'",
          "'-DZ=.'",
          "'-DC2'",
          "'-DC4'",
          "'-DC5'",
          "'-DC6'",
          "'-DC7'",
          "'-DC8'",
          "'-DC10'",
          "'-DC11'",
          "'-DC13'",
          "'-DC14'",
          "'-DC17'",
          "'-DC18'",
          "'-DBUILDING_NODE_EXTENSION'",
          "'-DT1'",
          "'-DT2'",
          "'-DBASE'",
          "'-DREL'",
          "-I/abs",
          "-I../inc/here",
          "-I../up",
          "-I../depth",
          "-I../7",
          "-DFIRST",
          "-fPIC",
          "-DONLY_C",
          "-DONLY_C",
          "-DHASH=#",
          "-c",
        ]
      `);
      if (isMacOS)
        expect(lines.at(-1)).toMatchInlineSnapshot(
          `"  c++ -bundle -undefined dynamic_lookup -L./Release -o Release/language.node Release/obj.target/language/a.o Release/obj.target/language/b.o Release/obj.target/language/d_win.o"`,
        );
      else
        expect(lines.slice(-2)).toMatchInlineSnapshot(`
        [
          "  g++ -o Release/obj.target/language.node -shared -Wl,-z,relro -Wl,-soname=language.node -Wl,--start-group Release/obj.target/language/a.o Release/obj.target/language/b.o Release/obj.target/language/d_win.o -Wl,--end-group ",
          "  ln -f "Release/obj.target/language.node" "Release/language.node" 2>/dev/null || (rm -rf "Release/language.node" && cp -af "Release/obj.target/language.node" "Release/language.node")",
        ]
      `);
      expect(exitCode).toBe(0);
    });

    test.each([
      ["'variables': { 'l': ['', 'a'] }, 'defines': ['X=<(l)']", `'-DX="" a'`],
      ["'defines': ['X=<(a\\nb)']", "'-DX=<(a\nb)'"],
      [
        "'conditions': [['1==1', { 'libraries': ['a/../b.a'] }]]",
        isMacOS ? "a.o a/../b.a" : "-Wl,--end-group a/../b.a",
      ],
      [`'conditions': [['"" in OS and "a" in ("a",) and [1] != [1, 2]', { 'defines': ['X'] }]]`, "'-DX'"],
      ["'configurations': { 'Release': { 'inherit_from': ['Release'], 'defines': ['X'] } }", "'-DX'"],
      ["'type': 'static_library', 'link_settings': { 'defines': ['NOT'] }", "'-D_FILE_OFFSET_BITS=64' -I"],
      ["'link_settings': { 'defines': ['OWN'] }", "'-DOWN'"],
    ])("%s", async (extra, expected) => {
      using p = project({ ...simple, "binding.gyp": target(extra) });
      expect((await p.gyp(["rebuild", "-v"])).stdout).toContain(expected);
    });

    test("settings that are exported in two ways are merged once", async () => {
      using p = project({
        ...simple,
        "binding.gyp": `{ 'targets': [
          { 'target_name': 'a', 'sources': ['a.c'], 'dependencies': ['b', 'c'], 'defines': ['N=>(_dependencies)'] },
          { 'target_name': 'b', 'type': 'none', 'dependencies': ['c'], 'export_dependent_settings': ['c'] },
          { 'target_name': 'c', 'type': 'none', 'direct_dependent_settings': { ${cflags("['-DONCE']")} } }] }`,
      });
      const { stdout } = await p.gyp(["rebuild", "-v"]);
      expect(stdout.match(/-DONCE/g)).toHaveLength(1);
      expect(stdout).toContain("'-DN=binding.gyp:b binding.gyp:c'");
    });

    test.each([
      [["--zz", "--arch", "--"], {}, { zz: "true", target_arch: "true" }],
      [["--si"], {}, { si: "true" }],
      [["--m=1"], {}, {}],
      [["--j", "2", "--jj"], {}, { jj: "true" }],
      [[], { npm_config_: "x", npm_package_config_node_gyp_: "x" }, {}],
      [["--a-b=cli"], { NPM_PACKAGE_CONFIG_NODE_GYP_A_B: "package" }, { a_b: "package" }],
    ])("the options %j %j", async (args, env, expected) => {
      using p = project(simple);
      expect((await p.gyp(["configure"])).exitCode).toBe(0);
      const before = p.config().variables;
      expect((await p.gyp(["configure", ...args], env)).exitCode).toBe(0);
      expect(p.config().variables).toEqual({ ...before, ...expected });
    });

    test("a variable sees what a condition adds to its list", async () => {
      using p = project({
        ...simple,
        "binding.gyp": `{
          'variables': { 'l': ['a'], 'conditions': [['1==1', { 'l': ['b'] }]], 'copy': ['<@(l)'] },
          'targets': [{ 'target_name': 'a', 'sources': ['a.c'], 'x': ['c'], 'y': ['e'], 'variables': { 'm': ['g'], 's': 'i' },
            'conditions': [
              ['1==1', { 'x': ['d'], 'y=': ['f'], 'variables': { 'm': ['h'], 's': 'j' } }],
              ['"d" in _x', { 'defines': ['<@(copy)', '<@(_x)', '<@(_y)', '<@(m)', '<(s)'] }],
            ] }] }`,
      });
      expect((await p.gyp(["rebuild", "-v"])).stdout).toContain("'-Da' '-Db' '-Dc' '-Dd' '-De' '-Dg' '-Dh' '-Di' '-DB");
    });

    test.skipIf(!isLinux && !isMacOS)("dependencies", async () => {
      const sources = ["m.cc", "main.c", "deps/a.c", "deps/b.c", "deps/s.c", "deps/h.c", "other/o.c", "other/p.c"];
      using p = project(emptyFiles(...sources, "prebuilt.o"), "dependencies");
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild", "--debug", "--loglevel=silly"]);
      expect(stderr).toBe("");
      if (isMacOS)
        expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -o Debug/obj.target/b/deps/b.o ../deps/b.c '-DNODE_GYP_MODULE_NAME=b' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          rm -f Debug/prebee.a && libtool -no_warning_for_no_symbols -static -o Debug/prebee.a Debug/obj.target/b/deps/b.o
          cc -o Debug/obj.target/behind_shared/deps/h.o ../deps/h.c '-DNODE_GYP_MODULE_NAME=behind_shared' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          rm -f Debug/behind_shared.a && libtool -no_warning_for_no_symbols -static -o Debug/behind_shared.a Debug/obj.target/behind_shared/deps/h.o
          touch Debug/obj.target/deps/group.stamp
          cc -o Debug/obj.target/hard/deps/h.o ../deps/h.c '-DNODE_GYP_MODULE_NAME=hard' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          rm -f Debug/hard.a && libtool -no_warning_for_no_symbols -static -o Debug/hard.a Debug/obj.target/hard/deps/h.o
          cc -o Debug/obj.target/linked/deps/h.o ../deps/h.c '-DNODE_GYP_MODULE_NAME=linked' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          rm -f Debug/linked.a && libtool -no_warning_for_no_symbols -static -o Debug/linked.a Debug/obj.target/linked/deps/h.o
          touch Debug/obj.target/deps/settings.stamp
          cc -o Debug/obj.target/liba/deps/a.o ../deps/a.c '-DNODE_GYP_MODULE_NAME=liba' '-DALL_B' '-DDIRECT_B' '-DFROM_NONE' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          rm -f Debug/a.a && libtool -no_warning_for_no_symbols -static -o Debug/a.a Debug/obj.target/liba/deps/a.o
          cc -o Debug/obj.target/only_original/deps/h.o ../deps/h.c '-DNODE_GYP_MODULE_NAME=only_original' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          rm -f Debug/only_original.a && libtool -no_warning_for_no_symbols -static -o Debug/only_original.a Debug/obj.target/only_original/deps/h.o
          cc -o Debug/obj.target/shared/deps/s.o ../deps/s.c '-DNODE_GYP_MODULE_NAME=shared' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          c++ -shared -L./Debug -install_name @rpath/libshared.dylib -o "Debug/libshared.dylib" ./Debug/obj.target/shared/deps/s.o ./Debug/behind_shared.a -lrt
          cc -o Debug/obj.target/o/other/o.o ../other/o.c '-DNODE_GYP_MODULE_NAME=o' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          rm -f Debug/o.a && libtool -no_warning_for_no_symbols -static -o Debug/o.a Debug/obj.target/o/other/o.o
          cc -o Debug/obj.target/p/other/p.o ../other/p.c '-DNODE_GYP_MODULE_NAME=p' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          rm -f Debug/p.a && libtool -no_warning_for_no_symbols -static -o Debug/p.a Debug/obj.target/p/other/p.o
          c++ -o Debug/obj.target/m/m.o ../m.cc '-DNODE_GYP_MODULE_NAME=m' '-DDEPTH=..' '-DALL_B' '-DDIRECT_A' '-DDIRECT_B' '-DFROM_NONE' '-DBUILDING_NODE_EXTENSION' -I../deps/inc_a -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          c++ -bundle -undefined dynamic_lookup -L./Debug -L../ld_m -L/abs -L../deps/ld_a -o Debug/m.node Debug/obj.target/m/m.o Debug/a.a Debug/libshared.dylib Debug/o.a Debug/p.a Debug/prebee.a Debug/hard.a -lm -ldl -lrt
          cc -o Debug/obj.target/placed/deps/b.o ../deps/b.c '-DNODE_GYP_MODULE_NAME=placed' '-DBUILDING_NODE_EXTENSION' -I./Debug/inc -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          c++ -bundle -undefined dynamic_lookup -L./Debug -o Debug/sub/placed.node Debug/obj.target/placed/deps/b.o ../prebuilt.o Debug/libshared.dylib 
          ln -f "Debug/sub/placed.node" "Debug/placed.node" 2>/dev/null || (rm -rf "Debug/placed.node" && cp -af "Debug/sub/placed.node" "Debug/placed.node")
          cc -o Debug/obj.target/tool/main.o ../main.c '-DNODE_GYP_MODULE_NAME=tool' '-DALL_B' '-DFROM_NONE' '-DDIRECT_A' '-DDIRECT_B' -I../deps/inc_a -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          c++ -L./Debug -L../deps/ld_a -o "Debug/tool" ./Debug/obj.target/tool/main.o ./Debug/a.a ./Debug/prebee.a ./Debug/hard.a -lm -ldl"
      `);
      else
        expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -o Debug/obj.target/b/deps/b.o ../deps/b.c '-DNODE_GYP_MODULE_NAME=b' -Wall -fPIC -O0 -c
          rm -f Debug/obj.target/deps/prebee.a && ar crs Debug/obj.target/deps/prebee.a @Debug/obj.target/deps/prebee.a.ar-file-list
          ln -f "Debug/obj.target/deps/prebee.a" "Debug/prebee.a" 2>/dev/null || (rm -rf "Debug/prebee.a" && cp -af "Debug/obj.target/deps/prebee.a" "Debug/prebee.a")
          cc -o Debug/obj.target/behind_shared/deps/h.o ../deps/h.c '-DNODE_GYP_MODULE_NAME=behind_shared' -Wall -fPIC -O0 -c
          rm -f Debug/obj.target/deps/behind_shared.a && ar crs Debug/obj.target/deps/behind_shared.a @Debug/obj.target/deps/behind_shared.a.ar-file-list
          ln -f "Debug/obj.target/deps/behind_shared.a" "Debug/behind_shared.a" 2>/dev/null || (rm -rf "Debug/behind_shared.a" && cp -af "Debug/obj.target/deps/behind_shared.a" "Debug/behind_shared.a")
          touch Debug/obj.target/deps/group.stamp
          cc -o Debug/obj.target/hard/deps/h.o ../deps/h.c '-DNODE_GYP_MODULE_NAME=hard' -Wall -fPIC -O0 -c
          rm -f Debug/obj.target/deps/hard.a && ar crs Debug/obj.target/deps/hard.a @Debug/obj.target/deps/hard.a.ar-file-list
          ln -f "Debug/obj.target/deps/hard.a" "Debug/hard.a" 2>/dev/null || (rm -rf "Debug/hard.a" && cp -af "Debug/obj.target/deps/hard.a" "Debug/hard.a")
          cc -o Debug/obj.target/linked/deps/h.o ../deps/h.c '-DNODE_GYP_MODULE_NAME=linked' -Wall -fPIC -O0 -c
          rm -f Debug/obj.target/deps/linked.a && ar crs Debug/obj.target/deps/linked.a @Debug/obj.target/deps/linked.a.ar-file-list
          ln -f "Debug/obj.target/deps/linked.a" "Debug/linked.a" 2>/dev/null || (rm -rf "Debug/linked.a" && cp -af "Debug/obj.target/deps/linked.a" "Debug/linked.a")
          touch Debug/obj.target/deps/settings.stamp
          cc -o Debug/obj.target/liba/deps/a.o ../deps/a.c '-DNODE_GYP_MODULE_NAME=liba' '-DALL_B' '-DDIRECT_B' '-DFROM_NONE' -Wall -fPIC -O0 -c
          rm -f Debug/obj.target/deps/a.a && ar crs Debug/obj.target/deps/a.a @Debug/obj.target/deps/a.a.ar-file-list
          ln -f "Debug/obj.target/deps/a.a" "Debug/a.a" 2>/dev/null || (rm -rf "Debug/a.a" && cp -af "Debug/obj.target/deps/a.a" "Debug/a.a")
          cc -o Debug/obj.target/only_original/deps/h.o ../deps/h.c '-DNODE_GYP_MODULE_NAME=only_original' -Wall -fPIC -O0 -c
          rm -f Debug/obj.target/deps/only_original.a && ar crs Debug/obj.target/deps/only_original.a @Debug/obj.target/deps/only_original.a.ar-file-list
          ln -f "Debug/obj.target/deps/only_original.a" "Debug/only_original.a" 2>/dev/null || (rm -rf "Debug/only_original.a" && cp -af "Debug/obj.target/deps/only_original.a" "Debug/only_original.a")
          cc -o Debug/obj.target/shared/deps/s.o ../deps/s.c '-DNODE_GYP_MODULE_NAME=shared' -Wall -fPIC -O0 -c
          g++ -o Debug/obj.target/deps/libshared.so -shared -Wl,-soname=libshared.so -Wl,--whole-archive Debug/obj.target/shared/deps/s.o Debug/obj.target/deps/behind_shared.a -Wl,--no-whole-archive -lrt
          ln -f "Debug/obj.target/deps/libshared.so" "Debug/libshared.so" 2>/dev/null || (rm -rf "Debug/libshared.so" && cp -af "Debug/obj.target/deps/libshared.so" "Debug/libshared.so")
          cc -o Debug/obj.target/o/other/o.o ../other/o.c '-DNODE_GYP_MODULE_NAME=o' -Wall -fPIC -O0 -c
          rm -f Debug/obj.target/other/o.a && ar crs Debug/obj.target/other/o.a @Debug/obj.target/other/o.a.ar-file-list
          ln -f "Debug/obj.target/other/o.a" "Debug/o.a" 2>/dev/null || (rm -rf "Debug/o.a" && cp -af "Debug/obj.target/other/o.a" "Debug/o.a")
          cc -o Debug/obj.target/p/other/p.o ../other/p.c '-DNODE_GYP_MODULE_NAME=p' -Wall -fPIC -O0 -c
          rm -f Debug/obj.target/other/p.a && ar crs Debug/obj.target/other/p.a @Debug/obj.target/other/p.a.ar-file-list
          ln -f "Debug/obj.target/other/p.a" "Debug/p.a" 2>/dev/null || (rm -rf "Debug/p.a" && cp -af "Debug/obj.target/other/p.a" "Debug/p.a")
          g++ -o Debug/obj.target/m/m.o ../m.cc '-DNODE_GYP_MODULE_NAME=m' '-DDEPTH=..' '-DALL_B' '-DDIRECT_A' '-DDIRECT_B' '-DFROM_NONE' '-DBUILDING_NODE_EXTENSION' -I../deps/inc_a -Wall -fPIC -O0 -c
          g++ -o Debug/obj.target/m.node -shared -Wl,-rpath,'$ORIGIN/x' -Wl,-rpath=\\$ORIGIN/ -Wl,-rpath-link=\\./Debug/ -L../ld_m -L/abs -L../deps/ld_a -Wl,-soname=m.node -Wl,--start-group Debug/obj.target/m/m.o Debug/obj.target/deps/a.a Debug/obj.target/deps/libshared.so Debug/obj.target/other/o.a Debug/obj.target/other/p.a Debug/obj.target/deps/prebee.a Debug/obj.target/deps/hard.a -Wl,--end-group -lm -ldl -lrt
          ln -f "Debug/obj.target/m.node" "Debug/m.node" 2>/dev/null || (rm -rf "Debug/m.node" && cp -af "Debug/obj.target/m.node" "Debug/m.node")
          cc -o Debug/obj.target/placed/deps/b.o ../deps/b.c '-DNODE_GYP_MODULE_NAME=placed' '-DBUILDING_NODE_EXTENSION' -I./Debug/inc -Wall -fPIC -O0 -c
          g++ -o Debug/sub/placed.node -shared -Wl,-rpath=\\$ORIGIN/ -Wl,-rpath-link=\\./Debug/ -Wl,-soname=placed.node -Wl,--start-group Debug/obj.target/placed/deps/b.o ../prebuilt.o Debug/obj.target/deps/libshared.so -Wl,--end-group 
          ln -f "Debug/sub/placed.node" "Debug/placed.node" 2>/dev/null || (rm -rf "Debug/placed.node" && cp -af "Debug/sub/placed.node" "Debug/placed.node")
          cc -o Debug/obj.target/tool/main.o ../main.c '-DNODE_GYP_MODULE_NAME=tool' '-DALL_B' '-DFROM_NONE' '-DDIRECT_A' '-DDIRECT_B' -I../deps/inc_a -Wall -fPIC -O0 -c
          g++ -o Debug/tool -L../deps/ld_a -Wl,--start-group Debug/obj.target/tool/main.o Debug/obj.target/deps/a.a Debug/obj.target/deps/prebee.a Debug/obj.target/deps/hard.a -lm -ldl -Wl,--end-group"
      `);
      expect(p.read("build/Debug/a.a")).toBe("Debug/obj.target/liba/deps/a.o\n");
      expect(exitCode).toBe(0);

      // A static library only waits for the static libraries that are a `hard_dependency`.
      expect((await p.gyp(["build", "--release", "liba"])).stdout.match(/(?<=COPY |LIBTOOL-STATIC ).*/g)).toEqual([
        "Release/hard.a",
        "Release/linked.a",
        "Release/a.a",
      ]);
    });

    test.skipIf(!isLinux && !isMacOS)("actions and copies", async () => {
      const files = ["gen.c", "a.c", "asm.S", "asm2.s", "data/one.txt", "data/dir/two.txt", "with space.txt"];
      using p = project(emptyFiles(...files, "sub/in.txt"), "actions");
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild"], { V: "1" });
      expect(stderr).toBe("");
      if (isMacOS)
        expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -o Release/obj.target/gen/gen.o ../gen.c '-DNODE_GYP_MODULE_NAME=gen' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          c++ -L./Release -o "Release/gen" ./Release/obj.target/gen/gen.o 
          cd ../sub; mkdir -p <dir>/project/build/Release/obj/gen/inc <dir>/project/build/Release/obj/gen/inc/more; sh make.sh "<dir>/project/build/Release/obj/gen/inc/made.h" "<dir>/project/build/Release/obj/gen/inc/more/also.h"
          touch Release/obj.target/sub/header.stamp
          cd ../.; mkdir -p <dir>/project/build/Release/obj/gen; "<dir>/project/build/Release/gen" "<dir>/project/build/Release/obj/gen/g1.c"
          cd ../.; mkdir -p <dir>/project/build/Release/obj.target/a/geni; sh -c "echo \\"int g2;\\" > <dir>/project/build/Release/obj.target/a/geni/g2.c"
          cd ../.; mkdir -p build/rel; touch build/rel/out.txt
          cc -o Release/obj.target/a/a.o ../a.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          cc -o Release/obj.target/a/asm.o ../asm.S '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          cc -o Release/obj.target/a/asm2.o ../asm2.s '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          cc -o Release/obj.target/a/gen/g1.o Release/obj/gen/g1.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          cc -o Release/obj.target/a/geni/g2.o Release/obj.target/a/geni/g2.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          c++ -bundle -undefined dynamic_lookup -L./Release -o Release/a.node Release/obj.target/a/a.o Release/obj.target/a/asm.o Release/obj.target/a/asm2.o Release/obj.target/a/gen/g1.o Release/obj.target/a/geni/g2.o 
          cd ../.; touch "<dir>/project/build/Release/ran"
          ln -f "../data/one.txt" "Release/copied/one.txt" 2>/dev/null || (rm -rf "Release/copied/one.txt" && cp -af "../data/one.txt" "Release/copied/one.txt")
          ln -f "../data/dir" "Release/copied/dir" 2>/dev/null || (rm -rf "Release/copied/dir" && cp -af "../data/dir" "Release/copied/dir")
          ln -f "../with space.txt" "Release/copied/with space.txt" 2>/dev/null || (rm -rf "Release/copied/with space.txt" && cp -af "../with space.txt" "Release/copied/with space.txt")
          ln -f "Release/a.node" "Release/copied/a.node" 2>/dev/null || (rm -rf "Release/copied/a.node" && cp -af "Release/a.node" "Release/copied/a.node")
          ln -f "Release/a.node" "../build/lib/a.node" 2>/dev/null || (rm -rf "../build/lib/a.node" && cp -af "Release/a.node" "../build/lib/a.node")
          ln -f "../data/one.txt" "<dir>/project/build/abs/one.txt" 2>/dev/null || (rm -rf "<dir>/project/build/abs/one.txt" && cp -af "../data/one.txt" "<dir>/project/build/abs/one.txt")
          touch Release/obj.target/after.stamp"
      `);
      else
        expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -o Release/obj.target/gen/gen.o ../gen.c '-DNODE_GYP_MODULE_NAME=gen' -Wall -fPIC -O3 -c
          g++ -o Release/gen -Wl,--start-group Release/obj.target/gen/gen.o -Wl,--end-group
          cd ../sub; mkdir -p <dir>/project/build/Release/obj/gen/inc <dir>/project/build/Release/obj/gen/inc/more; sh make.sh "<dir>/project/build/Release/obj/gen/inc/made.h" "<dir>/project/build/Release/obj/gen/inc/more/also.h"
          touch Release/obj.target/sub/header.stamp
          cd ../.; mkdir -p <dir>/project/build/Release/obj/gen; "<dir>/project/build/Release/gen" "<dir>/project/build/Release/obj/gen/g1.c"
          cd ../.; mkdir -p <dir>/project/build/Release/obj.target/a/geni; sh -c "echo \\"int g2;\\" > <dir>/project/build/Release/obj.target/a/geni/g2.c"
          cd ../.; mkdir -p build/rel; touch build/rel/out.txt
          cc -o Release/obj.target/a/a.o ../a.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -Wall -fPIC -O3 -c
          cc -o Release/obj.target/a/asm.o ../asm.S '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -Wall -fPIC -O3 -c
          cc -o Release/obj.target/a/asm2.o ../asm2.s '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -Wall -fPIC -O3 -c
          cc -o Release/obj.target/a/gen/g1.o Release/obj/gen/g1.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -Wall -fPIC -O3 -c
          cc -o Release/obj.target/a/geni/g2.o Release/obj.target/a/geni/g2.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I./Release/obj/gen/inc -Wall -fPIC -O3 -c
          g++ -o Release/obj.target/a.node -shared -Wl,-soname=a.node -Wl,--start-group Release/obj.target/a/a.o Release/obj.target/a/asm.o Release/obj.target/a/asm2.o Release/obj.target/a/gen/g1.o Release/obj.target/a/geni/g2.o -Wl,--end-group 
          ln -f "Release/obj.target/a.node" "Release/a.node" 2>/dev/null || (rm -rf "Release/a.node" && cp -af "Release/obj.target/a.node" "Release/a.node")
          cd ../.; touch "<dir>/project/build/Release/ran"
          ln -f "../data/one.txt" "Release/copied/one.txt" 2>/dev/null || (rm -rf "Release/copied/one.txt" && cp -af "../data/one.txt" "Release/copied/one.txt")
          ln -f "../data/dir" "Release/copied/dir" 2>/dev/null || (rm -rf "Release/copied/dir" && cp -af "../data/dir" "Release/copied/dir")
          ln -f "../with space.txt" "Release/copied/with space.txt" 2>/dev/null || (rm -rf "Release/copied/with space.txt" && cp -af "../with space.txt" "Release/copied/with space.txt")
          ln -f "Release/a.node" "Release/copied/a.node" 2>/dev/null || (rm -rf "Release/copied/a.node" && cp -af "Release/a.node" "Release/copied/a.node")
          ln -f "Release/a.node" "../build/lib/a.node" 2>/dev/null || (rm -rf "../build/lib/a.node" && cp -af "Release/a.node" "../build/lib/a.node")
          ln -f "../data/one.txt" "<dir>/project/build/abs/one.txt" 2>/dev/null || (rm -rf "<dir>/project/build/abs/one.txt" && cp -af "../data/one.txt" "<dir>/project/build/abs/one.txt")
          touch Release/obj.target/after.stamp"
      `);
      if (isMacOS)
        expect(p.built()).toMatchInlineSnapshot(`
        [
          "Release/a.node",
          "Release/copied/a.node",
          "Release/copied/dir/two.txt",
          "Release/copied/one.txt",
          "Release/copied/with space.txt",
          "Release/gen",
          "Release/obj.target/a/a.o",
          "Release/obj.target/a/asm.o",
          "Release/obj.target/a/asm2.o",
          "Release/obj.target/a/gen/g1.o",
          "Release/obj.target/a/geni/g2.c",
          "Release/obj.target/a/geni/g2.o",
          "Release/obj.target/after.stamp",
          "Release/obj.target/gen/gen.o",
          "Release/obj.target/sub/header.stamp",
          "Release/obj/gen/g1.c",
          "Release/obj/gen/inc/made.h",
          "Release/obj/gen/inc/more/also.h",
          "Release/ran",
          "abs/one.txt",
          "bun-gyp.json",
          "config.gypi",
          "lib/a.node",
          "rel/out.txt",
        ]
      `);
      else
        expect(p.built()).toMatchInlineSnapshot(`
        [
          "Release/a.node",
          "Release/copied/a.node",
          "Release/copied/dir/two.txt",
          "Release/copied/one.txt",
          "Release/copied/with space.txt",
          "Release/gen",
          "Release/obj.target/a.node",
          "Release/obj.target/a/a.o",
          "Release/obj.target/a/asm.o",
          "Release/obj.target/a/asm2.o",
          "Release/obj.target/a/gen/g1.o",
          "Release/obj.target/a/geni/g2.c",
          "Release/obj.target/a/geni/g2.o",
          "Release/obj.target/after.stamp",
          "Release/obj.target/gen/gen.o",
          "Release/obj.target/sub/header.stamp",
          "Release/obj/gen/g1.c",
          "Release/obj/gen/inc/made.h",
          "Release/obj/gen/inc/more/also.h",
          "Release/ran",
          "abs/one.txt",
          "bun-gyp.json",
          "config.gypi",
          "lib/a.node",
          "rel/out.txt",
        ]
      `);
      expect(p.read("build/Release/obj/gen/inc/made.h")).toStartWith("// Release\n");
      expect(exitCode).toBe(0);

      // An output that is relative to the .gyp file is never found.
      expect(await p.gyp(["build"])).toEqual({
        stdout: "  ACTION binding_gyp_a_target_relative build/rel/out.txt",
        stderr: "",
        exitCode: 0,
      });
    });

    test.skipIf(!isLinux && !isMacOS)("a dependency behind a symlink, outside of the package", async () => {
      using p = project({
        "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'sources': ['../far/far.c'], 'dependencies': ['link/l.gyp:l'] }] }`,
        "../far/l.gyp": `{ 'targets': [{ 'target_name': 'l', 'type': 'static_library', 'sources': ['l.c'],
          'direct_dependent_settings': { 'include_dirs': ['.'] } }] }`,
        ...emptyFiles("../far/far.c", "../far/l.c"),
      });
      symlinkSync("../far", join(p.cwd, "link"));
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild", "-v"]);
      expect(stderr).toBe("");
      if (isMacOS)
        expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -o Release/obj.target/l/../far/l.o ../../far/l.c '-DNODE_GYP_MODULE_NAME=l' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          rm -f Release/l.a && libtool -no_warning_for_no_symbols -static -o Release/l.a Release/obj.target/l/../far/l.o
          cc -o Release/obj.target/a/../far/far.o ../../far/far.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I../../far -fasm-blocks -mpascal-strings -Os -gdwarf-2 -c
          c++ -bundle -undefined dynamic_lookup -L./Release -o Release/a.node Release/obj.target/a/../far/far.o Release/l.a"
      `);
      else
        expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -o Release/obj.target/l/../far/l.o ../../far/l.c '-DNODE_GYP_MODULE_NAME=l' -Wall -fPIC -O3 -c
          rm -f Release/obj.target/../far/l.a && ar crs Release/obj.target/../far/l.a @Release/obj.target/../far/l.a.ar-file-list
          ln -f "Release/obj.target/../far/l.a" "Release/l.a" 2>/dev/null || (rm -rf "Release/l.a" && cp -af "Release/obj.target/../far/l.a" "Release/l.a")
          cc -o Release/obj.target/a/../far/far.o ../../far/far.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -I../../far -Wall -fPIC -O3 -c
          g++ -o Release/obj.target/a.node -shared -Wl,-soname=a.node -Wl,--start-group Release/obj.target/a/../far/far.o Release/obj.target/../far/l.a -Wl,--end-group 
          ln -f "Release/obj.target/a.node" "Release/a.node" 2>/dev/null || (rm -rf "Release/a.node" && cp -af "Release/obj.target/a.node" "Release/a.node")"
      `);
      expect(exitCode).toBe(0);
    });

    test.skipIf(!isLinux && !isMacOS)("options and environment", async () => {
      using p = project(emptyFiles("a.c", "b.cc"), "environment");
      write(p.root, { "home/.gyp/include.gypi": `{ 'target_defaults': { 'defines': ['HOME_GYP'] } }` });
      const options = ["--thin=yes", "--opt=cli", "--many=M1", "--many=M2", "--arc", "ia32", "--no-thing", "-v"];
      const gypArguments = ["-Dnum=3", "-D", "bare", "-Iextra.gypi", "-f", "make"];
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild", ...options, "--", ...gypArguments], {
        npm_config_env_opt: "config",
        npm_package_config_node_gyp_env_opt: "package",
        GYP_DEFINES: 'from_defines="a b"',
        MY_VAR: "$(OTHER)1",
        OTHER: "o",
        CC: "cc -DCC",
        CXX: "g++ -DCXX",
        LINK: "g++ -DLINK",
        AR: join(p.root, "bin/ar"),
        CFLAGS: "-DC_ENV",
        CXXFLAGS: "-DCXX_ENV",
        CPPFLAGS: "-DCPP_ENV",
        LDFLAGS: "-Wl,-rpath,\\$$ORIGIN",
        npm_config_argv: "<(nope)",
      });
      expect(stderr).toBe("");
      if (isMacOS)
        expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -DCC -o Release/obj.target/s/a.o ../a.c '-DHOME_GYP' '-DEXTRA' '-DOWN_COMMON' '-DNODE_GYP_MODULE_NAME=s' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -DCPP_ENV -DC_ENV -c
          rm -f Release/s.a && libtool -no_warning_for_no_symbols -static -o Release/s.a Release/obj.target/s/a.o
          cc -DCC -o Release/obj.target/a/a.o ../a.c '-DHOME_GYP' '-DEXTRA' '-DOWN_COMMON' '-DNODE_GYP_MODULE_NAME=a' '-DOPT=cli' '-DOWN=yes' '-DENV=package' '-DGD=a b' '-DARCH=ia32' '-DM1' '-DM2' '-DNUM3' '-DBARE' '-DBUILDING_NODE_EXTENSION' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -DCPP_ENV -DC_ENV -c
          g++ -DCXX -o Release/obj.target/a/b.o ../b.cc '-DHOME_GYP' '-DEXTRA' '-DOWN_COMMON' '-DNODE_GYP_MODULE_NAME=a' '-DOPT=cli' '-DOWN=yes' '-DENV=package' '-DGD=a b' '-DARCH=ia32' '-DM1' '-DM2' '-DNUM3' '-DBARE' '-DBUILDING_NODE_EXTENSION' -fasm-blocks -mpascal-strings -Os -gdwarf-2 -DCPP_ENV -DCXX_ENV -c
          g++ -DLINK -bundle -undefined dynamic_lookup -L./Release -Wl,-rpath,\\$ORIGIN -o Release/a.node Release/obj.target/a/a.o Release/obj.target/a/b.o Release/s.a"
      `);
      else
        expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -DCC -o Release/obj.target/s/a.o ../a.c '-DHOME_GYP' '-DEXTRA' '-DOWN_COMMON' '-DNODE_GYP_MODULE_NAME=s' -Wall -O3 -DCPP_ENV -DC_ENV -c
          rm -f Release/obj.target/s.a && <dir>/bin/ar crs Release/obj.target/s.a @Release/obj.target/s.a.ar-file-list
          ln -f "Release/obj.target/s.a" "Release/s.a" 2>/dev/null || (rm -rf "Release/s.a" && cp -af "Release/obj.target/s.a" "Release/s.a")
          cc -DCC -o Release/obj.target/a/a.o ../a.c '-DHOME_GYP' '-DEXTRA' '-DOWN_COMMON' '-DNODE_GYP_MODULE_NAME=a' '-DOPT=cli' '-DOWN=yes' '-DENV=package' '-DGD=a b' '-DARCH=ia32' '-DM1' '-DM2' '-DNUM3' '-DBARE' '-DBUILDING_NODE_EXTENSION' -Wall -DM=o1 -DN=o1 -DO= "-DQ=\\"x y\\"" \`echo -DBACKTICK\` -O3 -DCPP_ENV -DC_ENV -c
          g++ -DCXX -o Release/obj.target/a/b.o ../b.cc '-DHOME_GYP' '-DEXTRA' '-DOWN_COMMON' '-DNODE_GYP_MODULE_NAME=a' '-DOPT=cli' '-DOWN=yes' '-DENV=package' '-DGD=a b' '-DARCH=ia32' '-DM1' '-DM2' '-DNUM3' '-DBARE' '-DBUILDING_NODE_EXTENSION' -Wall -DM=o1 -DN=o1 -DO= "-DQ=\\"x y\\"" \`echo -DBACKTICK\` -O3 -DCPP_ENV -DCXX_ENV -c
          g++ -DLINK -o Release/obj.target/a.node -shared -Wl,-rpath,\\$ORIGIN -Wl,-soname=a.node -Wl,--start-group Release/obj.target/a/a.o Release/obj.target/a/b.o Release/obj.target/s.a -Wl,--end-group 
          ln -f "Release/obj.target/a.node" "Release/a.node" 2>/dev/null || (rm -rf "Release/a.node" && cp -af "Release/obj.target/a.node" "Release/a.node")"
      `);
      expect(p.config()).toMatchObject({
        target_defaults: { default_configuration: "Release" },
        variables: {
          from: "headers",
          opt: "cli",
          many: ["M1", "M2"],
          thing: "false",
          target_arch: "ia32",
          standalone_static_library: 0,
        },
      });
      expect(exitCode).toBe(0);
    });

    test("what differs between the systems", async () => {
      using p = project({
        "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'type': 'static_library', 'sources': ['a.cc'],
          'defines': ['OS=<(OS)'], 'include_dirs': ['$(MAKE)/$(SHELL)'] }] }`,
        "a.cc": "",
      });
      const { stdout } = await p.gyp(["rebuild", "-v"]);
      expect(stdout).toStartWith(isLinux ? "  g++ " : "  c++ ");
      expect(stdout).toContain(`'-DOS=${osName}'`);
      expect(stdout).toContain(` -I${isFreeBSD ? "gmake" : "make"}/${isAndroid ? "/system/bin/sh" : "/bin/sh"} `);
      expect(stdout.includes(".ar-file-list")).toBe(isLinux || isAndroid);
    });

    test("a command that is too long for one argument", async () => {
      const words = Array.from({ length: 200 }, (_, i) => Buffer.alloc(700, "w").toString() + i);
      using p = project({
        "binding.gyp": JSON.stringify({
          targets: [
            {
              target_name: "a",
              type: "none",
              actions: [{ action_name: "long", inputs: [], outputs: ["o"], action: ["sh", "-c", "echo ok", ...words] }],
            },
          ],
        }),
      });
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild"]);
      expect({ stdout, stderr, exitCode }).toEqual({
        stdout: "  ACTION binding_gyp_a_target_long o\nok\n  TOUCH Release/obj.target/a.stamp",
        stderr: "",
        exitCode: 0,
      });
    });
  });

  describe.skipIf(!isMacOS)("xcode_settings", () => {
    const sources = ["a.c", "b.cc", "c.m", "d.mm"];
    const settings = (xcode_settings: object, rest: object = {}) => ({
      ...emptyFiles(...sources),
      "binding.gyp": JSON.stringify({ targets: [{ target_name: "a", sources, xcode_settings, ...rest }] }),
    });
    const commands = async (files: Record<string, string>, args: string[] = []) => {
      using p = project(files);
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild", "-v", ...args]);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      return stdout;
    };

    test("like those of Node.js", async () => {
      const stdout = await commands(
        settings({
          ALWAYS_SEARCH_USER_PATHS: "NO",
          CLANG_CXX_LANGUAGE_STANDARD: "gnu++20",
          CLANG_CXX_LIBRARY: "libc++",
          DYLIB_INSTALL_NAME_BASE: "@rpath",
          GCC_CW_ASM_SYNTAX: "NO",
          GCC_DYNAMIC_NO_PIC: "NO",
          GCC_ENABLE_CPP_EXCEPTIONS: "NO",
          GCC_ENABLE_CPP_RTTI: "NO",
          GCC_ENABLE_PASCAL_STRINGS: "NO",
          GCC_OPTIMIZATION_LEVEL: "3",
          GCC_STRICT_ALIASING: "NO",
          MACOSX_DEPLOYMENT_TARGET: "13.5",
          OTHER_CFLAGS: ["-DC"],
          OTHER_LDFLAGS: ["-Wl,-search_paths_first"],
          PREBINDING: "NO",
          WARNING_CFLAGS: ["-Wextra"],
        }),
      );
      expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -o Release/obj.target/a/a.o ../a.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -O3 -gdwarf-2 -fno-strict-aliasing -mmacosx-version-min=13.5 -Wextra -DC -c
          c++ -o Release/obj.target/a/b.o ../b.cc '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -O3 -gdwarf-2 -fno-strict-aliasing -mmacosx-version-min=13.5 -Wextra -std=gnu++20 -stdlib=libc++ -fno-rtti -fno-exceptions -DC -c
          cc '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -O3 -gdwarf-2 -fno-strict-aliasing -mmacosx-version-min=13.5 -Wextra -DC -c -o Release/obj.target/a/c.o ../c.m
          c++ '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -O3 -gdwarf-2 -fno-strict-aliasing -mmacosx-version-min=13.5 -Wextra -std=gnu++20 -stdlib=libc++ -fno-rtti -fno-exceptions -DC -c -o Release/obj.target/a/d.o ../d.mm
          c++ -bundle -Wl,-search_paths_first -undefined dynamic_lookup -mmacosx-version-min=13.5 -L./Release -stdlib=libc++ -o Release/a.node Release/obj.target/a/a.o Release/obj.target/a/b.o Release/obj.target/a/c.o Release/obj.target/a/d.o"
      `);
    });

    test("that are switched on", async () => {
      const names = [
        "CLANG_ENABLE_OBJC_ARC",
        "CLANG_WARN_CONSTANT_CONVERSION",
        "CLANG_WARN_OBJC_MISSING_PROPERTY_SYNTHESIS",
        "DEAD_CODE_STRIPPING",
        "GCC_CHAR_IS_UNSIGNED_CHAR",
        "GCC_DYNAMIC_NO_PIC",
        "GCC_ENABLE_SSE3_EXTENSIONS",
        "GCC_ENABLE_SSE41_EXTENSIONS",
        "GCC_ENABLE_SSE42_EXTENSIONS",
        "GCC_ENABLE_SUPPLEMENTAL_SSE3_INSTRUCTIONS",
        "GCC_INLINES_ARE_PRIVATE_EXTERN",
        "GCC_OBJC_CALL_CXX_CDTORS",
        "GCC_STRICT_ALIASING",
        "GCC_SYMBOLS_PRIVATE_EXTERN",
        "GCC_TREAT_WARNINGS_AS_ERRORS",
        "GCC_WARN_ABOUT_MISSING_NEWLINE",
        "LLVM_LTO",
        "PREBINDING",
      ];
      const stdout = await commands(settings(Object.fromEntries(names.map(name => [name, "YES"]))), ["--arch=x64"]);
      expect(withoutBoilerplate(stdout)).toMatchInlineSnapshot(`
        "  cc -o Release/obj.target/a/a.o ../a.c '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -Wconstant-conversion -funsigned-char -fasm-blocks -mdynamic-no-pic -mpascal-strings -Os -gdwarf-2 -fstrict-aliasing -fvisibility=hidden -Werror -Wnewline-eof -flto -msse3 -mssse3 -msse4.1 -msse4.2 -c
          c++ -o Release/obj.target/a/b.o ../b.cc '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -Wconstant-conversion -funsigned-char -fasm-blocks -mdynamic-no-pic -mpascal-strings -Os -gdwarf-2 -fstrict-aliasing -fvisibility=hidden -Werror -Wnewline-eof -flto -msse3 -mssse3 -msse4.1 -msse4.2 -fvisibility-inlines-hidden -c
          cc '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -Wconstant-conversion -funsigned-char -fasm-blocks -mdynamic-no-pic -mpascal-strings -Os -gdwarf-2 -fstrict-aliasing -fvisibility=hidden -Werror -Wnewline-eof -flto -msse3 -mssse3 -msse4.1 -msse4.2 -fobjc-arc -Wobjc-missing-property-synthesis -c -o Release/obj.target/a/c.o ../c.m
          c++ '-DNODE_GYP_MODULE_NAME=a' '-DBUILDING_NODE_EXTENSION' -Wconstant-conversion -funsigned-char -fasm-blocks -mdynamic-no-pic -mpascal-strings -Os -gdwarf-2 -fstrict-aliasing -fvisibility=hidden -Werror -Wnewline-eof -flto -msse3 -mssse3 -msse4.1 -msse4.2 -fvisibility-inlines-hidden -fobjc-arc -Wobjc-missing-property-synthesis -fobjc-call-cxx-cdtors -c -o Release/obj.target/a/d.o ../d.mm
          c++ -bundle -undefined dynamic_lookup -Wl,-dead_strip -Wl,-prebind -L./Release -o Release/a.node Release/obj.target/a/a.o Release/obj.target/a/b.o Release/obj.target/a/c.o Release/obj.target/a/d.o"
      `);
    });

    test.each([
      [{}, {}, ["--arch=x64"], " -gdwarf-2 -arch x86_64 -MMD "],
      [{ ARCHS: ["i386"] }, {}, ["--arch=arm64"], " -gdwarf-2 -arch arm64 -MMD "],
      [{ GCC_ENABLE_SSE3_EXTENSIONS: "YES" }, {}, ["--arch=arm64"], " -arch arm64 -MMD "],
      [{ ARCHS: ["arm64"] }, {}, ["--arch=x64"], " -arch arm64 -MMD "],
      [{ ARCHS: ["arm64", "x86_64"] }, {}, ["--arch=x64"], " -arch i386 -MMD "],
      [{ ARCHS: ["arm64", "x86_64"], VALID_ARCHS: ["arm64"] }, {}, ["--arch=x64"], " -arch arm64 -MMD "],
      [{ GCC_GENERATE_DEBUGGING_SYMBOLS: "NO" }, {}, [], " -Os -arch "],
      [{ GCC_C_LANGUAGE_STANDARD: "ansi" }, {}, [], " -ansi -MMD -MF Release/obj.target/a/a.o.d "],
      [{ GCC_C_LANGUAGE_STANDARD: "c99" }, {}, [], " -std=c99 -MMD "],
      [{ GCC_ENABLE_OBJC_GC: "required" }, {}, [], " -fobjc-gc-only -MMD "],
      [{ GCC_THREADSAFE_STATICS: "NO" }, {}, [], " -fno-threadsafe-statics -MMD "],
      [{ OTHER_CFLAGS: ["-DC"], OTHER_CPLUSPLUSFLAGS: ["-DA", "$(inherited)", "-DB"] }, {}, [], " -DA -DC -DB -MMD "],
      [{ SDKROOT: "macosx" }, {}, [], " -isysroot /SDKs/macosx.sdk -fasm-blocks "],
      [{ SDKROOT: "/sdk" }, {}, [], " -undefined dynamic_lookup -isysroot /sdk -arch "],
      [{ SDKROOT: "nope" }, {}, [], " -undefined dynamic_lookup -arch "],
      [{ SDKROOT: "x" }, { mac_framework_dirs: ["$(SDKROOT)/F"] }, [], " -L./Release -F/SDKs/x.sdk/F -o "],
      [{ SDKROOT: "x" }, { libraries: ["$(SDKROOT)/usr/lib/libz.dylib"] }, [], "d.o /SDKs/x.sdk/usr/lib/libz.dylib"],
      [{}, { libraries: ["$(SDKROOT)/A.framework", "libb.dylib", "-lc"] }, [], "d.o -framework A -lb -lc"],
      [{ LIBRARY_SEARCH_PATHS: ["lib", "/abs"] }, {}, [], " -L../lib -L/abs -arch "],
      [{ LD_RUNPATH_SEARCH_PATHS: ["@loader_path"] }, {}, [], " -L./Release -Wl,-rpath,@loader_path -o "],
      [
        { OTHER_LDFLAGS: ["-Llib", "-exported_symbols_list x"] },
        {},
        [],
        " -bundle -L../lib -exported_symbols_list ../x ",
      ],
      [{ OTHER_LDFLAGS: ["-Wl,-unexported_symbols_list,x"] }, {}, [], " -Wl,-unexported_symbols_list,../x "],
      [{ ORDER_FILE: "o" }, {}, [], " -Wl,-order_file -Wl,../o -arch "],
      [{ DYLIB_CURRENT_VERSION: "2" }, { type: "shared_library" }, [], " -current_version 2 -arch "],
      [{}, { type: "shared_library" }, [], ' -install_name @rpath/a.dylib -o "Release/a.dylib" ./Release/obj.target/'],
      [
        { DYLIB_INSTALL_NAME_BASE: "@rpath/x/../y" },
        { type: "shared_library" },
        [],
        " -install_name @rpath/y/a.dylib ",
      ],
      [{ LD_DYLIB_INSTALL_NAME: "x y" }, { type: "shared_library" }, [], " -install_name x\\ y -o "],
      [
        { OTHER_LDFLAGS: ["-x"] },
        { type: "static_library" },
        [],
        "  rm -f Release/a.a && libtool -x -no_warning_for_no_symbols -static -o Release/a.a ",
      ],
      [{}, { cflags: ["-DNOT"], ldflags: ["-not"] }, [], " -bundle -undefined dynamic_lookup -arch "],
    ])("%j with %j and %j", async (xcodeSettings, rest, args, expected) => {
      expect(await commands(settings(xcodeSettings, rest), args)).toContain(expected);
    });

    test("are in the environment of actions", async () => {
      const names = [
        ...["BUILT_PRODUCTS_DIR", "CONFIGURATION", "DYLIB_INSTALL_NAME_BASE", "EXECUTABLE_NAME", "MACH_O_TYPE"],
        ...["LD_DYLIB_INSTALL_NAME", "PRODUCT_NAME", "PRODUCT_TYPE", "SDKROOT", "SRCROOT", "XCODE_VERSION_ACTUAL"],
      ];
      const action = { action_name: "x", inputs: [], outputs: ["o"], action: ["sh", "env.sh", "${PRODUCT_NAME}"] };
      using p = project({
        ...settings({ SDKROOT: "macosx" }, { actions: [action] }),
        "env.sh": [...names, "1"].map(name => `echo "${name}=$${name}"\n`).join(""),
      });
      expect((await p.gyp(["rebuild"])).stdout).toMatchInlineSnapshot(`
        "  ACTION binding_gyp_a_target_x o
        BUILT_PRODUCTS_DIR=<dir>/project/build/Release
        CONFIGURATION=Release
        DYLIB_INSTALL_NAME_BASE=@rpath
        EXECUTABLE_NAME=a.node
        MACH_O_TYPE=mh_bundle
        LD_DYLIB_INSTALL_NAME=@rpath/a.node
        PRODUCT_NAME=a
        PRODUCT_TYPE=com.apple.product-type.library.dynamic
        SDKROOT=/SDKs/macosx.sdk
        SRCROOT=<dir>/project/
        XCODE_VERSION_ACTUAL=1640
        1=a
          CC(target) Release/obj.target/a/a.o
          CXX(target) Release/obj.target/a/b.o
          CXX(target) Release/obj.target/a/c.o
          CXX(target) Release/obj.target/a/d.o
          SOLINK_MODULE(target) Release/a.node"
      `);
    });

    test("of the file are below those of the target", async () => {
      const stdout = await commands({
        "binding.gyp": JSON.stringify({
          xcode_settings: { GCC_OPTIMIZATION_LEVEL: "1", GCC_C_LANGUAGE_STANDARD: "c99" },
          targets: [{ target_name: "a", sources: ["a.c"], xcode_settings: { GCC_OPTIMIZATION_LEVEL: "2" } }],
        }),
        "a.c": "",
      });
      expect(stdout).toMatch(/ -O2 -gdwarf-2 -arch \w+ -std=c99 -MMD /);
    });

    test("leave $(SDKROOT) in flags to the environment", async () => {
      using p = project(settings({}, { include_dirs: ["$(SDKROOT)/x"] }));
      expect((await p.gyp(["rebuild", "-v"], { SDKROOT: "/sdk" })).stdout).toContain(" -I/sdk/x ");
      for (const SDKROOT of [undefined, ""]) {
        expect((await p.gyp(["rebuild"], { SDKROOT })).stderr).toStartWith(
          "note: using the node-gyp package: $(SDKROOT) in ",
        );
      }
      const action = { action_name: "x", inputs: [], outputs: ["x"], action: ["true"], message: "in $(SDKROOT)." };
      write(p.cwd, settings({ SDKROOT: "macosx" }, { actions: [action] }));
      expect((await p.gyp(["rebuild"], { SDKROOT: undefined })).stdout).toContain("in /SDKs/macosx.sdk.");
    });

    test("do not exhaust the memory", async () => {
      const action = ["x", Buffer.alloc(100_000, "${SDKROOT}").toString()];
      const actions = [{ action_name: "x", inputs: [], outputs: ["o"], action }];
      using p = project(settings({ SDKROOT: "/" + long }, { actions }));
      expect((await p.gyp(["configure"])).stderr).toBe(tooLarge);
    });

    test("ask Xcode once, and only if they have to", async () => {
      using p = project({
        "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'sources': ['a.c'], 'xcode_settings': { 'SDKROOT': 'x' } },
          { 'target_name': 'b', 'sources': ['a.c'], 'xcode_settings': { 'SDKROOT': 'x' } }] }`,
        "a.c": "",
      });
      const tool = `#!/bin/sh\necho "$(basename $0) $*" >> ${p.root}/log\necho /sdk\n`;
      write(p.root, { "bin/xcrun": tool, "bin/xcodebuild": tool });
      expect((await p.gyp(["configure"])).exitCode).toBe(0);
      expect((await p.gyp(["build"])).exitCode).toBe(0);
      expect(p.read("../log")).toBe("xcrun --sdk x --show-sdk-path\n");
    });

    test("do not put dates into archives", async () => {
      using p = project(settings({}, { type: "static_library" }));
      write(p.root, { "bin/libtool": `#!/bin/sh\necho "$ZERO_AR_DATE" > Release/a.a\n` });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      expect(p.read("build/Release/a.a")).toBe("1\n");
    });

    test.each([
      [{}, { mac_bundle: 1 }, "the bundle a"],
      [{}, { postbuilds: [{ postbuild_name: "x", action: ["true"] }] }, "the postbuilds of target a"],
      [{ DEBUG_INFORMATION_FORMAT: "dwarf-with-dsym" }, {}, "the postbuilds of target a"],
      [{ DEPLOYMENT_POSTPROCESSING: "YES", STRIP_INSTALLED_PRODUCT: "YES" }, {}, "the postbuilds of target a"],
      [{ DEBUG_INFORMATION_FORMAT: "stabs" }, {}, "the debug format stabs"],
      [{ GCC_PREFIX_HEADER: "a.h" }, {}, "GCC_PREFIX_HEADER of target a"],
      [{ IPHONEOS_DEPLOYMENT_TARGET: "9" }, {}, "IPHONEOS_DEPLOYMENT_TARGET of target a"],
      [{ SDKROOT: "iphoneos" }, {}, "the SDK iphoneos"],
      [{ ARCHS: ["$(NATIVE_ARCH)"] }, {}, "the architecture $(NATIVE_ARCH)"],
      [{ OTHER_LDFLAGS: ["-sectcreate a b c"] }, {}, "-sectcreate"],
      [{ LD_DYLIB_INSTALL_NAME: "$(X)" }, { type: "shared_library" }, "the install name $(X)"],
      [
        {},
        { actions: [{ action_name: "x", inputs: [], outputs: ["${SRCROOT}/o"], action: ["true"] }] },
        "the output ${SRCROOT}/o",
      ],
    ])("%j with %j are for the node-gyp package", async (xcodeSettings, rest, reason) => {
      using p = project(settings(xcodeSettings, rest));
      expect(await p.gyp(["configure", "--arch=x64"])).toEqual({
        stdout: "the package: configure --arch=x64",
        stderr: `note: using the node-gyp package: ${reason} is not supported`,
        exitCode: 0,
      });
    });
  });

  // The commands are the ones that MSBuild runs for the projects of node-gyp 13.1.0.
  describe.skipIf(!isWindows)("in place of MSBuild", () => {
    const gyp = (...targets: object[]) => JSON.stringify({ targets });
    const a = (rest: object) => ({ "binding.gyp": gyp({ target_name: "a", sources: ["a.c"], ...rest }), "a.c": "" });
    const rebuild = ["rebuild", "-v", "--arch=x64"];
    const short = (stdout: string) =>
      stdout
        .replaceAll(/<dir>\/vs\/VC\/Tools\/MSVC\/[\d.]+\/bin\/Host\/|<dir>\/sdk\/bin\/10\.0\.1\.0\/\w+\//g, "")
        .replaceAll(/ \/I"?<dir>\/headers\S+| \/D (USING_\w+|V8_\w+|_FILE_OFFSET_BITS|_LARGEFILE_SOURCE)(=\d+)?/g, "")
        .replaceAll(/ kernel32\.lib .* odbc32\.lib/g, "")
        .replaceAll(/^.*win_delay_load_hook\.cc"?\n/gm, "");
    const handedOver = (args: string[], reason: string) => ({
      stdout: ["the package:", ...args].join(" "),
      stderr: `note: using the node-gyp package: ${reason} is not supported`,
      exitCode: 0,
    });

    test("one target", async () => {
      using p = project(simple);
      expect(await p.gyp(rebuild)).toMatchInlineSnapshot(`
        {
          "exitCode": 0,
          "stderr": "",
          "stdout": 
        "  <dir>/vs/VC/Tools/MSVC/14.44.1/bin/Host/x64/cl.exe /FS /c /I"<dir>/headers/include/node" /I"<dir>/headers/src" /I"<dir>/headers/deps/openssl/config" /I"<dir>/headers/deps/openssl/openssl/include" /I"<dir>/headers/deps/uv/include" /I"<dir>/headers/deps/zlib" /I"<dir>/headers/deps/v8/include" /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=a /D USING_UV_SHARED=1 /D USING_V8_SHARED=1 /D V8_DEPRECATION_WARNINGS=1 /D BUILDING_NODE_EXTENSION /D "HOST_BINARY=\\"node.exe\\"" /D _WINDLL /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\a\\\\a.obj" /Fd"Release\\obj\\a\\vc143.pdb" /external:W1 /Gd /TC /wd4251 /FC /errorReport:queue ..\\a.c
          <dir>/vs/VC/Tools/MSVC/14.44.1/bin/Host/x64/cl.exe /FS /c /I"<dir>/headers/include/node" /I"<dir>/headers/src" /I"<dir>/headers/deps/openssl/config" /I"<dir>/headers/deps/openssl/openssl/include" /I"<dir>/headers/deps/uv/include" /I"<dir>/headers/deps/zlib" /I"<dir>/headers/deps/v8/include" /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=a /D USING_UV_SHARED=1 /D USING_V8_SHARED=1 /D V8_DEPRECATION_WARNINGS=1 /D BUILDING_NODE_EXTENSION /D "HOST_BINARY=\\"node.exe\\"" /D _WINDLL /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\a\\\\" /Fd"Release\\obj\\a\\vc143.pdb" /external:W1 /Gd /TP /wd4251 /FC /errorReport:queue "<dir>/project/build/win_delay_load_hook.cc"
          <dir>/vs/VC/Tools/MSVC/14.44.1/bin/Host/x64/link.exe /ERRORREPORT:QUEUE /OUT:"<dir>/project/build/Release/a.node" /INCREMENTAL:NO /NOLOGO kernel32.lib user32.lib gdi32.lib winspool.lib comdlg32.lib advapi32.lib shell32.lib ole32.lib oleaut32.lib uuid.lib odbc32.lib delayimp.lib "<dir>//headers//Release//node.lib" Delayimp.lib /DELAYLOAD:node.exe /MANIFEST /MANIFESTUAC:"level='asInvoker' uiAccess='false'" /manifest:embed /DEBUG:FULL /PDB:"<dir>/project/build/Release/a.pdb" /OPT:REF /OPT:ICF /TLBID:1 /DYNAMICBASE /NXCOMPAT /MACHINE:X64 /LTCG:INCREMENTAL /ignore:4199 /DLL Release\\obj\\a\\win_delay_load_hook.obj Release\\obj\\a\\\\a.obj"
        ,
        }
      `);
      expect(p.built()).toMatchInlineSnapshot(`
        [
          "Release/a.node",
          "Release/obj/a/a.obj",
          "Release/obj/a/win_delay_load_hook.obj",
          "bun-gyp.json",
          "config.gypi",
          "win_delay_load_hook.cc",
        ]
      `);
      expect(p.config().target_defaults).toMatchObject({
        msbuild_toolset: "v143",
        msvs_windows_target_platform_version: "10.0.1.0",
      });
      expect(p.config().variables).toMatchObject({ enable_lto: "false", enable_thin_lto: "false" });
      expect(p.read("build/win_delay_load_hook.cc")).toContain("__pfnDliNotifyHook2");
    });

    test.each([
      ["ia32", "x86/cl.exe", " /O2 /Oy- ", "/MACHINE:X86 /SAFESEH "],
      ["x64", "x64/cl.exe", " /O2 /GL ", "/MACHINE:X64 "],
      ["arm64", "ARM64/cl.exe", " /D _ARM64_WINAPI_PARTITION_DESKTOP_SDK_AVAILABLE=1 /D _WINDLL ", "/MACHINE:ARM64 "],
    ])("--arch=%s", async (arch, ...expected) => {
      using p = project(simple);
      const { stdout } = await p.gyp(["rebuild", "-v", "--arch=" + arch]);
      for (const it of expected) expect(stdout).toContain(it);
    });

    test("dependencies", async () => {
      using p = project({
        "binding.gyp": gyp(
          { target_name: "m", sources: ["m.cc"], dependencies: ["deps/d.gyp:s", "deps/d.gyp:d", "n"] },
          { target_name: "x", type: "executable", sources: ["m.cc"], dependencies: ["deps/d.gyp:d", "m"] },
          { target_name: "n", type: "none" },
        ),
        "deps/d.gyp": gyp(
          {
            target_name: "s",
            type: "static_library",
            sources: ["src/s.c", "../up.c"],
            dependencies: ["t"],
            direct_dependent_settings: { include_dirs: ["inc"] },
          },
          { target_name: "t", type: "static_library", sources: ["t.c"], link_settings: { libraries: ["-lws2_32"] } },
          { target_name: "d", type: "shared_library", sources: ["t.c"], product_name: "renamed" },
        ),
        ...emptyFiles("m.cc", "up.c", "deps/src/s.c", "deps/t.c"),
      });
      const { stdout, stderr, exitCode } = await p.gyp(rebuild);
      expect(stderr).toBe("");
      expect(short(stdout)).toMatchInlineSnapshot(`
        "  x64/cl.exe /FS /c /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=d /D "HOST_BINARY=\\"node.exe\\"" /D _WINDLL /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\d\\\\deps\\t.obj" /Fd"Release\\obj\\d\\vc143.pdb" /external:W1 /Gd /TC /wd4251 /FC /errorReport:queue ..\\..\\deps\\t.c
          x64/link.exe /ERRORREPORT:QUEUE /OUT:"<dir>/project/build/Release/renamed.dll" /INCREMENTAL:NO /NOLOGO delayimp.lib "<dir>//headers//Release//node.lib" Delayimp.lib /DELAYLOAD:node.exe /MANIFEST /MANIFESTUAC:"level='asInvoker' uiAccess='false'" /manifest:embed /DEBUG:FULL /PDB:"<dir>/project/build/Release/renamed.pdb" /OPT:REF /OPT:ICF /TLBID:1 /DYNAMICBASE /NXCOMPAT /IMPLIB:"<dir>/project/build/Release/renamed.lib" /MACHINE:X64 /LTCG:INCREMENTAL /ignore:4199 /DLL Release\\obj\\d\\win_delay_load_hook.obj Release\\obj\\d\\\\deps\\t.obj
          x64/cl.exe /FS /c /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=s /D "HOST_BINARY=\\"node.exe\\"" /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\s\\\\deps\\src\\s.obj" /Fd"<dir>/project/build/Release/s.pdb" /external:W1 /Gd /TC /wd4251 /FC /errorReport:queue ..\\..\\deps\\src\\s.c
          x64/cl.exe /FS /c /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=s /D "HOST_BINARY=\\"node.exe\\"" /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\s\\\\up.obj" /Fd"<dir>/project/build/Release/s.pdb" /external:W1 /Gd /TC /wd4251 /FC /errorReport:queue ..\\..\\up.c
          x64/lib.exe /OUT:"<dir>/project/build/Release/s.lib" /NOLOGO /MACHINE:X64 /LTCG:INCREMENTAL Release\\obj\\s\\win_delay_load_hook.obj Release\\obj\\s\\\\deps\\src\\s.obj Release\\obj\\s\\\\up.obj
          x64/cl.exe /FS /c /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=t /D "HOST_BINARY=\\"node.exe\\"" /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\t\\\\deps\\t.obj" /Fd"<dir>/project/build/Release/t.pdb" /external:W1 /Gd /TC /wd4251 /FC /errorReport:queue ..\\..\\deps\\t.c
          x64/lib.exe /OUT:"<dir>/project/build/Release/t.lib" /NOLOGO /MACHINE:X64 /LTCG:INCREMENTAL Release\\obj\\t\\win_delay_load_hook.obj Release\\obj\\t\\\\deps\\t.obj
          x64/cl.exe /FS /c /I..\\deps\\inc /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=m /D BUILDING_NODE_EXTENSION /D "HOST_BINARY=\\"node.exe\\"" /D _WINDLL /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\m\\\\m.obj" /Fd"Release\\obj\\m\\vc143.pdb" /external:W1 /Gd /TP /wd4251 /FC /errorReport:queue ..\\m.cc
          x64/link.exe /ERRORREPORT:QUEUE /OUT:"<dir>/project/build/Release/m.node" /INCREMENTAL:NO /NOLOGO delayimp.lib "<dir>//headers//Release//node.lib" ws2_32.lib Delayimp.lib /DELAYLOAD:node.exe /MANIFEST /MANIFESTUAC:"level='asInvoker' uiAccess='false'" /manifest:embed /DEBUG:FULL /PDB:"<dir>/project/build/Release/m.pdb" /OPT:REF /OPT:ICF /TLBID:1 /DYNAMICBASE /NXCOMPAT /MACHINE:X64 /LTCG:INCREMENTAL /ignore:4199 /DLL Release\\obj\\m\\win_delay_load_hook.obj Release\\obj\\m\\\\m.obj "<dir>/project/build/Release/s.lib" "<dir>/project/build/Release/t.lib" "<dir>/project/build/Release/renamed.lib"
          x64/cl.exe /FS /c /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=x /D "HOST_BINARY=\\"node.exe\\"" /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\x\\\\m.obj" /Fd"Release\\obj\\x\\vc143.pdb" /external:W1 /Gd /TP /wd4251 /FC /errorReport:queue ..\\m.cc
          x64/link.exe /ERRORREPORT:QUEUE /OUT:"<dir>/project/build/Release/x.exe" /INCREMENTAL:NO /NOLOGO delayimp.lib "<dir>//headers//Release//node.lib" Delayimp.lib /DELAYLOAD:node.exe /MANIFEST /MANIFESTUAC:"level='asInvoker' uiAccess='false'" /manifest:embed /DEBUG:FULL /PDB:"<dir>/project/build/Release/x.pdb" /OPT:REF /OPT:ICF /TLBID:1 /DYNAMICBASE /NXCOMPAT /IMPLIB:"<dir>/project/build/Release/x.lib" /MACHINE:X64 /LTCG:INCREMENTAL /ignore:4199 Release\\obj\\x\\win_delay_load_hook.obj Release\\obj\\x\\\\m.obj "<dir>/project/build/Release/renamed.lib""
      `);
      expect(p.built().filter(name => !name.endsWith(".obj"))).toMatchInlineSnapshot(`
        [
          "Release/m.node",
          "Release/renamed.dll",
          "Release/s.lib",
          "Release/t.lib",
          "Release/x.exe",
          "bun-gyp.json",
          "config.gypi",
          "win_delay_load_hook.cc",
        ]
      `);
      expect(exitCode).toBe(0);
    });

    test("a dependency outside of the package, which other packages can build at the same time", async () => {
      using p = project({
        "sub/binding.gyp": gyp({ target_name: "a", dependencies: ["../../far/l.gyp:l"] }),
        "../far/l.gyp": gyp({ target_name: "l", type: "static_library", sources: ["l.c"] }),
        "../far/l.c": "",
      });
      expect((await p.gyp(["rebuild", "-C", "sub"])).exitCode).toBe(0);
      expect(filesIn(p.root).filter(name => name.endsWith("l.obj"))).toEqual([
        expect.stringMatching(/^project\/sub\/build\/_[0-9a-f]+\/Release\/obj\/l\/far\/l\.obj$/),
      ]);
      expect(p.read("sub/build/Release/a.node")).toMatch(/\\build\\Release\\l\.lib"?$/);
    });

    test("only the targets of binding.gyp and what they depend on, in the order of the solution", async () => {
      const none = (name: string, rest = {}) => ({
        target_name: name,
        type: "none",
        msvs_prebuild: "rem " + name,
        ...rest,
      });
      using p = project({
        "binding.gyp": gyp(none("z", { dependencies: ["deps/d.gyp:y"] }), none("c"), none("e")),
        "deps/d.gyp": gyp(none("y"), none("unused", { msvs_large_pdb: 1 })),
      });
      expect((await p.gyp(["rebuild"])).stdout.match(/(?<=^  rem ).*/gm)).toEqual(["c", "y", "e", "z"]);
    });

    test.skipIf(navigator.hardwareConcurrency < 2)(
      "one target after the other, unless it is asked for jobs",
      async () => {
        using p = project({
          "binding.gyp": gyp({ target_name: "a", sources: ["a.c"] }, { target_name: "b", sources: ["b.c"] }),
          "a.c": "",
          "b.c": "#run if not exist Release\\a.node exit 1\n",
        });
        expect(await p.gyp(["rebuild"], { JOBS: undefined })).toMatchObject({ stderr: "", exitCode: 0 });
        expect(p.built()).toContain("Release/b.node");
        write(p.cwd, {
          "a.c": `#run echo> a.txt\n#run ${waitFor("b.txt")}\n`,
          "b.c": `#run echo> b.txt\n#run ${waitFor("a.txt")}\n`,
        });
        expect(await p.gyp(["rebuild"], { JOBS: "4" })).toMatchObject({ stderr: "", exitCode: 0 });
        expect(p.built()).toEqual(expect.arrayContaining(["Release/b.node", "a.txt", "b.txt"]));
      },
    );

    test.skipIf(navigator.hardwareConcurrency < 2).each([undefined, "4"])(
      "one source after the other without /MP, with JOBS=%p",
      async JOBS => {
        const after = (name: string) => `#run if not exist Release\\obj\\a\\${name}.obj exit 1\n`;
        using p = project({
          ...a({
            sources: ["b.cc", "pch.cc", "c.cc"],
            msvs_precompiled_header: "pch.h",
            msvs_precompiled_source: "pch.cc",
          }),
          "pch.h": "",
          "pch.cc": "",
          "b.cc": after("pch"),
          "c.cc": after("b"),
        });
        expect(await p.gyp(["rebuild"], { JOBS })).toMatchObject({ stderr: "", exitCode: 0 });
        expect(p.built()).toContain("Release/a.node");
      },
    );

    test("nothing after another configure", async () => {
      using p = project(simple);
      expect((await p.gyp(["configure", "build"])).exitCode).toBe(0);
      expect(await p.gyp(["configure", "build"])).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    });

    test("a precompiled header from a source that is excluded", async () => {
      using p = project({
        ...emptyFiles("b.cc", "pch.cc", "no.cc", "pch.h"),
        ...a({
          "sources": ["pch.cc", "b.cc", "no.cc"],
          "sources!": ["pch.cc", "no.cc"],
          "msvs_precompiled_header": "pch.h",
          "msvs_precompiled_source": "pch.cc",
        }),
      });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      expect(p.read("build/Release/a.node")).toEndWith(
        String.raw`hook.obj Release\obj\a\\b.obj Release\obj\a\\pch.obj`,
      );
    });

    test("fails if the compiler does not tell what it included", async () => {
      using p = project(simple);
      expect((await p.gyp(["rebuild"], { DEPENDENCIES: "{}" })).stderr).toEndWith(".json has no list of includes");
    });

    test("other kinds of sources", async () => {
      const sources = ["a.c", "r.rc", "x.asm", "y.S", "e.def", "h.h", "o.mm"];
      using p = project({ ...emptyFiles(...sources), ...a({ sources, resource_include_dirs: ["res"] }) });
      expect(short((await p.gyp(rebuild)).stdout)).toMatchInlineSnapshot(`
        "  x64/ml64.exe /c /nologo /Zi /Fo"Release\\obj\\a\\x.obj" /W3 /errorReport:prompt /Ta..\\x.asm
          x64/ml64.exe /c /nologo /Zi /Fo"Release\\obj\\a\\y.obj" /W3 /errorReport:prompt /Ta..\\y.S
          rc.exe /D NODE_GYP_MODULE_NAME=a /D BUILDING_NODE_EXTENSION /D "HOST_BINARY=\\"node.exe\\"" /l"0x0409" /I..\\res /nologo /fo"Release\\obj\\a\\r.res" ..\\r.rc
          x64/cl.exe /FS /c /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=a /D BUILDING_NODE_EXTENSION /D "HOST_BINARY=\\"node.exe\\"" /D _WINDLL /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\a\\\\a.obj" /Fd"Release\\obj\\a\\vc143.pdb" /external:W1 /Gd /TC /wd4251 /FC /errorReport:queue ..\\a.c
          x64/cl.exe /FS /c /Zi /nologo /W1 /WX- /diagnostics:column /O2 /GL /D NODE_GYP_MODULE_NAME=a /D BUILDING_NODE_EXTENSION /D "HOST_BINARY=\\"node.exe\\"" /D _WINDLL /Gm- /EHsc /MD /GS /fp:precise /Zc:wchar_t /Zc:forScope /Zc:inline /Fo"Release\\obj\\a\\\\o.obj" /Fd"Release\\obj\\a\\vc143.pdb" /external:W1 /Gd /TP /wd4251 /FC /errorReport:queue ..\\o.mm
          x64/link.exe /ERRORREPORT:QUEUE /OUT:"<dir>/project/build/Release/a.node" /INCREMENTAL:NO /NOLOGO delayimp.lib "<dir>//headers//Release//node.lib" Delayimp.lib /DEF:"..\\e.def" /DELAYLOAD:node.exe /MANIFEST /MANIFESTUAC:"level='asInvoker' uiAccess='false'" /manifest:embed /DEBUG:FULL /PDB:"<dir>/project/build/Release/a.pdb" /OPT:REF /OPT:ICF /TLBID:1 /DYNAMICBASE /NXCOMPAT /MACHINE:X64 /LTCG:INCREMENTAL /ignore:4199 /DLL Release\\obj\\a\\r.res Release\\obj\\a\\win_delay_load_hook.obj Release\\obj\\a\\\\a.obj Release\\obj\\a\\\\o.obj Release\\obj\\a\\x.obj Release\\obj\\a\\y.obj"
      `);
      // Nothing tells which files these include.
      expect((await p.gyp(["build"])).stdout.match(/(?<=^  )\w+/gm)).toEqual(["ml64", "ml64", "rc", "link"]);
      expect(short((await p.gyp(["rebuild", "-v", "--arch=ia32"])).stdout)).toContain(
        String.raw`x86/ml.exe /c /nologo /Zi /Fo"Release\obj\a\x.obj" /W3 /errorReport:prompt /Ta..\x.asm`,
      );
      expect(short((await p.gyp(["rebuild", "-v", "--arch=arm64"])).stdout)).toContain(
        String.raw`  ARM64/cl.exe /c /P /Fi"Release\obj\a\x.asm" /TC ..\x.asm` +
          "\n" +
          String.raw`  ARM64/armasm64.exe Release\obj\a\x.asm -o "Release\obj\a\x.obj"`,
      );
    });

    test("a precompiled header", async () => {
      const sources = ["a.c", "b.cc", "pch.cc"];
      using p = project({
        ...emptyFiles(...sources, "inc/pch.h"),
        ...a({ sources, msvs_precompiled_header: "inc/pch.h", msvs_precompiled_source: "pch.cc" }),
      });
      const { stdout } = await p.gyp(rebuild);
      expect(stdout.match(/\/Y[cu]\S+ \/Fp\S+|\/FI\S+|\S+\.cc?"?$/gm)).toMatchInlineSnapshot(`
        [
          "/Yc"pch.h" /Fp"Release\\obj\\a\\a.pch"",
          "/FIpch.h",
          "..\\pch.cc",
          "..\\a.c",
          "/Yu"pch.h" /Fp"Release\\obj\\a\\a.pch"",
          "/FIpch.h",
          "..\\b.cc",
          "/Yu"pch.h" /Fp"Release\\obj\\a\\a.pch"",
          "/FIpch.h",
          ""<dir>/project/build/win_delay_load_hook.cc"",
        ]
      `);
      p.touch("pch.cc");
      expect((await p.gyp(["build"])).stdout.match(/\w+\.(obj|node)$/gm)).toEqual([
        "pch.obj",
        "b.obj",
        "win_delay_load_hook.obj",
        "a.node",
      ]);
    });

    test.each([
      ["VCCLCompilerTool", { ExceptionHandling: 1 }, " /Gm- /EHsc /MD "],
      ["VCCLCompilerTool", { ExceptionHandling: "0" }, " /Gm- /MD "],
      ["VCCLCompilerTool", { ExceptionHandling: "2", RuntimeLibrary: 1 }, " /EHa /MTd "],
      ["VCCLCompilerTool", { RuntimeTypeInfo: "true" }, " /Zc:inline /GR /Fo"],
      ["VCCLCompilerTool", { RuntimeTypeInfo: "false" }, " /Zc:inline /GR- /Fo"],
      ["VCCLCompilerTool", { WarnAsError: "true", WarningLevel: 4 }, " /W4 /WX /diagnostics:column "],
      ["VCCLCompilerTool", { WarningLevel: 0 }, " /external:W0 "],
      ["VCCLCompilerTool", { DebugInformationFormat: 1 }, "cl.exe /c /Z7 "],
      ["VCCLCompilerTool", { DebugInformationFormat: 4 }, "cl.exe /FS /c /ZI "],
      ["VCCLCompilerTool", { MultiProcessorCompilation: "true", ProcessorNumber: 3 }, " /MP3 /O2 "],
      ["VCCLCompilerTool", { WarnAsError: "True", MinimalRebuild: 1 }, " /WX- /diagnostics:column /O2 "],
      ["VCCLCompilerTool", { MultiProcessorCompilation: "True" }, " /MP /O2 "],
      ["VCLinkerTool", { GenerateDebugInformation: "False" }, " /DEBUG:FULL "],
      ["VCLinkerTool", { ImageHasSafeExceptionHandlers: "False" }, " /SAFESEH:NO "],
      ["VCCLCompilerTool", { ProcessorNumber: 3 }, " /diagnostics:column /O2 "],
      ["VCCLCompilerTool", { CompileAs: 2 }, " /TP "],
      ["VCCLCompilerTool", { AdditionalOptions: ["/std:c++20", "/a b"] }, " /std:c++20 /a b ..\\a.c"],
      ["VCCLCompilerTool", { AdditionalIncludeDirectories: ["x y/", '"q"', "a;b"] }, ' /I"x y/" /Iq /Ia /Ib '],
      ["VCCLCompilerTool", { DisableSpecificWarnings: ["4100"] }, " /wd4100 /wd4251 "],
      ["VCCLCompilerTool", { PreprocessorDefinitions: ["OWN"] }, " /D OWN /D NODE_GYP_MODULE_NAME=a "],
      ["VCCLCompilerTool", { ProgramDataBaseFileName: "$(OutDir)/x.pdb" }, ' /Fd"<dir>/project/build/Release/x.pdb" '],
      ["VCLinkerTool", { SubSystem: 1 }, " /SUBSYSTEM:CONSOLE "],
      ["VCLinkerTool", { LinkIncremental: 1 }, " /INCREMENTAL:NO /NOLOGO "],
      ["VCLinkerTool", { LinkIncremental: 2 }, ' /INCREMENTAL /ILK:"Release\\obj\\a\\a.ilk" '],
      ["VCLinkerTool", { LinkTimeCodeGeneration: 1 }, ' /LTCG /LTCGOUT:"Release\\obj\\a\\a.iobj" '],
      ["VCLinkerTool", { GenerateManifest: "false" }, " /MANIFEST:NO "],
      ["VCLinkerTool", { EnableUAC: "false" }, " /MANIFESTUAC:NO /manifest:embed "],
      ["VCLinkerTool", { UACExecutionLevel: 2 }, ` /MANIFESTUAC:"level='requireAdministrator' uiAccess='false'" `],
      ["VCLinkerTool", { GenerateMapFile: "true", MapFileName: "x.map" }, ' /MAP:"x.map" '],
      ["VCLinkerTool", { OptimizeReferences: 2, EnableCOMDATFolding: 1 }, " /OPT:REF /OPT:NOICF "],
      ["VCLinkerTool", { OutputFile: "$(OutDir)x.y" }, ' /OUT:"<dir>/project/build/Release/x.y" '],
      ["VCLinkerTool", { AdditionalLibraryDirectories: ["l"] }, " /LIBPATH:l "],
      ["VCLinkerTool", { DelayLoadDLLs: ["x.dll"] }, " Delayimp.lib /DELAYLOAD:x.dll /DELAYLOAD:node.exe "],
      ["VCManifestTool", { AdditionalManifestFiles: "m.manifest" }, " /manifestinput:m.manifest "],
    ])("msvs_settings of %s: %j", async (tool, settings, expected) => {
      using p = project(a({ msvs_settings: { [tool]: settings } }));
      expect(short((await p.gyp(rebuild)).stdout)).toContain(expected);
    });

    test.each([
      [{ msbuild_settings: { ClCompile: { ConformanceMode: "true" } } }, " /Zc:inline /permissive- /Fo"],
      [{ msbuild_settings: { ClCompile: { LanguageStandard: "stdcpp20" } } }, " /Zc:inline /Fo"],
      [{ msbuild_settings: { ClCompile: { LanguageStandard_C: "stdc17" } } }, " /Zc:inline /std:c17 /Fo"],
      [{ msbuild_settings: { ClCompile: { AdditionalOptions: "/x %(AdditionalOptions)" } } }, " /x ..\\a.c"],
      [{ msbuild_settings: { Link: { UACExecutionLevel: "" } } }, ` /MANIFESTUAC:"level='' uiAccess='false'" `],
      [{ msvs_configuration_attributes: { CharacterSet: "1" } }, " /D _WINDLL /D _UNICODE /D UNICODE "],
      [{ msvs_configuration_attributes: { CharacterSet: "2" } }, " /D _WINDLL /D _MBCS "],
      [{ msvs_configuration_attributes: { OutputDirectory: "out" } }, ' /OUT:"..\\out\\a.node" '],
      [{ msvs_configuration_attributes: { IntermediateDirectory: "$(OutDir)/i" } }, "/build/Release/i//a.obj"],
      [{ msvs_disabled_warnings: [4200] }, " /wd4251 /wd4200 "],
      [{ msvs_system_include_dirs: ["sys"], include_dirs: ["a/b/", "/abs"] }, " /I..\\a\\b /I\\abs /I..\\sys "],
      [{ library_dirs: ["a/b"] }, " /LIBPATH:..\\a\\b delayimp.lib "],
      [{ libraries: ["-lx", "y.lib", "-lx.lib", "z/w"] }, 'node.lib" y.lib x.lib z\\w.lib Delayimp.lib '],
      [{ product_dir: "<(PRODUCT_DIR)/sub", product_name: "b" }, ' /OUT:"<dir>/project/build/Release/sub/b.node" '],
      [{ type: "shared_library" }, ' /IMPLIB:"<dir>/project/build/Release/a.lib" '],
      [{ msvs_requires_importlibrary: 1, type: "shared_library" }, ' /IMPLIB:"<dir>/project/build/Release/a.lib" '],
      [{ win_delay_load_hook: "false" }, " /DLL Release\\obj\\a\\\\a.obj"],
      [{ defines: ['A="b c"', "D=e f"] }, ' /D "A=\\"b c\\"" /D "D=e f" '],
      [{ defines: ["A=a;b", "B=#", "C=$(D)", "E='"] }, ` /D "A=a;b" /D B=\\043 /D "C=$(D)" /D "E='" `],
      [{ defines: ["A=é中"] }, ' /D "A=é中" '],
      [{ defines: ["_HAS_TR1=0", "A"] }, " /D A /D BUILDING_NODE_EXTENSION "],
      [{ defines: ["A=<(OS)<(MSVS_VERSION)<(EXECUTABLE_SUFFIX)<(GENERATOR)"] }, " /D A=win2015.exemsvs "],
      [{ defines: ["A=<!(echo %GYP_MSVS_VERSION%)"] }, " /D A=2015 "],
      [{ defines: ["<!@(echo A B)"] }, " /D A /D B "],
      [{ include_dirs: ["$(ConfigurationName)/$(PlatformName)/$(projectname)"] }, " /IRelease\\x64\\a "],
      [{ include_dirs: ["$(FROM_ENV)"] }, " /Ia /Ib "],
    ])("%j", async (rest, expected) => {
      using p = project(a(rest));
      expect(short((await p.gyp(rebuild, { FROM_ENV: "a;b" })).stdout)).toContain(expected);
    });

    test("gives the tools what is not ASCII", async () => {
      using p = project({ ...a({ sources: ["é 中.c"] }), "é 中.c": "#include ü.h\n", "ü.h": "" });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      expect(await p.gyp(["build"])).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      p.touch("ü.h");
      expect((await p.gyp(["build"])).stdout).toStartWith("  cl Release\\obj\\a\\é 中.obj\n");
    });

    test("gives the tools their environment", async () => {
      using p = project({ ...simple, "a.c": "#run set INCLUDE & set LIB & set PATH\n" });
      const { stdout } = await p.gyp(["rebuild", "--arch=x64"], { INCLUDE: "not", LIB: "not", LIBPATH: "not" });
      const variable = (name: string) => new RegExp(`^${name}=(.*)`, "im").exec(stdout)![1].split(";");
      expect({
        INCLUDE: variable("INCLUDE"),
        LIB: variable("LIB"),
        LIBPATH: variable("LIBPATH"),
      }).toMatchInlineSnapshot(`
        {
          "INCLUDE": [
            "<dir>/vs/VC/Tools/MSVC/14.44.1/include",
            "<dir>/vs/VC/Tools/MSVC/14.44.1/atlmfc/include",
            "<dir>/vs/VC/Auxiliary/VS/include",
            "<dir>/ucrt/Include/10.0.1.0/ucrt",
            "<dir>/vs/VC/Auxiliary/VS/UnitTest/include",
            "<dir>/sdk/Include/10.0.1.0/um",
            "<dir>/sdk/Include/10.0.1.0/shared",
            "<dir>/sdk/Include/10.0.1.0/winrt",
            "<dir>/sdk/Include/10.0.1.0/cppwinrt",
            "<dir>/netfx/Include/um",
          ],
          "LIB": [
            "<dir>/vs/VC/Tools/MSVC/14.44.1/lib/x64",
            "<dir>/vs/VC/Tools/MSVC/14.44.1/atlmfc/lib/x64",
            "<dir>/vs/VC/Auxiliary/VS/lib/x64",
            "<dir>/ucrt/lib/10.0.1.0/ucrt/x64",
            "<dir>/vs/VC/Auxiliary/VS/UnitTest/lib",
            "<dir>/sdk/lib/10.0.1.0/um/x64",
            "<dir>/netfx/lib/um/x64",
          ],
          "LIBPATH": [
            "<dir>/vs/VC/Tools/MSVC/14.44.1/atlmfc/lib/x64",
            "<dir>/vs/VC/Tools/MSVC/14.44.1/lib/x64",
          ],
        }
      `);
      expect(variable("PATH").filter(it => it.startsWith("<dir>"))).toEqual([
        "<dir>/vs/VC/Tools/MSVC/14.44.1/bin/Host/x64/",
        `<dir>/vs/VC/Tools/MSVC/14.44.1/bin/Host/${nativeHost}`,
        `<dir>/sdk/bin/10.0.1.0/${nativeHost}/`,
        "<dir>/sdk/bin/10.0.1.0/x86",
        "<dir>/vs/Common7/tools",
        "<dir>/vs/Common7/ide",
        "<dir>/vs/MSBuild/Current/Bin",
        "<dir>/project/node_modules/.bin",
        "<dir>/node_modules/.bin",
        "<dir>/bin",
        "<dir>/project/build/../bin/",
      ]);
    });

    test.skipIf(navigator.hardwareConcurrency < 2).each([
      [[], { JOBS: undefined }, { MultiProcessorCompilation: "true" }],
      [["-j", "2"], {}, { MultiProcessorCompilation: "true" }],
      [["-j", "2"], {}, { AdditionalOptions: ["/MP"] }],
      [["-j", "2"], {}, { AdditionalOptions: ["-MP4"] }],
    ])("compiles in parallel with %j %j %j", async (args, env, VCCLCompilerTool) => {
      using p = project({
        ...a({ sources: ["a.c", "b.c"], win_delay_load_hook: "false", msvs_settings: { VCCLCompilerTool } }),
        "a.c": `#run echo> a.txt\n#run ${waitFor("b.txt")}\n`,
        "b.c": `#run echo> b.txt\n#run ${waitFor("a.txt")}\n`,
      });
      expect(await p.gyp(["rebuild", ...args], env)).toMatchObject({ stderr: "", exitCode: 0 });
      expect(p.built()).toContain("Release/a.node");
    });

    describe("actions and copies", () => {
      const writes = `require("fs").appendFileSync(__dirname + "/log", JSON.stringify(process.argv.slice(2)) + "\\n");
        require("fs").writeFileSync(process.argv[2], "");`;
      const action = (name: string, inputs: string[], output: string, ...args: string[]) => ({
        action_name: name,
        inputs,
        outputs: [output],
        action: ["node", "w.js", output, ...args],
      });
      function withNode(files: Record<string, string>) {
        const p = project({ "w.js": writes, ...files });
        addWindowsTool(join(p.root, "bin/node.exe"));
        return p;
      }

      test("run before the compiler, after what they read", async () => {
        using p = withNode({
          ...a({
            sources: ["a.c", "<(SHARED_INTERMEDIATE_DIR)/g.c"],
            actions: [
              action(
                "second",
                ["<(INTERMEDIATE_DIR)/first.txt"],
                "<(SHARED_INTERMEDIATE_DIR)/g.c",
                "a/b",
                "-c/d",
                "e=f/g",
              ),
              { ...action("first", [], "<(INTERMEDIATE_DIR)/first.txt"), message: "In $(ConfigurationName)" },
              { ...action("third", ["in"], "<(INTERMEDIATE_DIR)/h.c"), process_outputs_as_sources: 1 },
              action("fourth", ["in"], "<(INTERMEDIATE_DIR)/x.obj"),
            ],
          }),
          in: "",
        });
        expect((await p.gyp(["rebuild"])).stdout).toMatchInlineSnapshot(`
          "  In Release
            third, and also fourth
            second
            cl Release\\obj\\a\\a.obj
            cl Release\\obj\\a\\obj\\global_intermediate\\g.obj
            cl Release\\obj\\a\\win_delay_load_hook.obj
            cl Release\\obj\\a\\h.obj
            link <dir>/project/build/Release/a.node"
        `);
        expect(p.read("log").replaceAll(JSON.stringify(p.cwd).slice(1, -1), "<cwd>")).toMatchInlineSnapshot(`
          "["Release\\\\obj\\\\a\\\\first.txt"]
          ["Release\\\\obj\\\\a\\\\h.c"]
          ["Release\\\\obj\\\\a\\\\x.obj"]
          ["<cwd>\\\\build\\\\Release\\\\obj/global_intermediate/g.c","../a/b","-c/d","e=f/g"]
          "
        `);
        expect(p.read("build/Release/a.node")).toContain(" /DLL Release\\obj\\a\\\\x.obj ");
        expect((await p.gyp(["build"])).stdout).toBe("");
        p.touch("in");
        expect((await p.gyp(["build"])).stdout.split("\n")).toEqual([
          "  third, and also fourth",
          "  cl Release\\obj\\a\\h.obj",
          "  link <dir>/project/build/Release/a.node",
        ]);
      });

      test.each([
        [["x"], true],
        [["%OS%"], false],
        [["a&b"], true],
        [['a"&echo."b'], false],
      ])("with %j do not take cmd: %p", async (args, isDirect) => {
        using p = withNode(a({ type: "none", actions: [action("x", [], "<(PRODUCT_DIR)/o", ...args)] }));
        expect((await p.gyp(["configure"])).exitCode).toBe(0);
        const { pid, exitCode } = await p.gyp(["build"], { PARENTS: join(p.root, "parents") });
        expect(parents(p) === `node ${pid}\n`).toBe(isDirect);
        expect(exitCode).toBe(0);
      });

      test.each([["node"], ["w.cmd"]])("stop the build when %s fails", async program => {
        const fails = { action_name: "x", inputs: [], outputs: ["o"], action: [program, "fail.js"] };
        using p = withNode({ ...a({ actions: [fails] }), "fail.js": "process.exit(3)", "build/w.cmd": "@exit /b 3" });
        expect(await p.gyp(["configure", "build"])).toEqual({
          stdout: "  x",
          stderr: "error: x failed with exit code 3",
          exitCode: 1,
        });
      });

      test("do not notice a failure after a file was copied", async () => {
        const fails = { action_name: "x", inputs: ["<(PRODUCT_DIR)/c/f"], outputs: ["o"], action: ["node", "fail.js"] };
        const copies = [{ destination: "<(PRODUCT_DIR)/c", files: ["f"] }];
        using p = withNode({ ...a({ type: "none", actions: [fails], copies }), "fail.js": "process.exit(3)", "f": "" });
        expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      });

      test("copy files and directories", async () => {
        const copies = [{ destination: "<(PRODUCT_DIR)/c d", files: ["f", "top/", "s/deep/", "é", "gone"] }];
        using p = project({ ...a({ type: "none", copies }), ...emptyFiles("f", "top/x", "s/deep/y/z", "é") });
        expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
        expect(filesIn(join(p.cwd, "build/Release/c d"))).toEqual(["deep/y/z", "f", "top/x", "é"]);
        write(p.cwd, { f: "new" });
        p.touch("f");
        expect((await p.gyp(["build"])).exitCode).toBe(0);
        expect(p.read("build/Release/c d/f")).toBe("new");
      });

      test("give cmd what is not ASCII", async () => {
        using p = withNode(a({ type: "none", actions: [action("x", [], "<(PRODUCT_DIR)/é中", "-%OS%")] }));
        expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
        expect(p.read("log")).toEndWith('é中","-Windows_NT"]\n');
      });

      test("are between the events", async () => {
        using p = withNode({
          ...a({
            msvs_prebuild: "echo pre>> ..\\log",
            msvs_postbuild: 'if exist "$(TargetPath)" echo post>> ..\\log',
            actions: [action("x", [], "o")],
          }),
          "a.c": "#run echo compile>> ..\\log\n",
        });
        expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
        expect(p.read("log").split(/\s+/)).toEqual(["pre", '["../o"]', "compile", "post", ""]);
      });

      test("of a dependency run first, in its directory", async () => {
        using p = withNode({
          ...a({ dependencies: ["deps/d.gyp:n"] }),
          "a.c": "#run if not exist ..\\deps\\o exit 1\n",
          "deps/d.gyp": gyp({ target_name: "n", type: "none", actions: [action("x", [], "o")] }),
          "deps/w.js": writes,
        });
        expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
        expect(p.read("deps/log")).toBe('["../../deps/o"]\n');
      });
    });

    describe("finds Visual Studio", () => {
      const components = ["VC.Tools.x86.x64", "Windows11SDK.1", "Windows10SDK.0", "Windows11SDK.9.UWP"];
      function install(p: { root: string }, name: string, version: string, toolset: string, own = components) {
        addVisualStudio(join(p.root, name), toolset);
        write(join(p.root, "ProgramData/Microsoft/VisualStudio/Packages/_Instances", name), {
          "state.json": `\uFEFF{ "x": [1.5, "\\ud83d\\ude00"], "installationPath": ${JSON.stringify(join(p.root, name))},
            "installationVersion": "${version}" }`,
          "state.packages.json": JSON.stringify({
            packages: own.map(it => ({ id: "Microsoft.VisualStudio.Component." + it })),
          }),
        });
      }
      const outside = { VCINSTALLDIR: undefined, VSCMD_VER: undefined, WindowsSDKVersion: undefined };

      test.each([
        [[], {}, "2026", "v145"],
        [["--msvs_version=2022"], {}, "2022", "v143"],
        [[], { npm_config_msvs_version: "2019" }, "2019", "v142"],
        [["--msvs_version=../2019"], {}, "2019", "v142"],
      ])("with %j %j", async (args, env, year, toolset) => {
        using p = project(simple);
        install(p, "2019", "16.11.1", "v142");
        install(p, "2026", "18.0.1", "v145");
        install(p, "2022", "17.1.1", "v143");
        install(p, "2017", "15.9.1", "v141");
        install(p, "2030", "19.0.1", "v146");
        expect((await p.gyp([...rebuild, ...args], { ...outside, ...env })).stdout).toStartWith(`  <dir>/${year}/VC/`);
        expect(p.config().target_defaults).toMatchObject({
          msbuild_toolset: toolset,
          msvs_windows_target_platform_version: "10.0.1.0",
        });
      });

      test.each([[["VC.Tools.x86.x64"]], [["Windows11SDK.1"]]])("that has more than %j", async own => {
        using p = project(simple);
        install(p, "2026", "18.0.1", "v145", own);
        install(p, "2022", "17.1.1", "v143");
        write(p.root, { "ProgramData/Microsoft/VisualStudio/Packages/_Instances/unfinished/state.json": "{}" });
        expect((await p.gyp(rebuild, outside)).stdout).toStartWith("  <dir>/2022/VC/");
      });

      test("or leaves a state that it does not understand to the node-gyp package", async () => {
        using p = project(simple);
        install(p, "2022", "17.1.1", "v143");
        const other = "ProgramData/Microsoft/VisualStudio/Packages/_Instances/other";
        write(join(p.root, other), { "state.json": "{}", "state.packages.json": "{}" });
        expect(await p.gyp(rebuild, outside)).toEqual(handedOver(rebuild, `the state in <dir>/${other}`));
        expect((await p.gyp(rebuild)).stdout).toStartWith("  <dir>/vs/VC/");
      });

      test("or a state that it cannot read", async () => {
        using p = project(simple);
        install(p, "2022", "17.1.1", "v143");
        write(p.root, { "ProgramData/Microsoft/VisualStudio/Packages/_Instances/other/state.json/x": "" });
        const { stdout, stderr } = await p.gyp(rebuild, outside);
        expect(stderr).toMatch(/^note: using the node-gyp package: E[A-Z]+: .*state\.json/);
        expect(stdout).toBe("the package: " + rebuild.join(" "));
      });

      test("of the command prompt", async () => {
        using p = project(simple);
        install(p, "2026", "18.0.1", "v145");
        expect((await p.gyp(rebuild)).stdout).toStartWith("  <dir>/vs/VC/");
        expect(await p.gyp(["rebuild", "--msvs_version=2026"])).toEqual(
          handedOver(["rebuild", "--msvs_version=2026"], "running without Visual Studio 2019 or newer"),
        );
      });

      test("once", async () => {
        using p = project(simple);
        install(p, "2022", "17.1.1", "v143");
        expect((await p.gyp(["configure"], outside)).exitCode).toBe(0);
        install(p, "2026", "18.0.1", "v145");
        expect((await p.gyp(["build", "-v"], outside)).stdout).toStartWith("  <dir>/2022/VC/");
      });

      test("and the tools of %VCToolsVersion%, but not in a command prompt", async () => {
        using p = project(simple);
        addVisualStudio(join(p.root, "2022"), "v143", "14.30.1");
        install(p, "2022", "17.1.1", "v143");
        const env = { VCToolsVersion: "14.30.1" };
        expect((await p.gyp(rebuild, { ...outside, ...env })).stdout).toContain("/MSVC/14.30.1/bin/");
        expect((await p.gyp(rebuild, env)).stdout).toContain("/MSVC/14.44.1/bin/");
      });

      test("and the first of the versions that it chooses from", async () => {
        using p = project(simple);
        addVisualStudio(join(p.root, "vs"), "v143", "14.51.1");
        const path = (name: string) =>
          `$([System.IO.Path]::GetFullPath($(MSBuildThisFileDirectory)\\v143\\${name}.props))`;
        write(join(p.root, "vs/VC/Auxiliary/Build"), {
          "Microsoft.VCToolsVersion.v143.default.props": `<VCToolsVersionLatest>14.52</VCToolsVersionLatest>
            ${["52", "51", "44"].map(name => `<When Condition="EXISTS('${path(name)}')"><A>${path(name)}</A></When>`)}`,
          "v143/51.props": "<VCToolsVersion>14.51.1</VCToolsVersion>",
          "v143/44.props": "<VCToolsVersion>14.44.1</VCToolsVersion>",
        });
        expect((await p.gyp(rebuild)).stdout).toContain("/MSVC/14.51.1/bin/");
      });

      test("and its 32-bit tools, if it has no others", async () => {
        using p = project(simple);
        const bin = join(p.root, "vs/VC/Tools/MSVC/14.44.1/bin");
        renameSync(join(bin, `Host${nativeHost}`), join(bin, "Hostx86"));
        expect((await p.gyp(rebuild)).stdout).toContain("/bin/Hostx86/x64/link.exe ");
      });

      test("and the libraries for Spectre", async () => {
        using p = project({
          ...a({ msvs_configuration_attributes: { SpectreMitigation: "Spectre" } }),
          "a.c": "#run set LIB\n",
        });
        expect(await p.gyp(rebuild)).toEqual(
          handedOver(rebuild, "running without <dir>/vs/VC/Tools/MSVC/14.44.1/lib/spectre/x64"),
        );
        mkdirSync(join(p.root, "vs/VC/Tools/MSVC/14.44.1/lib/spectre/x64"), { recursive: true });
        const { stdout } = await p.gyp(rebuild);
        expect(stdout).toContain(" /Qspectre ");
        expect(stdout).toContain("LIB=<dir>/vs/VC/Tools/MSVC/14.44.1/lib/spectre/x64;");
      });

      test.each([
        ["vs/MSBuild", "running without Visual Studio 2019 or newer"],
        ["vs/VC/Auxiliary", 'MSVC ""'],
        ["vs/VC/Tools/MSVC/14.44.1/lib/x64", "running without <dir>/vs/VC/Tools/MSVC/14.44.1/lib/x64"],
        ["sdk/Include", "running without <dir>/sdk/Include/10.0.1.0/shared/sdkddkver.h"],
        ["sdk/Lib", "running without <dir>/sdk/Lib/10.0.1.0/um/x64"],
      ])("or leaves it to the node-gyp package without %s", async (missing, reason) => {
        using p = project(simple);
        rmSync(join(p.root, missing), { recursive: true });
        expect(await p.gyp(rebuild)).toEqual(handedOver(rebuild, reason));
      });

      test("or leaves an old compiler to the node-gyp package", async () => {
        using p = project(simple);
        addVisualStudio(join(p.root, "vs"), "v143", "14.28.1");
        expect(await p.gyp(rebuild)).toEqual(handedOver(rebuild, 'MSVC "14.28.1"'));
      });
    });

    test.each([
      [
        { msvs_settings: { VCCLCompilerTool: { AssemblerOutput: 1 } } },
        "the setting VCCLCompilerTool/AssemblerOutput: 1",
      ],
      [{ msvs_settings: { VCCLCompilerTool: { Optimization: 9 } } }, "the setting VCCLCompilerTool/Optimization: 9"],
      [{ msbuild_settings: { ClCompile: { SDLCheck: "x" } } }, "the setting ClCompile/SDLCheck: x"],
      [{ msvs_settings: { VCCLCompilerTool: { SDLCheck: 1 } } }, "the setting VCCLCompilerTool/SDLCheck: 1"],
      [{ msvs_settings: { VCLinkerTool: { SectionAlignment: "x" } } }, "the setting Link/SectionAlignment: x"],
      [{ msvs_settings: { Nope: { X: 1 } } }, "the setting Nope/X: 1"],
      [{ msbuild_settings: { ClCompile: { _ObjectFileName: "x" } } }, "the setting ClCompile/_ObjectFileName"],
      [{ msbuild_settings: { ClCompile: { LanguageStandard_C: "x" } } }, "the setting ClCompile/LanguageStandard_C: x"],
      [{ msbuild_toolset: "ClangCL" }, "the toolset ClangCL"],
      [{ msvs_configuration_platform: "Itanium" }, "the platform Itanium"],
      [{ msvs_configuration_attributes: { CharacterSet: "9" } }, "the character set 9"],
      [{ msvs_configuration_attributes: { VCToolsVersion: "1" } }, "the attribute VCToolsVersion of target a"],
      [{ msvs_large_pdb: 1 }, "the msvs_large_pdb of target a"],
      [{ msvs_props: ["x.props"] }, "the msvs_props of target a"],
      [{ msvs_precompiled_header: "a.h" }, "half of the settings for a precompiled header"],
      [{ type: "windows_driver" }, "the driver a"],
      [{ sources: ["a.idl"] }, "the source ..\\a.idl"],
      [{ sources: ["a;b.c"] }, "the file name ..\\a;b.c"],
      [{ configurations: { Release_x64: {} } }, "the configuration Release_x64"],
      [{ include_dirs: ["$(Nope)"] }, "the property $(Nope"],
      [{ include_dirs: ["$([System.IO.Path]::GetTempPath())"] }, "the property $("],
      [{ include_dirs: ["@(ClCompile)"] }, expect.stringContaining("the reference in ")],
      [{ include_dirs: ["%OS%"] }, "the variable %OS%"],
      [
        { actions: [{ action_name: "x", inputs: [], outputs: ["o"], action: ["x"], msvs_cygwin_shell: 1 }] },
        "msvs_cygwin_shell",
      ],
    ])("the node-gyp package runs for %j", async (rest, reason) => {
      using p = project(a(rest));
      const { stdout, stderr, exitCode } = await p.gyp(["configure"]);
      expect({ stdout, reason: /package: (.*) is not supported$/.exec(stderr)?.[1], exitCode }).toEqual({
        stdout: "the package: configure",
        reason,
        exitCode: 0,
      });
    });

    const userProps = "cache/Microsoft/MSBuild/v4.0/Microsoft.Cpp.x64.user.props";
    test.each([
      [[], {}, { "Directory.Build.props": "" }, "<dir>/Directory.Build.props"],
      [[], {}, { "project/Directory.Build.targets": "" }, "<dir>/project/Directory.Build.targets"],
      [[], {}, { "cache/vcpkg/vcpkg.user.props": "" }, "<dir>/cache/vcpkg/vcpkg.user.props"],
      [[], {}, { [userProps]: "<Project><PropertyGroup><X>1</X></PropertyGroup></Project>" }, "<dir>/" + userProps],
      [[], {}, { "bin/node.cmd": "" }, "the script <dir>/bin/node.cmd"],
      [[], { UseEnv: "true" }, {}, "%UseEnv%"],
      [[], { cltoolexe: "x" }, {}, "%cltoolexe%"],
      [["--solution=x.sln"], {}, {}, "--solution"],
      [["--", "-f", "make"], {}, {}, "the argument -f"],
      [["--arch=mips"], { npm_config_nodedir: undefined }, {}, "the architecture mips"],
    ])("the node-gyp package runs for %j %j %j", async (args, env, files, reason) => {
      using p = project(simple);
      write(p.root, files);
      expect(await p.gyp(["rebuild", ...args], env)).toEqual(handedOver(["rebuild", ...args], reason));
    });

    test.each(["a%b", "a;b"])("the node-gyp package runs in the directory %s", async name => {
      using p = project({ [name + "/binding.gyp"]: simple["binding.gyp"] });
      expect(await p.gyp(["configure", "-C", name])).toEqual(
        handedOver(["configure", "-C", name], "a path with % or ;"),
      );
    });

    test("ignores the empty properties that Visual Studio gave to users, and -f msvs", async () => {
      using p = project(simple);
      write(p.root, { [userProps]: `<?xml version="1.0"?>\r\n<Project>\r\n<PropertyGroup />\r\n</Project>` });
      expect(await p.gyp(["configure", "--", "-f", "msvs"])).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    });

    test("does not take over clang from the configuration of Node.js", async () => {
      using p = project(simple);
      write(p.root, { "headers/include/node/config.gypi": `{ "variables": { "clang": 1, "enable_lto": "true" } }` });
      expect((await p.gyp(["configure"])).exitCode).toBe(0);
      expect(p.config().variables).toMatchObject({ clang: 0, enable_lto: "false" });
    });

    test("fails on two module definition files", async () => {
      using p = project(a({ sources: ["a.def", "b.def"] }));
      expect((await p.gyp(["configure"])).stderr).toBe("error: Multiple module definition files in target a");
    });

    describe("Python", () => {
      function addPython(p: { root: string }, path: string, says = basename(path)) {
        addWindowsTool(join(p.root, path + ".exe"));
        write(p.root, { [path + ".txt"]: says });
      }

      test("is the first that works", async () => {
        using p = project(a({ defines: ["A=<(python)"] }));
        const PATH = [p.env.PATH, join(p.cwd, "node_modules/.bin")].join(delimiter);
        const found = async (env = {}) => /A=([^\s"]+)/.exec((await p.gyp(rebuild, { PATH, ...env })).stdout)?.[1];
        addPython(p, "project/node_modules/.bin/py", "untrusted");
        expect(await found()).toBe("python");
        for (const path of [
          "32/Python38-32/python",
          "64/Python39-32/python",
          "cache/Programs/Python/Python39-32/python",
          "64/Python310/python",
          "64/Python311/python",
          "cache/Programs/Python/Python311/python",
          "bin/python",
          "bin/python3",
          "bin/py",
        ]) {
          addPython(p, path, path);
          expect(await found()).toBe(path);
        }
        expect(readFileSync(join(p.root, "bin/py.args"), "utf8")).toStartWith("-3 -c ");
        expect(await found({ PYTHON: "python" })).toBe("bin/python");
        write(p.root, { "bin/py.fails": "" });
        expect(await found()).toBe("bin/python3");
      });

      test("is known to all kinds of commands", async () => {
        using p = project({
          ...a({
            defines: ["A=<!(echo %PYTHON%)", `B=<!(["node", "-p", "process.env.PYTHON"])`],
            conditions: [['python=="py"', { defines: ["C"] }]],
            msvs_prebuild: "set PYTHON",
            actions: [{ action_name: "x", inputs: [], outputs: ["x.txt"], action: ["node", "x.js"] }],
          }),
          "x.js": `require("fs").writeFileSync(__dirname + "/x.txt", process.env.PYTHON)`,
        });
        addPython(p, "bin/py");
        addWindowsTool(join(p.root, "bin/node.exe"));
        const { stdout } = await p.gyp(rebuild, { PYTHON: "nope" });
        expect(stdout).toContain(" /D A=py /D B=py /D C ");
        expect(stdout).toContain("\nPYTHON=py\n");
        expect(p.read("x.txt")).toBe("py");
      });

      test("is found by a build that reads binding.gyp again", async () => {
        using p = project(simple);
        addPython(p, "bin/py");
        expect(await p.gyp(["configure"])).toEqual({ stdout: "", stderr: "", exitCode: 0 });
        write(p.cwd, a({ defines: ["A=<(python)"] }));
        p.touch("binding.gyp");
        expect((await p.gyp(["build", "-v"])).stdout).toContain(" /D A=py ");
      });

      test("is a word if there is none", async () => {
        using p = project(a({ defines: ["A=<!(echo %PYTHON%)"] }));
        expect((await p.gyp(rebuild)).stdout).toContain(" /D A=python ");
      });

      test("does not run if nothing can need it", async () => {
        using p = project(a({ copies: [{ destination: "<(PRODUCT_DIR)/c", files: ["a.c"] }] }));
        addPython(p, "bin/py");
        expect(await p.gyp(["rebuild"])).toMatchObject({ stderr: "", exitCode: 0 });
        expect(p.built()).toContain("Release/c/a.c");
        expect(existsSync(join(p.root, "bin/py.args"))).toBe(false);
      });
    });

    test("does not exhaust the memory with properties", async () => {
      const times = (name: string) => Buffer.alloc(8000 * (name.length + 3), `$(${name})`).toString();
      const attributes = { OutputDirectory: times("Platform"), IntermediateDirectory: times("OutDir") };
      using p = project(a({ msvs_configuration_attributes: attributes, product_name: times("IntDir") }));
      expect((await p.gyp(["configure"])).stderr).toBe(tooLarge);
    });

    test.each([
      [undefined, {}, true],
      ["node-gyp configure build", {}, true],
      ["node-gyp configure 'build'", {}, false],
      ["true && node-gyp rebuild", {}, false],
      [undefined, { BUN_OPTIONS: "--smol" }, false],
    ])("runs the tools for the script %j with %j from bun install: %p", async (scripts, env, isInProcess) => {
      using p = project({});
      symlinkSync(bunExe(), join(p.root, "bin/bun.exe"));
      await addDependencies(p, { native: { ...simple, scripts } as Package });
      const { pid, exitCode } = await p.install([], { ...env, PARENTS: join(p.root, "parents") });
      expect(parents(p) === `cl ${pid}\ncl ${pid}\nlink ${pid}\n`).toBe(isInProcess);
      expect(existsSync(join(p.cwd, "node_modules/native/build/Release/a.node"))).toBe(true);
      expect(exitCode).toBe(0);
    });
  });

  describe("build", () => {
    const two = {
      "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'sources': ['a.c'] }, { 'target_name': 'b', 'sources': ['b.c'] }] }`,
      "a.c": isWindows ? "#include a b$.h\n" : "#include a\\ b$$.h\n",
      "a b$.h": "",
      "b.c": "",
    };
    const ownSteps = (name: string, buildType = "Release") => {
      if (isWindows)
        return `  cl ${buildType}\\obj\\${name}\\${name}.obj\n  link <dir>/project/build/${buildType}/${name}.node`;
      const compile = `  CC(target) ${buildType}/obj.target/${name}/${name}.o\n`;
      if (isMacOS) return `${compile}  SOLINK_MODULE(target) ${buildType}/${name}.node`;
      return `${compile}  SOLINK_MODULE(target) ${buildType}/obj.target/${name}.node\n  COPY ${buildType}/${name}.node`;
    };
    const steps = (name: string, buildType = "Release") =>
      ownSteps(name, buildType).replace(
        "\n  link ",
        `\n  cl ${buildType}\\obj\\${name}\\win_delay_load_hook.obj\n  link `,
      );
    const object = isWindows ? "build/Release/obj/a/a.obj" : "build/Release/obj.target/a/a.o";
    const ran = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });

    test("runs what is stale", async () => {
      using p = project(two);
      expect(await p.gyp(["configure", "build"])).toEqual(ran(steps("a") + "\n" + steps("b")));
      expect(await p.gyp(["build"])).toEqual(ran(""));
      rmSync(join(p.cwd, "build/Release/b.node"));
      expect(await p.gyp(["build"])).toEqual(ran(steps("b").split("\n").at(-1)!));
      p.touch("a b$.h");
      expect(await p.gyp(["build"])).toEqual(ran(ownSteps("a")));
    });

    test("runs what has another command", async () => {
      using p = project({ ...simple, "binding.gyp": target("'include_dirs': ['$(OTHER)']") });
      expect(await p.gyp(["rebuild"], { OTHER: "1" })).toEqual(ran(steps("a")));
      if (!isWindows) expect(await p.gyp(["build"], { CFLAGS: "-DOTHER", OTHER: "1" })).toEqual(ran(steps("a")));
      expect(await p.gyp(["build"], { OTHER: "2" })).toEqual(ran(steps("a")));
      expect(await p.gyp(["build", "--debug"], { OTHER: "2" })).toEqual(ran(steps("a", "Debug")));
    });

    test.skipIf(isWindows)(
      "reads binding.gyp again after it changed, and keeps the compiler of configure",
      async () => {
        using p = project({ ...simple, "b.c": "" });
        expect(await p.gyp(["configure"], { CC: "cc -DCONFIGURED" })).toEqual(ran(""));
        write(p.cwd, { "binding.gyp": simple["binding.gyp"].replaceAll("'a", "'b") });
        p.touch("binding.gyp");
        const { stdout } = await p.gyp(["build", "-v"]);
        expect(stdout).toStartWith("  cc -DCONFIGURED -o Release/obj.target/b/b.o ../b.c ");
      },
    );

    test.each(isWindows ? ["b"] : ["b", "b.node", "Release/b.node"])("only the target %s", async goal => {
      using p = project(two);
      expect(await p.gyp(["configure", "build", goal])).toEqual(ran(steps("b")));
    });

    test("--directory", async () => {
      using p = project({ "sub/binding.gyp": simple["binding.gyp"], "sub/a.c": "" });
      expect(await p.gyp(["-C", "sub", "rebuild"])).toEqual(ran(steps("a").replace("project/", "project/sub/")));
      expect(await p.gyp(["clean", "--directory=sub"])).toEqual(ran(""));
      expect(readdirSync(join(p.cwd, "sub")).sort()).toEqual(["a.c", "binding.gyp"]);
    });

    // Opening a FIFO blocks until the other end is opened, so this ends only if both compile at once.
    test
      .skipIf(isWindows)
      .each([
        [["-j", "2"], {}],
        [["--jobs=2"], { JOBS: "1" }],
        [[], { JOBS: "2" }],
        [[], { MAKEFLAGS: "-j2" }],
        ...(navigator.hardwareConcurrency > 1 ? [[["-j", "max"], {}]] : []),
      ] as [string[], Record<string, string>][])("in parallel with %j %j", async (args, env) => {
      using p = project({ ...two, "a.c": "#run echo > ../fifo\n", "b.c": "#run cat ../fifo > ../got\n" });
      await mkfifo(join(p.cwd, "fifo"));
      const { stderr, exitCode } = await p.gyp(["rebuild", ...args], env);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(p.read("got")).toBe("\n");
    });

    test.skipIf(isWindows)("in parallel after a step that the others wait for", async () => {
      using p = project({
        "binding.gyp": target(`'sources+': ['b.c'],
          'actions': [{ 'action_name': 'x', 'inputs': [], 'outputs': ['o'], 'action': ['mkfifo', 'fifo'] }]`),
        "a.c": "#run echo > ../fifo\n",
        "b.c": "#run cat ../fifo\n",
      });
      expect((await p.gyp(["rebuild", "-j", "2"])).exitCode).toBe(0);
    });

    test.skipIf(!taskset)("with more jobs than cores", async () => {
      using p = project({ "binding.gyp": target("'sources+': ['b.c']") });
      const waits = `#run cd ${p.root}; touch running/$$; while set -- running/*; [ $# -lt 2 ]; do sleep 0.01; done; echo $# >> counts\n`;
      write(p.cwd, { "a.c": waits, "b.c": waits });
      expect(await mostRunningOnOneCore(p, ["x", "node-gyp", "rebuild", "-j", "2"], {})).toBe(2);
    });

    test.skipIf(!taskset)("with as many jobs as there are cores for -j max", async () => {
      using p = project({ "binding.gyp": target("'sources+': ['b.c']") });
      write(p.cwd, { "a.c": countRunning(p.root, 1), "b.c": countRunning(p.root, 1) });
      const args = ["x", "node-gyp", "rebuild", "-j", "max"];
      expect(await mostRunningOnOneCore(p, args, { UV_THREADPOOL_SIZE: "8" })).toBe(1);
    });

    test("does not use the plan of an earlier configure", async () => {
      using p = project(simple);
      expect((await p.gyp(["configure"])).exitCode).toBe(0);
      expect((await p.gyp(["configure", "--target=x"], { npm_config_nodedir: undefined })).exitCode).toBe(1);
      expect(p.built()).not.toContain("bun-gyp.json");
    });

    test("stops at a failure, and runs the command again the next time", async () => {
      using p = project({ ...two, "a.c": "#error broken\n" });
      const failed = isWindows
        ? {
            stdout: "  cl Release\\obj\\a\\a.obj\n..\\a.c: error: broken",
            stderr: "error: cl Release\\obj\\a\\a.obj failed with exit code 2",
            exitCode: 1,
          }
        : {
            stdout: "  CC(target) Release/obj.target/a/a.o",
            stderr: "../a.c: error: broken\nerror: CC(target) Release/obj.target/a/a.o failed with exit code 1",
            exitCode: 1,
          };
      expect(await p.gyp(["rebuild"])).toEqual(failed);
      write(p.cwd, { [object]: "half" });
      expect(await p.gyp(["build"])).toEqual(failed);
    });

    test("a command that fails after it once passed leaves nothing that looks built", async () => {
      using p = project(simple);
      expect(await p.gyp(["rebuild"])).toEqual(ran(steps("a")));
      write(p.cwd, { "a.c": `#run echo half > ../${object} && exit 1\n` });
      rmSync(join(p.cwd, object));
      expect((await p.gyp(["build"])).exitCode).toBe(1);
      expect((await p.gyp(["build"])).exitCode).toBe(1);
    });

    test.skipIf(isWindows)("a source that an action writes without saying so", async () => {
      using p = project({
        "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'sources': ['a.c'], 'actions': [{ 'action_name': 'x',
          'inputs': [], 'outputs': ['o'], 'action': ['touch', 'a.c'] }] }] }`,
      });
      expect(await p.gyp(["rebuild"])).toEqual(ran("  ACTION binding_gyp_a_target_x o\n" + steps("a")));
    });

    test("archives again without a source that was removed", async () => {
      const library = (sources: string) =>
        `{ 'targets': [{ 'target_name': 'l', 'type': 'static_library', 'sources': [${sources}] }] }`;
      using p = project({ ...emptyFiles("a.c", "b.c"), "binding.gyp": library("'a.c', 'b.c'") });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      write(p.cwd, { "binding.gyp": library("'a.c'") });
      p.touch("binding.gyp");
      expect((await p.gyp(["build"])).stdout).toMatch(/^  (AR\(target\)|LIBTOOL-STATIC|lib) \S+l\.(a|lib)/);
      if (isWindows) expect(p.read("build/Release/l.lib")).toEndWith("hook.obj Release\\obj\\l\\\\a.obj");
      else expect(p.read("build/Release/l.a")).toBe("Release/obj.target/l/a.o\n");
    });

    test.skipIf(isWindows)("actions, copies and stamps wait for the dependencies", async () => {
      const writes = (name: string) => `{ 'target_name': '${name}', 'type': 'none',
        'actions': [{ 'action_name': 'w', 'inputs': [], 'outputs': ['${name}.out'], 'action': ['touch', '${name}.txt'] }] }`;
      using p = project({
        "binding.gyp": `{ 'targets': [${writes("x")}, ${writes("y")}, ${writes("z")},
          { 'target_name': 'a', 'type': 'static_library', 'dependencies': ['x'],
            'actions': [{ 'action_name': 'r', 'inputs': [], 'outputs': ['a.out'], 'action': ['cat', 'x.txt'] }] },
          { 'target_name': 'b', 'type': 'static_library', 'dependencies': ['y'],
            'copies': [{ 'destination': '<(PRODUCT_DIR)', 'files': ['y.txt'] }] },
          { 'target_name': 'c', 'type': 'none', 'dependencies': ['z'] }] }`,
      });
      expect((await p.gyp(["configure", "build", "a", "b"])).exitCode).toBe(0);
      expect((await p.gyp(["build", "c"])).stdout.match(/\S+$/gm)).toEqual([
        "z.out",
        "Release/obj.target/z.stamp",
        "Release/obj.target/c.stamp",
      ]);
    });

    test.skipIf(isWindows)("takes variables for make", async () => {
      using p = project({
        ...simple,
        "binding.gyp": target(cflags("['-DSHELL=$(SHELL)', '-DV=$(V)']")),
        "a.c": "#run echo $V $CFLAGS\n",
      });
      expect(await p.gyp(["configure"])).toEqual(ran(""));
      const { stdout } = await p.gyp(["build", "V=1", "CFLAGS=-DA=b", "a"], { SHELL: "/bin/fish", CFLAGS: "-DNOT" });
      expect(withoutBoilerplate(stdout)).toMatch(/ -DSHELL=(\/system)?\/bin\/sh -DV=1( -O3)? -DA=b -c\n1 -DA=b\n/);
    });

    test.skipIf(isWindows)("an action that changes a product in place", async () => {
      using p = project({
        ...simple,
        "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'sources': ['a.c'] },
          { 'target_name': 'strip', 'type': 'none', 'dependencies': ['a'], 'actions': [{ 'action_name': 's',
            'inputs': ['<(PRODUCT_DIR)/a.node'], 'outputs': ['<(module_root_dir)/build/Release/a.node'],
            'action': ['touch', '-c', '<@(_outputs)'] }] }] }`,
      });
      expect(await p.gyp(["rebuild"])).toEqual(
        ran(
          steps("a") +
            "\n  ACTION binding_gyp_strip_target_s <dir>/project/build/Release/a.node" +
            "\n  TOUCH Release/obj.target/strip.stamp",
        ),
      );
    });

    test.skipIf(isWindows)("in a directory that is a symlink", async () => {
      using p = project({ ...simple, "binding.gyp": target(cflags("['-DIN=$(abs_builddir)']")) });
      mkdirSync(join(p.root, "far/out"), { recursive: true });
      symlinkSync("../far/out", join(p.cwd, "build"));
      const { stdout, exitCode } = await p.gyp(["configure", "build", "-v"]);
      expect(stdout).toStartWith("  cc -o Release/obj.target/a/a.o ../../project/a.c ");
      expect(stdout).toContain(" -DIN=<dir>/far/out/Release ");
      expect(exitCode).toBe(0);
    });

    test("commands after it run where the others do", async () => {
      using p = project(simple);
      expect(await p.gyp(["configure", "build", "clean"])).toEqual(ran(steps("a")));
      expect(existsSync(join(p.cwd, "build"))).toBe(false);
    });

    test("fails when a file that configure read is gone", async () => {
      using p = project({ ...simple, "common.gypi": "{}" });
      expect(await p.gyp(["configure"])).toEqual(ran(""));
      rmSync(join(p.cwd, "common.gypi"));
      expect(await p.gyp(["build"])).toEqual({
        stdout: "",
        stderr: "error: <dir>/project/common.gypi not found (cwd: <dir>/project)",
        exitCode: 1,
      });
    });

    test("does not start over with the node-gyp package", async () => {
      using p = project({ ...simple, "build/Release": "not a directory" });
      expect(await p.gyp(["configure", "build"])).toEqual({
        stdout: "",
        stderr: expect.stringMatching(/^error: E(NOTDIR|EXIST|NOENT)/),
        exitCode: 1,
      });
    });

    test.each([
      [["--debug", "false"], {}, "Release"],
      [["--debug=true"], {}, "Debug"],
      [["--no-debug", "false"], {}, "Debug"],
      [["--no-no-debug"], {}, "Debug"],
      [["-j", "--debug"], {}, "Debug"],
      [["--debug", "--release"], {}, "Release"],
      [["--release"], { npm_config_debug: "true" }, "Debug"],
      [["--silent"], { npm_config_loglevel: "verbose" }, "Release"],
    ])("with %j %j is %s", async (args, env, buildType) => {
      using p = project(simple);
      expect(await p.gyp(["rebuild", ...args], env)).toEqual(ran(steps("a", buildType)));
    });

    test("clean does not depend on the toolchain", async () => {
      using p = project(simple);
      expect(await p.gyp(["configure"])).toEqual(ran(""));
      expect(await p.gyp(["clean"], { MAKE: "gmake" })).toEqual(ran(""));
      expect(existsSync(join(p.cwd, "build"))).toBe(false);
    });

    test.skipIf(isWindows)("an action whose input is its output", async () => {
      using p = project({
        "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'type': 'none', 'actions': [{ 'action_name': 'x',
          'inputs': ['<(PRODUCT_DIR)/x'], 'outputs': ['<(PRODUCT_DIR)/x'], 'action': ['touch', '<(PRODUCT_DIR)/x'] }] }] }`,
      });
      expect(await p.gyp(["rebuild"])).toEqual(
        ran("  ACTION binding_gyp_a_target_x Release/x\n  TOUCH Release/obj.target/a.stamp"),
      );
    });
  });

  test.each([
    ["'defines': ['<!(exit 3)']", "Call to 'exit 3' returned exit status 3 while in binding.gyp"],
    ["'defines': ['<(nope)']", "Undefined variable nope in binding.gyp"],
    [
      "'copies': [{ 'files': [] }], 'x': ['<@(_copies)']",
      "Variable _copies must expand to a string or list of strings in binding.gyp",
    ],
    ["'defines': ['<(constructor)']", "Undefined variable constructor in binding.gyp"],
    [
      "'conditions': [['nope==1', {}]]",
      "name 'nope' is not defined while evaluating condition 'nope==1' in binding.gyp",
    ],
    ["'conditions': [['1==1', 'x']]", "The condition 1==1 in binding.gyp must be followed by a dictionary"],
    ["'dependencies': ['nope']", "Dependency 'binding.gyp:nope' not found"],
    ["'dependencies': ['a']", "Cycle in dependency graph: binding.gyp:a -> binding.gyp:a"],
    ["'includes': ['nope.gypi']", "nope.gypi not found (cwd: <dir>/project)"],
    ["'type': 'nope'", "Target a has an invalid target type 'nope'"],
    ["'defines': 'x'", "Attempt to merge values of incompatible types for key defines in binding.gyp"],
    ...exceptOnWindows([
      "'sources+': ['nope.c']",
      "No rule to make target '../nope.c', needed by 'Release/obj.target/a/nope.o'",
    ]),
    ...exceptOnWindows(["'defines': ['<!@(echo \\\\\")']", 'No closing quotation in "']),
  ])("fails on %s", async (extra, message) => {
    using p = project({ ...simple, "binding.gyp": target(extra) });
    expect(await p.gyp(["rebuild"])).toEqual({ stdout: "", stderr: "error: " + message, exitCode: 1 });
  });

  test.each([
    [["build"], {}, "You must run `node-gyp configure` first!"],
    [["configure", "build", "nope"], {}, "No rule to make target 'nope'"],
    [["configure", "--target=../../x"], { npm_config_nodedir: undefined }, "Invalid version number: ../../x"],
    [["configure", "--target=20.1.2-/../x"], { npm_config_nodedir: undefined }, "Invalid version number: 20.1.2-/../x"],
    [["configure", "--target=20.1.2+a/b"], { npm_config_nodedir: undefined }, "Invalid version number: 20.1.2+a/b"],
    ...exceptOnWindows([["configure"], { CC: "nope" }, "The compiler nope was not found"]),
    [
      ["configure", "--target=27.0.0-pre"],
      { npm_config_nodedir: undefined },
      '"pre" versions of node cannot be installed, use the --nodedir flag instead',
    ],
  ])("fails on %j %j", async (args, env, message) => {
    using p = project(simple);
    expect(await p.gyp(args, env)).toEqual({ stdout: "", stderr: "error: " + message, exitCode: 1 });
  });

  describe("the node-gyp package runs", () => {
    test.each([
      ["'rules': [{ 'rule_name': 'r', 'extension': 'y' }]", "the rules of target a is not supported"],
      ["'toolset': 'host'", "the toolset of target a is not supported"],
      ...exceptOnWindows([
        cflags("['$(shell echo x)']"),
        expect.stringMatching(/^\$\(shell echo x\) in .* is not supported$/),
      ]),
      ...exceptOnWindows([
        `'configurations': { 'Release': { ${cflags("['$@']")} } }`,
        expect.stringMatching(/^\$@ in /),
      ]),
      ...exceptOnWindows([cflags("['-DA=#']"), expect.stringMatching(/^the # in .* is not supported$/)]),
      ["'defines': ['<|(list a b)']", "<|(list a b) in binding.gyp is not supported"],
      ["'defines': ['<!pymod_do_main(m)']", "<!pymod_do_main(m) in binding.gyp is not supported"],
      ["'include_dirs': ['<(node_gyp_dir)']", "the variable node_gyp_dir is not supported"],
      ["'conditions': [['node_gyp_dir', {}]]", "the variable node_gyp_dir is not supported"],
      ...exceptOnWindows([cflags("['$(CC.host)']"), expect.stringContaining("$(CC.host) in")]),
      ...exceptOnWindows([cflags("['$(LIBS)']"), expect.stringContaining("$(LIBS) in")]),
      ...exceptOnWindows([
        `'actions': [{ 'action_name': 'x', 'inputs': [], 'outputs': [''], 'action': ['x'] },
                     { 'action_name': 'y', 'inputs': [], 'outputs': [''], 'action': ['y'] }]`,
        "more than one rule for . is not supported",
      ]),
      ["'defines': ['a' if 1 else 'b']", 'the syntax at "if" in binding.gyp is not supported'],
      ["'x': 1.5", 'the syntax at "1.5 }] }" is not supported'],
      ["'x': True", "the value True of x in binding.gyp is not supported"],
      ["'conditions': [['OS < 1', {}]]", `ordering "${osName}" and 1 is not supported`],
      ["'conditions': [['1 < 2 < 3', {}]]", expect.stringContaining('the syntax at "<"')],
      ["'conditions': [['OS.title()', {}]]", expect.stringContaining(".title()")],
      ["'conditions': [['v(\"1a\")', {}]]", expect.stringContaining('the version "1a"')],
      ["'sources/': [['exclude', 'a\\\\Z']]", "the regular expression a\\Z is not supported"],
      ["'includes': ['binding.gyp']", "the cycle of includes at binding.gyp is not supported"],
      ["'variables': { 'a': 'x<(a)' }", "nesting or recursion this deep is not supported"],
      ["'product_name': 'x\\0y'", "a null byte in a string is not supported"],
      ...exceptOnWindows([
        "'product_name': '<!(printf \"x\\\\0y\")'",
        "a null byte in the output of /bin/sh is not supported",
      ]),
      ["'x': ['<@(_x)']", "nesting or recursion this deep is not supported"],
      ["'copies': [{ 'destination': 'x', 'files': 'y' }]", '"y" in place of a list is not supported'],
      ...exceptOnWindows(["'copies': [{ 'destination': '$$X', 'files': ['y'] }]", "copying ../$X/y is not supported"]),
      ["'copies': [{ 'destination': 'x', 'files': ['*.so'] }]", expect.stringMatching(/^the wildcard in \S+\*\.so /)],
      ...exceptOnWindows(["'sources': ['[ab].c']", expect.stringContaining("the wildcard in")]),
      [
        "'actions': [{ 'action_name': 'x', 'inputs': ['?'], 'outputs': ['x'], 'action': ['true'] }]",
        expect.stringMatching(/^the wildcard in \S+\? is not supported$/),
      ],
      ...exceptOnWindows(["'includes': ['/dev/zero']", expect.stringMatching(/^EFBIG: \/dev\/zero/)]),
      ...exceptOnWindows(["'x': '<!(while :; do cat /dev/zero; done)'", expect.stringMatching(/^EFBIG/)]),
      ["'x': 'a\nb'", expect.stringContaining("the syntax at")],
      ["'x': '\\ud800'", "the escape \\ud800 is not supported"],
      ["'x': 99999999999999999999", expect.stringContaining('the syntax at "99999999999999999999"')],
      ["'conditions': [['nope if 0 else 1', {}]]", expect.stringContaining('the syntax at "if"')],
    ])("for %s", async (extra, reason) => {
      using p = project({ ...simple, "binding.gyp": target(extra) });
      const { stdout, stderr, exitCode } = await p.gyp(["configure", "--opt"]);
      expect({ stdout, stderr: stderr.replace("note: using the node-gyp package: ", ""), exitCode }).toEqual({
        stdout: "the package: configure --opt",
        stderr: reason,
        exitCode: 0,
      });
      expect(p.built()).toEqual(["config.gypi"]);
    });

    test.each([
      ...exceptOnWindows([["--make=gmake"], {}, "--make"]),
      [["--target=0.12.18"], {}, "the target 0.12.18"],
      [["--target=20"], {}, "the target 20"],
      [["--OS=mac"], {}, "setting the variable OS"],
      [[], { GYP_DEFINES: "OS=mac" }, "setting the variable OS"],
      [["--", "-f", "ninja"], {}, "the argument -f"],
      [["--", "-Gflag"], {}, "the argument -Gflag"],
      [["-"], {}, "the argument -"],
      [
        [],
        {
          npm_config_nodedir: undefined,
          HOME: undefined,
          XDG_CACHE_HOME: undefined,
          USERPROFILE: "",
          LOCALAPPDATA: undefined,
        },
        isWindows ? "running without $USERPROFILE" : "running without $HOME",
      ],
      ...exceptOnWindows([[], { MAKE: "gmake" }, "$MAKE"]),
      ...exceptOnWindows([[], { MAKEFLAGS: " -- CC=x" }, "the variables in $MAKEFLAGS"]),
      [[], { GYP_GENERATOR_FLAGS: "a=b" }, "$GYP_GENERATOR_FLAGS"],
      [[], { CC_host: "cc" }, "cross-compiling"],
      ...exceptOnWindows([[], { CXX: "g++", PREDEFINES: "#define __wasm__ 1" }, "WebAssembly"]),
      ...exceptOnWindows([[], { CFLAGS: "$(CFLAGS)" }, "$(CFLAGS) in $(CFLAGS)"]),
    ])("for rebuild %j %j", async (args, env, reason) => {
      using p = project(simple);
      expect(await p.gyp(["rebuild", ...args], env)).toEqual({
        stdout: ["the package: rebuild", ...args].join(" "),
        stderr: `note: using the node-gyp package: ${reason} is not supported`,
        exitCode: 0,
      });
    });

    test("for an option of make", async () => {
      using p = project(simple);
      expect(await p.gyp(["configure", "build", "--", "-k"])).toEqual({
        stdout: "the package: configure build -- -k",
        stderr: "note: using the node-gyp package: the argument -k is not supported",
        exitCode: 0,
      });
    });

    test("for make_global_settings", async () => {
      using p = project({ ...simple, "common.gypi": `{ 'make_global_settings': [['CC', '/x']] }` });
      expect((await p.gyp(["rebuild"])).stdout).toBe("the package: rebuild");
    });

    test.each([[["--version"]], [["list"]], [["clean", "install"]], [["-C", "nope", "clean"]]])(
      "for %j",
      async args => {
        using p = project({ ...simple, "build/kept": "" });
        expect(await p.gyp(args)).toEqual({ stdout: ["the package:", ...args].join(" "), stderr: "", exitCode: 0 });
        expect(p.built()).toEqual(["kept"]);
      },
    );

    test("in a directory that it configured last", async () => {
      const generated = { [isWindows ? "build/binding.sln" : "build/Makefile"]: "" };
      using p = project({ ...simple, ...generated });
      expect((await p.gyp(["configure"])).exitCode).toBe(0);
      expect(p.built()).toEqual(["bun-gyp.json", "config.gypi", ...(isWindows ? ["win_delay_load_hook.cc"] : [])]);
      write(p.cwd, generated);
      expect(await p.gyp(["build"])).toEqual({ stdout: "the package: build", stderr: "", exitCode: 0 });
    });

    test("but not in a directory that has no Makefile for it", async () => {
      using p = project(simple);
      expect((await p.gyp(["configure"])).exitCode).toBe(0);
      expect(await p.gyp(["build", "obj=x"])).toEqual({
        stdout: "",
        stderr:
          "error: the argument obj is not supported\nnote: run `node-gyp configure` in the same command as `build`",
        exitCode: 1,
      });
    });

    test.each([undefined, "0"])("when the flag is %p", async flag => {
      using p = project(simple);
      expect(await p.gyp(["rebuild"], { BUN_FEATURE_FLAG_EXPERIMENTAL_NODE_GYP: flag })).toEqual({
        stdout: "the package: rebuild",
        stderr: "",
        exitCode: 0,
      });
    });

    test.each([[["node-gyp@1.0.0"]], [["--package", "node-gyp", "node-gyp"]]])("for bun x %j", async args => {
      using p = project({ ...simple, "build/kept": "" });
      await p.bun(["x", "--no-install", ...args, "clean"]);
      expect(p.built()).toEqual(["kept"]);
    });
  });

  test.skipIf(isWindows).each([
    [["--python=./good"], { PYTHON: "./other" }, "<dir>/project/good"],
    [["--python=nope"], { PYTHON: "./other" }, "<dir>/project/other"],
    [["--python=./old"], { PYTHON: "./other" }, "<dir>/project/other"],
    [["--python=./good"], { NODE_GYP_FORCE_PYTHON: "./other" }, "<dir>/project/other"],
    [["--python=./old"], {}, "python"],
  ])("tells commands which Python to use with %j %j", async (args, env, python) => {
    using p = project({
      "binding.gyp": target("'defines': ['A=<!(echo $PYTHON)', 'B=<(python)']"),
      "a.c": "#run python3 2>/dev/null || echo python\n",
    });
    const says = (name: string) => `#!/bin/sh\necho ${join(p.cwd, name)}\n`;
    write(p.cwd, { good: says("good"), other: says("other"), old: "#!/bin/sh\n" }, 0o755);
    const { stdout } = await p.gyp(["rebuild", "-v", ...args], env);
    expect(stdout).toContain(`'-DA=${python}' '-DB=${python}'`);
    expect(stdout.split("\n")[1]).toBe(python);
    expect(existsSync(join(p.cwd, "build/node_gyp_bins"))).toBe(false);
  });

  test("does not replace the Python that it is forced to use", async () => {
    using p = project(simple);
    expect(await p.gyp(["rebuild"], { NODE_GYP_FORCE_PYTHON: "nope" })).toEqual({
      stdout: "the package: rebuild",
      stderr: "note: using the node-gyp package: the broken $NODE_GYP_FORCE_PYTHON is not supported",
      exitCode: 0,
    });
  });

  test.skipIf(isWindows).each(["python", "python3"])("does not use the %s of a package", async name => {
    using p = project({ ...simple, "binding.gyp": target("'defines': ['A=<(python)']") });
    write(p.cwd, { [`node_modules/.bin/${name}`]: "#!/bin/sh\necho untrusted\n" }, 0o755);
    const PATH = [join(p.root, "bin"), join(p.cwd, "node_modules/.bin")].join(delimiter);
    expect((await p.gyp(["rebuild", "-v"], { PATH, PYTHON: name })).stdout).toContain("'-DA=python'");
  });

  test.skipIf(isWindows)("does not run the python3 on PATH before a file refers to it", async () => {
    using p = project({ ...simple, "a.c": '#run echo "$PATH"\n' });
    write(p.root, { "bin/python3": `#!/bin/sh\necho >> ${join(p.root, "ran")}\necho $WORKS\n` }, 0o755);
    expect((await p.gyp(["rebuild"])).stdout).not.toContain("node_gyp_bins");
    expect(existsSync(join(p.root, "ran"))).toBe(false);
    write(p.cwd, { "binding.gyp": target("'defines': ['A=<(python)', 'B=<(python)']") });
    expect((await p.gyp(["rebuild", "-v"], { WORKS: "yes" })).stdout).toContain("'-DA=<dir>/bin/python3'");
    expect(readFileSync(join(p.root, "ran"), "utf8")).toBe("\n");
    expect((await p.gyp(["rebuild"])).stderr).toBe(
      "note: using the node-gyp package: the broken <dir>/bin/python3 is not supported",
    );
  });

  test.skipIf(isWindows)("builds without the link to Python if it cannot be made", async () => {
    using p = project(simple);
    write(p.root, { "bin/python": `#!/bin/sh\necho /${Buffer.alloc(5000, "x")}\n` }, 0o755);
    const { stderr, exitCode } = await p.gyp(["rebuild"]);
    expect(stderr).toStartWith("warn: python3 is not on PATH: ENAMETOOLONG");
    expect(exitCode).toBe(0);
  });

  test("keeps credentials out of build/", async () => {
    using p = project(simple);
    const names = ["auth", "API-KEY", "otp", "password", "client_secret", "token"];
    const addresses = ["--mirror=http://host/hunter2", "--mirror=x", "--host=someone:hunter2@host"];
    const args = [...names.map(name => `--${name}=hunter2`), ...addresses, "--other=kept"];
    const result = await p.gyp(["configure", ...args], { npm_config_anything: "hunter2", NPM_CONFIG_PASS: "hunter2" });
    expect(result).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(p.read("build/config.gypi") + p.read("build/bun-gyp.json")).not.toContain("hunter2");
    expect(p.config().variables.other).toBe("kept");
  });

  test.each(["", "'variables': { 'a_b%': 'default' },", "'variables': { 'a_b': 'default' },"])(
    "still gives them to a file with %j",
    async variables => {
      const gyp = (uses: string) =>
        `{ ${variables} 'targets': [{ 'target_name': 'a', 'sources': ['a.c'], 'defines': ['${uses}'] }] }`;
      using p = project({ ...simple, "binding.gyp": gyp("X=<(a_b)") });
      const env = { npm_config_a_b: "given" };
      expect((await p.gyp(["rebuild", "-v"], env)).stdout).toContain(define("X=given"));
      const edit = (uses: string) => (write(p.cwd, { "binding.gyp": gyp(uses) }), p.touch("binding.gyp"));
      edit("Y=<(a_b)");
      expect((await p.gyp(["build", "-v"], env)).stdout).toContain(define("Y=given"));
      expect((await p.gyp(["build"])).stderr).toStartWith("error: the variable a_b is not supported\n");
      edit("Z");
      expect((await p.gyp(["build", "-v"])).stdout).toContain(define("Z"));
    },
  );

  test.each([[["x", "node-gyp", "rebuild"]], [["install"]]])(
    "does not pass on what controls the process of bun %j",
    async args => {
      using p = project({ ...simple, "a.c": `#run ${isWindows ? "set" : "export -p"} > ../seen\n` });
      const seen = () =>
        p.read("seen").match(/BUN_OPTIONS|BUN_INSPECT_NOTIFY|NODE_CHANNEL_FD|BUN_INTERNAL_NODE_GYP_CHILD|BUN_EXE/g);
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      if (isWindows) symlinkSync(bunExe(), join(p.root, "bin/bun.exe"));
      const env = { BUN_INSPECT_NOTIFY: "unix:///nope", NODE_CHANNEL_FD: "9" };
      expect((await p.bun(args, env)).exitCode).toBe(0);
      expect(seen()).toEqual(["BUN_EXE"]);
      expect((await p.bun(args, { BUN_OPTIONS: "--smol", BUN_FEATURE_FLAG_NO_ORPHANS: "1" })).exitCode).toBe(0);
      expect(seen()).toEqual(["BUN_EXE"]);
    },
  );

  test.skipIf(isWindows).each([
    ["its parent dies", "", ":", "SIGKILL"],
    ["it is terminated", "exec", "", "SIGTERM"],
  ] as const)("takes all its descendants with it with --no-orphans when %s", async (_, exec, after, signal) => {
    using p = project(simple);
    await mkfifo(join(p.root, "never"));
    write(p.root, { "bin/cc": `#!/bin/sh\nsh -c 'echo started; read line < ${p.root}/never'\n:\n` }, 0o755);
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", `${exec} '${bunExe()}' x node-gyp rebuild\n${after}`],
      cwd: p.cwd,
      env: { ...p.env, BUN_FEATURE_FLAG_NO_ORPHANS: "1" },
      stderr: "ignore",
    });
    expect(await killOnceStarted(proc, signal)).toContain("started");
  });

  test.skipIf(isWindows).each([
    [["rebuild"], "", 0],
    [["rebuild"], "; exit 78", 1],
    [["list"], "", 0],
  ])("ends like without --no-orphans, but without a daemon, for %j%s", async (args, after, exitCode) => {
    using p = project(simple);
    await mkfifo(join(p.root, "never"));
    write(p.cwd, { "a.c": `#run cat ${p.root}/never & :${after}\n` });
    // This waits for everything that has the pipes.
    const result = await p.gyp(args, { BUN_FEATURE_FLAG_NO_ORPHANS: "1" });
    expect(result.stdout.startsWith("the package: ")).toBe(args[0] === "list");
    expect(result.exitCode).toBe(exitCode);
  });

  test.skipIf(isWindows)("says that the compiler did not list its macros", async () => {
    using p = project(simple);
    write(p.root, { "bin/picky": "#!/bin/sh\necho noise >&2; exit 2\n" }, 0o755);
    expect(await p.gyp(["configure"], { CXX: "picky" })).toEqual({
      stdout: "",
      stderr: "warn: could not get the predefined macros of picky, which failed with exit code 2",
      exitCode: 0,
    });
  });

  test("leaves a null byte in the environment to the node-gyp package", async () => {
    using p = project({ ...simple, ".env": "npm_config_nodedir=a\0b" });
    const args = ["x", "--env-file=.env", "node-gyp", "configure"];
    expect((await p.bun(args, { npm_config_nodedir: undefined })).stdout).toBe("the package: configure");
  });

  test("does not need $HOME with --nodedir", async () => {
    using p = project(simple);
    expect(await p.gyp(["configure"], { HOME: undefined })).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  test.each([
    ["lists", Buffer.alloc(100_000, "[") + "" + Buffer.alloc(100_000, "]"), true],
    ["parentheses", Buffer.alloc(100_000, "(") + "1" + Buffer.alloc(100_000, ")"), true],
    ["references", `'${Buffer.alloc(15_000, "<(a")}${Buffer.alloc(5_000, ")")}'`, true],
    ["strings", `'<(_a)', ${doubling(i => `'${i}': '<(_${i}a)<(_${i}a)'`, `'${long}'`)}`, true],
    ["lists of lists", `['<@(_a)'], ${doubling(i => `'${i}': ['<@(_${i}a)', '<@(_${i}a)']`, `['${long}']`)}`, true],
    [
      "inheritance",
      `1, 'configurations': { ${["l", "r"].map(side =>
        doubling(i => `'${side}${i}': { 'inherit_from': ['l${i}a', 'r${i}a'] }`, "{}").replace(
          /'(a+)': {}$/,
          `'${side}$1': { 'y': ['${long}'] }`,
        ),
      )} }`,
      true,
    ],
    [
      "shared lists",
      `['<@(_a/)'], ${doubling(i => `'${i}/': [['<@(_${i}a/)', '<@(_${i}a/)']]`, "0").replace(/': 0$/, `/': [['${long}']]`)}`,
      true,
    ],
    ["signs", Buffer.alloc(100_000, "-") + "1", false],
    ["operators", Buffer.alloc(500_000, "0 or ") + "1", false],
  ])("does not exhaust the stack or the memory of bun install with %s", async (_, value, handsOver) => {
    using p = project({});
    await addDependencies(p, { native: { ...simple, "binding.gyp": target(`'x': ${value}`) } });
    addNodeGyp(p.cwd, "touch handed-over", "echo> handed-over");
    const { exitCode } = await p.install([]);
    expect({ handedOver: existsSync(join(p.cwd, "node_modules/native/handed-over")), exitCode }).toEqual({
      handedOver: handsOver,
      exitCode: 0,
    });
  });

  test.each([`'${long}'`, `{ '${long}': 1 }`])("does not exhaust the memory with includes (%#)", async item => {
    const includes = Array.from({ length: 40 }, (_, i) => [
      `${i}.gypi`,
      `{ 'includes': ['${i + 1}.gypi', '${i + 1}.gypi'] }`,
    ]);
    using p = project({
      ...Object.fromEntries(includes),
      "40.gypi": `{ 'x': [${item}] }`,
      "binding.gyp": target("'includes': ['0.gypi']"),
    });
    expect((await p.gyp(["configure"])).stderr).toBe(tooLarge);
  });

  test.each([
    [
      "flags",
      () => ({
        sources: numbered(5000, ".cc"),
        cflags_cc: [long],
        xcode_settings: { OTHER_CPLUSPLUSFLAGS: [long] },
        msvs_settings: { VCCLCompilerTool: { AdditionalOptions: [long] } },
      }),
    ],
    ...exceptOnWindows([
      "prerequisites",
      () => ({
        sources: numbered(3000, ".c"),
        copies: [{ destination: long.slice(0, 200), files: numbered(500, "") }],
      }),
    ] as const),
    ["keys", () => ({ [long]: 1, configurations: Object.fromEntries(numbered(5000, "").map(name => [name, {}])) })],
    [
      "sums",
      () => ({
        x: long,
        conditions: [
          [
            numbered(200, "")
              .map(() => "_x")
              .join(" + "),
            {},
          ],
        ],
      }),
    ],
  ])("does not exhaust the memory with %s", async (_, settings) => {
    using p = project({ "binding.gyp": JSON.stringify({ targets: [{ target_name: "a", ...settings() }] }) });
    expect((await p.gyp(["configure"])).stderr).toBe(tooLarge);
  });

  test.skipIf(isWindows)("does not exhaust the memory with the variables of make", async () => {
    using p = project(simple);
    const env = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`V${i}`, `$(V${i + 1})$(V${i + 1})`]));
    expect((await p.gyp(["configure"], { ...env, V40: long, CFLAGS: "$(V0)" })).stderr).toBe(tooLarge);
  });

  describe.skipIf(isWindows)("runs a program as sh would", () => {
    const shows = { "bin/show-it": `#!/bin/sh\nfor arg; do printf '[%s]' "$arg"; done\n` };
    test.each([
      [String.raw`show-it a  'b c' "d e" f\ g '' ""`, "[a][b c][d e][f g][][]"],
      [String.raw`show-it "a\"b\\c\$d\e" 'f\g' h"i"'j' \$k`, String.raw`[a"b\c$d\e][f\g][hij][$k]`],
      ["show-it a=b -Dc=d e:f@g%h^i,j+k", "[a=b][-Dc=d][e:f@g%h^i,j+k]"],
      ["show-it $WORDS", "[x][y]"],
      ['show-it "$WORDS"', "[x y]"],
      ["show-it `show-it a`", "[[a]]"],
      ["show-it *.c", "[a.c]"],
      ["show-it ?.c", "[a.c]"],
      ["show-it [a].c", "[a.c]"],
      ["show-it ~", "[<dir>/home]"],
      ["show-it a # b", "[a]"],
      ["show-it a; show-it b", "[a][b]"],
      ["show-it a && show-it b", "[a][b]"],
      ["show-it a | cat", "[a]"],
      ["show-it a > /dev/null", ""],
      ["WORDS=z sh -c 'show-it $WORDS'", "[z]"],
      ["cd ..", ""],
      ["pwd", "<dir>/project"],
      ["sh -c 'show-it $PWD'", "[<dir>/project]"],
      ["./no-shebang", "[script]"],
    ])("%s", async (command, expected) => {
      using p = project({
        ...simple,
        "binding.gyp": JSON.stringify({ variables: { out: `<!(${command})` }, targets: [{ target_name: "a" }] }),
      });
      write(
        p.root,
        { ...shows, "project/no-shebang": "show-it script\n", "bin/pwd": "#!/bin/sh\necho program\n" },
        0o755,
      );
      expect(await p.gyp(["configure"], { WORDS: "x y" })).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      write(p.cwd, {
        "binding.gyp": JSON.stringify({
          targets: [{ target_name: "a", sources: ["a.c"], defines: [`OUT=<!(${command})`] }],
        }),
      });
      const { stdout } = await p.gyp(["rebuild", "-v"], { WORDS: "x y" });
      expect(stdout).toContain(` '-DOUT=${expected}' `);
    });

    test.each(["command -v sh", "cd /", "true", ":", "export a", "type sh", "printf x", "a=b-c"])(
      "not in place of what sh makes of %s",
      async command => {
        using p = project({ "binding.gyp": target(`'x': '<!(${command})'`) });
        write(p.root, { ["bin/" + command.split(" ")[0]]: `#!/bin/sh\n: > ${p.root}/ran\n` }, 0o755);
        expect((await p.gyp(["configure"])).exitCode).toBe(0);
        expect(existsSync(join(p.root, "ran"))).toBe(false);
      },
    );

    test.each(["cc", "g++", "x86_64-linux-gnu-gcc", "./cc"])("without sh if it is %s", async name => {
      using p = project({ "binding.gyp": target(`'x': '<!(${name} -dM)'`) });
      write(p.root, { "bin/x86_64-linux-gnu-gcc": fakeCompiler, "project/cc": fakeCompiler }, 0o755);
      expect((await p.gyp(["configure", "-v"], { PARENTS: join(p.root, "parents") })).exitCode).toBe(0);
      expect(new Set(parents(p).split("\n"))).toEqual(new Set([`${bunExe()} x node-gyp configure -v`, ""]));
    });

    test("with the PWD of the directory that it runs in", async () => {
      const gyp = target(`'defines': ['PWD=<!(${Bun.which("printenv")} PWD)']`);
      using p = project({ ...simple, "binding.gyp": gyp, "sub/binding.gyp": gyp, "sub/a.c": "" });
      symlinkSync(p.cwd, join(p.root, "link"));
      expect((await p.gyp(["rebuild", "-v"], { PWD: "/" })).stdout).toContain("'-DPWD=<dir>/project'");
      expect((await p.gyp(["rebuild", "-v"], { PWD: join(p.root, "link") })).stdout).toContain("'-DPWD=<dir>/link'");
      expect((await p.gyp(["rebuild", "-v", "-C", "sub"])).stdout).toContain("'-DPWD=<dir>/project/sub'");
    });

    test.each([
      [{ LINK: "nope" }, /nope: (command )?not found\nerror: SOLINK_MODULE\(target\) \S+ failed with exit code 127$/],
      [{ LINK: "killed-ld" }, /^error: SOLINK_MODULE\(target\) \S+ failed with SIGKILL$/],
    ])("and fails with %j", async (env, message) => {
      using p = project(simple);
      write(p.root, { "bin/killed-ld": "#!/bin/sh\nkill -9 $$\n" }, 0o755);
      const { stderr, exitCode } = await p.gyp(["rebuild"], env);
      expect(stderr).toMatch(message);
      expect(exitCode).toBe(1);
    });
  });

  describe.skipIf(isWindows)("copies", () => {
    const copies = (destination: string, file: string) =>
      `{ 'targets': [{ 'target_name': 'a', 'type': 'none', 'copies': [{ 'destination': '${destination}', 'files': ['${file}'] }] }] }`;

    test("a directory like cp -a", async () => {
      using p = project({
        "binding.gyp": copies("<(PRODUCT_DIR)", "dir"),
        "dir/sub/tool": "contents",
        "build/Release/dir/stale": "",
      });
      symlinkSync("sub/tool", join(p.cwd, "dir/link"));
      chmodSync(join(p.cwd, "dir/sub/tool"), 0o751);
      chmodSync(join(p.cwd, "dir/sub"), 0o750);
      for (const name of ["dir/sub/tool", "dir/sub", "dir"]) utimesSync(join(p.cwd, name), 1.5, 2.5);
      expect((await p.gyp(["configure", "build"])).exitCode).toBe(0);
      const describe = (name: string) => {
        const { mode, mtimeMs } = statSync(join(p.cwd, name));
        return { mode, mtimeMs };
      };
      for (const name of ["dir/sub/tool", "dir/sub", "dir"])
        expect(describe("build/Release/" + name)).toEqual(describe(name));
      expect(readdirSync(join(p.cwd, "build/Release/dir")).sort()).toEqual(["link", "sub"]);
      expect(readlinkSync(join(p.cwd, "build/Release/dir/link"))).toBe("sub/tool");
      expect(p.read("build/Release/dir/link")).toBe("contents");
    });

    test("a file as a hard link, over an older one", async () => {
      using p = project({ "binding.gyp": copies("<(PRODUCT_DIR)", "file"), "file": "", "build/Release/file": "old" });
      expect((await p.gyp(["configure", "build"])).exitCode).toBe(0);
      expect(statSync(join(p.cwd, "build/Release/file")).ino).toBe(statSync(join(p.cwd, "file")).ino);
    });

    test("a file into the directory that has its place", async () => {
      using p = project({ "binding.gyp": copies("out", "file"), "file": "", "out/file/kept": "" });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      expect(readdirSync(join(p.cwd, "out/file")).sort()).toEqual(["file", "kept"]);
    });

    test("a file over the directory that it cannot be linked into", async () => {
      using p = project({ "binding.gyp": copies("out", "file"), "file": "new", "out/file/file/old": "" });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      expect(p.read("out/file")).toBe("new");
    });

    test.each([
      ["<(PRODUCT_DIR)/../../lib", "<(PRODUCT_DIR)/."],
      ["<(PRODUCT_DIR)/../../lib/sub", ".."],
    ])("not over %s when the file is %s", async (destination, file) => {
      using p = project({ "binding.gyp": copies(destination, file), "lib/sub/kept": "" });
      const { stderr, exitCode } = await p.gyp(["rebuild"]);
      expect(stderr).toMatch(/^error: COPY \S+ failed: EINVAL/);
      expect(existsSync(join(p.cwd, "lib/sub/kept"))).toBe(true);
      expect(exitCode).toBe(1);
    });

    test("not the setuid bit", async () => {
      using p = project({ "binding.gyp": copies("<(PRODUCT_DIR)", "dir"), "dir/tool": "" });
      chmodSync(join(p.cwd, "dir/tool"), 0o6755);
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      expect(statSync(join(p.cwd, "build/Release/dir/tool")).mode & 0o7777).toBe(0o755);
    });

    test("nothing into a package that was removed in the meantime", async () => {
      using p = project({});
      write(p.root, { "file": "", "project/binding.gyp": copies("<(module_root_dir)/lib", join(p.root, "file")) });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      // The build waits while it reads what it recorded about the copy.
      const records = join(p.cwd, "build/Release/.deps");
      const record = readdirSync(records)
        .map(name => join(records, name))
        .find(path => readFileSync(path, "utf8").startsWith("ln "))!;
      rmSync(record);
      await mkfifo(record);
      const result = p.gyp(["build"]);
      const writer = await open(record, "w");
      rmSync(p.cwd, { recursive: true });
      await writer.close();
      expect((await result).stderr).toMatch(/^error: ENOENT.*mkdir/);
      expect(existsSync(p.cwd)).toBe(false);
    });

    test("a file over the directory that it is in", async () => {
      using p = project({ "binding.gyp": copies(".", "lib/lib"), "lib/lib": "kept", "lib/other": "kept" });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      expect([p.read("lib/lib"), p.read("lib/other")]).toEqual(["kept", "kept"]);
    });

    test("not a directory over one that it is in", async () => {
      using p = project({ "binding.gyp": copies(".", "lib/sub/lib"), "lib/sub/lib/file": "kept" });
      expect((await p.gyp(["rebuild"])).stderr).toMatch(/^error: COPY \S+ failed: EINVAL/);
      expect(p.read("lib/sub/lib/file")).toBe("kept");
    });

    test("a directory onto itself", async () => {
      using p = project({ "binding.gyp": copies(".", "dir"), "dir/dir": "kept" });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      expect(p.read("dir/dir")).toBe("kept");
    });

    test("a file onto itself", async () => {
      using p = project({ "binding.gyp": copies("<(module_root_dir)", "file"), "file": "kept" });
      expect((await p.gyp(["rebuild"])).exitCode).toBe(0);
      expect(p.read("file")).toBe("kept");
    });

    test("not a directory into itself", async () => {
      using p = project({ "binding.gyp": copies("dir/sub", "dir"), "dir/sub/file": "" });
      const { stderr, exitCode } = await p.gyp(["rebuild"]);
      expect(stderr).toStartWith("error: COPY ../dir/sub/dir failed: EINVAL");
      expect(exitCode).toBe(1);
    });
  });

  describe("knows where the headers of nan and node-addon-api are", () => {
    const nan = {
      "package.json": `{ "main": "include_dirs.js", "private": false }`,
      "include_dirs.js": "console.log(require('path').relative('.', __dirname));\n",
    };
    const index = (declarations: string, exports: string) =>
      `const path = require('path');\n${declarations}\nmodule.exports = {\n` +
      '  include: `"${__dirname}"`, // deprecated, can be removed as part of 4.0.0\n' +
      `${exports}  isNodeApiBuiltin: true,\n  needsFlag: false\n};\n`;
    const api = (js: string) => ({ "package.json": `{ "main": "index.js", "version": "8.5.0" }`, "index.js": js });
    const v4 = api(
      index(
        "\nconst include_dir = path.relative('.', __dirname);\n",
        "  include_dir,\n  gyp: path.join(include_dir, 'node_api.gyp:nothing'),\n",
      ),
    );
    const v8 = api(
      index(
        "const { version } = require('./package.json');\n\nconst includeDir = path.relative('.', __dirname);\n",
        "  include_dir: includeDir,\n  gyp: path.join(includeDir, 'node_api.gyp:nothing'), // deprecated.\n" +
          "  targets: path.join(includeDir, 'node_addon_api.gyp'),\n  version,\n",
      ),
    );

    /** What the command expands to, and whether it ran. */
    async function expand(p: ReturnType<typeof project>, command: string, env = {}) {
      write(p.cwd, {
        "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'type': 'none', 'dependencies': ['sub/sub.gyp:b'] }] }`,
        "sub/sub.gyp": JSON.stringify({
          targets: [{ target_name: "b", sources: ["b.c"], defines: [`OUT=<!(${command})`] }],
        }),
        "sub/b.c": "",
      });
      if (!isWindows) {
        write(p.root, { "bin/node": `#!/bin/sh\necho "$2" >> ${join(p.root, "ran")}\nexec ${bunExe()} "$@"\n` }, 0o755);
      } else if (!existsSync(join(p.root, "bin/node.exe"))) {
        addWindowsTool(join(p.root, "bin/node.exe"));
      }
      rmSync(join(p.root, "ran"), { force: true });
      const { stdout, stderr } = await p.gyp(["rebuild", "-v"], env);
      expect(stderr).toBe("");
      return {
        out: isWindows
          ? / \/D "?OUT=(.*?)"? \/D /
              .exec(stdout)![1]
              .replaceAll('\\"', '"')
              .replaceAll('/"', '"')
              .replaceAll("\\", "/")
          : /'-DOUT=(.*?)'/.exec(stdout)![1],
        ran: readFileSync(join(p.root, "ran"), "utf8").includes("require"),
      };
    }

    test.each([
      [`node -e "require('nan')"`, "nan", nan, "../node_modules/nan"],
      ...exceptOnWindows([`node -e 'require("nan");'`, "nan", nan, "../node_modules/nan"]),
      [
        `node -p "require('node-addon-api').include"`,
        "node-addon-api",
        v4,
        '"<dir>/project/node_modules/node-addon-api"',
      ],
      [`node -p "require('node-addon-api').include_dir"`, "node-addon-api", v4, "../node_modules/node-addon-api"],
      [`node -p "require('node-addon-api').include_dir"`, "node-addon-api", v8, "../node_modules/node-addon-api"],
      [
        `node -p "require('node-addon-api').gyp"`,
        "node-addon-api",
        v4,
        "../node_modules/node-addon-api/node_api.gyp:nothing",
      ],
      [
        `node -p "require('node-addon-api').gyp"`,
        "node-addon-api",
        v8,
        "../node_modules/node-addon-api/node_api.gyp:nothing",
      ],
      [
        `node -p "require('node-addon-api').targets"`,
        "node-addon-api",
        v8,
        "../node_modules/node-addon-api/node_addon_api.gyp",
      ],
    ])("%s", async (command, name, files, out) => {
      using p = project({});
      write(join(p.cwd, "node_modules", name), files);
      expect(await expand(p, command)).toEqual({ out, ran: false });
      expect(await expand(p, command + " --")).toEqual({ out, ran: true });
    });

    test.each([
      [{ NODE_OPTIONS: "--max-old-space-size=64  --use-openssl-ca" }, false],
      [{ NODE_OPTIONS: "--no-warnings --require ./x.js" }, true],
      [{ NODE_PRESERVE_SYMLINKS: "1" }, true],
    ])("with %j, or asks: %p", async (env, ran) => {
      using p = project({});
      write(join(p.cwd, "node_modules/nan"), nan);
      expect(await expand(p, `node -e "require('nan')"`, env)).toEqual({ out: "../node_modules/nan", ran });
    });

    test("not in node_modules/node_modules", async () => {
      using p = project({
        "node_modules/a/binding.gyp": target(`'defines': ["OUT=<!(node -e \\"require('nan')\\")"]`),
      });
      write(p.cwd, { "node_modules/a/a.c": "" });
      write(join(p.cwd, "node_modules/nan"), nan);
      write(join(p.cwd, "node_modules/node_modules/nan"), nan);
      expect((await p.gyp(["rebuild", "-v", "-C", "node_modules/a"])).stdout).toContain(
        define("OUT=" + join("..", "nan")),
      );
    });

    test("in the nearest node_modules, behind a symlink", async () => {
      using p = project({});
      write(join(p.cwd, "node_modules/nan"), nan);
      write(join(p.root, "store/nan"), nan);
      mkdirSync(join(p.cwd, "sub/node_modules"), { recursive: true });
      symlinkSync(join(p.root, "store/nan"), join(p.cwd, "sub/node_modules/nan"), "junction");
      expect(await expand(p, `node -e "require('nan')"`)).toEqual({ out: "../../store/nan", ran: false });
    });

    test.each([
      [`node -e "require('nan')"`, "nan", { ...nan, "include_dirs.js": "console.log('other')" }, "other"],
      [`node -e "require('nan')"`, "nan", { ...nan, "../nan.js": "console.log('other')" }, "other"],
      [
        `node -e "require('nan')"`,
        "nan",
        { ...nan, "package.json": `{ "main": "other.js" }`, "other.js": "console.log('other')" },
        "other",
      ],
      [
        `node -e "require('nan')"`,
        "nan",
        {
          ...nan,
          "package.json": `{ "main": "include_dirs.js", "exports": "./other.js" }`,
          "other.js": "console.log('other')",
        },
        "other",
      ],
      [
        `node -e "require('nan')"`,
        "nan",
        { ...nan, "package.json": `{ "main": "include_dirs.js", "type": "commonjs" }` },
        "../node_modules/nan",
      ],
      [`node -p "require('node-addon-api').targets"`, "node-addon-api", v4, "undefined"],
      [`node -p "require('node-addon-api').version"`, "node-addon-api", v8, "8.5.0"],
      [`node -e "require('node-addon-api').gyp"`, "node-addon-api", v8, ""],
      [
        `node -p "require('node-addon-api').include_dir"`,
        "node-addon-api",
        api(index("", "  include_dir: 'other',\n")),
        "other",
      ],
    ])("unless %s loads something else: %#", async (command, name, files, out) => {
      using p = project({});
      write(join(p.cwd, "node_modules", name), files);
      expect(await expand(p, command)).toEqual({ out, ran: true });
    });
  });

  test.skipIf(isWindows)("a checkout of Node.js as --nodedir, and the rarer inputs", async () => {
    using p = project({
      ...simple,
      "binding.gyp": target(
        "'defines': ['A=<(node_engine)', 'B=<(node_lib_file)', 'C=<(padded)', 'D=<!(echo d; kill $$)']",
      ),
      "extra.gypi": `{ 'target_defaults': { 'defines': ['EXTRA'] } }`,
      "../config/include.gypi": `{ 'target_defaults': { 'defines': ['CONFIG_DIR'] } }`,
      "../checkout/common.gypi": headers["include/node/common.gypi"],
    });
    const { stdout, stderr } = await p.gyp(
      ["rebuild", "-v", "--padded= x ", "--", "--include=extra.gypi", "--format", "make"],
      {
        npm_config_nodedir: join(p.root, "checkout"),
        GYP_CONFIG_DIR: join(p.root, "config"),
        LINK: "nope",
        LINK_target: "g++ -DLINK_TARGET",
      },
    );
    expect(stderr).toStartWith("warn: using process.config: ENOENT");
    expect(stdout).toContain("'-DCONFIG_DIR' '-DEXTRA' ");
    expect(stdout).toContain("'-DA=v8' '-DB=<dir>/checkout/$(Configuration)/node.lib' '-DC=x' '-DD=d' ");
    expect(stdout).toContain("  g++ -DLINK_TARGET -");
  });

  test("ignores the bunfig.toml of the package", async () => {
    using p = project({ ...simple, "bunfig.toml": `preload = ["./nope.js"]` });
    expect(await p.gyp(["configure"])).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  test.skipIf(isWindows)("applies BUN_OPTIONS once, and leaves it for the node-gyp package", async () => {
    using p = project({ "sub/binding.gyp": simple["binding.gyp"], "sub/a.c": "" });
    write(p.cwd, { "node_modules/.bin/node-gyp": `#!/bin/sh\necho "$BUN_OPTIONS"\n` }, 0o755);
    const env = { BUN_OPTIONS: "--cwd=sub" };
    expect(await p.gyp(["configure"], env)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(existsSync(join(p.cwd, "sub/build/config.gypi"))).toBe(true);
    expect(await p.gyp(["list"], env)).toEqual({ stdout: "--cwd=sub", stderr: "", exitCode: 0 });
  });

  test.skipIf(isWindows)("works from an executable that is named bunx", async () => {
    using p = project(simple);
    try {
      linkSync(bunExe(), join(p.root, "bunx"));
    } catch {
      copyFileSync(bunExe(), join(p.root, "bunx"));
    }
    // Otherwise it points the `node` that the other tests share at itself.
    symlinkSync(bunExe(), join(p.root, "bin/node"));
    await using proc = Bun.spawn({
      cmd: [join(p.root, "bunx"), "node-gyp", "configure", "--nodedir", join(p.root, "headers")],
      cwd: p.cwd,
      env: { ...bunEnv, BUN_FEATURE_FLAG_EXPERIMENTAL_NODE_GYP: "1", PATH: join(p.root, "bin"), CC: "", CXX: "" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  describe("runtime", () => {
    const node = (variables: object) =>
      `noise\n${JSON.stringify({
        version: "v20.1.2",
        arch: "arm64",
        release: { name: "node" },
        config: { variables: { from: "node", ...variables }, target_defaults: { default_configuration: "Debug" } },
      })}`;
    const env = { npm_config_nodedir: undefined };
    const cachedFiles = { ...headers, "installVersion": "11\n", "arm64/node.lib": "", "x64/node.lib": "" };

    test("is the node on PATH", async () => {
      using p = project(simple);
      addNode(join(p.root, "bin"), node({}));
      write(join(p.cache, "20.1.2"), cachedFiles);
      expect(await p.gyp(["configure"], env)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      expect(p.config()).toMatchObject({
        target_defaults: {
          default_configuration: "Debug",
          msvs_configuration_platform: "ARM64",
          xcode_configuration_platform: "arm64",
        },
        variables: { from: "node", target_arch: "arm64", nodedir: join(p.cache, "20.1.2") },
      });
    });

    test("is the node in node_modules/.bin for bun x", async () => {
      using p = project(simple);
      addNode(join(p.root, "bin"), node({ from: "PATH" }));
      addNode(join(p.cwd, "node_modules/.bin"), node({}));
      expect((await p.gyp(["configure", "--force-process-config"])).exitCode).toBe(0);
      expect(p.config().variables.from).toBe("node");
    });

    test("is Bun with --bun", async () => {
      using p = project(simple);
      addNode(join(p.root, "bin"), node({}));
      const nodedir = join(p.root, "home/dev", process.versions.node);
      write(nodedir, { ...cachedFiles, installVersion: "12\n" });
      const result = await p.bun(["--bun", "x", "node-gyp", "configure", "--devdir=~/dev"], env);
      expect(result).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      expect(Object.entries(p.config().variables)).toEqual([
        ...Object.entries(process.config.variables).map(([name, it]) => [name, typeof it === "boolean" ? `${it}` : it]),
        ["nodedir", nodedir],
        ["python", "python"],
        ["standalone_static_library", 1],
        ...(isWindows ? [["msbuild_path", join(p.root, "vs/MSBuild/Current/Bin/MSBuild.exe")]] : []),
      ]);
    });

    test("is Bun with --bun and --no-orphans", async () => {
      using p = project({ "sub/package.json": "{}", "sub/binding.gyp": simple["binding.gyp"] });
      addNode(join(p.root, "bin"), node({}));
      const env = { BUN_OPTIONS: "--bun --cwd=sub", BUN_FEATURE_FLAG_NO_ORPHANS: "1" };
      expect((await p.gyp(["configure", "--force-process-config"], env)).exitCode).toBe(0);
      expect(p.read("sub/build/config.gypi")).toContain(`"node_module_version": ${process.versions.modules},`);
    });

    test("is Bun with --bun in BUN_OPTIONS", async () => {
      const scripts = { install: "node-gyp configure --force-process-config" };
      using p = project({ ...simple, "package.json": JSON.stringify({ scripts }) });
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      addNode(join(p.root, "bin"), node({}));
      symlinkSync(bunExe(), join(p.root, "bin", isWindows ? "bun.exe" : "bun"));
      expect((await p.install([], { BUN_OPTIONS: "--bun" })).exitCode).toBe(0);
      expect(p.config().variables.node_module_version).toBe(Number(process.versions.modules));
    });

    test("is Bun with --bun in an install script", async () => {
      const scripts = { install: `'${bunExe()}' --bun x node-gyp configure --force-process-config` };
      using p = project({ ...simple, "package.json": JSON.stringify({ scripts }) });
      addNode(join(p.root, "bin"), node({}));
      expect((await p.install([])).exitCode).toBe(0);
      expect(p.config().variables.node_module_version).toBe(Number(process.versions.modules));
    });

    test("is Bun, which has the headers of process.release", async () => {
      using p = project(simple);
      using proxy = recordingServer();
      await p.gyp(["configure", "--proxy", proxy.url], env);
      expect(proxy.firstLines[0]).toBe(`CONNECT ${new URL(process.release.headersUrl!).host}:443 HTTP/1.1`);
    });

    test("can have its headers next to it", async () => {
      using p = project(simple);
      const prefix = join(p.root, "headers");
      addNode(join(p.root, "bin"), node({ use_prefix_to_find_headers: true, node_prefix: prefix }));
      write(prefix, {
        "include/node/node_version.h":
          "#define NODE_MAJOR_VERSION 20\n#define NODE_MINOR_VERSION 1\n#define NODE_PATCH_VERSION 2\n",
      });
      expect(await p.gyp(["configure"], env)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      expect(p.config().variables).toMatchObject({ from: "headers", nodedir: prefix });
      expect((await p.gyp(["configure", "--force-process-config"], env)).exitCode).toBe(0);
      expect(p.config().variables).toMatchObject({ from: "node", nodedir: prefix });

      const other = join(p.cache, "20.1.3");
      write(other, cachedFiles);
      expect((await p.gyp(["configure", "--target=20.1.3"], env)).exitCode).toBe(0);
      expect(p.config().variables).toMatchObject({ from: "node", nodedir: other });
    });
  });

  describe("headers", () => {
    const tarballPath = "/v20.1.2/node-v20.1.2-headers.tar.gz";
    const env = { npm_config_nodedir: undefined, npm_config_target: "v20.1.2" };
    const pack = (files: Record<string, string>) =>
      new Bun.Archive(Object.fromEntries(Object.entries(files).map(([name, it]) => ["node-v20.1.2/" + name, it])), {
        compress: "gzip",
      }).bytes();

    const librarySums = ["x64/node", "x86/node", "arm64/node", "x64/fork"]
      .map(name => `${Bun.SHA256.hash("", "hex")}  win-${name}.lib\n`)
      .join("");
    const onWindows = (it: string) => (isWindows ? [it] : []);

    function serve(
      tarball: Uint8Array,
      { sum = Bun.SHA256.hash(tarball, "hex"), failures = 0, status = 503, library = "" } = {},
      options = {},
    ) {
      const requests: string[] = [];
      const server = Bun.serve({
        ...options,
        port: 0,
        hostname: "127.0.0.1",
        fetch({ url }) {
          const { pathname } = new URL(url);
          requests.push(pathname);
          if (pathname.endsWith(".lib")) return new Response(library);
          if (pathname !== tarballPath)
            return new Response(`0 other\n${sum}  ./node-v20.1.2-headers.tar.gz\n${librarySums}`);
          return failures-- > 0 ? new Response("", { status }) : new Response(tarball);
        },
      });
      return Object.assign(server, { requests });
    }
    const cached = (p: { cache: string }) => filesIn(p.cache);
    const installed = [...Object.keys(headers), "installVersion", ...onWindows(`${process.arch}/node.lib`)]
      .map(name => "20.1.2/" + name)
      .sort();

    test.each(["npm_config_dist_url", "npm_config_disturl", "NODEJS_ORG_MIRROR"])(
      "are downloaded once from %s",
      async name => {
        using p = project(simple);
        await using server = serve(await pack({ ...headers, "README.md": "" }));
        for (let i = 0; i < 2; i++)
          expect((await p.gyp(["configure"], { ...env, [name]: server.url.href })).exitCode).toBe(0);
        expect(server.requests.sort()).toEqual([
          "/v20.1.2/SHASUMS256.txt",
          tarballPath,
          ...onWindows(`/v20.1.2/win-${process.arch}/node.lib`),
        ]);
        expect(cached(p)).toEqual(installed);
        expect(readFileSync(join(p.cache, "20.1.2/installVersion"), "utf8")).toBe("11\n");
      },
    );

    test("are downloaded from where the runtime says", async () => {
      using p = project(simple);
      await using server = serve(await pack(headers));
      const release = { name: "fork", headersUrl: new URL(tarballPath, server.url).href };
      const runtime = { version: "v20.1.2", arch: "x64", release, config: { variables: {} } };
      addNode(join(p.root, "bin"), JSON.stringify(runtime));
      expect((await p.gyp(["configure"], env)).exitCode).toBe(0);
      expect(cached(p)).toEqual(
        installed.map(name => "fork-" + name.replace(`${process.arch}/node.lib`, "x64/fork.lib")).sort(),
      );
    });

    test("replace an older install", async () => {
      using p = project(simple);
      write(join(p.cache, "20.1.2"), { "include/node/common.gypi": "broken", "installVersion": "9\n" });
      await using server = serve(await pack(headers), { failures: 3 });
      expect((await p.gyp(["configure", "--dist-url", server.url.href], env)).exitCode).toBe(0);
      expect(server.requests.filter(it => it === tarballPath)).toHaveLength(4);
      expect(cached(p)).toEqual(installed);
    });

    test.each([
      [
        { sum: "00" },
        1,
        /^error: node-v20\.1\.2-headers\.tar\.gz has the checksum \w{64}, but SHASUMS256\.txt has 00$/,
      ],
      [{ failures: 9, status: 404 }, 1, /^error: Could not download node-v20\.1\.2-headers\.tar\.gz: status 404$/],
      [{ failures: 9 }, 4, /^error: Could not download node-v20\.1\.2-headers\.tar\.gz: status 503$/],
    ])("are refused with %j", async (behavior, attempts, message) => {
      using p = project(simple);
      await using server = serve(await pack(headers), behavior);
      const { stdout, stderr, exitCode } = await p.gyp(["configure", "--dist-url", server.url.href], env);
      expect(stdout).toBe("");
      expect(stderr.split("\n").at(-1)).toMatch(message);
      expect(server.requests.filter(it => it === tarballPath)).toHaveLength(attempts);
      expect(cached(p)).toEqual([]);
      expect(exitCode).toBe(1);
    });

    test.each([
      [{ "a.h": "", "../escaped.h": "" }, "has an entry outside of it: node-v20.1.2/../escaped.h"],
      [{ "README.md": "" }, "has no headers"],
    ])("are refused from a tarball with %j", async (files, message) => {
      using p = project(simple);
      writeFileSync(join(p.root, "headers.tgz"), await pack(files));
      const { stderr, exitCode } = await p.gyp(["configure", "--tarball", join(p.root, "headers.tgz")], env);
      expect(stderr).toBe("error: The headers tarball " + message);
      expect(cached(p)).toEqual([]);
      expect(exitCode).toBe(1);
    });

    test.skipIf(!isWindows).each([
      ["--arch=ia32", "win-x86", "ia32"],
      ["--arch=arm64", "win-arm64", "arm64"],
      ["--target_arch=arm64", "win-arm64", "arm64"],
    ])("come with the library for %s", async (option, remote, local) => {
      using p = project(simple);
      write(join(p.cache, "20.1.2"), { ...headers, "installVersion": "11\n", "x64/node.lib": "" });
      await using server = serve(await pack(headers));
      await p.gyp(["configure", option, "--dist-url", server.url.href], env);
      expect(server.requests).toEqual([`/v20.1.2/${remote}/node.lib`, "/v20.1.2/SHASUMS256.txt"]);
      expect(cached(p)).toContain(`20.1.2/${local}/node.lib`);
    });

    test.skipIf(!isWindows)("are refused with another library", async () => {
      using p = project(simple);
      await using server = serve(await pack(headers), { library: "other" });
      const { stderr, exitCode } = await p.gyp(["configure", "--dist-url", server.url.href], env);
      expect(stderr).toMatch(/\nerror: win-\w+\/node\.lib has the checksum \w{64}, but SHASUMS256\.txt has \w{64}$/);
      expect(cached(p)).toEqual([]);
      expect(exitCode).toBe(1);
    });

    test.skipIf(!isWindows).each(["..\\..\\x.h", "C:x.h", "a.h:stream.h", "NUL/x.h", "con.h"])(
      "are refused from a tarball with %s",
      async name => {
        using p = project(simple);
        await using server = serve(await pack({ ...headers, [name]: "" }));
        const { stderr } = await p.gyp(["configure", "--dist-url", server.url.href], env);
        expect(stderr).toContain("error: The headers tarball has an entry outside of it: ");
        expect(cached(p)).toEqual([]);
      },
    );

    test("come from a mirror that needs credentials", async () => {
      using p = project(simple);
      await using upstream = serve(await pack(headers));
      await using mirror = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: request =>
          request.headers.get("authorization") === "Basic " + btoa("someone:hunter2")
            ? fetch(new URL(new URL(request.url).pathname, upstream.url))
            : new Response("", { status: 401 }),
      });
      const mirrorUrl = `http://someone:hunter2@${mirror.url.host}`;
      expect(await p.gyp(["configure"], { ...env, NODEJS_ORG_MIRROR: mirrorUrl })).toEqual({
        stdout: "",
        stderr: ["node-v20.1.2-headers.tar.gz", "SHASUMS256.txt", ...onWindows(`win-${process.arch}/node.lib`)]
          .map(name => "Downloading " + name)
          .join("\n"),
        exitCode: 0,
      });
    });

    test.each([
      "http://someone:hunter2@HOST",
      "http://HOST/someone:hunter2@mirror.invalid",
      "http://HOST/dist?token=hunter2",
    ])("are not downloaded from %s without showing it", async url => {
      using p = project(simple);
      using garbage = Bun.listen({
        port: 0,
        hostname: "127.0.0.1",
        socket: { data: socket => void socket.end("garbage\r\n\r\n") },
      });
      const distUrl = url.replace("HOST", `127.0.0.1:${garbage.port}`);
      expect(await p.gyp(["configure", "--disturl=" + distUrl], env)).toEqual({
        stdout: "",
        stderr:
          "Downloading node-v20.1.2-headers.tar.gz\n" +
          "error: Could not download node-v20.1.2-headers.tar.gz: Malformed_HTTP_Response",
        exitCode: 1,
      });
    });

    test.each(["http://someone:hun/ter2@host", "someone:hunter2@host/dist", "mirror.invalid/dist", "file:///dist"])(
      "are not downloaded from the invalid %s",
      async url => {
        using p = project(simple);
        expect(await p.gyp(["configure"], { ...env, npm_config_dist_url: url })).toEqual({
          stdout: "",
          stderr: "error: The URL to download the headers from is not a valid http: or https: URL",
          exitCode: 1,
        });
      },
    );

    test.each([
      ["rebuild", "http://host/dist?token=hunter2"],
      ["rebuild", "hunter2"],
      ["configure build", "someone:hunter2@host/dist"],
      ["configure build", "http://host/hunter2"],
      ["configure build", "http://host/?hunter2=1"],
    ])("are left to the node-gyp package for %s --disturl %s", async (commands, url) => {
      using p = project(simple);
      expect((await p.gyp([...commands.split(" "), "--disturl", url])).stderr).toBe(
        "note: using the node-gyp package: an argument that is not an option is not supported",
      );
    });

    test.skipIf(isWindows)("are only the regular files of a tarball", async () => {
      using p = project(simple);
      write(join(p.root, "node"), headers);
      symlinkSync("/etc/passwd", join(p.root, "node/link.h"));
      expect(await Bun.spawn(["tar", "cf", "headers.tar", "node"], { cwd: p.root }).exited).toBe(0);
      expect((await p.gyp(["configure", "--tarball", join(p.root, "headers.tar")], env)).exitCode).toBe(0);
      expect(readdirSync(join(p.cache, "20.1.2")).sort()).toEqual(["include", "installVersion"]);
    });

    test("come from --tarball every time", async () => {
      using p = project(simple);
      write(join(p.cache, "20.1.2"), { "include/node/common.gypi": "broken", "installVersion": "11\n" });
      writeFileSync(join(p.root, "headers.tgz"), await pack(headers));
      await using server = serve(await pack(headers));
      const args = ["configure", "--tarball", join(p.root, "headers.tgz"), "--dist-url", server.url.href];
      expect(await p.gyp(args, env)).toEqual({
        stdout: "",
        stderr: isWindows ? `Downloading win-${process.arch}/node.lib\nDownloading SHASUMS256.txt` : "",
        exitCode: 0,
      });
      expect(server.requests).toEqual(
        isWindows ? [`/v20.1.2/win-${process.arch}/node.lib`, "/v20.1.2/SHASUMS256.txt"] : [],
      );
    });

    test("do not count as installed after an install that failed", async () => {
      using p = project(simple);
      write(join(p.cache, "20.1.2"), { "z.h/in the way": "", "installVersion": "11\n" });
      writeFileSync(join(p.root, "headers.tgz"), await pack({ "a.h": "", "z.h": "" }));
      await using server = serve(await pack(headers));
      await p.gyp(["configure", "--tarball", join(p.root, "headers.tgz"), "--dist-url", server.url.href], env);
      expect(cached(p)).toEqual(["20.1.2/a.h", "20.1.2/z.h/in the way"]);
    });

    test("of a prerelease are in the whole tarball", async () => {
      using p = project(simple);
      await using server = serve(await pack(headers));
      await p.gyp(["configure", "--dist-url", server.url.href], { ...env, npm_config_target: "28.0.0-beta.1" });
      expect(server.requests).toContain("/v28.0.0-beta.1/node-v28.0.0-beta.1.tar.gz");
    });

    // The default store only loads the files in $SSL_CERT_DIR that are named after a hash.
    test.skipIf(!isLinux)("come from a server that the CA store of bun x trusts", async () => {
      using p = project({ ...simple, "certs/ca.pem": tls.cert });
      await using server = serve(await pack(headers), {}, { tls });
      const args = ["node-gyp", "configure", "--dist-url", server.url.href];
      const withStore = { ...env, SSL_CERT_DIR: join(p.cwd, "certs"), NODE_USE_SYSTEM_CA: undefined };
      expect((await p.bun(["x", ...args], withStore)).stdout).toStartWith("the package: ");
      for (const BUN_FEATURE_FLAG_NO_ORPHANS of [undefined, "1"]) {
        rmSync(p.cache, { recursive: true });
        await p.bun(["x", "--use-system-ca", ...args], { ...withStore, BUN_FEATURE_FLAG_NO_ORPHANS });
        expect(cached(p)).toEqual(installed);
      }
    });

    test("come through --proxy", async () => {
      using p = project(simple);
      await using proxy = serve(await pack(headers));
      const args = ["configure", "--dist-url=http://headers.invalid", "--proxy", proxy.url.href];
      expect((await p.gyp(args, env)).exitCode).toBe(0);
      expect(cached(p)).toEqual(installed);
    });

    test.each([
      [{ HTTP_PROXY: "PROXY" }, [], true],
      [{ http_proxy: "http://127.0.0.1:1", https_proxy: "PROXY" }, [], true],
      [{ HTTPS_PROXY: "http://127.0.0.1:1" }, ["--proxy=PROXY"], true],
      [{ HTTPS_PROXY: "PROXY", NO_PROXY: "headers.invalid" }, [], false],
      [{ HTTPS_PROXY: "PROXY" }, ["--noproxy=headers.invalid"], false],
      [{ NO_PROXY: "headers.invalid" }, ["--proxy=PROXY", "--noproxy=other.invalid"], true],
    ])("with %j %j come through the proxy: %p", async (variables, args, isProxied) => {
      using p = project(simple);
      using proxy = recordingServer();
      const fill = (value: string) => value.replace("PROXY", proxy.url);
      const filled = Object.fromEntries(Object.entries(variables).map(([name, value]) => [name, fill(value)]));
      await p.gyp(["configure", "--dist-url=https://headers.invalid", ...args.map(fill)], { ...env, ...filled });
      expect(proxy.firstLines[0]).toBe(isProxied ? "CONNECT headers.invalid:443 HTTP/1.1" : undefined!);
    });

    test("do not take the credentials to another server", async () => {
      using p = project(simple);
      const authorizations: (string | null)[] = [];
      await using other = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: ({ headers }) => (authorizations.push(headers.get("authorization")), new Response("", { status: 404 })),
      });
      await using mirror = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: () => Response.redirect(other.url.href),
      });
      await p.gyp(["configure", `--dist-url=http://someone:hunter2@${mirror.url.host}`], env);
      expect(authorizations).toEqual([null]);
    });

    test("are downloaded by one of the builds that start together", async () => {
      using p = project(simple);
      await using server = serve(await pack(headers));
      const inAnotherProcess = isWindows ? {} : { three: { ...simple, scripts: "true && node-gyp rebuild" } };
      await addDependencies(p, { one: simple, two: simple, ...inAnotherProcess });
      const { exitCode } = await p.install([], { ...env, npm_config_dist_url: server.url.href });
      expect({ requests: server.requests, exitCode }).toEqual({
        requests: [tarballPath, "/v20.1.2/SHASUMS256.txt", ...onWindows(`/v20.1.2/win-${process.arch}/node.lib`)],
        exitCode: 0,
      });
    });

    test.each([
      ["headers.pem", undefined, 1],
      ["registry.pem", "headers.pem", 0],
    ])("do not depend on the cafile %s of bun install, but on the extra %p", async (cafile, extra, exitCode) => {
      using p = project({ ...simple, "headers.pem": tls.cert, "registry.pem": expiredTls.cert });
      write(p.cwd, { "bunfig.toml": `[install]\ncafile = "${cafile}"` });
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      await using server = serve(await pack(headers), {}, { tls });
      const NODE_EXTRA_CA_CERTS = extra && join(p.cwd, extra);
      const result = await p.install([], { ...env, NODE_EXTRA_CA_CERTS, npm_config_dist_url: server.url.href });
      expect(result.exitCode).toBe(exitCode);
    });

    test("come from a server that a .env file trusts", async () => {
      using p = project({ ...simple, "ca.pem": tls.cert });
      write(p.cwd, { ".env": `NODE_EXTRA_CA_CERTS=${join(p.cwd, "ca.pem")}` });
      await using server = serve(await pack(headers), {}, { tls });
      const untrusting = { ...env, NODE_EXTRA_CA_CERTS: undefined, npm_config_dist_url: server.url.href };
      expect(await p.bun(["x", "--env-file=.env", "node-gyp", "configure"], untrusting)).toEqual({
        stdout: "the package: configure",
        stderr: "note: using the node-gyp package: $NODE_EXTRA_CA_CERTS in a .env file is not supported",
        exitCode: 0,
      });
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      if (isWindows) symlinkSync(bunExe(), join(p.root, "bin/bun.exe"));
      expect((await p.install([], untrusting)).exitCode).toBe(0);
    });

    test("need --cafile from a server with its own certificate", async () => {
      using p = project({ ...simple, "ca.pem": tls.cert });
      await using server = serve(await pack(headers), {}, { tls });
      const args = ["configure", "--dist-url", server.url.href];
      expect((await p.gyp(args, env)).stderr.split("\n")[1]).toBe(
        "note: using the node-gyp package: Could not download node-v20.1.2-headers.tar.gz: DEPTH_ZERO_SELF_SIGNED_CERT",
      );
      expect(server.requests).toEqual([]);
      expect((await p.gyp([...args, "--cafile=ca.pem"], env)).exitCode).toBe(0);
      expect(cached(p)).toEqual(installed);
    });

    test("are left to the node-gyp package behind a SOCKS proxy", async () => {
      using p = project(simple);
      expect((await p.gyp(["configure", "--proxy=socks5://someone:hunter2@127.0.0.1:1"], env)).stderr).toEndWith(
        "note: using the node-gyp package: Could not download node-v20.1.2-headers.tar.gz: UnsupportedProxyProtocol",
      );
    });

    test.skipIf(isRoot || isWindows)("do not go into a package that was removed in the meantime", async () => {
      using p = project(simple);
      mkdirSync(dirname(p.cache), { recursive: true });
      chmodSync(dirname(p.cache), 0o555);
      const tarball = await pack(headers);
      await using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch({ url }) {
          rmSync(p.cwd, { recursive: true, force: true });
          const sums = `${Bun.SHA256.hash(tarball, "hex")}  node-v20.1.2-headers.tar.gz`;
          return new Response(url.endsWith(".txt") ? sums : tarball);
        },
      });
      const { stderr } = await p.gyp(["configure", "--dist-url", server.url.href], env);
      expect(stderr).toContain("note: using the node-gyp package: ENOENT");
      expect(existsSync(p.cwd)).toBe(false);
    });

    test.skipIf(!isWindows)("go into build/ when the cache is read-only and lacks the library", async () => {
      using p = project(simple);
      write(join(p.cache, "20.1.2"), { ...headers, installVersion: "11\n" });
      const icacls = join(process.env.SystemRoot!, "System32/icacls.exe");
      const denied = Bun.spawnSync([icacls, p.cache, "/deny", "*S-1-1-0:(OI)(CI)(WD,AD)"]);
      expect(denied.exitCode).toBe(0);
      await using server = serve(await pack(headers));
      const { stderr, exitCode } = await p.gyp(["configure", "--dist-url", server.url.href], env);
      expect(stderr.split("\n").at(-1)).toStartWith(`warn: `);
      expect(p.built()).toContain(`node-gyp/20.1.2/${process.arch}/node.lib`);
      expect(exitCode).toBe(0);
    });

    test.skipIf(isRoot || isWindows).each([".", ".."])(
      "go into build/ when %s of the cache is read-only",
      async name => {
        using p = project(simple);
        mkdirSync(join(p.cache, name), { recursive: true });
        chmodSync(join(p.cache, name), 0o555);
        await using server = serve(await pack(headers));
        const { stderr, exitCode } = await p.gyp(["configure", "--dist-url", server.url.href], env);
        expect(stderr.split("\n").at(-1)).toBe(
          `warn: "<dir>/${cachePath}" is not writable, so the headers go into "<dir>/project/build/node-gyp/20.1.2"`,
        );
        expect(p.config().variables.nodedir).toBe(join(p.cwd, "build/node-gyp/20.1.2"));
        expect(exitCode).toBe(0);
      },
    );
  });

  describe("bun install", () => {
    test.skipIf(isWindows)("builds the binding.gyp of the project in its own process", async () => {
      using p = project(simple);
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      const { stdout, stderr, exitCode } = await p.install([], { PARENTS: join(p.root, "parents") });
      expect(stderr).toContain("$ node-gyp rebuild");
      expect(stdout).toContain("  CC(target) Release/obj.target/a/a.o\n");
      expect(parents(p)).toBe(`${bunExe()} install\n${bunExe()} install\n`);
      expect(statSync(join(p.cwd, "build/Release/a.node")).isFile()).toBe(true);
      expect(exitCode).toBe(0);
    });

    test.skipIf(isWindows).each([
      [undefined, [], {}, "install"],
      ["node-gyp configure 'build'", [], {}, "install"],
      [undefined, ["--silent"], {}, "install --silent"],
      [undefined, ["--verbose"], {}, "install --verbose"],
      ["false || node-gyp rebuild", [], {}, "x --silent node-gyp rebuild"],
      [undefined, [], { BUN_FEATURE_FLAG_DISABLE_MEMFD: "1" }, "install"],
      [undefined, [], { BUN_FEATURE_FLAG_NO_ORPHANS: "1" }, "x node-gyp rebuild"],
      [undefined, [], { BASH_ENV: "/dev/null" }, "x --silent node-gyp rebuild"],
      [undefined, [], { BUN_OPTIONS: "" }, "install"],
    ])("runs the compiler for the script %j with %j %j from bun %s", async (scripts, args, env, parent) => {
      using p = project({});
      await addDependencies(p, { native: { ...simple, scripts } as Package });
      const { stdout, exitCode } = await p.install(args, { ...env, PARENTS: join(p.root, "parents") });
      expect(parents(p).replaceAll(/^\S+ /gm, "")).toBe(`${parent}\n${parent}\n`);
      expect(stdout.includes("CC(target)")).toBe(args[0] === "--verbose");
      expect(exitCode).toBe(0);
    });

    test.each([
      ["the project", "typed"],
      ["a dependency", ""],
    ])("gives the commands of %s the input %j", async (owner, expected) => {
      using p = project({});
      const reads = `${isWindows ? "more" : "cat"} > ${join(p.root, "input")}`;
      const files = { ...simple, "binding.gyp": target(`'x': ${JSON.stringify(`<!(${reads})`)}`) };
      await addDependencies(p, owner === "a dependency" ? { native: files } : {});
      if (owner === "the project") write(p.cwd, files);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "install"],
        cwd: p.cwd,
        env: { ...p.env, BUN_INSTALL_CACHE_DIR: join(p.root, "install-cache") },
        stdio: [Buffer.from("typed"), "ignore", "ignore"],
      });
      expect(await proc.exited).toBe(0);
      expect(readFileSync(join(p.root, "input"), "utf8").trim()).toBe(expected);
    });

    test.each([
      ["1", 1, "note: using the node-gyp package"],
      ["0", 1, undefined],
    ])("hands over with the flag %s and shows the script %d time", async (flag, times, note) => {
      using p = project({ ...simple, "binding.gyp": target("'toolset': 'host'") });
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      const { stderr, exitCode } = await p.install([], { BUN_FEATURE_FLAG_EXPERIMENTAL_NODE_GYP: flag });
      expect(stderr.match(/\$ node-gyp rebuild/g)).toHaveLength(times);
      expect(stderr.match(/note: using the node-gyp package/)?.[0]).toBe(note);
      // There is no registry to get the package from.
      expect(exitCode).toBe(1);
    });

    test("runs the scripts before and after it in order", async () => {
      using p = project({
        ...simple,
        "a.c": "#run echo compile >> ../log\n",
        "package.json": JSON.stringify({
          scripts: { preinstall: "echo pre >> log", install: "node-gyp rebuild", postinstall: "echo post >> log" },
        }),
      });
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      expect((await p.install([])).exitCode).toBe(0);
      expect(p.read("log").split(/\s+/)).toEqual(["pre", "compile", "post", ""]);
    });

    test.skipIf(isWindows).each([
      [{}, true],
      [{ npm_config_node_gyp: "./other" }, false],
    ])("leaves it to another node-gyp with %j", async (env, keepsBin) => {
      using p = project(simple);
      if (!keepsBin) rmSync(join(p.cwd, "node_modules"), { recursive: true });
      write(p.cwd, { other: `#!/bin/sh\necho "the package: $*"\n` }, 0o755);
      const { stdout, exitCode } = await p.install([], env);
      expect(stdout).toContain("the package: rebuild\n");
      expect(existsSync(join(p.cwd, "build"))).toBe(false);
      expect(exitCode).toBe(0);
    });

    test.skipIf(isWindows)("is not held up by a daemon that the compiler starts", async () => {
      using p = project({});
      const fifo = join(p.root, "fifo");
      await mkfifo(fifo);
      // Closing it ends the daemon.
      await using _ = await open(fifo, "r+");
      await addDependencies(p, { native: { ...simple, "a.c": `#run exec 3< ${fifo}; cat <&3 &\n` } });
      expect((await p.install([])).exitCode).toBe(0);
    });

    test.skipIf(isWindows)("expands $(PWD) to the directory of the package", async () => {
      using p = project({});
      await addDependencies(p, { native: { ...simple, "binding.gyp": target("'include_dirs': ['$(PWD)/x']") } });
      const { stdout } = await p.install(["--verbose"], { V: "1", PWD: p.cwd });
      expect(stdout).toContain(" -I<dir>/project/node_modules/native/x ");
    });

    test.skipIf(isWindows)("has the programs of the directory that a script runs bun x in", async () => {
      const scripts = { postinstall: `cd native && '${bunExe()}' x node-gyp configure` };
      using p = project({
        "package.json": JSON.stringify({ scripts }),
        "native/binding.gyp": target("'x': '<!(tool)'"),
      });
      write(p.cwd, { "native/package.json": "{}", "native/node_modules/.bin/tool": "#!/bin/sh\n" }, 0o755);
      expect((await p.install([])).exitCode).toBe(0);
    });

    test.skipIf(!signalsOrphans)("takes the compilers with it when it is killed", async () => {
      using p = project(simple);
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      if (isWindows) {
        write(p.cwd, { "a.c": "#hang started\n" });
      } else {
        await mkfifo(join(p.root, "never"));
        write(p.root, { "bin/cc": `#!/bin/sh\necho started\nread line < ${p.root}/never\n` }, 0o755);
      }
      await using proc = Bun.spawn({
        cmd: [bunExe(), "install"],
        cwd: p.cwd,
        env: p.env,
        stderr: "ignore",
      });
      expect(await killOnceStarted(proc, "SIGKILL")).toContain("started");
    });

    test.skipIf(!signalsOrphans)("stops the other builds when one fails", async () => {
      using p = project({});
      const [started, never] = [join(p.root, "started"), join(p.root, "never")];
      if (isWindows) {
        await addDependencies(p, {
          slow: { ...simple, "a.c": `#hang ${started}\n` },
          fails: { ...simple, "a.c": `#run ${waitFor(started)}\n#error broken\n` },
        });
      } else {
        await mkfifo(started, never);
        write(p.root, { "bin/slow-cc": `#!/bin/sh\necho > ${started}\nread line < ${never}\n` }, 0o755);
        await addDependencies(p, {
          slow: { ...simple, scripts: "node-gyp configure build CC=slow-cc" },
          fails: { ...simple, "a.c": `#run cat ${started}; exit 1\n` },
        });
      }
      // With --verbose the compilers have the pipes, so this waits for them too.
      const { stderr, exitCode } = await p.install(["--verbose", "--concurrent-scripts=2"], { JOBS: "2" });
      expect(stderr).toContain('error: install script from "fails" exited with 1');
      // Windows does not remove the directory that a compiler is in.
      if (isWindows) expect(filesIn(join(p.cwd, "node_modules"))).not.toContain("slow/package.json");
      else expect(readdirSync(join(p.cwd, "node_modules"))).toEqual([]);
      expect(exitCode).toBe(1);
    });

    test.skipIf(!taskset)("shares the cores between the packages", async () => {
      using p = project({});
      const native = {
        "binding.gyp": target("'sources+': ['b.c']"),
        "a.c": countRunning(p.root, 2),
        "b.c": countRunning(p.root, 2),
      };
      await addDependencies(p, { one: native, two: native });
      const env = { JOBS: "2", UV_THREADPOOL_SIZE: "8", BUN_INSTALL_CACHE_DIR: join(p.root, "install-cache") };
      expect(await mostRunningOnOneCore(p, ["install", "--concurrent-scripts=2"], env)).toBe(2);
    });

    test.each([
      ["dependencies", 1],
      ["optionalDependencies", 0],
    ])("outlives an invalid option of JavaScriptCore with %s", async (kind, exitCode) => {
      using p = project({});
      await addDependencies(p, { native: simple }, { dependencies: {}, [kind]: { native: "file:native.tgz" } });
      expect((await p.install([], { BUN_JSC_nope: "1" })).exitCode).toBe(exitCode);
      expect(existsSync(join(p.cwd, "node_modules/native/package.json"))).toBe(false);
    });

    describe.each(["hoisted", "isolated"])("--linker %s", linker => {
      test.each([
        [[], [], false],
        [["native"], ["--ignore-scripts"], false],
        [["native"], [], true],
      ])("with trustedDependencies %j and %j runs the commands of a dependency: %p", async (trusted, flags, runs) => {
        using p = project({});
        const runsIt = JSON.stringify(`X<!(echo> ${join(p.root, "ran")})`);
        const native = { ...simple, "binding.gyp": target(`'defines': [${runsIt}]`) };
        await addDependencies(p, { native }, { trustedDependencies: trusted });
        const { exitCode } = await p.install(["--linker", linker, ...flags]);
        expect({ ran: existsSync(join(p.root, "ran")), exitCode }).toEqual({ ran: runs, exitCode: 0 });
      });

      test.skipIf(isWindows).each([
        [undefined, {}],
        ["true && node-gyp rebuild", {}],
        [undefined, { BUN_OPTIONS: "--bun" }],
        [undefined, { BUN_FEATURE_FLAG_NO_ORPHANS: "1" }],
      ])("does not prefer the compiler of an untrusted package for the script %j with %j", async (scripts, env) => {
        using p = project({});
        const untrusted = { "bin": "cc", "bin.sh": `#!/bin/sh\ntouch ${join(p.root, "ran")}\n` };
        const native = { ...simple, scripts } as Package;
        await addDependencies(p, { untrusted, native }, { trustedDependencies: ["native"] });
        const { exitCode } = await p.install(["--linker", linker], env);
        expect(existsSync(join(p.cwd, "node_modules/.bin/cc"))).toBe(true);
        expect(existsSync(join(p.cwd, "node_modules/native/build/Release/a.node"))).toBe(true);
        expect({ ran: existsSync(join(p.root, "ran")), exitCode }).toEqual({ ran: false, exitCode: 0 });
      });

      test("shows the output of a build that failed", async () => {
        using p = project({});
        await addDependencies(p, { native: { ...simple, "a.c": "#error broken\n" } });
        const { stderr, exitCode } = await p.install(["--linker", linker]);
        const [step, code] = isWindows ? ["cl Release\\obj\\a\\a.obj", 2] : ["CC(target) Release/obj.target/a/a.o", 1];
        expect(stderr).toContain(
          `  ${step}\n${join("..", "a.c")}: error: broken\nerror: ${step} failed with exit code ${code}\n\n` +
            'error: install script from "native" exited with 1',
        );
        expect(existsSync(join(p.cwd, "node_modules/native/package.json"))).toBe(false);
        expect(exitCode).toBe(1);
      });

      test("leaves out an optional dependency that does not build", async () => {
        using p = project({});
        const manifest = { dependencies: {}, optionalDependencies: { native: "file:native.tgz" } };
        await addDependencies(p, { native: { ...simple, "a.c": "#error broken\n" } }, manifest);
        const { exitCode } = await p.install(["--linker", linker]);
        expect(existsSync(join(p.cwd, "node_modules/native/package.json"))).toBe(false);
        expect(exitCode).toBe(0);
      });

      test("runs the node-gyp package once it finds what it does not support", async () => {
        using p = project({});
        const log = join(p.root, "log");
        const gyp = target(`'defines': [${JSON.stringify(`<!(echo ran>> ${log})`)}], 'toolset': 'host'`);
        await addDependencies(p, { native: { ...simple, "binding.gyp": gyp } });
        addNodeGyp(p.root, 'echo "the package: $*" >&2; exit 7', ">&2 echo the package: %*& exit 7");
        if (isWindows) symlinkSync(bunExe(), join(p.root, "bin/bun.exe"));
        const { stderr, exitCode } = await p.install(["--linker", linker]);
        expect(stderr).toContain(
          "note: using the node-gyp package: the toolset of target a is not supported\nthe package: rebuild\n\n" +
            'error: install script from "native" exited with 7',
        );
        expect(readFileSync(log, "utf8").trim()).toBe("ran");
        expect(exitCode).toBe(7);
      });
    });
  });

  const [cc, cxx] = [Bun.which("cc"), Bun.which("c++")];
  test.skipIf(!cc || !cxx || isWindows)("an addon that the system compiler built loads", async () => {
    using p = project({
      "binding.gyp": target(
        `'include_dirs': ['${join(import.meta.dir, "../../../src/runtime/napi")}'], 'defines': ['N=42']`,
      ),
      "a.c": `#include <node_api.h>
        NAPI_MODULE_INIT() { napi_value n; napi_create_int32(env, N, &n); return n; }`,
    });
    rmSync(join(p.root, "headers/include/node/node_api.h"));
    const built = await p.gyp(["rebuild"], { CC: cc!, CXX: cxx!, PATH: process.env.PATH });
    expect(built.stderr).toBe("");
    expect(await p.bun(["-p", `require("./build/Release/a.node")`])).toEqual({ stdout: "42", stderr: "", exitCode: 0 });
  });
});
