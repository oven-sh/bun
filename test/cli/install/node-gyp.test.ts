import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, expiredTls, isLinux, isRoot, tempDir, tls } from "harness";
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
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { dirname, join } from "node:path";

// The tests read the commands from `--verbose`. What it "links" writes a C file when it runs.
const fakeCompiler = `#!/bin/sh
[ -z "$PARENTS" ] || { cat /proc/$PPID/cmdline; echo; } >> "$PARENTS"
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
    'cflags': ['-Wall'], 'defines': ['BUILDING_V8_SHARED=1'],
    'configurations': { 'Debug': { 'cflags': ['-O0'] }, 'Release': { 'cflags': ['-O3'] } } } }`,
};
const simple = { "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'sources': ['a.c'] }] }`, "a.c": "" };
const target = (extra: string) => `{ 'targets': [{ 'target_name': 'a', 'sources': ['a.c'], ${extra} }] }`;
const emptyFiles = (...names: string[]) => Object.fromEntries(names.map(name => [name, ""]));

function write(root: string, files: Record<string, string>, mode?: number) {
  for (const [name, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), contents, { mode });
  }
}

/** PATH has no Python, make or Node.js. The project has a node-gyp package that only says how it was run. */
function project(files: Record<string, string>, fixture?: string) {
  const dir = tempDir("node-gyp", {});
  const root = String(dir);
  const cwd = join(root, "project");
  if (fixture) cpSync(join(import.meta.dir, "fixtures", "node-gyp", fixture), cwd, { recursive: true });
  write(cwd, { "package.json": "{}", ...files });
  write(cwd, { "node_modules/.bin/node-gyp": `#!/bin/sh\necho "the package: $*"\n` }, 0o755);
  write(join(root, "headers"), headers);
  write(
    join(root, "bin"),
    { "cc": fakeCompiler, "g++": fakeCompiler, "ar": `#!/bin/sh\ncat "\${3#@}" >> "$2"\n` },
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

  const baseEnv = {
    ...Object.fromEntries(
      Object.entries(bunEnv).filter(
        ([name]) =>
          !/^(npm_|GYP_|BUN_JSC_|MAKE|JOBS$|V$|PYTHON$|.*FLAGS$|(NODE|BUN)_OPTIONS$|.*_PROXY$|CC$|CXX$|AR$|LINK$)/i.test(
            name,
          ),
      ),
    ),
    PATH: join(root, "bin"),
    HOME: join(root, "home"),
    XDG_CACHE_HOME: join(root, "cache"),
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
        .replace(/(?<=\S) +/g, " ")
        .trimEnd();
    return { stdout: normalize(stdout), stderr: normalize(stderr), exitCode };
  }
  return {
    root,
    cwd,
    env: baseEnv,
    bun,
    install: (args: string[], env?: Record<string, string | undefined>) =>
      bun(["install", ...args], { BUN_INSTALL_CACHE_DIR: join(root, "install-cache"), ...env }),
    gyp: (args: string[], env?: Record<string, string | undefined>) => bun(["x", "node-gyp", ...args], env),
    read: (name: string) => readFileSync(join(cwd, name), "utf8"),
    config: () => JSON.parse(readFileSync(join(cwd, "build/config.gypi"), "utf8").replace(/#.*/, "")),
    built: () =>
      [...new Bun.Glob("**").scanSync(join(cwd, "build"))].filter(name => !name.endsWith("ar-file-list")).sort(),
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

const taskset = Bun.which("taskset");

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
    .replaceAll(/ -I<dir>\/headers\S+| -MMD -MF \S+/g, "")
    .replaceAll(/LD_LIBRARY_PATH=\S+ export LD_LIBRARY_PATH; /g, "");

describe.skipIf(!isLinux).concurrent("built-in node-gyp", () => {
  // The fixtures give the commands that node-gyp 13.1.0 gives to make.
  describe("commands", () => {
    test("one target", async () => {
      using p = project(simple);
      expect(await p.gyp(["rebuild", "--verbose"])).toMatchInlineSnapshot(`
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

    test("variables, conditions, merging and filters", async () => {
      using p = project(
        { ...emptyFiles("a.c", "b.c", "d_win.c"), "inc/late.gypi": "{'defines': ['LA\\\r\nTE']}\r\n" },
        "language",
      );
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild", "-v"]);
      expect(stderr).toBe("");
      const lines = withoutBoilerplate(stdout).split("\n");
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
      ["'conditions': [['1==1', { 'libraries': ['a/../b.a'] }]]", "-Wl,--end-group a/../b.a"],
      [`'conditions': [['"" in OS and "a" in ("a",) and [1] != [1, 2]', { 'defines': ['X'] }]]`, "'-DX'"],
      ["'configurations': { 'Release': { 'inherit_from': ['Release'], 'defines': ['X'] } }", "'-DX'"],
      ["'type': 'static_library', 'link_settings': { 'cflags': ['-DNOT'] }", "-fPIC -O3 -MMD"],
      ["'link_settings': { 'cflags': ['-DOWN'] }", "-fPIC -DOWN -O3 -MMD"],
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
          { 'target_name': 'c', 'type': 'none', 'direct_dependent_settings': { 'cflags': ['-DONCE'] } }] }`,
      });
      const { stdout } = await p.gyp(["rebuild", "-v"]);
      expect(stdout).toContain("-fPIC -DONCE -O3");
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

    test("dependencies", async () => {
      const sources = ["m.cc", "main.c", "deps/a.c", "deps/b.c", "deps/s.c", "deps/h.c", "other/o.c", "other/p.c"];
      using p = project(emptyFiles(...sources, "prebuilt.o"), "dependencies");
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild", "--debug", "--loglevel=silly"]);
      expect(stderr).toBe("");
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
      expect((await p.gyp(["build", "--release", "liba"])).stdout.match(/(?<=COPY ).*/g)).toEqual([
        "Release/hard.a",
        "Release/linked.a",
        "Release/a.a",
      ]);
    });

    test("actions and copies", async () => {
      const files = ["gen.c", "a.c", "asm.S", "asm2.s", "data/one.txt", "data/dir/two.txt", "with space.txt"];
      using p = project(emptyFiles(...files, "sub/in.txt"), "actions");
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild"], { V: "1" });
      expect(stderr).toBe("");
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

    test("a dependency behind a symlink, outside of the package", async () => {
      using p = project({
        "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'sources': ['../far/far.c'], 'dependencies': ['link/l.gyp:l'] }] }`,
        "../far/l.gyp": `{ 'targets': [{ 'target_name': 'l', 'type': 'static_library', 'sources': ['l.c'],
          'direct_dependent_settings': { 'include_dirs': ['.'] } }] }`,
        ...emptyFiles("../far/far.c", "../far/l.c"),
      });
      symlinkSync("../far", join(p.cwd, "link"));
      const { stdout, stderr, exitCode } = await p.gyp(["rebuild", "-v"]);
      expect(stderr).toBe("");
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

    test("options and environment", async () => {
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

  describe("build", () => {
    const two = {
      "binding.gyp": `{ 'targets': [{ 'target_name': 'a', 'sources': ['a.c'] }, { 'target_name': 'b', 'sources': ['b.c'] }] }`,
      "a.c": "#include a\\ b$$.h\n",
      "a b$.h": "",
      "b.c": "",
    };
    const steps = (name: string, buildType = "Release") =>
      `  CC(target) ${buildType}/obj.target/${name}/${name}.o\n` +
      `  SOLINK_MODULE(target) ${buildType}/obj.target/${name}.node\n` +
      `  COPY ${buildType}/${name}.node`;
    const ran = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });

    test("runs what is stale", async () => {
      using p = project(two);
      expect(await p.gyp(["configure", "build"])).toEqual(ran(steps("a") + "\n" + steps("b")));
      expect(await p.gyp(["build"])).toEqual(ran(""));
      rmSync(join(p.cwd, "build/Release/b.node"));
      expect(await p.gyp(["build"])).toEqual(ran("  COPY Release/b.node"));
      p.touch("a b$.h");
      expect(await p.gyp(["build"])).toEqual(ran(steps("a")));
    });

    test("runs what has another command", async () => {
      using p = project(simple);
      expect(await p.gyp(["rebuild"])).toEqual(ran(steps("a")));
      expect(await p.gyp(["build"], { CFLAGS: "-DOTHER" })).toEqual(ran(steps("a")));
      expect(await p.gyp(["build", "--debug"])).toEqual(ran(steps("a", "Debug")));
    });

    test("reads binding.gyp again after it changed, and keeps the compiler of configure", async () => {
      using p = project({ ...simple, "b.c": "" });
      expect(await p.gyp(["configure"], { CC: "cc -DCONFIGURED" })).toEqual(ran(""));
      write(p.cwd, { "binding.gyp": simple["binding.gyp"].replaceAll("'a", "'b") });
      p.touch("binding.gyp");
      const { stdout } = await p.gyp(["build", "-v"]);
      expect(stdout).toStartWith("  cc -DCONFIGURED -o Release/obj.target/b/b.o ../b.c ");
    });

    test.each(["b", "b.node", "Release/b.node"])("only the target %s", async goal => {
      using p = project(two);
      expect(await p.gyp(["configure", "build", goal])).toEqual(ran(steps("b")));
    });

    test("--directory", async () => {
      using p = project({ "sub/binding.gyp": simple["binding.gyp"], "sub/a.c": "" });
      expect(await p.gyp(["-C", "sub", "rebuild"])).toEqual(ran(steps("a")));
      expect(await p.gyp(["clean", "--directory=sub"])).toEqual(ran(""));
      expect(readdirSync(join(p.cwd, "sub")).sort()).toEqual(["a.c", "binding.gyp"]);
    });

    // Opening a FIFO blocks until the other end is opened, so this ends only if both compile at once.
    test.each([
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

    test("in parallel after a step that the others wait for", async () => {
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
      expect((await p.gyp(["configure"], { CC: "nope" })).exitCode).toBe(1);
      expect(p.built()).toEqual(["config.gypi"]);
    });

    test("stops at a failure, and runs the command again the next time", async () => {
      using p = project({ ...two, "a.c": "#error broken\n" });
      const failed = {
        stdout: "  CC(target) Release/obj.target/a/a.o",
        stderr: "../a.c: error: broken\nerror: CC(target) Release/obj.target/a/a.o failed with exit code 1",
        exitCode: 1,
      };
      expect(await p.gyp(["rebuild"])).toEqual(failed);
      write(p.cwd, { "build/Release/obj.target/a/a.o": "half" });
      expect(await p.gyp(["build"])).toEqual(failed);
    });

    test("a command that fails after it once passed leaves nothing that looks built", async () => {
      using p = project(simple);
      expect(await p.gyp(["rebuild"])).toEqual(ran(steps("a")));
      write(p.cwd, { "a.c": "#run echo half > Release/obj.target/a/a.o; exit 1\n" });
      rmSync(join(p.cwd, "build/Release/obj.target/a/a.o"));
      expect((await p.gyp(["build"])).exitCode).toBe(1);
      expect((await p.gyp(["build"])).exitCode).toBe(1);
    });

    test("a source that an action writes without saying so", async () => {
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
      expect((await p.gyp(["build"])).stdout).toStartWith("  AR(target) Release/obj.target/l.a");
      expect(p.read("build/Release/obj.target/l.a")).toBe("Release/obj.target/l/a.o\n");
    });

    test("actions, copies and stamps wait for the dependencies", async () => {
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

    test("takes variables for make", async () => {
      using p = project({
        ...simple,
        "binding.gyp": target("'cflags': ['-DSHELL=$(SHELL)', '-DV=$(V)']"),
        "a.c": "#run echo $V $CFLAGS\n",
      });
      expect(await p.gyp(["configure"])).toEqual(ran(""));
      const { stdout } = await p.gyp(["build", "V=1", "CFLAGS=-DA=b", "a"], { SHELL: "/bin/fish", CFLAGS: "-DNOT" });
      expect(withoutBoilerplate(stdout)).toContain(" -DSHELL=/bin/sh -DV=1 -O3 -DA=b -c\n1 -DA=b\n");
    });

    test("an action that changes a product in place", async () => {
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

    test("in a directory that is a symlink", async () => {
      using p = project({ ...simple, "binding.gyp": target("'cflags': ['-DIN=$(abs_builddir)']") });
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
        stderr: expect.stringMatching(/^error: E(NOTDIR|EXIST)/),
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

    test("an action whose input is its output", async () => {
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
    ["'sources+': ['nope.c']", "No rule to make target '../nope.c', needed by 'Release/obj.target/a/nope.o'"],
    ["'defines': ['<!@(echo \\\\\")']", 'No closing quotation in "'],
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
    [["configure"], { CC: "nope" }, "The compiler nope was not found"],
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
      ["'cflags': ['$(shell echo x)']", "$(shell echo x) in -Wall -fPIC $(shell echo x) -O0 is not supported"],
      ["'configurations': { 'Release': { 'ldflags': ['$@'] } }", "$@ in $@ is not supported"],
      ["'cflags': ['-DA=#']", "the # in -Wall -fPIC -DA=# -O0 is not supported"],
      ["'defines': ['<|(list a b)']", "<|(list a b) in binding.gyp is not supported"],
      ["'defines': ['<!pymod_do_main(m)']", "<!pymod_do_main(m) in binding.gyp is not supported"],
      ["'include_dirs': ['<(node_gyp_dir)']", "the variable node_gyp_dir is not supported"],
      ["'conditions': [['node_gyp_dir', {}]]", "the variable node_gyp_dir is not supported"],
      ["'cflags': ['$(CC.host)']", expect.stringContaining("$(CC.host) in")],
      ["'cflags': ['$(LIBS)']", expect.stringContaining("$(LIBS) in")],
      [
        `'actions': [{ 'action_name': 'x', 'inputs': [], 'outputs': [''], 'action': ['x'] },
                     { 'action_name': 'y', 'inputs': [], 'outputs': [''], 'action': ['y'] }]`,
        "more than one rule for . is not supported",
      ],
      ["'defines': ['a' if 1 else 'b']", 'the syntax at "if" in binding.gyp is not supported'],
      ["'x': 1.5", 'the syntax at "1.5 }] }" is not supported'],
      ["'x': True", "the value True of x in binding.gyp is not supported"],
      ["'conditions': [['OS < 1', {}]]", 'ordering "linux" and 1 is not supported'],
      ["'conditions': [['1 < 2 < 3', {}]]", expect.stringContaining('the syntax at "<"')],
      ["'conditions': [['OS.title()', {}]]", expect.stringContaining(".title()")],
      ["'conditions': [['v(\"1a\")', {}]]", expect.stringContaining('the version "1a"')],
      ["'sources/': [['exclude', 'a\\\\Z']]", "the regular expression a\\Z is not supported"],
      ["'includes': ['binding.gyp']", "the cycle of includes at binding.gyp is not supported"],
      ["'variables': { 'a': 'x<(a)' }", "nesting or recursion this deep is not supported"],
      ["'product_name': 'x\\0y'", "a null byte in a string is not supported"],
      ["'product_name': '<!(printf \"x\\\\0y\")'", "a null byte in the output of /bin/sh is not supported"],
      ["'x': ['<@(_x)']", "nesting or recursion this deep is not supported"],
      ["'copies': [{ 'destination': 'x', 'files': 'y' }]", '"y" in place of a list is not supported'],
      ["'copies': [{ 'destination': '$$X', 'files': ['y'] }]", "copying ../$X/y is not supported"],
      ["'copies': [{ 'destination': 'x', 'files': ['*.so'] }]", "the wildcard in $(srcdir)/x/*.so is not supported"],
      ["'sources': ['[ab].c']", expect.stringContaining("the wildcard in")],
      [
        "'actions': [{ 'action_name': 'x', 'inputs': ['?'], 'outputs': ['x'], 'action': ['true'] }]",
        "the wildcard in $(srcdir)/? is not supported",
      ],
      ["'includes': ['/dev/zero']", expect.stringMatching(/^EFBIG: \/dev\/zero/)],
      ["'x': '<!(while :; do cat /dev/zero; done)'", expect.stringMatching(/^EFBIG/)],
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
      [["--make=gmake"], {}, "--make"],
      [["--target=0.12.18"], {}, "the target 0.12.18"],
      [["--target=20"], {}, "the target 20"],
      [["--OS=mac"], {}, "setting the variable OS"],
      [[], { GYP_DEFINES: "OS=mac" }, "setting the variable OS"],
      [["--", "-f", "ninja"], {}, "the argument -f"],
      [["--", "-Gflag"], {}, "the argument -Gflag"],
      [["-"], {}, "the argument -"],
      [[], { npm_config_nodedir: undefined, HOME: undefined, XDG_CACHE_HOME: undefined }, "running without $HOME"],
      [[], { MAKE: "gmake" }, "$MAKE"],
      [[], { MAKEFLAGS: " -- CC=x" }, "the variables in $MAKEFLAGS"],
      [[], { GYP_GENERATOR_FLAGS: "a=b" }, "$GYP_GENERATOR_FLAGS"],
      [[], { CC_host: "cc" }, "cross-compiling"],
      [[], { CXX: "g++", PREDEFINES: "#define __wasm__ 1" }, "WebAssembly"],
      [[], { CFLAGS: "$(CFLAGS)" }, "$(CFLAGS) in $(CFLAGS)"],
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
      using p = project({ ...simple, "build/Makefile": "" });
      expect((await p.gyp(["configure"])).exitCode).toBe(0);
      expect(p.built()).toEqual(["bun-gyp.json", "config.gypi"]);
      write(p.cwd, { "build/Makefile": "" });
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

  test.each([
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

  test("does not run the python3 on PATH before a file refers to it", async () => {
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

  test("builds without the link to Python if it cannot be made", async () => {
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
      expect((await p.gyp(["rebuild", "-v"], env)).stdout).toContain(" '-DX=given' ");
      const edit = (uses: string) => (write(p.cwd, { "binding.gyp": gyp(uses) }), p.touch("binding.gyp"));
      edit("Y=<(a_b)");
      expect((await p.gyp(["build", "-v"], env)).stdout).toContain(" '-DY=given' ");
      expect((await p.gyp(["build"])).stderr).toStartWith("error: the variable a_b is not supported\n");
      edit("Z");
      expect((await p.gyp(["build", "-v"])).stdout).toContain(" '-DZ' ");
    },
  );

  test.each([[["x", "node-gyp", "rebuild"]], [["install"]]])(
    "does not pass on what controls the process of bun %j",
    async args => {
      using p = project({
        ...simple,
        "a.c": '#run echo "[$BUN_OPTIONS$BUN_INSPECT_NOTIFY$NODE_CHANNEL_FD$BUN_INTERNAL_NODE_GYP_CHILD]" > ../seen\n',
      });
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      const env = { BUN_INSPECT_NOTIFY: "unix:///nope", NODE_CHANNEL_FD: "9" };
      expect((await p.bun(args, env)).exitCode).toBe(0);
      expect(p.read("seen")).toBe("[]\n");
      expect((await p.bun(args, { BUN_OPTIONS: "--smol", BUN_FEATURE_FLAG_NO_ORPHANS: "1" })).exitCode).toBe(0);
      expect(p.read("seen")).toBe("[]\n");
    },
  );

  test.each([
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

  test.each([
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

  test("says that the compiler did not list its macros", async () => {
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
    write(p.cwd, { "node_modules/.bin/node-gyp": "#!/bin/sh\ntouch handed-over\n" }, 0o755);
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
    ["flags", () => ({ sources: numbered(5000, ".cc"), cflags_cc: [long] })],
    [
      "prerequisites",
      () => ({
        sources: numbered(3000, ".c"),
        copies: [{ destination: long.slice(0, 200), files: numbered(500, "") }],
      }),
    ],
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

  test("does not exhaust the memory with the variables of make", async () => {
    using p = project(simple);
    const env = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`V${i}`, `$(V${i + 1})$(V${i + 1})`]));
    expect((await p.gyp(["configure"], { ...env, V40: long, CFLAGS: "$(V0)" })).stderr).toBe(tooLarge);
  });

  describe("runs a program as sh would", () => {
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
      expect(new Set(readFileSync(join(p.root, "parents"), "utf8").split("\n"))).toEqual(
        new Set([[bunExe(), "x", "node-gyp", "configure", "-v", ""].join("\0"), ""]),
      );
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

  describe("copies", () => {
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
      write(p.root, { "bin/node": `#!/bin/sh\necho "$2" >> ${join(p.root, "ran")}\nexec ${bunExe()} "$@"\n` }, 0o755);
      rmSync(join(p.root, "ran"), { force: true });
      const { stdout, stderr } = await p.gyp(["rebuild", "-v"], env);
      expect(stderr).toBe("");
      return {
        out: /'-DOUT=(.*?)'/.exec(stdout)![1],
        ran: readFileSync(join(p.root, "ran"), "utf8").includes("require"),
      };
    }

    test.each([
      [`node -e "require('nan')"`, "nan", nan, "../node_modules/nan"],
      [`node -e 'require("nan");'`, "nan", nan, "../node_modules/nan"],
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
      expect((await p.gyp(["rebuild", "-v", "-C", "node_modules/a"])).stdout).toContain("'-DOUT=../nan'");
    });

    test("in the nearest node_modules, behind a symlink", async () => {
      using p = project({});
      write(join(p.cwd, "node_modules/nan"), nan);
      write(join(p.root, "store/nan"), nan);
      mkdirSync(join(p.cwd, "sub/node_modules"), { recursive: true });
      symlinkSync(join(p.root, "store/nan"), join(p.cwd, "sub/node_modules/nan"));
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

  test("a checkout of Node.js as --nodedir, and the rarer inputs", async () => {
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
    expect(stdout).toContain("  g++ -DLINK_TARGET -o ");
  });

  test("ignores the bunfig.toml of the package", async () => {
    using p = project({ ...simple, "bunfig.toml": `preload = ["./nope.js"]` });
    expect(await p.gyp(["configure"])).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  test("applies BUN_OPTIONS once, and leaves it for the node-gyp package", async () => {
    using p = project({ "sub/binding.gyp": simple["binding.gyp"], "sub/a.c": "" });
    write(p.cwd, { "node_modules/.bin/node-gyp": `#!/bin/sh\necho "$BUN_OPTIONS"\n` }, 0o755);
    const env = { BUN_OPTIONS: "--cwd=sub" };
    expect(await p.gyp(["configure"], env)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(existsSync(join(p.cwd, "sub/build/config.gypi"))).toBe(true);
    expect(await p.gyp(["list"], env)).toEqual({ stdout: "--cwd=sub", stderr: "", exitCode: 0 });
  });

  test("works from an executable that is named bunx", async () => {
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
      `#!/bin/sh\necho noise\necho '${JSON.stringify({
        version: "v20.1.2",
        arch: "arm64",
        release: { name: "node" },
        config: { variables: { from: "node", ...variables }, target_defaults: { default_configuration: "Debug" } },
      })}'\n`;
    const env = { npm_config_nodedir: undefined };

    test("is the node on PATH", async () => {
      using p = project(simple);
      write(p.root, { "bin/node": node({}) }, 0o755);
      write(join(p.root, "cache/node-gyp/20.1.2"), { ...headers, installVersion: "11\n" });
      expect(await p.gyp(["configure"], env)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      expect(p.config()).toMatchObject({
        target_defaults: {
          default_configuration: "Debug",
          msvs_configuration_platform: "ARM64",
          xcode_configuration_platform: "arm64",
        },
        variables: { from: "node", target_arch: "arm64", nodedir: join(p.root, "cache/node-gyp/20.1.2") },
      });
    });

    test("is the node in node_modules/.bin for bun x", async () => {
      using p = project(simple);
      write(p.root, { "bin/node": node({ from: "PATH" }), "project/node_modules/.bin/node": node({}) }, 0o755);
      expect((await p.gyp(["configure", "--force-process-config"])).exitCode).toBe(0);
      expect(p.config().variables.from).toBe("node");
    });

    test("is Bun with --bun", async () => {
      using p = project(simple);
      write(p.root, { "bin/node": node({}) }, 0o755);
      const nodedir = join(p.root, "home/dev", process.versions.node);
      write(nodedir, { ...headers, installVersion: "12\n" });
      const result = await p.bun(["--bun", "x", "node-gyp", "configure", "--devdir=~/dev"], env);
      expect(result).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      expect(Object.entries(p.config().variables)).toEqual([
        ...Object.entries(process.config.variables).map(([name, it]) => [name, typeof it === "boolean" ? `${it}` : it]),
        ["nodedir", nodedir],
        ["python", "python"],
        ["standalone_static_library", 1],
      ]);
    });

    test("is Bun with --bun and --no-orphans", async () => {
      using p = project({ "sub/package.json": "{}", "sub/binding.gyp": simple["binding.gyp"] });
      write(p.root, { "bin/node": node({}) }, 0o755);
      const env = { BUN_OPTIONS: "--bun --cwd=sub", BUN_FEATURE_FLAG_NO_ORPHANS: "1" };
      expect((await p.gyp(["configure", "--force-process-config"], env)).exitCode).toBe(0);
      expect(p.read("sub/build/config.gypi")).toContain(`"node_module_version": ${process.versions.modules},`);
    });

    test("is Bun with --bun in BUN_OPTIONS", async () => {
      const scripts = { install: "node-gyp configure --force-process-config" };
      using p = project({ ...simple, "package.json": JSON.stringify({ scripts }) });
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      write(p.root, { "bin/node": node({}) }, 0o755);
      symlinkSync(bunExe(), join(p.root, "bin/bun"));
      expect((await p.install([], { BUN_OPTIONS: "--bun" })).exitCode).toBe(0);
      expect(p.config().variables.node_module_version).toBe(Number(process.versions.modules));
    });

    test("is Bun with --bun in an install script", async () => {
      const scripts = { install: `'${bunExe()}' --bun x node-gyp configure --force-process-config` };
      using p = project({ ...simple, "package.json": JSON.stringify({ scripts }) });
      write(p.root, { "bin/node": node({}) }, 0o755);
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
      write(p.root, { "bin/node": node({ use_prefix_to_find_headers: true, node_prefix: prefix }) }, 0o755);
      write(prefix, {
        "include/node/node_version.h":
          "#define NODE_MAJOR_VERSION 20\n#define NODE_MINOR_VERSION 1\n#define NODE_PATCH_VERSION 2\n",
      });
      expect(await p.gyp(["configure"], env)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      expect(p.config().variables).toMatchObject({ from: "headers", nodedir: prefix });
      expect((await p.gyp(["configure", "--force-process-config"], env)).exitCode).toBe(0);
      expect(p.config().variables).toMatchObject({ from: "node", nodedir: prefix });

      const other = join(p.root, "cache/node-gyp/20.1.3");
      write(other, { ...headers, installVersion: "11\n" });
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

    function serve(
      tarball: Uint8Array,
      { sum = Bun.SHA256.hash(tarball, "hex"), failures = 0, status = 503 } = {},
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
          if (pathname !== tarballPath) return new Response(`0 other\n${sum}  ./node-v20.1.2-headers.tar.gz\n`);
          return failures-- > 0 ? new Response("", { status }) : new Response(tarball);
        },
      });
      return Object.assign(server, { requests });
    }
    const cached = (p: { root: string }) =>
      existsSync(join(p.root, "cache")) ? [...new Bun.Glob("**").scanSync(join(p.root, "cache/node-gyp"))].sort() : [];
    const installed = [...Object.keys(headers).sort(), "installVersion"].map(name => "20.1.2/" + name);

    test.each(["npm_config_dist_url", "npm_config_disturl", "NODEJS_ORG_MIRROR"])(
      "are downloaded once from %s",
      async name => {
        using p = project(simple);
        await using server = serve(await pack({ ...headers, "README.md": "" }));
        for (let i = 0; i < 2; i++)
          expect((await p.gyp(["configure"], { ...env, [name]: server.url.href })).exitCode).toBe(0);
        expect(server.requests.sort()).toEqual(["/v20.1.2/SHASUMS256.txt", tarballPath]);
        expect(cached(p)).toEqual(installed);
        expect(readFileSync(join(p.root, "cache/node-gyp/20.1.2/installVersion"), "utf8")).toBe("11\n");
      },
    );

    test("are downloaded from where the runtime says", async () => {
      using p = project(simple);
      await using server = serve(await pack(headers));
      const release = { name: "fork", headersUrl: new URL(tarballPath, server.url).href };
      const runtime = { version: "v20.1.2", arch: "x64", release, config: { variables: {} } };
      write(p.root, { "bin/node": `#!/bin/sh\necho '${JSON.stringify(runtime)}'\n` }, 0o755);
      expect((await p.gyp(["configure"], env)).exitCode).toBe(0);
      expect(cached(p)).toEqual(installed.map(name => "fork-" + name));
    });

    test("replace an older install", async () => {
      using p = project(simple);
      write(join(p.root, "cache/node-gyp/20.1.2"), { "include/node/common.gypi": "broken", "installVersion": "9\n" });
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
        stderr: "Downloading node-v20.1.2-headers.tar.gz\nDownloading SHASUMS256.txt",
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

    test("are only the regular files of a tarball", async () => {
      using p = project(simple);
      write(join(p.root, "node"), headers);
      symlinkSync("/etc/passwd", join(p.root, "node/link.h"));
      expect(await Bun.spawn(["tar", "cf", "headers.tar", "node"], { cwd: p.root }).exited).toBe(0);
      expect((await p.gyp(["configure", "--tarball", join(p.root, "headers.tar")], env)).exitCode).toBe(0);
      expect(readdirSync(join(p.root, "cache/node-gyp/20.1.2")).sort()).toEqual(["include", "installVersion"]);
    });

    test("come from --tarball every time", async () => {
      using p = project(simple);
      write(join(p.root, "cache/node-gyp/20.1.2"), { "include/node/common.gypi": "broken", "installVersion": "11\n" });
      writeFileSync(join(p.root, "headers.tgz"), await pack(headers));
      const result = await p.gyp(["configure", "--tarball", join(p.root, "headers.tgz")], env);
      expect(result).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    });

    test("do not count as installed after an install that failed", async () => {
      using p = project(simple);
      write(join(p.root, "cache/node-gyp/20.1.2"), { "z.h/in the way": "", "installVersion": "11\n" });
      writeFileSync(join(p.root, "headers.tgz"), await pack({ "a.h": "", "z.h": "" }));
      await p.gyp(["configure", "--tarball", join(p.root, "headers.tgz")], env);
      expect(cached(p)).toEqual(["20.1.2/a.h", "20.1.2/z.h/in the way"]);
    });

    test("of a prerelease are in the whole tarball", async () => {
      using p = project(simple);
      await using server = serve(await pack(headers));
      await p.gyp(["configure", "--dist-url", server.url.href], { ...env, npm_config_target: "28.0.0-beta.1" });
      expect(server.requests).toContain("/v28.0.0-beta.1/node-v28.0.0-beta.1.tar.gz");
    });

    // The default store only loads the files in $SSL_CERT_DIR that are named after a hash.
    test("come from a server that the CA store of bun x trusts", async () => {
      using p = project({ ...simple, "certs/ca.pem": tls.cert });
      await using server = serve(await pack(headers), {}, { tls });
      const args = ["node-gyp", "configure", "--dist-url", server.url.href];
      const withStore = { ...env, SSL_CERT_DIR: join(p.cwd, "certs"), NODE_USE_SYSTEM_CA: undefined };
      expect((await p.bun(["x", ...args], withStore)).stdout).toStartWith("the package: ");
      for (const BUN_FEATURE_FLAG_NO_ORPHANS of [undefined, "1"]) {
        rmSync(join(p.root, "cache"), { recursive: true });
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
      await addDependencies(p, { one: simple, two: simple, three: { ...simple, scripts: "true && node-gyp rebuild" } });
      const { exitCode } = await p.install([], { ...env, npm_config_dist_url: server.url.href });
      expect({ requests: server.requests, exitCode }).toEqual({
        requests: [tarballPath, "/v20.1.2/SHASUMS256.txt"],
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

    test.skipIf(isRoot)("do not go into a package that was removed in the meantime", async () => {
      using p = project(simple);
      mkdirSync(join(p.root, "cache"), 0o555);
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

    test.skipIf(isRoot)("go into build/ when the cache is read-only", async () => {
      using p = project(simple);
      mkdirSync(join(p.root, "cache"));
      chmodSync(join(p.root, "cache"), 0o555);
      await using server = serve(await pack(headers));
      const { stderr, exitCode } = await p.gyp(["configure", "--dist-url", server.url.href], env);
      expect(stderr.split("\n").at(-1)).toBe(
        'warn: "<dir>/cache/node-gyp" is not writable, so the headers go into "<dir>/project/build/node-gyp/20.1.2"',
      );
      expect(p.config().variables.nodedir).toBe(join(p.cwd, "build/node-gyp/20.1.2"));
      expect(exitCode).toBe(0);
    });
  });

  describe("bun install", () => {
    const parents = (p: { root: string }) => readFileSync(join(p.root, "parents"), "utf8").replaceAll("\0", " ");

    test("builds the binding.gyp of the project in its own process", async () => {
      using p = project(simple);
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      const { stdout, stderr, exitCode } = await p.install([], { PARENTS: join(p.root, "parents") });
      expect(stderr).toContain("$ node-gyp rebuild");
      expect(stdout).toContain("  CC(target) Release/obj.target/a/a.o\n");
      expect(parents(p)).toBe(`${bunExe()} install \n${bunExe()} install \n`);
      expect(statSync(join(p.cwd, "build/Release/a.node")).isFile()).toBe(true);
      expect(exitCode).toBe(0);
    });

    test.each([
      [undefined, [], {}, "install"],
      ["node-gyp configure 'build'", [], {}, "install"],
      [undefined, ["--silent"], {}, "install --silent"],
      [undefined, ["--verbose"], {}, "install --verbose"],
      ["false || node-gyp rebuild", [], {}, "x --silent node-gyp rebuild"],
      [undefined, [], { BUN_FEATURE_FLAG_DISABLE_MEMFD: "1" }, "x --silent node-gyp rebuild"],
      [undefined, [], { BUN_FEATURE_FLAG_NO_ORPHANS: "1" }, "x node-gyp rebuild"],
      [undefined, [], { BASH_ENV: "/dev/null" }, "x --silent node-gyp rebuild"],
      [undefined, [], { BUN_OPTIONS: "" }, "install"],
    ])("runs the compiler for the script %j with %j %j from bun %s", async (scripts, args, env, parent) => {
      using p = project({});
      await addDependencies(p, { native: { ...simple, scripts } as Package });
      const { stdout, exitCode } = await p.install(args, { ...env, PARENTS: join(p.root, "parents") });
      expect(parents(p).replaceAll(/^\S+ /gm, "")).toBe(`${parent} \n${parent} \n`);
      expect(stdout.includes("CC(target)")).toBe(args[0] === "--verbose");
      expect(exitCode).toBe(0);
    });

    test.each([
      ["the project", "typed"],
      ["a dependency", ""],
    ])("gives the commands of %s the input %j", async (owner, expected) => {
      using p = project({});
      const files = { ...simple, "binding.gyp": target(`'x': '<!(cat > ${join(p.root, "input")})'`) };
      await addDependencies(p, owner === "a dependency" ? { native: files } : {});
      if (owner === "the project") write(p.cwd, files);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "install"],
        cwd: p.cwd,
        env: { ...p.env, BUN_INSTALL_CACHE_DIR: join(p.root, "install-cache") },
        stdio: [Buffer.from("typed"), "ignore", "ignore"],
      });
      expect(await proc.exited).toBe(0);
      expect(readFileSync(join(p.root, "input"), "utf8")).toBe(expected);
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
      expect(p.read("log")).toBe("pre\ncompile\npost\n");
    });

    test.each([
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

    test("is not held up by a daemon that the compiler starts", async () => {
      using p = project({});
      const fifo = join(p.root, "fifo");
      await mkfifo(fifo);
      // Closing it ends the daemon.
      await using _ = await open(fifo, "r+");
      await addDependencies(p, { native: { ...simple, "a.c": `#run exec 3< ${fifo}; cat <&3 &\n` } });
      expect((await p.install([])).exitCode).toBe(0);
    });

    test("expands $(PWD) to the directory of the package", async () => {
      using p = project({});
      await addDependencies(p, { native: { ...simple, "binding.gyp": target("'include_dirs': ['$(PWD)/x']") } });
      const { stdout } = await p.install(["--verbose"], { V: "1", PWD: p.cwd });
      expect(stdout).toContain(" -I<dir>/project/node_modules/native/x ");
    });

    test("has the programs of the directory that a script runs bun x in", async () => {
      const scripts = { postinstall: `cd native && '${bunExe()}' x node-gyp configure` };
      using p = project({
        "package.json": JSON.stringify({ scripts }),
        "native/binding.gyp": target("'x': '<!(tool)'"),
      });
      write(p.cwd, { "native/package.json": "{}", "native/node_modules/.bin/tool": "#!/bin/sh\n" }, 0o755);
      expect((await p.install([])).exitCode).toBe(0);
    });

    test("takes the compilers with it when it is killed", async () => {
      using p = project(simple);
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      await mkfifo(join(p.root, "never"));
      write(p.root, { "bin/cc": `#!/bin/sh\necho started\nread line < ${p.root}/never\n` }, 0o755);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "install"],
        cwd: p.cwd,
        env: p.env,
        stderr: "ignore",
      });
      expect(await killOnceStarted(proc, "SIGKILL")).toContain("started");
    });

    test("stops the other builds when one fails", async () => {
      using p = project({});
      const [started, never] = [join(p.root, "started"), join(p.root, "never")];
      await mkfifo(started, never);
      write(p.root, { "bin/slow-cc": `#!/bin/sh\necho > ${started}\nread line < ${never}\n` }, 0o755);
      await addDependencies(p, {
        slow: { ...simple, scripts: "node-gyp configure build CC=slow-cc" },
        fails: { ...simple, "a.c": `#run cat ${started}; exit 1\n` },
      });
      // With --verbose the compilers have the pipes, so this waits for them too.
      const { stderr, exitCode } = await p.install(["--verbose", "--concurrent-scripts=2"], { JOBS: "2" });
      expect(stderr).toContain('error: install script from "fails" exited with 1');
      expect(readdirSync(join(p.cwd, "node_modules"))).toEqual([]);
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
        const native = { ...simple, "binding.gyp": target(`'defines': ['<!(touch ${join(p.root, "ran")})']`) };
        await addDependencies(p, { native }, { trustedDependencies: trusted });
        const { exitCode } = await p.install(["--linker", linker, ...flags]);
        expect({ ran: existsSync(join(p.root, "ran")), exitCode }).toEqual({ ran: runs, exitCode: 0 });
      });

      test.each([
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
        expect(stderr).toContain(
          "  CC(target) Release/obj.target/a/a.o\n../a.c: error: broken\n" +
            "error: CC(target) Release/obj.target/a/a.o failed with exit code 1\n\n" +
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
        const gyp = target(`'defines': ['<!(echo ran >> ${log})'], 'toolset': 'host'`);
        await addDependencies(p, { native: { ...simple, "binding.gyp": gyp } });
        write(p.root, { "node_modules/.bin/node-gyp": `#!/bin/sh\necho "the package: $*" >&2\nexit 7\n` }, 0o755);
        const { stderr, exitCode } = await p.install(["--linker", linker]);
        expect(stderr).toContain(
          "note: using the node-gyp package: the toolset of target a is not supported\nthe package: rebuild\n\n" +
            'error: install script from "native" exited with 7',
        );
        expect(readFileSync(log, "utf8")).toBe("ran\n");
        expect(exitCode).toBe(7);
      });
    });
  });

  const [cc, cxx] = [Bun.which("cc"), Bun.which("c++")];
  test.skipIf(!cc || !cxx)("an addon that the system compiler built loads", async () => {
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
