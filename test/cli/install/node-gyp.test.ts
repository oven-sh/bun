import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isRoot, tempDir, tls } from "harness";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

// Logs nothing: the tests read the commands from `--verbose`. What it "links" writes a C file when it runs.
const fakeCompiler = `#!/bin/sh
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
    { "cc": fakeCompiler, "g++": fakeCompiler, "ar": `#!/bin/sh\ncat "\${3#@}" > "$2"\n` },
    0o755,
  );
  for (const tool of ["sh", "ln", "rm", "cp", "touch", "mkdir", "cat", "echo", "chmod", "basename", "mkfifo"]) {
    symlinkSync(Bun.which(tool)!, join(root, "bin", tool));
  }

  const baseEnv = {
    ...Object.fromEntries(
      Object.entries(bunEnv).filter(
        ([name]) => !/^(npm_|GYP_|MAKE|JOBS$|V$|PYTHON$|.*FLAGS$|CC$|CXX$|AR$|LINK$)/i.test(name),
      ),
    ),
    PATH: join(root, "bin"),
    HOME: join(root, "home"),
    XDG_CACHE_HOME: join(root, "cache"),
    BUN_FEATURE_FLAG_EXPERIMENTAL_NODE_GYP: "1",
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
    bun,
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
          env_opt: "package",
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
      expect(Bun.spawnSync(["mkfifo", join(p.cwd, "fifo")]).exitCode).toBe(0);
      const { stderr, exitCode } = await p.gyp(["rebuild", ...args], env);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(p.read("got")).toBe("\n");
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
      ["'x': True", "the value true of x in binding.gyp is not supported"],
      ["'conditions': [['OS < 1', {}]]", 'ordering "linux" and 1 is not supported'],
      ["'conditions': [['1 < 2 < 3', {}]]", expect.stringContaining('the syntax at "<"')],
      ["'conditions': [['OS.title()', {}]]", expect.stringContaining(".title()")],
      ["'conditions': [['v(\"1a\")', {}]]", expect.stringContaining('the version "1a"')],
      ["'sources/': [['exclude', 'a\\\\Z']]", expect.stringContaining("Invalid regular expression")],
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
      [["--", "-f", "ninja"], {}, "the arguments -f ninja"],
      [["--", "-Gflag"], {}, "the arguments -Gflag"],
      [["--noproxy=a"], { npm_config_nodedir: undefined }, "--noproxy"],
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
          "error: the argument obj=x is not supported\nnote: run `node-gyp configure` in the same command as `build`",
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
        target_defaults: { default_configuration: "Debug" },
        variables: { from: "node", target_arch: "arm64", nodedir: join(p.root, "cache/node-gyp/20.1.2") },
      });
    });

    test("is Bun with --bun", async () => {
      using p = project(simple);
      write(p.root, { "bin/node": node({}) }, 0o755);
      const nodedir = join(p.root, "home/dev", process.versions.node);
      write(nodedir, { ...headers, installVersion: "12\n" });
      const result = await p.bun(["--bun", "x", "node-gyp", "configure", "--devdir=~/dev"], env);
      expect(result).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      expect(p.config().variables).toMatchObject({
        node_module_version: Number(process.versions.modules),
        target_arch: process.arch,
        nodedir,
      });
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
        stderr: expect.stringMatching(
          /^Downloading node-v20\.1\.2-headers\.tar\.gz\nDownloading SHASUMS256\.txt\nerror: Could not download (node-v20\.1\.2-headers\.tar\.gz|SHASUMS256\.txt): Malformed_HTTP_Response$/,
        ),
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

    test("are left to the node-gyp package with a space after --disturl", async () => {
      using p = project(simple);
      const { stderr } = await p.gyp(["rebuild", "--disturl", "http://someone:hun/ter2@host"], env);
      expect(stderr).toBe("note: using the node-gyp package: the arguments http://***@host is not supported");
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
      expect((await p.bun(["x", ...args], withStore)).exitCode).toBe(1);
      expect((await p.bun(["x", "--use-system-ca", ...args], withStore)).exitCode).toBe(0);
    });

    test("come through --proxy", async () => {
      using p = project(simple);
      await using proxy = serve(await pack(headers));
      const args = ["configure", "--dist-url=http://headers.invalid", "--proxy", proxy.url.href];
      expect((await p.gyp(args, env)).exitCode).toBe(0);
      expect(cached(p)).toEqual(installed);
    });

    test("need --cafile from a server with its own certificate", async () => {
      using p = project({ ...simple, "ca.pem": tls.cert });
      await using server = serve(await pack(headers), {}, { tls });
      const args = ["configure", "--dist-url", server.url.href];
      expect((await p.gyp(args, env)).exitCode).toBe(1);
      expect(server.requests).toEqual([]);
      expect((await p.gyp([...args, "--cafile=ca.pem"], env)).exitCode).toBe(0);
    });

    test.skipIf(isRoot)("go into build/ when the cache is read-only", async () => {
      using p = project(simple);
      mkdirSync(join(p.root, "cache"));
      chmodSync(join(p.root, "cache"), 0o555);
      await using server = serve(await pack(headers));
      expect((await p.gyp(["configure", "--dist-url", server.url.href], env)).exitCode).toBe(0);
      expect(p.config().variables.nodedir).toBe(join(p.cwd, "build/node-gyp/20.1.2"));
    });
  });

  test("bun install builds a binding.gyp", async () => {
    using p = project(simple);
    rmSync(join(p.cwd, "node_modules"), { recursive: true });
    const { stderr, exitCode } = await p.bun(["install"], { BUN_CONFIG_REGISTRY: "http://127.0.0.1:1" });
    expect(stderr).toContain("$ node-gyp rebuild");
    expect(statSync(join(p.cwd, "build/Release/a.node")).isFile()).toBe(true);
    expect(exitCode).toBe(0);
  });

  describe.each(["hoisted", "isolated"])("bun install --linker %s", linker => {
    test.each([
      [[], [], false],
      [["native"], ["--ignore-scripts"], false],
      [["native"], [], true],
    ])("with trustedDependencies %j and %j runs the commands of a dependency: %p", async (trusted, flags, runs) => {
      using p = project({
        "package.json": JSON.stringify({ dependencies: { native: "file:native.tgz" }, trustedDependencies: trusted }),
      });
      rmSync(join(p.cwd, "node_modules"), { recursive: true });
      const native = new Bun.Archive(
        {
          "package/package.json": JSON.stringify({ name: "native", version: "1.0.0" }),
          "package/binding.gyp": target(`'defines': ['<!(touch ${join(p.root, "ran")})']`),
          "package/a.c": "",
        },
        { compress: "gzip" },
      );
      writeFileSync(join(p.cwd, "native.tgz"), await native.bytes());
      const { exitCode } = await p.bun(["install", "--linker", linker, ...flags], {
        BUN_INSTALL_CACHE_DIR: join(p.root, "install-cache"),
      });
      expect({ ran: existsSync(join(p.root, "ran")), exitCode }).toEqual({ ran: runs, exitCode: 0 });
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
