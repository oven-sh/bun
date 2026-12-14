import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isArm64,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isMusl,
  isWindows,
  normalizeBunSnapshot,
  tempDir,
} from "harness";
import { mkfifo } from "mkfifo";
import { appendFileSync, chmodSync, cpSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";

const isSupported = isLinux || isMacOS || isWindows;
const otherProcessor =
  (isWindows ? "windows" : process.platform) + (isArm64 ? "-x64" : "-arm64") + (isMusl ? "-musl" : "");
const executable = isWindows ? "./out.exe" : "./out";

async function spawn(cmd: string[], cwd: string, env = {}) {
  // What recurses deeply has to notice, and the stack may have no limit.
  if (isLinux) cmd = ["sh", "-c", 'ulimit -S -s 8192; exec "$@"', "sh", ...cmd];
  await using proc = Bun.spawn({ cmd, cwd, env: { ...bunEnv, ...env }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return {
    stdout: normalizeBunSnapshot(stdout, cwd),
    stderr: normalizeBunSnapshot(stderr, cwd),
    exitCode,
    signalCode: proc.signalCode,
  };
}

async function run(files: Record<string, string>, ...args: string[]) {
  using dir = tempDir("import-c", files);
  return await spawn([bunExe(), ...args], String(dir));
}

const add = "int add(int a, int b) { return a + b; }";

const asLeftByParent = `
  #include <fcntl.h>
  #include <stdio.h>
  #include <string.h>
  __attribute__((constructor)) static void start(int argc, char **argv) { printf("%d %s ", argc, argv[argc - 1]); }
  int main(int argc, char **argv) {
    printf("%d %d %d", argv[1] == argv[0] + strlen(argv[0]) + 1, fcntl(0, F_GETFD), fcntl(7, F_GETFD));
  }`;

test.concurrent('with { type: "file" } imports the path', async () => {
  const { stdout, exitCode } = await run(
    { "add.c": add, "index.js": `import path from "./add.c" with { type: "file" }; console.log(path);` },
    "index.js",
  );
  expect(stdout).toBe("<dir>/add.c");
  expect(exitCode).toBe(0);
});

test.concurrent("HTML and CSS refer to a C file as to any other", async () => {
  using dir = tempDir("c-as-asset", {
    "add.c": add,
    "index.html": `<link rel="stylesheet" href="./index.css"><img src="./add.c">`,
    "index.css": `a { background: url(./add.c) }`,
  });
  const { exitCode, stderr } = await spawn([bunExe(), "build", "index.html", "--outdir=out"], String(dir));
  expect(stderr).not.toContain("error");
  const asset = readdirSync(join(String(dir), "out")).find(name => name.endsWith(".c"))!;
  expect(await Bun.file(join(String(dir), "out", asset)).text()).toBe(add);
  expect(exitCode).toBe(0);
});

test.skipIf(isSupported)("other platforms say how to get the path", async () => {
  const { stderr, exitCode } = await run({ "add.c": add, "index.js": `import "./add.c";` }, "index.js");
  expect(stderr).toContain('with { type: "file" }');
  expect(exitCode).toBe(1);
});

describe.skipIf(!isSupported).concurrent("import", () => {
  test("__BUNC__ has the version", async () => {
    const [major, minor, patch] = Bun.version.split(/[.-]/).map(Number);
    using dir = tempDir("import-c", {
      "a.c": `#pragma comment(lib, "b.S")\nextern int b;\n#if __BUNC__ > 1000000\nint f(void) { return b == __BUNC__ ? b : 0; }\n#endif`,
      "b.S": `.data\n.balign 4\n.globl b, _b\nb: _b: .long __BUNC__\n`,
      "index.js": `console.log(require("./a.c").f());`,
    });
    const expected = { stdout: String(major * 1_000_000 + minor * 1000 + patch), stderr: "", exitCode: 0 };
    expect(await spawn([bunExe(), "index.js"], String(dir))).toMatchObject(expected);
    const built = await spawn([bunExe(), "build", "--target=bun", "index.js", "--outdir=out"], String(dir));
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await spawn([bunExe(), "out/index.js"], String(dir))).toMatchObject(expected);
  });

  test("what assembly defines and C declares", async () => {
    const define = (name: string, value: number) =>
      `.globl ${name}\n${name}: ${isArm64 ? `mov w0, #${value}` : `movl $${value}, %eax`}\nret\n`;
    const prefix = isMacOS ? "_" : "";
    const files = {
      "a.c": `#pragma comment(lib, "b.s")\nasm(${JSON.stringify(define(prefix + "a", 1))});\nint a(void), b(void);`,
      "b.s": define(prefix + "b", 2) + define(prefix + "c", 3),
      "main.c": `#pragma comment(lib, "main.s")`,
      "main.s": define(prefix + "main", 4),
      "index.js": `import * as c from "./a.c"; console.log(c.a(), c.b(), c.c);`,
    };
    expect(await run(files, "index.js")).toMatchObject({ stdout: "1 2 undefined", stderr: "", exitCode: 0 });
    expect(await run(files, "main.c")).toMatchObject({ stdout: "", stderr: "", exitCode: 4 });
  });

  test.each([
    ["named", `import { add } from "./add.c"; console.log(add(1, 2));`],
    ["namespace", `import * as c from "./add.c"; console.log(c.add(1, 2));`],
    ["default", `import c from "./add.c"; console.log(c.add(1, 2));`],
    ["dynamic", `console.log((await import("./add.c")).add(1, 2));`],
    ["require", `console.log(require("./add.c").add(1, 2));`],
    ["attribute", `import { add } from "./add.txt" with { type: "c" }; console.log(add(1, 2));`],
    [
      "plugin",
      `Bun.plugin({ name: "c", setup(build) {
         build.onLoad({ filter: /\\.txt$/ }, () => ({ loader: "c", contents: "int add(int a, int b) { return a + b; }" }));
       } });
       console.log(require("./add.txt").add(1, 2));`,
    ],
  ])("%s", async (_, index) => {
    const { stdout, stderr, exitCode } = await run({ "add.c": add, "add.txt": add, "index.js": index }, "index.js");
    expect(stderr).toBe("");
    expect(stdout).toBe("3");
    expect(exitCode).toBe(0);
  });

  test("signatures come from the declarations", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "types.c": `
          #include <stdbool.h>
          #include <stdint.h>
          #include <string.h>
          enum color { red, green = 7 };
          int8_t i8(int8_t x) { return x - 1; }
          uint8_t u8(uint8_t x) { return x + 1; }
          int16_t i16(int16_t x) { return x - 1; }
          uint16_t u16(uint16_t x) { return x + 1; }
          int32_t i32(int32_t x) { return -x; }
          uint32_t u32(uint32_t x) { return ~x; }
          int64_t i64(int64_t x) { return -x; }
          uint64_t u64(uint64_t x) { return x << 1; }
          float f32(float x) { return x / 2; }
          double f64(double x) { return x / 3; }
          bool negate(bool x) { return !x; }
          enum color next(enum color x) { return x == red ? green : red; }
          size_t length(const char *s) { return strlen(s); }
          const char *text(int none) { return none ? 0 : "h\\xc3\\xa9llo"; }
          void fill(uint8_t bytes[], int n) { memset(bytes, 9, n); }
          void *same(void *p) { return p; }
          int apply(int (*f)(int), int x) { return f ? f(x) : -1; }
          double mixed(int a, double b, long c, float d, int e, int f, int g, int h, int i, double j) { return a + b + c + d + e + f + g + h + i + j; }
          int old_style(a, b, c) char a; float b; _Float32 c; { return a + b * c; }
          static int hidden(void) { return 1; }
          inline int only_inline(void) { return hidden(); }
          int declared(void);
          int variable = 1;
        `,
        "index.js": `
          import * as c from "./types.c";
          import { JSCallback } from "bun:ffi";
          const bytes = new Uint8Array(4);
          const twice = new JSCallback(x => x * 2, { args: ["int"], returns: "int" });
          console.log(JSON.stringify({
            names: Object.keys(c).join(" "),
            narrow: [c.i8(-128), c.u8(255), c.i16(-32768), c.u16(65535)],
            words: [c.i32(5), c.u32(0), c.i64(5), String(c.i64(2n ** 62n)), c.u64(4), String(c.u64(2n ** 62n))],
            floats: [c.f32(3), c.f64(1)],
            others: [c.negate(false), c.next(0), c.length("héllo"), c.text(0), c.text(1), c.same(null), c.same(4096)],
            fill: [c.fill(bytes, 3) === undefined, ...bytes],
            calls: [c.apply(twice, 21), c.apply(null, 21), c.mixed(1, 2.5, 3, 4.5, 5, 6, 7, 8, 9, 10.25), c.old_style(1, 1.5, 2)],
            function: [c.mixed.name, c.mixed.length],
          }, null, 1).replace(/\\n  +/g, " "));
          twice.close();
        `,
      },
      "index.js",
    );
    expect(stderr).toBe("");
    expect(stdout).toMatchInlineSnapshot(`
      "{
       "names": "apply default f32 f64 fill i16 i32 i64 i8 length mixed negate next old_style same text u16 u32 u64 u8",
       "narrow": [ 127, 0, 32767, 0
       ],
       "words": [ -5, 4294967295, -5, "-4611686018427387904", 8, "9223372036854775808"
       ],
       "floats": [ 1.5, 0.3333333333333333
       ],
       "others": [ true, 7, 6, "héllo", null, null, 4096
       ],
       "fill": [ true, 9, 9, 9, 0
       ],
       "calls": [ 42, -1, 56.25, 4
       ],
       "function": [ "mixed", 10
       ]
      }"
    `);
    expect(exitCode).toBe(0);
  });

  test.skipIf(!isLinux)("labels that are no names for properties are left out", async () => {
    const files = {
      "f.c": String.raw`int a(void) { return 1; } int b(void) asm("0"), c(void) asm("\xff"); int b(void) { return 2; } int c(void) { return 3; }`,
      "index.js": `console.log(Object.keys(require("./f.c")).join())`,
    };
    expect(await run(files, "index.js")).toMatchObject({ stdout: "a", stderr: "", exitCode: 0 });
  });

  test.skipIf(isWindows)("a library uses up the keys of threads", async () => {
    const files = {
      "f.c": `#include <pthread.h>
        static void *same(void *it) { return it; }
        int f(void) {
          static pthread_key_t keys[4096];
          pthread_t thread;
          int count = 0;
          while (!pthread_key_create(keys + count, 0)) count++;
          int error = pthread_create(&thread, 0, same, 0) || pthread_join(thread, 0);
          while (count) pthread_key_delete(keys[--count]);
          return error;
        }`,
      "index.js": `console.log(require("./f.c").f())`,
    };
    expect(await run(files, "index.js")).toMatchObject({ stdout: "0", stderr: "", exitCode: 0 });
  });

  test("a signature that JavaScript cannot call throws at the call", async () => {
    const { stdout, exitCode } = await run(
      {
        "a.c": `
          struct point { int x, y; };
          struct point returns(void) { return (struct point){ 1, 2 }; }
          int takes(struct point p) { return p.x; }
          __int128 wide(void) { return 1; }
          int variadic(int n, ...) { return n; }
          int many(${Array.from({ length: 33 }, (_, i) => "int p" + i)}) { return p0; }
          int most(${Array.from({ length: 32 }, (_, i) => "int p" + i)}) { return p31; }
        `,
        "index.js": `
          const { most, ...others } = require("./a.c");
          for (const f of Object.values(others)) try { f(); } catch (e) { console.log(f.name, e.name, e.message); }
          console.log(most(...Array.from({ length: 32 }, (_, i) => i)));
        `,
      },
      "index.js",
    );
    expect(stdout).toMatchInlineSnapshot(`
      "returns TypeError This C function cannot be called from JavaScript yet, because it returns a struct, a union, a long double or a 128-bit integer
      takes TypeError This C function cannot be called from JavaScript yet, because it takes a struct, a union, a long double or a 128-bit integer
      wide TypeError This C function cannot be called from JavaScript yet, because it returns a struct, a union, a long double or a 128-bit integer
      variadic TypeError This C function cannot be called from JavaScript yet, because it takes a variable number of arguments
      many TypeError This C function cannot be called from JavaScript yet, because it has more than 32 parameters
      31"
    `);
    expect(exitCode).toBe(0);
  });

  test("constructors run at the import, atexit handlers and destructors at the exit", async () => {
    const { stdout, exitCode } = await run(
      {
        "a.c": `
          #include <stdio.h>
          #include <stdlib.h>
          static void first(void) { puts("registered first"); }
          static void second(void) { puts("registered second"); }
          __attribute__((constructor)) static void start(void) { puts("constructor"); atexit(first); atexit(second); }
          __attribute__((destructor)) static void stop(void) { puts("destructor"); }
          int main(void) { puts("main is not called"); }
        `,
        "index.js": `import "./a.c"; console.log("imported");`,
      },
      "index.js",
    );
    expect(stdout).toMatchInlineSnapshot(`
      "constructor
      imported
      registered second
      registered first
      destructor"
    `);
    expect(exitCode).toBe(0);
  });

  test("workers share the variables of a file", async () => {
    const { stdout, exitCode } = await run(
      {
        "counter.c": `
          static _Atomic long shared; static _Thread_local long own = 100;
          long bump(int n) { for (int i = 0; i < n; i++) shared++, own++; return own; }
          long total(void) { return shared; }
        `,
        "worker.js": `import { bump } from "./counter.c"; postMessage(bump(100000));`,
        "index.js": `
          const results = await Promise.all([0, 1, 2].map(() => new Promise(resolve => {
            new Worker("./worker.js").onmessage = event => resolve(event.data);
          })));
          const { bump, total } = require("./counter.c");
          console.log(results, bump(1), total());
        `,
      },
      "index.js",
    );
    expect(stdout).toBe("[ 100100, 100100, 100100 ] 101 300001");
    expect(exitCode).toBe(0);
  });

  test("a worker does not run main()", async () => {
    const { stdout, exitCode } = await run(
      {
        "main.c": `#include <stdio.h>\nint main(void) { puts("main"); return 3; }`,
        "index.js": `new Worker("./main.c").addEventListener("close", event => console.log(event.code));`,
      },
      "index.js",
    );
    expect(stdout).toBe("0");
    expect(exitCode).toBe(0);
  });

  test.each([
    ["--no-ffi-cc", "index.js"],
    ["--no-addons", "index.js"],
    ["--no-ffi-cc", "main.c"],
    ["--no-addons", "main.c"],
  ])("%s %s throws", async (flag, file) => {
    const files = { "main.c": "int main(void) { return 3; }", "index.js": `import "./main.c";` };
    const { stderr, exitCode } = await run(files, flag, file);
    expect(stderr).toContain("ERR_FFI_CC_DISABLED");
    expect(exitCode).toBe(1);
  });

  test.skipIf(isWindows)("a header may come in pieces", async () => {
    using dir = tempDir("c-from-pipe", { "main.c": `#include "pipe.h"` });
    mkfifo(join(String(dir), "pipe.h"));
    // More than the pipe holds, so that no read returns all of it.
    const text = Buffer.alloc(300_000, "\n") + "int main(void) { return 9; }";
    const [result] = await Promise.all([
      spawn([bunExe(), "main.c"], String(dir)),
      writeFile(join(String(dir), "pipe.h"), text),
    ]);
    expect(result).toMatchObject({ stderr: "", exitCode: 9 });
  });

  test.skipIf(isWindows).each([`#include "pipe"`, `#embed "pipe"`])("%s is read once", async directive => {
    using dir = tempDir("c-from-pipe", {
      "main.c": `int absent(void); int main(void) { return absent(); }\n${directive}`,
    });
    mkfifo(join(String(dir), "pipe"));
    const [result] = await Promise.all([
      spawn([bunExe(), "main.c"], String(dir)),
      writeFile(join(String(dir), "pipe"), ""),
    ]);
    expect(result.stderr).toContain(`undefined symbol "absent"`);
    expect(result.exitCode).toBe(1);
  });

  test
    .skipIf(isWindows)
    .each([
      "char a[64]; char a[64] __attribute__((aligned(64)));",
      "char a[64]; extern char a[] __attribute__((aligned(64)));",
      `int a = 1; extern int a __attribute__((section("${isMacOS ? "__DATA,__data" : ".data"}")));`,
      "void a(void) {} void a(void) __attribute__((aligned(16)));",
      "void a(void) {} int b(void) { return a != 0; }\n#pragma weak a",
      "static inline int b(void) { extern int a __attribute__((weak)); return !&a; } extern int a; int *c = &a;",
    ])("one attempt is enough for %s", async text => {
    using dir = tempDir("c-from-pipe", { "main.c": `#include "pipe.h"\nint main(void) { return 9; }` });
    mkfifo(join(String(dir), "pipe.h"));
    const [result] = await Promise.all([
      spawn([bunExe(), "main.c"], String(dir)),
      writeFile(join(String(dir), "pipe.h"), text),
    ]);
    expect(result).toMatchObject({ stderr: "", exitCode: 9 });
  });

  test.each([
    ["defined in it", "\n#define OPEN(n) { if (n < x) { x += n;\nOPEN(1) OPEN(2) }} }}"],
    ["defined in it that ends it", "if (x) {\n#define END return 7; } return 8; } static int other(int x) {\nEND"],
    ["that drops one", "DROP({) x = 7;"],
    ["that makes a string of one", "x += sizeof STRING({) + 1;"],
    ["that doubles one", "TWICE({) x = 7; } }"],
    ["that brings back another", `x = 7;\n#define BACK _Pragma("pop_macro(\\"DROP\\")")\nBACK DROP({)`],
  ])("the braces of a function pair up with a macro %s", async (_, statements) => {
    const source = `
      #define DROP(it)
      #define STRING(it) #it
      #define TWICE(it) it it
      static inline int f(int x) { ${statements} return x; }
      int main(void) { return f(4); }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 7 });
  });

  test.each([
    ["a loop", "while (0) absent(); for (; 0;) absent();", `__attribute__((optimize("O0")))`],
    ["a switch", "switch (sizeof(int)) { case 3 ... 4: break; default: absent(); }", `__attribute__((optimize("O0")))`],
    ["a variable", "int off = 0; if (off) absent();", ""],
    ["a call", "if (no()) absent();", ""],
    ["an argument", "unless(1);", ""],
    ["a function in a table", "table[0]();", ""],
    ["a function that calls itself", "volatile int n = 4; if (no()) absent(); if (sum(n) != 5) return 1;", ""],
  ])("what is never called may be missing, as %s tells", async (_, statements, attribute) => {
    const source = `
      void absent(void);
      static int no(void) { return 0; }
      static void unless(int is_fine) { if (!is_fine) absent(); }
      static void listed(void) { unless(1); }
      static int sum(int n) { unless(1); if (no()) absent(); return n < 2 ? 1 : sum(n - 1) + sum(n - 2); }
      void (*table[])(void) = { listed };
      ${attribute} int main(void) { ${statements} return 7; }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 7 });
  });

  test("a variable that is never read may be missing from a large file", async () => {
    const source = `extern int absent; int main(void) { int off = 0; return off ? absent : 7; }${Buffer.alloc(1 << 20, "\n")}`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 7 });
  });

  test("what a large file never calls may have errors, though it is to be inlined", async () => {
    const source = `
      #include <ctype.h>
      #if __has_include(<pthread.h>)
      #include <pthread.h>
      #endif
      int never__start_it(int x) { return x.ctors; }
      static inline __attribute__((always_inline)) int rare(int x) { return nowhere; }
      int main(int argc, char **argv) { return argc > 5 ? rare(argc) : 7; }${Buffer.alloc(1 << 20, "\n")}`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 7 });
  });

  test.each([
    [
      "has an address",
      `extern inline __attribute__((gnu_inline, always_inline)) int f(void) { return 7; }
       int main(void) { int (*volatile pointer)(void) = f; return pointer(); }`,
    ],
    [
      "passes its arguments on, and is defined below",
      `static inline __attribute__((always_inline)) int f(int n, ...);
       int main(void) { return f(5, 1, 2); }
       static inline int f(int n, ...) { return n + __builtin_va_arg_pack_len(); }`,
    ],
    [
      "is replaced below",
      `#include <stdlib.h>
       int main(void) { return atoi("1"); }
       int atoi(const char *text) { return 7; }`,
    ],
  ])("a function that is to be inlined %s", async (_, source) => {
    using dir = tempDir("c-inline", { "main.c": source });
    await spawn([bunExe(), "build", "--target=bun", "main.c", "--outdir=out"], String(dir));
    for (const entry of ["main.c", "out/main.js"])
      expect(await spawn([bunExe(), entry], String(dir))).toMatchObject({ stderr: "", exitCode: 7 });
  });

  test.skipIf(isWindows)("<tgmath.h> for a library that has none to go with the compiler", async () => {
    const source = `
      #include <math.h>
      #undef __GLIBC_MINOR__
      #include <tgmath.h>
      #if __LDBL_MANT_DIG__ > 53
      _Static_assert(sizeof sqrt(1.f64x) == 16 && sizeof sqrt(1.f64xi) == 32, "");
      #endif
      int main(void) { _Complex _Float64 z = -4; return cimag(sqrt(z)) + fabs(z + 3.f32i) + (sizeof sqrt(1.f32) != 4); }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 7 });
  });

  test("a function may begin in one header and end in another", async () => {
    const files = {
      "begin.h": "static inline int f(void) { int level = __INCLUDE_LEVEL__;",
      "end.h": "return level; }\nstatic inline int g(void) { return __INCLUDE_LEVEL__; }",
      "main.c": `#include "begin.h"\n#include "end.h"\nint main(void) { return f() * 3 + g() * 4; }`,
    };
    expect(await run(files, "main.c")).toMatchObject({ stderr: "", exitCode: 7 });
  });

  test("an error has its place in a function whose macros have been counted", async () => {
    const source = `int a = __COUNTER__;\nstatic inline int f(void) {\n  return missing;\n}\nint main(void) { return f(); }`;
    const { stderr, exitCode } = await run({ "main.c": source }, "main.c");
    expect(stderr).toContain("main.c:3:10");
    expect(exitCode).toBe(1);
  });

  test("a file is compiled again if it or a header has changed", async () => {
    const { stdout, exitCode } = await run(
      {
        "a.c": `#include "a.h"\nstatic int calls; int f(void) { return BASE + ++calls; }`,
        "a.h": `#define BASE 10`,
        "index.js": `
          const { writeFileSync } = require("fs");
          const again = () => (delete require.cache[require.resolve("./a.c")], require("./a.c").f);
          const first = again();
          console.log(first(), again()());
          writeFileSync("a.h", "#define BASE 20");
          console.log(again()(), first());
          writeFileSync("a.c", "int f(void) { return 0; }");
          console.log(again()(), first());
        `,
      },
      "index.js",
    );
    expect(stdout).toBe("11 12\n21 13\n0 14");
    expect(exitCode).toBe(0);
  });

  const fromText = `
    const urls = [URL.createObjectURL(new File([${JSON.stringify(add)}], "a.c")), "data:text/x-c," + ${JSON.stringify(add)}, "./add.c"];
    for (const url of urls) console.log(await import(url, { with: { type: "c" } }).then(it => it.add(1, 2), e => e.name));
  `;
  test.each([
    [[], "3\n3\n3"],
    [["--disallow-code-generation-from-strings"], "3\n3\n3"],
    [["--disallow-code-generation-from-strings=strict"], "EvalError\nEvalError\n3"],
  ])("blob: and data: URLs with %j", async (flags, stdout) => {
    const result = await run({ "add.c": add, "index.js": fromText }, ...flags, "index.js");
    expect(result).toMatchObject({ stdout, stderr: "", exitCode: 0 });
  });

  test("--watch knows the headers of a file that a worker has loaded first", async () => {
    using dir = tempDir("watch-c", {
      "value.h": "#define VALUE 1",
      "value.c": `#include "value.h"\nint value(void) { return VALUE; }`,
      "worker.js": `require("./value.c"); postMessage(0);`,
      "index.js": `new Worker("./worker.js").onmessage = () => console.log("value", require("./value.c").value());`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--watch", "--no-clear-screen", "index.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "ignore",
    });
    let output = "";
    let hasChanged = false;
    for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
      output += chunk;
      if (output.includes("value 2")) break;
      if (output.includes("value 1") && !hasChanged) {
        hasChanged = true;
        await Bun.write(join(String(dir), "value.h"), "#define VALUE 2");
      }
    }
    proc.kill();
    expect(output).toContain("value 2");
  });

  test("memory goes to and comes from the C library", async () => {
    const { stdout, exitCode } = await run(
      {
        "a.c": `
          #include <stdlib.h>
          #include <string.h>
          char *copy(const char *s) { return strdup(s); }
          void release(void *p) { free(realloc(p, 100000)); }
        `,
        "index.js": `
          import { copy, release } from "./a.c";
          import { CString } from "bun:ffi";
          const p = copy("abc");
          console.log(String(new CString(p)));
          release(p);
        `,
      },
      "index.js",
    );
    expect(stdout).toBe("abc");
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("dlerror() tells of what C has asked for", async () => {
    const files = {
      "a.c": `
        #include <dlfcn.h>
        void fail(void) { dlopen("./no-such-library", RTLD_NOW); }
        int has_failed(void) { return dlerror() != 0; }`,
      "add.c": add,
      "index.js": `
        const { fail, has_failed } = require("./a.c"), atFirst = has_failed();
        fail();
        require("./add.c");
        console.log(atFirst, has_failed(), has_failed());`,
    };
    expect(await run(files, "index.js")).toMatchObject({ stdout: "0 1 0", stderr: "", exitCode: 0 });
  });
});

describe.skipIf(!isSupported).concurrent("Node-API", () => {
  const files = {
    "plain.c": `
      #include <node_api.h>
      napi_value hello(napi_env env) { napi_value s; napi_create_string_utf8(env, "hello", NAPI_AUTO_LENGTH, &s); return s; }
      napi_value pair(int a, napi_env env, napi_value b) {
        napi_value array, first;
        napi_create_array(env, &array);
        napi_create_int32(env, a, &first);
        napi_set_element(env, array, 0, first);
        napi_set_element(env, array, 1, b);
        return array;
      }
      napi_value same(napi_value value) { return value; }
      napi_value nothing(node_api_basic_env env) { return NULL; }
      napi_value count(napi_env env, napi_callback_info info) {
        size_t n = 0;
        napi_value result;
        napi_get_cb_info(env, info, &n, NULL, NULL, NULL);
        napi_create_uint32(env, n, &result);
        return result;
      }
      void keep(napi_env env, void *data) { napi_set_instance_data(env, data, NULL, NULL); }
      void *kept(napi_env env) { void *data; napi_get_instance_data(env, &data); return data; }
      int fail(napi_env env, const char *message) { napi_throw_range_error(env, "CODE", message); return 1; }
      napi_value call(napi_env env, napi_value f) { napi_value result = NULL; napi_call_function(env, f, f, 0, NULL, &result); return result; }
      const char *file(napi_env env) { const char *name; node_api_get_module_file_name(env, &name); return name; }
      napi_status refer(napi_env env, napi_value value) {
        napi_ref ref;
        napi_status status = napi_create_reference(env, value, 1, &ref);
        return status ? status : napi_delete_reference(env, ref);
      }
      int odd(napi_callback_info info) { return 0; }
      napi_env back(napi_env env) { return env; }
    `,
    "plain.js": `
      import * as c from "./plain.c";
      c.keep(4096);
      console.log(JSON.stringify([c.hello(), c.pair(1, { b: 2 }), c.same("x"), c.count(1, 2, 3), c.kept(), c.call(() => 5)]));
      console.log(c.same(), c.nothing(), c.pair.name, c.pair.length, c.count.name, /^file:.*plain.*c$/.test(c.file()), c.refer(1));
      for (const f of [() => c.fail("message"), () => c.call(() => { throw new Error("thrown"); }), () => c.pair(Symbol()), c.odd, c.back])
        try { f(); } catch (e) { console.log(e.name, e.code, e.message); }
    `,
    "addon.c": `
      #define NAPI_VERSION 9
      #include <node/node_api.h>
      static int loads;
      int hidden(void) { return 1; }
      static napi_value file(napi_env env, napi_callback_info info) {
        const char *name;
        napi_value result;
        node_api_get_module_file_name(env, &name);
        napi_create_string_utf8(env, name, NAPI_AUTO_LENGTH, &result);
        return result;
      }
      NAPI_MODULE_INIT() {
        napi_value f, n;
        napi_create_function(env, "file", NAPI_AUTO_LENGTH, file, NULL, &f);
        napi_set_named_property(env, exports, "file", f);
        napi_create_int32(env, ++loads, &n);
        napi_set_named_property(env, exports, "loads", n);
        return NULL;
      }
    `,
    "addon.js": `import { file, loads } from "./addon.c"; import * as all from "./addon.c"; console.log(file().slice(0, 8), loads, "hidden" in all);`,
    "again.js": `
      const first = require("./addon.c");
      delete require.cache[require.resolve("./addon.c")];
      console.log(first.file(), first.loads, require("./addon.c").loads);
      new Worker("./addon.js");
    `,
    "returns.c": `#include <node_api.h>\nNAPI_MODULE_INIT() { napi_value n; napi_create_int32(env, 7, &n); return n; }`,
    "throws.c": `#include <node_api.h>\nNAPI_MODULE_INIT() { napi_throw_error(env, NULL, "not today"); return NULL; }`,
    "registers.c": `
      #include <node_api.h>
      static napi_value init(napi_env env, napi_value exports) { napi_value array; napi_create_array_with_length(env, 3, &array); return array; }
      __attribute__((constructor)) static void start(void) { napi_module_register(&(napi_module){ .nm_register_func = init, .nm_modname = "old" }); }
    `,
    "others.js": `
      import seven from "./returns.c";
      console.log(seven, require("./registers.c").length);
      try { require("./throws.c"); } catch (e) { console.log(e.message); }
    `,
    "function.c": `
      #include <node_api.h>
      static napi_value seven(napi_env env, napi_callback_info info) { napi_value n; napi_create_int32(env, 7, &n); return n; }
      NAPI_MODULE_INIT() { napi_value f; napi_create_function(env, "seven", NAPI_AUTO_LENGTH, seven, NULL, &f); return f; }
    `,
    "both.js": `
      import seven from "./function.c";
      const required = require("./addon.c");
      const imported = await import("./addon.c");
      console.log(required.loads, imported.loads, required === imported.default, require("./function.c")(), require("./function.c") === seven);
      for (const turn of [1, 2]) await import("./throws.c").catch(e => console.log(e.message));
      try { require("./throws.c"); } catch (e) { console.log(e.message); }
    `,
    "main.c": `#include <js_native_api.h>\nint main(void) { return NAPI_VERSION; }`,
  };
  const plain = `["hello",[1,{"b":2}],"x",3,4096,5]
undefined undefined pair 2 count true 0
RangeError CODE message
Error undefined thrown
TypeError undefined bun:ffi cannot convert argument to 'i32'
TypeError undefined This C function cannot be called from JavaScript yet, because it takes a napi_callback_info, and is not a napi_callback
TypeError undefined This C function cannot be called from JavaScript yet, because it returns a napi_env`;
  const cases = [
    ["plain.js", plain],
    ["addon.js", "file:/// 1 false"],
    ["others.js", "7 3\nnot today"],
  ];
  const both = ["both.js", "1 1 true 7 true\nnot today\nnot today\nnot today"];

  test.each([...cases, both, ["again.js", `file://${isWindows ? "/" : ""}<dir>/addon.c 1 2\nfile:/// 3 false`]])(
    "%s",
    async (entry, stdout) => {
      expect(await run(files, entry)).toMatchObject({ stdout, stderr: "", exitCode: 0 });
    },
  );

  test.each(cases)("%s, bundled", async (entry, stdout) => {
    using dir = tempDir("napi-c", files);
    const built = await spawn([bunExe(), "build", "--target=bun", entry, "--outdir=out"], String(dir));
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await spawn([bunExe(), "out/" + entry], String(dir))).toMatchObject({ stdout, stderr: "", exitCode: 0 });
  });

  const program = (parameters: string, body: string) => `
    #include <node_api.h>
    #include <stdio.h>
    static volatile int turns;
    __attribute__((constructor)) static void becomes_hot(void) { while (turns < 1000000) turns++; }
    static napi_status run(napi_env env, const char *text) {
      napi_value script, result;
      napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &script);
      return napi_run_script(env, script, &result);
    }
    int main(${parameters}) { ${body} }`;

  test.each([
    ["napi_env env", `return run(env, "console.log(1 + 1)") + 3;`, "2"],
    ["int argc, char **argv, napi_env env", `return run(env, argv[argc - 1]) + 3;`, "argument"],
    ["napi_env env, int argc, char **argv", `return run(env, argv[argc - 1]) + 3;`, "argument"],
    ["int argc, char **argv, char **envp, napi_env env", `return run(env, argv[1]) + (*envp ? 3 : 0);`, "argument"],
  ])("main(%s)", async (parameters, body, stdout) => {
    const result = await run({ "main.c": program(parameters, body) }, "main.c", `console.log("argument")`);
    expect(result).toMatchObject({ stdout, stderr: "", exitCode: 3 });
  });

  test("the event loop runs once main() has returned", async () => {
    const body = `run(env, "setTimeout(() => console.log('timer')); Promise.resolve().then(() => console.log('promise'))"); return 3;`;
    expect(await run({ "main.c": program("napi_env env", body) }, "main.c")).toMatchObject({
      stdout: "promise\ntimer",
      stderr: "",
      exitCode: 3,
    });
  });

  test("what main() loads may import a file of an unknown type, and the functions of the program", async () => {
    const load = "process.getBuiltinModule('module').createRequire(Bun.main)('./loaded.mjs')";
    const files = {
      "main.c": `int seven(void) { return 7; }` + program("napi_env env", `return run(env, "${load}");`),
      "loaded.mjs": `import path from "./file.dat"; console.log(path.endsWith("file.dat"), require("./main.c").seven());`,
      "file.dat": "<<<",
    };
    expect(await run(files, "main.c")).toMatchObject({ stdout: "true 7", stderr: "", exitCode: 0 });
  });

  test("what main() leaves pending is thrown", async () => {
    const body = `napi_throw_error(env, NULL, "left behind"); return 3;`;
    const { stderr, exitCode } = await run({ "main.c": program("napi_env env", body) }, "main.c");
    expect(stderr).toContain("left behind");
    expect(exitCode).toBe(1);
  });

  test.each(["", `require("./main.c");`, `import "./main.c";`])("main() runs once: %j", async preload => {
    const body = `return run(env, "process.getBuiltinModule('module').createRequire(Bun.main)(Bun.main); console.log(1)");`;
    const files = { "main.c": program("napi_env env", body), "preload.js": preload };
    expect(await run(files, "--preload=./preload.js", "main.c")).toMatchObject({
      stdout: "1",
      stderr: "",
      exitCode: 0,
    });
  });

  test("main() that takes a napi_env and returns an unsigned int", async () => {
    const files = { "main.c": `#include <node_api.h>\nunsigned main(napi_env env) { return -1; }` };
    expect(await run(files, "main.c")).toMatchObject({ stderr: "", exitCode: 255 });
  });

  test("main() that returns zero leaves process.exitCode alone", async () => {
    const files = { "main.c": program("napi_env env", `return run(env, "process.exitCode = 9");`) };
    expect(await run(files, "main.c")).toMatchObject({ stderr: "", exitCode: 9 });
  });

  test("the process stays as JavaScript needs it", async () => {
    // (func (export "f") (result i32) (i32.load (i32.const -4))) (memory 1)
    const wasm = "0061736d010000000105016000017f030201000503010001070501016600000a09010700417c2802000b";
    const trap = `try { new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('${wasm}', 'hex'))).exports.f() } catch (e) { console.log(e.name) }`;
    const body = `atexit(last); puts("first"); run(env, "${trap}"); return run(env, "setTimeout(() => console.log('timer'))");`;
    const last = `#include <stdio.h>\n#include <stdlib.h>\nstatic void last(void) { puts("last"); }`;
    expect(await run({ "main.c": last + program("napi_env env", body) }, "main.c")).toMatchObject({
      stdout: "first\nRuntimeError\ntimer\nlast",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--compile of a program that takes a napi_env", async () => {
    using dir = tempDir("napi-main-c", {
      "main.c": program("napi_env env", `return run(env, "console.log(1 + 1)") + 3;`),
    });
    const built = await spawn([bunExe(), "build", "--compile", "main.c", "--outfile=out"], String(dir));
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await spawn([executable], String(dir))).toMatchObject({ stdout: "2", stderr: "", exitCode: 3 });
  });

  test("a program may include the headers", async () => {
    expect(await run(files, "main.c")).toMatchObject({ stderr: "", exitCode: 10 });
  });
});

describe.skipIf(!isSupported).concurrent("errors", () => {
  test("are build messages with a position", async () => {
    const { stdout, exitCode } = await run(
      {
        "a.c": `#include "a.h"`,
        "a.h": `int ok;\nint f(void) { return missing; }\n`,
        "b.c": add,
        "index.js": `
          try { require("./a.c"); } catch ({ name, message, position: { file, line, lineText } }) {
            console.log(name, message, file, line, lineText);
          }
          console.log(require("./b.c").add(1, 2));
        `,
      },
      "index.js",
    );
    expect(stdout).toMatchInlineSnapshot(`
      "BuildMessage missing is not declared <dir>/a.h 2 int f(void) { return missing; }
      3"
    `);
    expect(exitCode).toBe(0);
  });

  test("point to what is wrong", async () => {
    const sources = [
      "int f(void) {\n  return missing\n  ;\n}",
      "int x = 1 $y;",
      "#define T 1\nint a[] = { T\n  T };",
      "#define F(a) a\nint x =\n  F(1, 2);",
      "#define F(1) a\n\nint x = F(1);",
      "#define F(a) 1\nint x = F(\n#",
      "int x;\n#include <nothing/here.h>",
      "int x;\n#if 1 +\n#endif",
      "int f(void) {\n  return 1;\n",
      "int x;\n#define 1",
      '#include "/dev/zero"',
      'void f(void) {\n  asm("nop");\n  int x;\n  asm(".error \\"stop\\"");\n}',
      'asm(".text");\nasm(".data\\n.long 1f");\nint x;',
      '#pragma comment(lib, "broken.S")',
      "int f(void *p) {\n  return __builtin_stdc_bit_width(*p);\n}",
      "_Atomic struct { int a; } s;\nvoid f(void) {\n  s += 1;\n}",
      'char *s = "/*"; // /*\nint x; /* a */ /* b\n',
    ];
    const { stdout, exitCode } = await run(
      {
        ...Object.fromEntries(sources.map((source, i) => [`${i}.c`, source])),
        "broken.S": "#define X .what\n.text\n  X\n",
        "index.js": `
          for (let i = 0; i < ${sources.length}; i++)
            try { require("./" + i + ".c"); } catch ({ message, position: { line, column } }) {
              console.log(line + ":" + column, message);
            }
        `,
      },
      "index.js",
    );
    expect(stdout).toMatchInlineSnapshot(`
      "2:10 missing is not declared
      1:11 ';' expected
      3:3 '}' expected
      3:3 too many macro arguments
      3:9 bad macro parameter
      2:9 unterminated macro call
      2:26 could not find "nothing/here.h"
      2:8 bad #if
      3:1 '}' expected
      2:10 macro name expected
      1:21 could not find "/dev/zero"
      4:3 stop in \`.error "stop"\`
      2:1 this is no address, or a label is missing
      3:3 unknown directive in \`.what\`
      2:37 bad arguments for __builtin_stdc_bit_width
      3:9 bad operands
      2:16 unterminated comment"
    `);
    expect(exitCode).toBe(0);
  });

  const forbidden: Record<string, [string, string][]> = {
    "literals": [
      ["int a = 018;", "bad number"],
      ["int a = 0x;", "bad number"],
      ["int a = 0b2;", "bad number"],
      ["int a = 1uu;", "bad number"],
      ["int a = 1lul;", "bad number"],
      ["int a = 1lL;", "bad number"],
      ["float a = 1f;", "bad number"],
      ["double a = 0x1.8;", "bad number"],
      ["double a = 1.2.3;", "bad number"],
      ["double a = 1e+;", "bad number"],
      ["double a = 1.f129;", "bad number"],
      ["double a = 1.qq;", "bad number"],
      ...(isLinux ? [] : ["double a = 1.f128;", "double a = 1.q;"]).map(it => [it, "bad number"] as [string, string]),
      ["int a = '';", "empty character constant"],
      ["int a = '\\x';", "bad escape sequence"],
      ['char *a = "C:\\Users";', "bad escape sequence"],
      ['char *a = "\\uD800";', "bad escape sequence"],
      ['void *a = u"a" L"b";', "strings with different prefixes cannot be joined"],
    ],
    "directives": [
      ["int a; /* int b;", "unterminated comment"],
      ["#if 0\n/*\n#endif", "unterminated comment"],
      ["void f(void) { /* }", "unterminated comment"],
      ["#inclde <stdio.h>", "unknown directive"],
      ["#endif", "there is no #if ahead of this"],
      ["#else", "there is no #if ahead of this"],
      ["#if 1\n#else\n#else\n#endif", "there is an #else ahead of this"],
      ["#if 0\n#else\n#elif 1\n#endif", "there is an #else ahead of this"],
      ["#if 1\nint a;", "unterminated #if"],
      ["#if 1 / 0\n#endif", "division by zero in #if"],
      ["#if 1.5\n#endif", "integer required"],
      ["#if defined(a\n#endif", "')' expected"],
      ["#if 1 ? 2\n#endif", "bad #if"],
      ["#define defined", "defined cannot be the name of a macro"],
      ["#define f(a, a) a\nint b = f(1, 2);", "bad macro parameter"],
      ["#define f(a,) a\nint b = f(1);", "bad macro parameter"],
      ["#define f(..., a) a\nint b = f(1);", "bad macro parameter"],
      ["#define f(a) #b\nchar *c = f(1);", "no parameter follows the # in this macro"],
      ["#define f(a) #@b\nint c = f(1);", "no parameter follows the # in this macro"],
      ["int f(void) { return ({ [0] 1; }); }", "expression expected"],
      ...(isMacOS ? ['__asm__(".data\\n.long _puts@GOT+0x8000000000000000");'] : []).map(
        it => [it, "an object file cannot reach its data. It has to be compiled with -fPIC"] as [string, string],
      ),
      ["int f(void) { extern inline int rand(void) { return 4; } return rand(); }", "unsupported: nested function"],
      ["#define f ## 1\nint b = f;", "this macro starts or ends with ##"],
      ["#define f(a) a ##\nint b = f(1);", "this macro starts or ends with ##"],
      ["#define f() 1\nint b = f(2);", "too many macro arguments"],
      ["#include stdio.h", '"file" or <file> expected'],
      ["#include <stdio.h", "unterminated name of a file"],
      ["#line 1x", "bad #line"],
      ["#line 1 a", "bad #line"],
    ],
    "specifiers": [
      ["long char a;", "these keywords do not make a type"],
      ["short long a;", "these keywords do not make a type"],
      ["signed unsigned a;", "these keywords do not make a type"],
      ["unsigned float a;", "these keywords do not make a type"],
      ["long long double a;", "these keywords do not make a type"],
      ["int int a;", "two types in one declaration, where a ';' may be missing"],
      ["struct s { int a; }\nint main(void) {}", "two types in one declaration, where a ';' may be missing"],
      ["int struct s a;", "two types in one declaration, where a ';' may be missing"],
      ["typedef _Thread_local int a;", "more than one storage class"],
      ["void f(void) { static auto int a; }", "more than one storage class"],
      ["auto int a;", "auto is for the variables of a function"],
      ["int a __attribute__((unused used));", "',' expected"],
      ["thing a;", "thing is not the name of a type"],
      ["thing *f(void);", "thing is not the name of a type"],
      ["void f(thing a);", "thing is not the name of a type"],
      ["void f(int a, thing b);", "thing is not the name of a type"],
      ["struct s { thing a; };", "thing is not the name of a type"],
      ["int a = sizeof(int (*)(int, ));", "type expected"],
      ["void f(static int a);", "a parameter has no storage class but register"],
      ["void f(int a, void);", 'a parameter cannot be of type "void"'],
      ["void f(const void);", 'a parameter cannot be of type "const void"'],
      ["void f(int a, int a);", "two parameters are named a"],
      ["int f(a) int a, a; { return a; }", "two parameters are named a"],
      ["struct s { static int a; };", "a member has no storage class"],
      ["struct s { int *; };", "identifier expected"],
    ],
    "declarations": [
      ["void f(void) { int a; int a; }", "redefinition of a"],
      ["void f(int a) { int a; }", "redefinition of a"],
      ["void f(void) { int a; extern int a; }", "redefinition of a"],
      ["void f(void) { static int a; extern int a; }", "redefinition of a"],
      ["enum { a, a };", "redefinition of a"],
      ["int a; enum { a };", "redefinition of a"],
      ["enum e { a }; enum e { b };", "redefinition of e"],
      ["typedef int a; int a;", "redefinition of a"],
      ["int a; typedef int a;", "redefinition of a"],
      ["void f(int n) { typedef int a[n]; typedef int a[n]; }", "redefinition of a"],
      ["typedef int a; typedef double a;", 'a has been declared as "int", not "double"'],
      ["int a; double a;", 'a has been declared as "int", not "double"'],
      ["int a[2]; int a[3];", 'a has been declared as "int[2]", not "int[3]"'],
      ["void f(char *a; int a) {}", 'a has been declared as "char *", not "int"'],
      ["int a[2]; int *a;", 'a has been declared as "int[2]", not "int *"'],
      ["int a(void); int a;", 'a has been declared as "int (void)", not "int"'],
      ["int f(void); void *f(void);", 'f has been declared as "int (void)", not "void *(void)"'],
      ["int a; void f(void) { extern char a; }", 'a has been declared as "int", not "char"'],
      ["int a; _Thread_local int a;", "a is thread-local in one declaration, and not in another"],
      ["_Thread_local int f(void);", "a function cannot be thread-local"],
      ["void a;", 'incomplete type "void"'],
      ["struct s { int a, a; };", "two members are named a"],
      ["struct s { int a; union { int a; }; };", "two members are named a"],
      ["struct s { int a[], b; };", "only the last member may be an array without a size"],
      ["struct s { struct s { int a; } b; };", "the tag has been defined within its own definition"],
      ["struct s { _Bool a : 2; };", "bad bit-field"],
      ["struct s; struct s a[2];", 'an array cannot have elements of type "struct s"'],
      ["void f(int a[][]);", 'an array cannot have elements of type "int[]"'],
      ["int f(void)[2];", 'a function cannot return "int[2]"'],
      ["int f(void)(void);", 'a function cannot return "int (void)"'],
      ["struct s f(void) {}", 'the function returns the incomplete type "struct s"'],
      ["int a[1.5];", 'the size of an array cannot be of type "double"'],
      ["void f(void) { static int g(void); }", "a function that is declared in a block has to be extern"],
      ["void f(int n) { static int a[n]; }", "an array of variable length cannot be static or extern"],
      ["void f(void) { _Thread_local int a; }", "a thread-local variable in a block has to be static or extern"],
      ["void f(int n) { (int[n]){ 1 }; }", "an array of variable length has no literal"],
      ["struct { int a; } v = { .a 1 };", "'=' expected"],
      ["int a[2][2] = { [0][1] 1 };", "'=' expected"],
      ["void f(void) { int a[2], b[2] = a; }", "bad initializer"],
      [`__attribute__((section("set"))) int a[] = a;`, "bad initializer"],
    ],
    "statements": [
      ["void f(void) { case 1:; }", "there is no switch around this label"],
      ["void f(void) { default:; }", "there is no switch around this label"],
      ["void f(int a) { switch (a) { default:; default:; } }", "second default"],
      ["void f(int n) { if (n) goto out; char a[n]; out:; }", "jump into the scope of an array of variable length"],
      ["void f(int n) { { char a[n]; in:; } goto in; }", "jump into the scope of an array of variable length"],
      [
        "void f(int n) { switch (n) { case 0:; char a[n]; case 1:; } }",
        "jump into the scope of an array of variable length",
      ],
      ["void f(double a) { goto *a; }", 'cannot convert "double" to "void *"'],
      ["int a = ({ 1; });", "statements outside of a function"],
      ["void *a = &&b;", "expression expected"],
      ['void f(int a) { asm("" : "r"(a)); }', "the constraints of outputs have = or +, and only they do"],
      ['void f(int a) { asm("" : : "=r"(a)); }', "the constraints of outputs have = or +, and only they do"],
      ['void f(const int a) { asm("" : "=r"(a)); }', 'cannot assign to "const int"'],
      ['void f(int a) { asm("" : [b] "=r"(a) : [b] "r"(a)); }', "two operands are named b"],
    ],
    "musttail": [
      ["int g(void); void f(void) { [[clang::musttail]] g(); }", "musttail goes with return"],
      ["void f(void) { a: [[clang::musttail]] int b; }", "musttail goes with return"],
      ["void f(void) { a: [[clang::musttail]] }", "musttail goes with return"],
      ["int g(void); int f(void) { [[clang::musttail]] return g() }", "';' expected"],
      [
        "int g(void); int f(int a) { [[clang::musttail]] return a ? g() : g(); }",
        "musttail: what is returned is not what a call of this kind returns",
      ],
      [
        "int g(void); __attribute__((naked)) int f(void) { [[clang::musttail]] return g(); }",
        "musttail: not with this kind of function",
      ],
      [
        "struct s { char a[5000]; }; int f(struct s a) { [[clang::musttail]] return f(a); }",
        isArm64 || isWindows
          ? "unsupported: musttail with an argument that is passed by reference"
          : "unsupported: musttail with arguments this large",
      ],
      ...(isWindows
        ? [
            [
              "int f(void) { __try {} __except (1) {} [[clang::musttail]] return f(); }",
              "unsupported: musttail in a function with __try",
            ],
          ]
        : isArm64
          ? []
          : [
              [
                "struct s { _Alignas(32) char a[64]; }; int f(struct s a) { [[clang::musttail]] return f(a); }",
                "unsupported: musttail with an argument that is aligned this much",
              ],
              [
                "__attribute__((ms_abi)) int f(void) { [[clang::musttail]] return f(); }",
                "unsupported: musttail in a function with ms_abi",
              ],
              [
                `typedef float f8 __attribute__((vector_size(32))); f8 (*call)(f8, void *);
                static inline __attribute__((always_inline)) f8 g(f8 a) { here: return call(a, &&here); }
                __attribute__((target("avx2"))) void f(f8 *a) { *a = g(*a); }`,
                "unsupported: a function that hands on wide vectors for its caller cannot be inlined",
              ],
            ]),
      ...(isArm64
        ? [
            [
              'register long long a asm("x15"); int f(void) { [[clang::musttail]] return f(); }',
              "unsupported: musttail with a global variable in x15",
            ],
          ]
        : []),
      [
        "int f(void) { [[clang::musttail]] return 1; }",
        "musttail: what is returned is not what a call of this kind returns",
      ],
      [
        "int g(void); int f(void) { [[clang::musttail]] return g() + 1; }",
        "musttail: what is returned is not what a call of this kind returns",
      ],
      [
        "int g(void); double f(void) { [[clang::musttail]] return g(); }",
        "musttail: what is returned is not what a call of this kind returns",
      ],
      [
        "int g(void); void c(int *); int f(void) { __attribute__((cleanup(c))) int a; [[gnu::musttail]] return g(); }",
        "musttail: there is more to do after the call",
      ],
      [
        "int g(int, int, int, int, int, int, int, int, int); int f(void) { [[clang::musttail]] return g(1, 2, 3, 4, 5, 6, 7, 8, 9); }",
        "musttail: the arguments take more room than those of the caller",
      ],
      [
        "int g(int); int f(int a, ...) { __attribute__((musttail)) return g(a); }",
        "musttail: not with this kind of function",
      ],
    ],
    "assignments": [
      ["void f(const int a) { a = 1; }", 'cannot assign to "const int"'],
      ["void f(const int a) { ++a; }", 'cannot assign to "const int"'],
      ["void f(const int *a) { a[0]--; }", 'cannot assign to "const int"'],
      ["void f(char *const a) { a += 1; }", 'cannot assign to "char *const"'],
      ["struct s { int a[2]; }; void f(const struct s *p) { p->a[0] = 1; }", 'cannot assign to "const int"'],
      ["struct s { const int a; }; void f(struct s *p, struct s *q) { *p = *q; }", 'cannot assign to "struct s"'],
      ["typedef int t[2]; void f(const t a) { a[0] = 1; }", 'cannot assign to "const int"'],
      ["struct s { int a; } g(void); void f(void) { g().a = 1; }", "lvalue required"],
      ["struct s { int a; } a, b; void f(void) { (a = b) = a; }", "lvalue required"],
      ["struct s { int a; } a, b; void f(void) { (a, b) = a; }", "lvalue required"],
      ["struct s { int a; } g(void); int *f(void) { return &g().a; }", "this has no address"],
      ["struct s { int a : 3; } v; int *p = &v.a;", "this has no address"],
      ["struct s { int a : 3; } v; int a = sizeof v.a;", "the operand is a bit-field"],
      ["struct s { int a : 3; } v; typeof(v.a) a;", "the operand is a bit-field"],
      ["struct s { int a : 3; }; int a = __builtin_offsetof(struct s, a);", "this has no offset"],
      ["union u { int a; } v; void f(void) { v = 1; }", 'cannot convert "int" to "union u"'],
    ],
    "operands": [
      ["void f(int *p) { p + 1.0; }", 'invalid operands of +: "int *" and "double"'],
      ["int a = 1.f32 % 2;", 'invalid operands of %: "_Float32" and "int"'],
      ["float f(float); int a = sizeof __builtin_tgmath(f, 1);", "bad arguments for __builtin_tgmath"],
      [
        "float f(float); double g(double); int a = sizeof __builtin_tgmath(f, g, 1.L);",
        "no function of __builtin_tgmath takes these arguments",
      ],
      ["double sqrt(double); double a = sqrt(-1.0);", "initializer is not constant"],
      ['double fdim(double, double); double a = fdim(__builtin_nan(""), 1.0);', "initializer is not constant"],
      ["float expf(float); float a = expf(100.f);", "initializer is not constant"],
      ['int f(void) __asm__("");', "the label is empty"],
      ["#pragma scalar_storage_order big-endian", "unsupported: scalar_storage_order"],
      ["int a, b = __builtin_has_attribute(a, aligned);", "unsupported: __builtin_has_attribute"],
      [
        "struct s { int a; char b[]; }; void f(struct s *a) { __builtin_clear_padding(a); }",
        'unsupported: to clear the padding of "struct s"',
      ],
      ...((isArm64
        ? []
        : [
            [
              "__attribute__((no_caller_saved_registers)) void f(void) {}",
              "unsupported: a function that keeps all registers",
            ],
          ]) as [string, string][]),
      [
        "int f(int x) { const int k = __builtin_constant_p(x); switch (x) { case k: return 1; } return 0; }",
        "constant expression required",
      ],
      [
        `static inline __attribute__((always_inline)) int f(int a, ...) { return f(${Array(99).fill("a")}, __builtin_va_arg_pack()); } int g(void) { return f(1); }`,
        "too many arguments are passed on",
      ],
      ...((isLinux
        ? [
            ["_Float128 a = 1.f128 % 2;", 'invalid operands of %: "_Float128" and "int"'],
            ["int a = ~1.f128;", 'invalid operand of type "_Float128"'],
            ...(isArm64
              ? []
              : [
                  [
                    "__attribute__((ms_abi)) _Float128 f(void); void g(void) { f(); }",
                    'unsupported: with ms_abi a result of type "_Float128"',
                  ],
                ]),
            ["_Float128 a; void *p = (void *)a;", 'cannot convert "_Float128" to "void *"'],
          ]
        : []) as [string, string][]),
      ["void f(int *p) { p + p; }", 'invalid operands of +: "int *" and "int *"'],
      ["void f(int *p) { p += 1.0; }", 'invalid operands of +: "int *" and "double"'],
      ["void f(int *p) { p &= 1; }", 'invalid operands of &: "int *" and "int"'],
      ["void f(int *p) { p == 1.0; }", 'invalid operands of ==: "int *" and "double"'],
      ["void f(struct s *p) { p++; }", 'arithmetic with a pointer to the incomplete type "struct s"'],
      ["void f(struct s *p) { p - p; }", 'invalid operands of -: "struct s *" and "struct s *"'],
      ["void f(struct s *p, void g()) { g(*p); }", 'incomplete type "struct s"'],
      ["void f(struct s *p) { p->a; }", 'incomplete type "struct s"'],
      ["struct s g(void); void f(void) { g(); }", 'incomplete type "struct s"'],
      ["double f(int *p) { return p; }", 'cannot convert "int *" to "double"'],
      ["int *f(double a) { return (int *)a; }", 'cannot convert "double" to "int *"'],
      ["struct s { int a; } v; void f(void) { if (v); }", 'scalar required, not "struct s"'],
      ["struct s { int a; } v; int f(void) { return 1 || v; }", 'scalar required, not "struct s"'],
      ["struct s { int a; } v; void f(int a) { a ? v : 1; }", 'invalid operands of ?:: "struct s" and "int"'],
      ["void f(int a, int *p) { a ? p : 1.0; }", 'invalid operands of ?:: "int *" and "double"'],
      ["void f(void) { while (f()); }", 'scalar required, not "void"'],
      ["void f(void (*p)(void)) { p[0]; }", 'there are no arrays of "void (void)"'],
      ["void f(typeof(nullptr) p) { *p; }", 'pointer required, not "nullptr_t"'],
      ["void f(int a) { f(1, ); }", "expression expected"],
      ["int a = _Alignof(struct s);", 'incomplete type "struct s"'],
      ["int a = _Generic(1, default: 1, default: 2);", "second default"],
      ["enum { a = (char *)0 };", 'integer required, not "char *"'],
      [
        "void f(int (*(*p)[2])(const char *, ...)) { -p; }",
        'invalid operand of type "int (*(*)[2])(const char *, ...)"',
      ],
    ],
    "what Microsoft allows": [
      ["enum __attribute__((mode(QI))) e { a = 300 };", "the mode is too small for the values of the enumeration"],
      ["void f(_Float32); void f(float);", 'f has been declared as "void (_Float32)", not "void (float)"'],
      ["int a; static int a;", "a is static in one declaration, and not in another"],
      ["static int a; int a;", "a is static in one declaration, and not in another"],
      ["int f(void); static int f(void);", "f is static in one declaration, and not in another"],
      ["void f(int); void f(int, int);", 'f has been declared as "void (int)", not "void (int, int)"'],
      ["void f(int *); void f(const int *);", 'f has been declared as "void (int *)", not "void (const int *)"'],
      ["void f(char); void f();", 'f has been declared as "void (char)", not "void ()"'],
      ["void f(); void f(int, ...);", 'f has been declared as "void ()", not "void (int, ...)"'],
      ["typedef long a; typedef unsigned long a;", 'a has been declared as "long", not "unsigned long"'],
      ["extern typedef int a;", "more than one storage class"],
      ["long long long a;", "these keywords do not make a type"],
      ["enum {} a;", "identifier expected"],
      ["enum e a;", 'incomplete type "enum e"'],
      ["enum e; int a = sizeof(enum e);", 'incomplete type "enum e"'],
      ["enum e; void f(enum e a) {}", 'incomplete type "enum e"'],
      ["void f(int *p, char *q) { p - q; }", 'invalid operands of -: "int *" and "char *"'],
    ],
  };

  async function messagesFor(sources: string[]) {
    const index = `
      for (let i = 0; i < ${sources.length}; i++)
        try { require("./" + i + ".c"); console.log("accepted"); } catch ({ message }) { console.log(message); }
    `;
    const files = Object.fromEntries(sources.map((source, i) => [`${i}.c`, source]));
    const { stdout } = await run({ ...files, "index.js": index }, "index.js");
    return stdout.split("\n").map((message, i) => [sources[i], message]);
  }

  test.each(Object.entries(forbidden))("forbidden: %s", async (area, cases) => {
    const isAllowed = isWindows && area === "what Microsoft allows";
    expect(await messagesFor(cases.map(([source]) => source))).toEqual(
      cases.map(([source, message]) => [source, isAllowed ? "accepted" : message]),
    );
  });

  test("a missing symbol behind a static variable counts if that is used", async () => {
    const before = "void nowhere(void); const void *volatile seen; static void (*const table[])(void) = { nowhere };";
    const uses = [
      "void f(void) { seen = table; }",
      "const void *other = table;",
      "const void *other = table + 1;",
      "void f(void) { seen = nowhere; }",
      "struct s { const void *it; } other = (struct s){ table - 1 };",
      "static void (*const *const ahead)(void) = table - 1; const void *other = ahead;",
      "static const void *const one = table; void f(void) { static const void *own = one; seen = own; }",
      "static const void *other = table; void f(void) { seen = &other; }",
      "static const void *const one = table; static const void *other = &(const void *){ table }; void f(void) { seen = other; }",
      "static void g(void) { seen = table; } void f(void) { g(); }",
      "static void g(void) { seen = table; } void (*other)(void) = g;",
      "static inline void g(void) { static const void *own = table; seen = own; } void f(void) { g(); }",
      "__attribute__((constructor)) static void g(void) { seen = table; }",
      "__attribute__((used)) static const void *other = table;",
      "static _Thread_local const void *other = table; void f(void) { seen = other; }",
      'void f(void) { __asm__ volatile("" : : "m"(table)); }',
      ...(isLinux
        ? [
            'static void g(void) { seen = table; } void f(void) __attribute__((alias("g")));',
            'static void g(void) { __asm__ volatile(".globl entry\\nentry:"); seen = table; } void entry(void), (*other)(void) = entry;',
            '__asm__(".globl other\\n.set other, table + 8");',
            '__asm__(".data\\n.quad nowhere");',
          ]
        : []),
    ];
    const sources = ["static void g(void) { seen = table; }", ...uses];
    const index = `
      const messageOf = path => { try { require(path); return "accepted"; } catch ({ message }) { return message; } };
      for (let i = 0; i < ${sources.length}; i++) {
        const { logs } = await Bun.build({ entrypoints: [i + ".c"], target: "bun", outdir: "out", throw: false });
        console.log(messageOf("./" + i + ".c") + ", " + (logs[0]?.message ?? messageOf("./out/" + i + ".js")));
      }
    `;
    const files = Object.fromEntries(sources.map((source, i) => [`${i}.c`, before + source]));
    const { stdout } = await run({ ...files, "index.js": index }, "index.js");
    expect(stdout.split("\n").map((messages, i) => [sources[i], messages])).toEqual([
      [sources[0], "accepted, accepted"],
      ...uses.map(source => [source, 'undefined symbol "nowhere", undefined symbol "nowhere"']),
    ]);
  });

  test("none for what GCC or Clang lets pass", async () => {
    const sources = [
      "#include <stddef.h>\ntypedef short wint_t;",
      ...(isLinux && !isMusl
        ? [
            "#include <stdlib.h>\ntypedef union { long long a; void *b; } max_align_t;",
            "#include <stdio.h>\ntypedef unsigned short wchar_t; typedef int ptrdiff_t; int offsetof, va_start;",
          ]
        : []),
      ...(isWindows
        ? []
        : [
            "#include <stdarg.h>\n#ifndef _VA_LIST\ntypedef char *va_list;\n#endif",
            "#include <stddef.h>\n#ifndef _WCHAR_T_DEFINED\ntypedef unsigned short wchar_t;\n#endif",
            "typedef unsigned size_t;\n#define _SIZE_T_DEFINED\n#include <stddef.h>",
            "#define _STDDEF_H\ntypedef unsigned size_t;\n#include <stddef.h>",
            '#include <stddef.h>\n#undef NULL\n#define NULL 0\n#include <stddef.h>\n_Static_assert(sizeof NULL == 4, "");',
          ]),
      "void f(void) { const int m = -1; const long long n = 1ll << 40; if (0) { int a[m]; char b[n]; } }",
      "void f(void) { const int n = 2; int a[][n] = { { 1, 2 } }; typedef int t[n][n]; static t b; }",
      "typedef void f(void); extern const f *p; extern f *p; void g(const f *); void g(f *);",
      "enum e; extern _Atomic enum e a; enum e { b = -1 }; extern _Atomic enum e a;",
      "struct s { const struct { int a; }; } v, w; void f(void) { v = w; }",
      'typedef unsigned short __fp16; _Static_assert((__fp16)1.5 == 1, ""); int _Float32;',
      "typedef enum { a } e __attribute__((transparent_union)); int b = __builtin_types_compatible_p(void(e), void(char *));",
      "int a = _Generic(1, int: 1, _Atomic int: 2) + _Generic((char *)0, char *: 1, char *restrict: 2);",
      "struct s { const int a; char b[28]; }; _Atomic struct s v; struct s f(void) { return v; }",
      "struct s { const int a; char b[28]; } v; void f(struct s *p) { __atomic_load(&v, p, 5); }",
      "extern inline __attribute__((gnu_inline)) int f(void) { return 1; } static int f(void) { return 2; }",
      "typedef float _Float32; typedef long double _Float128; typedef struct { int a; } __float128; float *p = (_Float32 *)0;",
      'extern inline __attribute__((gnu_inline, always_inline)) int printf(const char *s, ...) { return __builtin___printf_chk(1, s, __builtin_va_arg_pack()); } int f(void) { return printf("", 1); }',
      "#if __has_builtin(__builtin_ia32_) || __has_attribute(force_align_arg_pointer)\n#error\n#endif",
      "#if __has_builtin(__builtin_infq)\n__float128 a = __builtin_infq();\n#endif",
      "#if __has_include(<unwind.h>)\n#include <unwind.h>\nvoid *a = _Unwind_Backtrace;\n#endif",
      ...(isArm64
        ? []
        : [
            '__attribute__((target("sse4a,amx-tile"))) __m128i f(__m128i a) { __builtin_ia32_ldtilecfg(&a); return __builtin_ia32_insertq(a, __builtin_ia32_extrq(a, (__v16qi)a)); }',
            '__attribute__((target("avx512bw"))) __m512i f(__m512i a) { return __builtin_ia32_palignr512(a, __builtin_ia32_pslldq512(a, 256), 256); }',
          ].map(it => "#include <immintrin.h>\n" + it)),
      '#pragma redefine_extname a b\nextern int a, b, c; int *d = &a, *e = &b, *f = &c; extern int b __asm__("c"), a __asm__("g"); int b, h __asm__("b");',
      "#pragma scalar_storage_order default",
      "void *alloca() { return 0; } void *f(void) { return alloca(1.5); }",
      "inline int f(void) { return 1; } short g(void) { return (short)(long)f; }",
      "enum __attribute__((mode(SF))) e { a }; enum f { b } __attribute__((vector_size(16)));",
      "static int (*vfork)(void), (**p)(void) = &vfork; void f(void) { vfork = 0; }",
      'void f(int a, char *p) { asm("" : "&=r"(a), "+m"(*(const char (*)[16])p)); }',
      "struct s *p; int a = _Generic(*p, default: 1) + __builtin_constant_p(*p);",
      "void f(void); f(void) {}",
      "void g(void) { f(); void f(int); } void f(int a) {}",
      "int f(a, b); int f(int);",
      "int f(const char *); int f(a) char *a; { return *a; }",
      "struct s { int a; } v; struct s *f(void) { ({ v; }).a = 1; return &({ v; }); }",
      "static int a; void f(void) { int a; { extern int a; } }",
      "struct s { struct { const int a; } b[2]; }; void f(struct s *p, struct s *q) { *p = *q; }",
      '_Static_assert((__int128)1 << 64, "");',
      `#define F(${Array.from({ length: 300 }, (_, i) => "a" + i)}) a299\n_Static_assert(F(${Array(299).fill(0)}, 1), "");`,
      ...(isWindows ? ["unsigned long __int64 a; long long __int64 b;"] : []),
    ];
    expect(await messagesFor(sources)).toEqual(sources.map(source => [source, "accepted"]));
  });

  test.each([
    ["syntax", "int f(int { }", "')' expected"],
    ["missing header", "#include <nothing/here.h>", 'could not find "nothing/here.h"'],
    ["napi.h", "#include <napi.h>", 'could not find "napi.h", which is for C++. Node-API for C is in "node_api.h"'],
    ["function defined twice", "int f(void) { return 1; } int f(void) { return 2; }", "redefinition"],
    [
      "static function defined twice",
      "static int f(void) { return 1; } static int f(void) { return 2; }",
      "redefinition",
    ],
    ["inline function defined twice", "static inline void f(void) {} static inline void f(void) {}", "redefinition"],
    ["#error", "#error stop here", "error: #error stop here"],
    ["undefined symbol", "int nowhere(void); int main(void) { return nowhere(); }", 'undefined symbol "nowhere"'],
    ...((isLinux
      ? [
          [
            "function that cannot lie between bounds",
            'char *a; extern char __start_s[]; __attribute__((naked, section("s"))) void f(void) { asm("ret"); } void g(void) { a = __start_s; }',
            'unsupported: "f" cannot be put into its section',
          ],
        ]
      : []) as string[][]),
    [
      "arguments to pass on in a function of its own",
      "int f(int n, ...) { return __builtin_va_arg_pack_len(); }",
      'undefined symbol "__builtin_va_arg_pack"',
    ],
    [
      "undefined thread-local variable",
      "extern _Thread_local int nowhere; int main(void) { return nowhere; }",
      'undefined symbol "nowhere", which is thread-local',
    ],
    [
      "thread-local variable with the name of a function of the library",
      "extern _Thread_local int puts; int main(void) { return puts; }",
      'undefined symbol "puts", which is thread-local',
    ],
    [
      "thread-local variable with the name of a function of the library, and another name",
      '#pragma comment(linker, "/alternatename:puts=other")\nint other; extern _Thread_local int puts; int main(void) { return puts; }',
      'undefined symbol "puts", which is thread-local',
    ],
    [
      "weak reference to a thread-local function",
      'int f(void) { return 3; } static __thread int g(void) __attribute__((weakref("f")));',
      "a function cannot be thread-local",
    ],
    [
      "message like that of the linker",
      '__asm__(".error \\"undefined thread-local storage\\"");',
      "undefined thread-local storage",
    ],
    [
      "missing library",
      '#pragma comment(lib, "nothing")\nint nowhere(void); int main(void) { return nowhere(); }',
      'undefined symbol "nowhere"; could not load the library "nothing"',
    ],
    ["duplicate case", "int f(int x) { switch (x) { case 1: case 0 ... 2: return 1; } }", "duplicate case value"],
    ["recursive include", '#include "main.c"', "nested too deeply"],
    ["deep expression", `int x = ${Buffer.alloc(200_000, "(")}1;`, "nesting is too deep"],
    ["deep blocks", `void f(void) ${Buffer.alloc(200_000, "{")}`, "nesting is too deep"],
    ["deep declarator", `int ${Buffer.alloc(200_000, "(")}x;`, "nesting is too deep"],
    [
      "long chain",
      `struct n { struct n *n; }; void *f(struct n *p) { return p${Buffer.alloc(300_000, "->n")}; }`,
      "nested too deeply",
    ],
    [
      "unclosed behind __COUNTER__",
      "#define C(a, b) a##b\nint a = C(__COUN, TER__); inline int f(void) { {",
      "unexpected end",
    ],
    ["alias of itself", 'void a(void) __attribute__((alias("a"))); int main(void) { a(); }', "alias of itself"],
    ["unterminated attribute", "int x __attribute__((", "identifier expected"],
    ["unterminated __label__", "void f(void) { __label__ a,", "identifier expected"],
    ["unterminated character", "int c = 'a", "unterminated character constant"],
    ["unterminated string", 'char *s = "abc', "unterminated string"],
    ["unterminated #if", "#if 0\nint x;\n#", "unterminated #if"],
    ["void variable", "int main(void) { void x = 0; }", "incomplete type"],
    ["incomplete static", "int main(void) { static struct s x; }", "incomplete type"],
    ["unordered integers", "int f(int x) { return __builtin_isunordered(x, x); }", "floating point number required"],
    ["too few arguments for a builtin", "int f(void) { return __builtin_clzg(); }", "bad arguments for __builtin_clzg"],
    ["no comma in a builtin", "int f(int x) { return __builtin_expect(x 1); }", "',' expected"],
    [
      "overflow into no pointer",
      "int v __attribute__((vector_size(16))); int f(int x) { return __builtin_add_overflow(x, x, v); }",
      "pointer required",
    ],
    [
      "argument of variable length",
      "void f(int n, ...) { __builtin_va_list l; __builtin_va_start(l, n); __builtin_va_arg(l, int[n]); }",
      "no argument is of type",
    ],
    ["operand without a value", 'void f(void) { asm("" : : ""(f())); }', "an operand needs a value"],
    ["atomic load of no object", "void f(void *p) { __atomic_load_n(p, 0); }", "bad arguments for __atomic_load_n"],
    ["atomic array", "_Atomic(int[2]) a;", "this type cannot be atomic"],
    ["bits of another size", "int f(char c) { return __builtin_bit_cast(int, c); }", "the types differ in size"],
    ["vector of structures", "struct s { int a; } v __attribute__((vector_size(16)));", "bad type of vector elements"],
    ["huge vector", "int v __attribute__((vector_size(1ll << 40)));", "bad size of a vector"],
    [
      "vectors of different sizes",
      "int a __attribute__((vector_size(16))), b __attribute__((vector_size(32))); void f(void) { a += b; }",
      "the vectors",
    ],
    [
      "intrinsic without a constant",
      isArm64
        ? "#include <arm_neon.h>\nint f(int32x4_t v, int i) { return vgetq_lane_s32(v, i); }"
        : "#include <immintrin.h>\n__m128i f(__m128i v, int i) { return _mm_shuffle_epi32(v, i); }",
      "has to be constant",
    ],
    ["cleanup by a variable", "void f(void) { int x __attribute__((cleanup(x))); }", "cleanup takes a function"],
    ["shift of a struct", "struct s { int a; } v; int main(void) { v >>= 1; }", "invalid operands"],
    ["tag of another kind", "struct s { int a; }; enum s { a };", "the tag has been declared differently"],
    ["structure defined in two ways", "struct s { int a; }; struct s { long a; };", "has been defined differently"],
    ["static assertion", 'static_assert(0, "be" "cause");', "static assertion failed: because"],
    ["unterminated [[", "[[gnu::", "identifier expected"],
    ["attribute that is none", "void f(void) { if (1) [0]; }", "expression expected"],
    ["nothing to embed", 'char a[] = {\n#embed "missing"\n};', "could not embed this"],
    ["negative limit", "char a[] = {\n#embed __FILE__ limit(-1)\n};", "bad parameter of #embed"],
    ["unterminated prefix", "char a[] = {\n#embed __FILE__ prefix(\n};", "')' expected"],
    [
      "flexible member on the stack",
      "struct s { int n, a[]; }; void f(void) { struct s x = {1, 2}; }",
      "only a static object",
    ],
    ["unterminated raw string", 'char *s = R"x(abc)";', "R is not declared"],
    ["enumeration of another type", "enum e { a }; enum e : long;", "the tag has been declared differently"],
    ["enumerator out of range", "enum : unsigned char { a = 256 };", "does not fit the type of the enumeration"],
    ["no such register", 'register long x asm("");', 'there is no register ""'],
    ["no such clobber", 'void f(void) { asm("" : : : "r99"); }', 'there is no register "r99"'],
    ["no such instruction", 'void f(void) { asm("nop\\nfrobnicate"); }', "in `frobnicate`"],
    [
      "no such instruction, with an operand",
      'int g; void f(void) { asm("frobnicate %c0" : : "i"(&g)); }',
      "in `frobnicate g+0`",
    ],
    [
      "no such instruction, with a literal",
      'void f(void) { asm("frobnicate %c0" : : "i"("a")); }',
      "frobnicate literal",
    ],
    ["no such constraint", 'void f(int x) { asm("nop" : : "~"(x)); }', 'the constraint "~"'],
    ["no such operand", 'void f(int x) { asm("nop %1" : : "r"(x)); }', 'there is no operand "1"'],
    ["no such output", 'void f(int x) { asm("nop" : : "0"(x)); }', "there is no output 0"],
    ["no such label", `void f(void) { asm("${isArm64 ? "b" : "jmp"} 1f"); }`, "a label is missing"],
    ["output that is no lvalue", 'void f(int x) { asm("nop" : "=r"(x + 1)); }', "lvalue required"],
    ["immediate that is not constant", 'void f(int x) { asm("nop %0" : : "i"(x)); }', "has to be constant"],
    ["too many registers", `void f(int x) { asm("nop" : : ${Array(40).fill('"r"(x)')}); }`, "not enough registers"],
    ["label defined twice", 'asm("a: a:");', '"a" is defined twice'],
    ["macro that expands itself", 'asm(".macro m\\nm\\n.endm\\nm");', "macros do not come to an end"],
    ["endless repetition", 'asm(".rept 1 << 40\\nnop\\n.endr");', "too many repetitions"],
    ["huge section", 'asm(".space 1 << 40");', "the section is too large"],
    ["symbol equal to itself", 'asm(".set a, b\\n.set b, a\\n.data\\n.quad a");', "is not defined"],
    ["symbol made of itself twice", 'asm(".set a, -b\\n.set b, a - b\\n.data\\n.quad c - b");', "this is no address"],
    ["huge alignment in assembly", 'asm(".p2align 63");', "bad alignment"],
    ["huge array with an initializer", "int a[64] = {}, b[4294967295] = {};", "the program is too large"],
    ["length of more than 64 bits", "char a[(__int128)1 << 64];", "type is too large"],
    ["member whose bits cannot be counted", "struct s { char a[1ll << 62]; };", "type is too large"],
    ["attribute ahead of an ellipsis", "int f(__attribute__((unused)) ...);", "type expected"],
    ["__auto_type without a value", "void f(void) { __auto_type a; }", "__auto_type needs a value"],
    ["builtin that is chosen and not called", "int a = _Generic(1, int: __builtin_clz);", "'(' expected"],
    ["negative length of more than 64 bits", "char a[5 - ((__int128)1 << 64)];", "negative array size"],
    ["enumerator of more than 64 bits", "enum : unsigned long long { a = ~0ull, b };", "does not fit the type"],
    ["deep statements", `void f(void) { ${Buffer.alloc(6 * 70_000, "if(1) ")}; }`, "nesting is too deep"],
    ["huge designator", "int a[] = { [200000000] = 1 };", "object is too large"],
    ["huge result", "struct s { char a[1ll << 31]; } f(void); void g(void) { f(); }", "local variables are too large"],
    ["label among parameters", "void f(int a[&&l != 0]) { l:; }", "expression expected"],
    ["statements among parameters", "void f(int a[({ 1; })]) {}", "statements outside of a function"],
    ["cast to a function", "void f(__int128 x) { (int())x; }", "cannot convert"],
    [
      "instruction among zeros",
      `asm(".bss\\n${isArm64 ? "mov w9, a" : "movl $a, %eax"}\\na = 1");`,
      "holds nothing but zeros",
    ],
    ["huge local", "int main(void) { char a[1ll << 40]; }", "local variables are too large"],
    [
      "huge locals with the length of their initializers",
      "struct s { char a[1 << 28]; }; int main(void) { struct s a[] = { [3] = { { 1 } } }, b[] = { [3] = { { 1 } } }; }",
      "local variables are too large",
    ],
    ["room for patches", "__attribute__((patchable_function_entry(2))) void f(void) {}", "unsupported: patchable"],
    [
      "global variable in a register that is needed",
      `register long g asm("${isArm64 ? "x16" : "rcx"}");`,
      "unsupported: a variable in this register",
    ],
    [
      "assignment to the frame pointer",
      `register long g asm("${isArm64 ? "x29" : "rbp"}"); int main(void) { g = 1; }`,
      "unsupported: an assignment to the frame pointer",
    ],
    [
      "instruction with many operands",
      `asm("${isArm64 ? "add" : "movsb"} ${Array(34).fill(isArm64 ? "x0" : "%fs:0")}");`,
      "operands",
    ],
    ["no main", add, "has no main()"],
  ])("%s", async (_, source, message) => {
    const { stderr, exitCode, signalCode } = await run({ "main.c": source }, "main.c");
    expect(stderr.slice(-300)).toContain("error: ");
    expect(stderr.slice(-300)).toContain(message);
    expect({ exitCode, signalCode }).toEqual({ exitCode: 1, signalCode: null });
  });
});

describe.skipIf(!isSupported).concurrent("bun file.c", () => {
  test("global register variables", async () => {
    const source = `
      register long long reserved asm("${isArm64 ? "x27" : "r14"}");
      register char *stack asm("${isArm64 ? "sp" : "rsp"}");
      __attribute__((noinline)) static void count(int n) { while (n--) reserved++; }
      __attribute__((noinline)) static int result(void) { char local; return reserved + (stack > &local); }
      int main(void) { reserved = 1; count(2); count(3); [[clang::musttail]] return result(); }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 6 });
  });

  const echo = `
    #include <stdio.h>
    #include <stdlib.h>
    int main(int argc, char **argv) {
      for (int i = 0; i < argc; i++) printf("%s|", argv[i]);
      printf("%d %d", argv[argc] == NULL, getenv("PATH") != NULL);
      return 7;
    }
  `;

  test.each([[["main.c"]], [["run", "main.c"]], [["./main.c"]], [["--preload=./empty.js", "main.c"]]])(
    "%j",
    async args => {
      const { stdout, stderr, exitCode } = await run({ "main.c": echo, "empty.js": "" }, ...args, "a", "--b", 'c "d');
      expect(stderr).toBe("");
      expect(stdout).toBe('<dir>/main.c|a|--b|c "d|1 1');
      expect(exitCode).toBe(7);
    },
  );

  test("the exit code is as wide as the system allows", async () => {
    // Bun.spawn tells of eight bits only.
    const shell = isWindows
      ? ["cmd", "/v:on", "/c", `"${bunExe()}" main.c & echo !errorlevel!`]
      : ["sh", "-c", `"$0" main.c; echo $?`, bunExe()];
    using dir = tempDir("c-exit-code", { "main.c": "int main(void) { return 256 + 7; }" });
    await using proc = Bun.spawn({ cmd: shell, cwd: String(dir), env: bunEnv, windowsVerbatimArguments: true });
    expect((await proc.stdout.text()).trim()).toBe(isWindows ? "263" : "7");
  });

  test.skipIf(isWindows)("the C library knows the name of the program", async () => {
    const source = `#include <err.h>\nint main(void) { errx(3, "message"); }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "main.c: message", exitCode: 3 });
  });

  test.skipIf(isWindows)("the process is as the parent has left it", async () => {
    using dir = tempDir("c-process", { "main.c": asLeftByParent });
    expect(await spawn(["sh", "-c", `"$0" main.c a b <&- 7>&1`, bunExe()], String(dir))).toMatchObject({
      stdout: "3 b 1 -1 0",
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(isWindows).each([
    ["0", "a\nbcd"],
    ["L", "a\nbdc"],
    ["4096", "bda\nc"],
  ])("stdbuf -o%s", async (_STDBUF_O, stdout) => {
    using dir = tempDir("c-stdbuf", {
      "main.c": `#include <stdio.h>\n#include <unistd.h>\nint main(void) { puts("a"); write(1, "b", 1); putchar('c'); write(1, "d", 1); }`,
    });
    expect(await spawn([bunExe(), "main.c"], String(dir), { _STDBUF_O })).toMatchObject({ stdout, exitCode: 0 });
  });

  const debuggingAllocator = ["/lib/x86_64-linux-gnu", "/lib/aarch64-linux-gnu", "/lib64", "/usr/lib"]
    .map(directory => join(directory, "libc_malloc_debug.so.0"))
    .find(existsSync);
  test.skipIf(!debuggingAllocator || isASAN)("a preloaded libc_malloc_debug.so is the allocator", async () => {
    using dir = tempDir("c-malloc-debug", {
      "main.c": `#include <malloc.h>\nint main(void) { return malloc_usable_size(malloc(5)); }`,
    });
    const env = { LD_PRELOAD: debuggingAllocator, MALLOC_CHECK_: "3" };
    expect(await spawn([bunExe(), "main.c"], String(dir), env)).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.skipIf(!isWindows).each([
    ["int wmain(int argc, wchar_t **argv, wchar_t **envp)", `argc == 3 && !wcscmp(argv[2], L"\\u4e2d b") && *envp`],
    [
      "int WINAPI WinMain(HINSTANCE self, HINSTANCE none, LPSTR line, int show)",
      `self && !none && !strncmp(line, "a \\"", 3)`,
    ],
    [
      "int WINAPI wWinMain(HINSTANCE self, HINSTANCE none, LPWSTR line, int show)",
      `!wcscmp(line, L"a \\"\\u4e2d b\\"")`,
    ],
  ])("%s", async (entry, condition) => {
    const source = `#include <windows.h>\n#include <string.h>\n#include <wchar.h>\n${entry} { return ${condition} ? 3 : 1; }`;
    expect(await run({ "main.c": source }, "main.c", "a", "\u4e2d b")).toMatchObject({ stderr: "", exitCode: 3 });
  });

  test.each([
    ["return 3", "first last"],
    ["exit(3)", "first last"],
    ...(isWindows ? [] : [[`errx(3, "")`, "first last"]]),
    // The C library of Windows flushes its streams when it is unloaded.
    ["quick_exit(3)", isWindows ? "quickfirst" : "quick"],
    ["_Exit(3)", isWindows ? "first" : ""],
  ])("%s runs the handlers that it should", async (end, expected) => {
    const { stdout, exitCode } = await run(
      {
        "main.c": `
          ${isWindows ? "#include <io.h>" : "#include <err.h>\n#include <unistd.h>"}
          #include <stdio.h>
          #include <stdlib.h>
          static void last(void) { printf("last"); }
          static void quick(void) { write(1, "quick", 5); }
          int main(void) { atexit(last); at_quick_exit(quick); printf("first "); ${end}; }
        `,
      },
      "main.c",
    );
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(3);
  });

  test("C_INCLUDE_PATH comes ahead of the system's headers", async () => {
    using dir = tempDir("c-include-path", {
      "main.c": `#include <errno.h>\nint main(void) { return OWN; }`,
      "headers/errno.h": "#define OWN 7",
    });
    const C_INCLUDE_PATH = ["nowhere", "", "headers"].join(delimiter);
    expect(await spawn([bunExe(), "main.c"], String(dir), { C_INCLUDE_PATH })).toMatchObject({
      stderr: "",
      exitCode: 7,
    });
  });

  test.each([[["main.c"]], [["out/main.js"]]])("#pragma comment(lib) links with a library: %j", async args => {
    const [library, declaration, call] = isWindows
      ? ["crypt32.lib", "int CertCloseStore(void *, unsigned long);", "CertCloseStore(0, 0)"]
      : ["z", "const char *zlibVersion(void);", "zlibVersion()[0] == '1'"];
    using dir = tempDir("c-library", {
      "main.c": `${declaration}\nint main(void) { return ${call} ? 3 : 1; }\n#pragma comment(lib, "unused")\n#pragma comment(lib, "${library}")`,
    });
    if (args[0] !== "main.c") await spawn([bunExe(), "build", "--target=bun", "main.c", "--outdir=out"], String(dir));
    expect(await spawn([bunExe(), ...args], String(dir))).toMatchObject({ stderr: "", exitCode: 3 });
  });

  test("the handler that a constructor gives a signal stays", async () => {
    const source = `
      #include <signal.h>
      #include <stdlib.h>
      static void handle(int signal) { _Exit(9); }
      __attribute__((constructor)) static void first(void) { signal(SIGSEGV, handle); }
      int main(void) { return *(volatile int *)8; }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 9 });
  });

  test("a function of the library has the type that the program gives it", async () => {
    const source = `
      int llrint(double);
      int main(void) { volatile double x = -2.6; long long y = llrint(x); return y == -3 ? sizeof llrint(x) : 9; }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 4 });
  });

  test("#pragma once goes by the file, not by its path or text", async () => {
    const once = `#pragma once\n#include "value.h"\n`;
    const files = {
      "a/once.h": once,
      "a/value.h": "+ 1",
      "b/once.h": once,
      "b/value.h": "+ 10",
      "main.c": `int main(void) { return 0\n#include "a/once.h"\n#include "b/../a/once.h"\n#include "b/once.h"\n; }`,
    };
    expect(await run(files, "main.c")).toMatchObject({ stderr: "", exitCode: 11 });
  });

  test.skipIf(isWindows)("the functions in .init_array and .fini_array are called", async () => {
    const source = `
      #include <stdio.h>
      static void a(void) { printf("a"); } static void b(void) { printf("b"); } static void c(void) { printf("c"); }
      __attribute__((section(".init_array"), used)) static void (*last[])(void) = { b, 0, c };
      __attribute__((section(".init_array.00200"), used)) static void (*first)(void) = a;
      __attribute__((section(".fini_array"), used)) static void (*at_end[])(void) = { a, b };
      __attribute__((section(".elsewhere"), used)) static void (*never)(void) = c;
      int main(void) { printf("-"); }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stdout: "abc-ba", stderr: "", exitCode: 0 });
  });

  test.skipIf(isWindows).each([[["main.c"]], [["out/main.js"]]])(
    "%j calls a function of a library in .init_array",
    async args => {
      const source = `
      #include <unistd.h>
      __attribute__((section(".init_array"), used)) static void (*first)(int) = _exit;
      int main(void) { return 9; }`;
      using dir = tempDir("c-init-array", { "main.c": source });
      await spawn([bunExe(), "build", "--target=bun", "--outdir=out", "main.c"], String(dir));
      expect(await spawn([bunExe(), ...args, "a", "b"], String(dir))).toMatchObject({ stderr: "", exitCode: 3 });
    },
  );

  test.skipIf(!isLinux)("a number in .init_array is no address", async () => {
    const source = `__asm__(".section .init_array,\\"aw\\"\\n.double 2\\n.text"); int main(void) { return 9; }`;
    using dir = tempDir("c-init-array", { "main.c": source });
    await spawn([bunExe(), "build", "--target=bun", "--outdir=out", "main.c"], String(dir));
    expect(await spawn([bunExe(), "out/main.js"], String(dir))).toMatchObject({ stderr: "", exitCode: 9 });
  });

  // It ends the process if the code that calls it is not replaced.
  const caller = `
    #include <stdlib.h>
    #include <time.h>
    __attribute__((noinline)) static void *caller(void) {
      static time_t end;
      static unsigned calls;
      if (calls++ % 65536 == 0 && (end = end ? end : time(0) + 30) < time(0)) _Exit(9);
      return __builtin_return_address(0);
    }`;

  test("what is hot is compiled again", async () => {
    const source = `${caller}
      static long long hot(void) { return (long long)caller() + 1; }
      int main(void) {
        long long first = hot();
        while (hot() == first);
        return 5;
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.each([
    ["a computed goto", "static void *to[] = { &&again, &&out }; again: goto *to[caller() != first]; out:;"],
    ["a long double", "long double x = 1; while (caller() == first) x = x * 0.5L + 1; if (x > 2) return 1;"],
    ["an entry in the middle", "if (argc) goto middle; while (caller() == first) { argc++; middle: argc *= 3; }"],
    [
      "an operand of asm that has a size ahead of it",
      `${isArm64 ? '__asm__("fabs %s0, %s0" : "+w"(argc))' : '__asm__("inc %k0" : "+r"(argc))'}; while (caller() == first);`,
    ],
  ])("a loop with %s is taken over while it runs", async (_, loop) => {
    const source = `${caller}
      int main(int argc, char **argv) {
        void *volatile first = 0;
        #define caller() (now = caller(), first = first ? first : now, now)
        void *now;
        ${loop}
        return 5;
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test("what is hot is compiled again beside a table that names a missing symbol", async () => {
    const source = `${caller}
      void nowhere(void); static void (*const unused[])(void) = { nowhere };
      __attribute__((noinline)) static inline int known(int n) { return n; }
      static inline int pick(int n) { return __builtin_constant_p(n) ? known(n) : n; }
      __attribute__((noinline)) static long long hot(void) { return (long long)caller() + pick(1); }
      int main(void) {
        long long first = hot();
        while (hot() == first);
        return 5;
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test("a function that calls setjmp is compiled again", async () => {
    const source = `${caller}
      #include <setjmp.h>
      __attribute__((noinline)) static long long hot(void) { jmp_buf b; if (setjmp(b)) return 0; return (long long)caller() + 1; }
      int main(void) {
        long long first = hot();
        while (hot() == first);
        return 5;
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test("a deeply nested function is compiled again", async () => {
    const source = `${caller}
      __attribute__((noinline)) static long long hot(void) { return ${Buffer.alloc(1500, "(")}(long long)caller()${Buffer.alloc(4500, "+1)")}; }
      int main(void) {
        long long first = hot();
        while (hot() == first);
        return 5;
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test("deeply nested loops do not hold up the optimizer", async () => {
    using dir = tempDir("c-nested-loops", {
      "main.c": `volatile int go; int x;
        __attribute__((noinline)) static void f(void) { ${Buffer.alloc(24_000, "while(go){x++;  ")} ${Buffer.alloc(1500, "}")} }
        int main(void) { f(); f(); f(); return 5; }`,
    });
    const result = await spawn([bunExe(), "main.c"], String(dir), { BUN_DEBUG_C_OPTIMIZE_AFTER: "1" });
    expect(result).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.skipIf(!isLinux)("no thread takes signals that the program has not started", async () => {
    const source = `#include <dirent.h>
      #include <pthread.h>
      #include <signal.h>
      #include <stdio.h>
      #include <stdlib.h>
      #include <unistd.h>
      static const int numbers[] = { SIGABRT, SIGTRAP, SIGSEGV, SIGBUS, SIGILL, SIGFPE };
      static pthread_t main_thread;
      static volatile int here;
      static void note(int number) { here += pthread_equal(pthread_self(), main_thread) != 0; }
      static void look_at_other_threads(void) {
        DIR *threads = opendir("/proc/self/task");
        if (!threads) exit(1);
        for (struct dirent *it; (it = readdir(threads));) {
          char line[300];
          unsigned long long blocked;
          int zero_if_it_has_ended = 0;
          snprintf(line, sizeof line, "/proc/self/task/%s/status", it->d_name);
          FILE *status = atoi(it->d_name) > 0 && atoi(it->d_name) != getpid() ? fopen(line, "r") : 0;
          while (status && fgets(line, sizeof line, status))
            if (sscanf(line, "Threads: %d", &zero_if_it_has_ended) != 1 && sscanf(line, "SigBlk: %llx", &blocked) == 1 && zero_if_it_has_ended)
              for (int i = 1; i < 32; i++)
                if (!(blocked >> (i - 1) & 1) && i != SIGKILL && i != SIGSTOP) fprintf(stderr, "another thread takes signal %d\\n", i);
          if (status) fclose(status);
        }
        closedir(threads);
      }
      static void send_signals(void) {
        sigset_t all, former;
        look_at_other_threads();
        sigfillset(&all);
        pthread_sigmask(SIG_BLOCK, &all, &former);
        for (int i = 0; i < 6; i++) kill(getpid(), numbers[i]);
        pthread_sigmask(SIG_SETMASK, &former, 0);
      }
      #define HOT(n) __attribute__((noinline)) static unsigned f##n(unsigned x) { for (int i = 0; i < 9; i++) x = x * 31 + (x >> n ^ i); return x; }
      HOT(1) HOT(2) HOT(3) HOT(4) HOT(5)
      #define CALL(n) for (int i = 0; i < 3000; i++) x = f##n(x); send_signals();
      int main(void) {
        unsigned x = 1;
        main_thread = pthread_self();
        for (int i = 0; i < 6; i++) signal(numbers[i], note);
        CALL(1) CALL(2) CALL(3) CALL(4) CALL(5)
        return here;
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 30 });
  });

  test.skipIf(!isLinux || isMusl || isASAN).each([
    ["gets hot", "for (int i = 0; i < 100000; i++) x = f(x);", 0, ""],
    ["is compiled", "x = g(1);", 1 << 20, ""],
    ["is compiled in a child", "x = g(1);", 1 << 20, "if (fork()) return status_of_child(); start();"],
  ])("a signal arrives while malloc is locked, and the handler %s", async (_, statement, padding, fork) => {
    const source = `
      #define _GNU_SOURCE
      #include <malloc.h>
      #include <signal.h>
      #include <stdio.h>
      #include <sys/prctl.h>
      #include <sys/wait.h>
      #include <unistd.h>
      static volatile unsigned x;
      extern int absent __attribute__((weak));
      __attribute__((noinline)) static unsigned f(unsigned x) { return x * 31 + !&absent; }
      static unsigned (*volatile g)(unsigned) = f;
      static void handle(int number) { ${statement} }
      static ssize_t interrupt(void *unused, const char *text, size_t size) { raise(SIGUSR1); return size; }
      __attribute__((noinline)) static void start(void) { x = 0; }
      static int status_of_child(void) { int status; prctl(PR_SET_PDEATHSIG, SIGKILL); wait(&status); return WEXITSTATUS(status); }
      int main(void) {
        signal(SIGUSR1, handle);
        ${fork}
        FILE *former = stderr;
        stderr = fopencookie(0, "w", (cookie_io_functions_t){ .write = interrupt });
        setvbuf(stderr, 0, _IONBF, 0);
        prctl(PR_SET_PDEATHSIG, SIGKILL);
        malloc_stats();
        stderr = former;
        return 3;
      }${Buffer.alloc(padding, "\n")}`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 3 });
  });

  test.skipIf(!isLinux || isASAN)("a handler gets hot that has interrupted Bun's allocator", async () => {
    const functions = Array.from({ length: 60 }, (_, i) => "f" + i);
    using dir = tempDir("c-handler-in-allocator", {
      "handler.c": `#include <signal.h>
        #include <sys/time.h>
        static unsigned t[256], x;
        static volatile int seen;
        #define S x = x * 31 + (x >> 3) + i, t[x >> 3 & 255] ^= x;
        ${functions.map((it, i) => `static void ${it}(void) { for (int i = 0; i < 60; i++) { ${Buffer.alloc(8 * i, "S ")} } }`).join("\n")}
        static void (*const all[])(void) = { ${functions} };
        static void again(void) { setitimer(ITIMER_REAL, &(struct itimerval){ .it_value.tv_usec = 300 }, 0); }
        static void handle(int number) { all[seen++](); if (seen < 60) again(); }
        void start(void) { signal(SIGALRM, handle); again(); }
        int count(void) { return seen; }`,
      "index.js": `import { start, count } from "./handler.c";
        start();
        for (let kept = []; count() < 60; ) if (kept.push(new ArrayBuffer(40000)) > 5000) (kept = []), Bun.gc(true);
        console.log("done");`,
    });
    const result = await spawn([bunExe(), "index.js"], String(dir), { BUN_DEBUG_C_OPTIMIZE_AFTER: "20" });
    expect(result).toMatchObject({ stdout: "done", stderr: "", exitCode: 0 });
  });

  test.skipIf(!isLinux || isMusl || isASAN).each([
    ["by name", "f", "signal(SIGUSR1, handle); start();"],
    ["through a pointer", "g", "signal(SIGUSR1, handle); start();"],
    ["through a pointer, and is set later", "g", "start(); signal(SIGUSR1, handle);"],
  ])("fork waits for malloc, which a signal has interrupted, and the handler calls %s", async (_, callee, order) => {
    const source = `
      #define _GNU_SOURCE
      #include <fcntl.h>
      #include <malloc.h>
      #include <pthread.h>
      #include <signal.h>
      #include <stdio.h>
      #include <string.h>
      #include <sys/prctl.h>
      #include <unistd.h>
      #pragma GCC optimize("O0")
      struct large { char bytes[300]; } from, to;
      static volatile int may_fork, forks, status = -1;
      __attribute__((noinline)) static int f(void) { to = from; return getppid(); }
      static int (*volatile g)(void) = f;
      static void handle(int number) { ${callee}(); }
      static int sleeps(void) { char text[300] = { 0 }; pread(status, text, 299, 0); return strrchr(text, ')')[2] == 'S'; }
      static ssize_t interrupt(void *unused, const char *text, size_t size) {
        if (may_fork) return size;
        sleeps(), raise(0);
        for (may_fork = 1; !forks || !sleeps(););
        raise(SIGUSR1);
        return size;
      }
      static void note(void) { forks = 1; }
      static void *work(void *unused) {
        status = open("/proc/thread-self/stat", O_RDONLY);
        while (!may_fork);
        if (!fork()) _exit(0);
        return 0;
      }
      static pthread_t thread;
      static void start(void) { pthread_create(&thread, 0, work, 0); }
      int main(void) {
        prctl(PR_SET_PDEATHSIG, SIGKILL);
        pthread_atfork(note, 0, 0);
        ${order}
        FILE *former = stderr;
        stderr = fopencookie(0, "w", (cookie_io_functions_t){ .write = interrupt });
        setvbuf(stderr, 0, _IONBF, 0);
        while (status < 0);
        malloc_stats();
        stderr = former;
        return pthread_join(thread, 0) + 3;
      }${Buffer.alloc(1 << 20, "\n")}`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 3 });
  });

  test.skipIf(!isLinux).each(["unshare(CLONE_VM)", "syscall(SYS_unshare, CLONE_VM)"])(
    "%s finds no thread that the program has not started",
    async call => {
      const source = `
        #define _GNU_SOURCE
        #include <errno.h>
        #include <sched.h>
        #include <signal.h>
        #include <sys/syscall.h>
        #include <unistd.h>
        static void handle(int number) {}
        __attribute__((noinline)) static unsigned f(unsigned x) { return x * 31 + 1; }
        int main(void) {
          volatile unsigned x = 0;
          signal(SIGUSR1, handle);
          for (int i = 0; i < 100000; i++) x = f(x);
          return ${call} == 0 || errno != EINVAL ? 3 : 4;
        }`;
      expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 3 });
    },
  );

  test.skipIf(!isLinux)("the main thread takes no signals after its end", async () => {
    const source = `#include <pthread.h>
      #include <signal.h>
      #include <stdio.h>
      #include <stdlib.h>
      #include <string.h>
      #include <unistd.h>
      static int main_thread_has_ended(void) {
        char line[300];
        snprintf(line, sizeof line, "/proc/self/task/%d/stat", getpid());
        FILE *stat = fopen(line, "r");
        int has_ended = strrchr(fgets(line, sizeof line, stat), ')')[2] == 'Z';
        fclose(stat);
        return has_ended;
      }
      static void *wait_for_signal(void *unused) {
        sigset_t set;
        int number;
        sigemptyset(&set);
        sigaddset(&set, SIGTERM);
        pthread_sigmask(SIG_BLOCK, &set, 0);
        while (!main_thread_has_ended()) sched_yield();
        kill(getpid(), SIGTERM);
        sigwait(&set, &number);
        _exit(number == SIGTERM ? 5 : 6);
      }
      int main(void) {
        pthread_t thread;
        pthread_create(&thread, 0, wait_for_signal, 0);
        pthread_exit(0);
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.skipIf(isWindows)("the child of a fork optimizes what is hot in it", async () => {
    const source = `${caller}
      #include <sys/wait.h>
      #include <unistd.h>
      #define HOT(name) __attribute__((noinline)) static long long name(void) { return (long long)caller() + 1; }
      HOT(in_parent) HOT(in_child)
      int main(void) {
        long long first = in_parent();
        for (int i = 1; in_parent() == first; i++) {
          if (i % 500) continue;
          int status;
          if (fork() == 0) {
            for (first = in_child(); in_child() == first;);
            _exit(7);
          }
          if (wait(&status) < 0 || status != 7 << 8) return 1;
        }
        return 5;
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.skipIf(isWindows)("what gets hot in the child of a vfork is left to the parent", async () => {
    const source = `${caller}
      #include <sys/wait.h>
      #include <unistd.h>
      __attribute__((noinline)) static long long hot(void) { return (long long)caller() + 1; }
      int main(void) {
        long long first = hot();
        if (vfork() == 0) {
          for (int i = 0; i < 20000; i++) hot();
          _exit(0);
        }
        wait(0);
        if (fork() == 0) _exit(0);
        wait(0);
        while (hot() == first);
        return 5;
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
  });

  const unannounced = [
    ["_Fork", "extern int _Fork(void) __attribute__((weak)); int child = (_Fork ? _Fork : fork)();"],
    ["syscall", "int child = syscall(SYS_clone, SIGCHLD, 0, 0, 0, 0);"],
    ["clone", "static char stack[1 << 16]; int child = clone(cold, stack + sizeof stack, SIGCHLD, 0);"],
  ];

  test.skipIf(!isLinux).each(unannounced)("the child of %s runs while another thread compiles", async (_, start) => {
    const source = `
      #define _GNU_SOURCE
      #include <pthread.h>
      #include <sched.h>
      #include <signal.h>
      #include <sys/syscall.h>
      #include <sys/wait.h>
      #include <time.h>
      #include <unistd.h>
      #pragma GCC optimize("O0")
      static volatile int is_done;
      static long busy(clockid_t clock) { struct timespec t = { 1 }; clock_gettime(clock, &t); return t.tv_sec * 1000000 + t.tv_nsec / 1000; }
      __attribute__((noinline)) void slow(void) { ${Buffer.alloc(isDebug || isASAN ? 1 << 19 : 1 << 22, ";")} }
      __attribute__((noinline)) int cold(void *p) { return 7; }
      static void *work(void *unused) { slow(); is_done = 1; return 0; }
      int main(void) {
        pthread_t thread;
        __typeof__(clone) *volatile to_clone = clone;
        __typeof__(syscall) *volatile to_syscall = syscall;
      #define clone to_clone
      #define syscall to_syscall
        clockid_t clock;
        pthread_getcpuclockid(pthread_self(), &clock), busy(clock);
        pthread_create(&thread, 0, work, 0);
        pthread_getcpuclockid(thread, &clock);
        while (!is_done && busy(clock) < 500);
        ${start}
        if (child == 0) _exit(cold(0));
        int status = 0;
        time_t end = time(0) + 30;
        while (waitpid(child, &status, WNOHANG) == 0) if (time(0) > end) kill(child, SIGKILL);
        return status == 7 << 8 ? 5 : 1;
      }${Buffer.alloc(1 << 20, "\n")}`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.skipIf(!isLinux).each(unannounced)(
    "the child of %s compiles while the parent reads what is hot",
    async (_, start) => {
      const source = `
      #define _GNU_SOURCE
      #include <sched.h>
      #include <signal.h>
      #include <sys/syscall.h>
      #include <sys/wait.h>
      #include <time.h>
      #include <unistd.h>
      __attribute__((noinline)) void hot(void) { ${Buffer.alloc(1 << 18, ";")} }
      __attribute__((noinline)) int cold(void *p) { return 7; }
      int main(void) {
        time_t end = time(0) + 30;
        for (int turn = 0; turn < 10; turn++) {
          for (int i = 0; i < 1000; i++) hot();
          ${start}
          if (child == 0) _exit(cold(0));
          int status = 0;
          while (waitpid(child, &status, WNOHANG) == 0) if (time(0) > end) kill(child, SIGKILL);
          if (status != 7 << 8) return 1;
        }
        return 5;
      }${Buffer.alloc(1 << 20, "\n")}`;
      expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 5 });
    },
  );

  test("an address may be a constant", async () => {
    const files = {
      "index.js": `
        const { ptr } = require("bun:ffi");
        const memory = new Uint8Array(16);
        require("fs").writeFileSync("base.h", "#define BASE ((unsigned char *)" + ptr(memory) + "ull)");
        const { fill, through_call, in_member } = require("./fixed.c");
        console.log(fill(4), through_call(), in_member(1), memory[0]);`,
      "fixed.c": `
        #include "base.h"
        int fill(unsigned long long n) { int before = BASE[0]; for (unsigned long long i = 0; i < n; i++) BASE[i] = 7; return before + BASE[0]; }
        __attribute__((noinline)) static void set(unsigned long long i) { BASE[i] = 9; }
        int through_call(void) { int before = BASE[5]; set(5); set(6); return before + BASE[5]; }
        int in_member(long long i) { BASE[9] = 1; ((struct { char a, b; } *)(BASE + 7 + i))->b = 3; return BASE[9]; }`,
    };
    using dir = tempDir("fixed-c", files);
    const result = await spawn([bunExe(), "index.js"], String(dir), { BUN_DEBUG_C_OPTIMIZE_AFTER: "1" });
    expect(result).toMatchObject({ stdout: "7 9 3 7", stderr: "", exitCode: 0 });
  });

  test.skipIf(!isWindows).each([
    ["a fault", "return fault();", 0xc0000005],
    ["a fault that is left to the filter of the process", "SetUnhandledExceptionFilter(filter); return fault();", 7],
    // Without the guarantee there is no room left for the registers of some processors, which is a fault of its own.
    ["an overflow of the stack", "SetThreadStackGuarantee(&(ULONG){ 65536 }); return deeper();", 0xc00000fd],
  ])("%s ends the program as it ends any other", async (_, body, code) => {
    const source = `
      #include <windows.h>
      static int fault(void) { return *(volatile int *)8; }
      static int deeper(void) { volatile int n = deeper(); return n; }
      static LONG filter(EXCEPTION_POINTERS *info) { ExitProcess(7); }
      int main(void) { ${body} }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: code & 255 });
  });

  test.skipIf(isWindows)("a signal ends the program as it ends any other", async () => {
    const { stderr, signalCode } = await run(
      {
        "main.c": `
          #include <sys/resource.h>
          int main(void) { setrlimit(RLIMIT_CORE, &(struct rlimit){ 0, 0 }); return *(volatile int *)8; }
        `,
      },
      "main.c",
    );
    expect({ stderr, signalCode }).toEqual({ stderr: "", signalCode: "SIGSEGV" });
  });

  test("errno is zero at the start", async () => {
    const source = `#include <errno.h>\nint main(void) { return errno + 3; }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 3 });
  });

  test.skipIf(isWindows).each([
    ["", "0 0 0 0 1"],
    ["trap '' PIPE XFSZ ABRT;", "1 1 1 0 1"],
  ])("signals are as the parent has left them: %j", async (trap, stdout) => {
    const source = `
      #include <signal.h>
      #include <stdio.h>
      int main(void) {
        int numbers[] = { SIGPIPE, SIGXFSZ, SIGABRT, SIGSYS };
        for (int i = 0; i < 4; i++) printf("%ld ", (long)signal(numbers[i], SIG_DFL));
        stack_t stack;
        sigaltstack(0, &stack);
        printf("%d", stack.ss_flags == SS_DISABLE);
      }`;
    using dir = tempDir("c-signals", { "main.c": source });
    const result = await spawn(["sh", "-c", `${trap} exec "$0" main.c`, bunExe()], String(dir));
    expect(result).toMatchObject({ stdout, stderr: "", exitCode: 0 });
  });

  test.skipIf(isWindows)("JavaScript gets its signal handlers back", async () => {
    const files = {
      "main.c": "int main(void) { return 0; }",
      "main.js": "",
      "handlers.c": `
        #include <signal.h>
        int kind(int number) { struct sigaction a; sigaction(number, 0, &a); return a.sa_handler == SIG_DFL ? 0 : a.sa_handler == SIG_IGN ? 1 : 2; }
      `,
      "preload.js": `
        const { kind } = require("./handlers.c");
        process.on("exit", () => console.log(Array.from({ length: 31 }, (_, i) => kind(i + 1)).join("")));
      `,
    };
    const [c, js] = await Promise.all(["main.c", "main.js"].map(main => run(files, "--preload=./preload.js", main)));
    expect(c.stdout).toMatch(/^[012]*1[012]*$/);
    expect(c).toEqual(js);
  });

  test.each([
    ["a byte order mark", `\ufeff#define A 3\nint main(void) { return A; }`],
    ["CRLF", `#define A 1 + \\\r\n 2\r\nint ma\\\r\nin(void) { // \\\r\n return 1;\r\n return A; }\r\n`],
    ["blanks behind a backslash", `#define A 1 + \\ \t\n 2\nint main(void) { return A; }`],
    ["control characters", `[[vendor::name(\x01a.b)]] int main(void) {\x17return 3; }\x1a`],
    ["DEL", `int main(void) { /* \x7f */ return "a\x7f"[1] - 124; }`],
  ])("the text may have %s", async (_, source) => {
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 3 });
  });

  test("many zeros in a line", async () => {
    const zeros = Buffer.alloc(400_000, "\0a");
    const source = `/* ${zeros} */ char s[] = "${zeros}"; int main(void) { return sizeof s != 400001 || s[399998] || !s[399999]; }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 0 });
  });

  test("tokens may lie far apart", async () => {
    const far = (fill: string) => Buffer.alloc(70_000, fill);
    const source = `#include <stdio.h>
      #include <string.h>
      #define LINE(unused) __LINE__
      int ${far("a")} = 1;
      int string(void) { return strlen("${far("{a")}"); }
      int name(void) { return ${far("a")}; }
      int number(void) { return 2.${far("0")}; }
      int spaces(void) { int x = 3; ${far(" ")} return x; }
      int comments(void) { int x = 4; ${far("/* { */")} ${far("// { \\\n{\n\n")} return x; }
      int lines(void) { int x = __LINE__ - LINE(
        ); ${far("\n")} return x; }
      int main(void) {
        for (int i = 0; i < 20000; i++) string(), name(), number(), spaces(), comments(), lines();
        printf("%d %d %d %d %d %d", string(), name(), number(), spaces(), comments(), lines());
      }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({
      stdout: "70000 1 2 3 4 " + (isLinux ? 0 : -1),
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(!isLinux || isASAN)("memory that is counted is taken as it is needed", async () => {
    using dir = tempDir("c-counted-memory", {
      "main.c": `#include <stdio.h>
        static char zeros[1 << 20];
        int main(void) { int all = 0; for (int i = 0; i < 1 << 20; i++) all += ++zeros[i]; printf("%d", all); }`,
    });
    const result = await spawn(["sh", "-c", `ulimit -d 1000000 && exec "$0" main.c`, bunExe()], String(dir));
    expect(result).toMatchObject({ stdout: "1048576", stderr: "", exitCode: 0 });
  });

  test.skipIf(!isLinux || isASAN)("a program that takes all the memory there is goes on", async () => {
    const functions = Array.from({ length: 400 }, (_, i) => "f" + i);
    using dir = tempDir("c-no-memory", {
      "main.c": `#include <sys/mman.h>
        static unsigned t[256];
        #define S x = x * 31 + (x >> 3) + i, t[x >> 3 & 255] ^= x, x += t[x >> 5 & 255];
        #define F(name) static unsigned name(unsigned x) { for (int i = 0; i < 100; i++) { S S S S S S S S } return x; }
        ${functions.map(it => `F(${it})`).join(" ")}
        static unsigned (*all[])(unsigned) = { ${functions} };
        volatile unsigned x;
        int main(void) {
          for (long n = 1 << 30; n >= 4096; n /= 2) while (mmap(0, n, 3, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0) != MAP_FAILED);
          for (int i = 0; i < 400; i++) x = all[i](x);
          return 3;
        }`,
    });
    const result = await spawn(["sh", "-c", `ulimit -d 1000000 && exec "$0" main.c`, bunExe()], String(dir), {
      BUN_DEBUG_C_OPTIMIZE_AFTER: "20",
    });
    expect(result).toMatchObject({ stderr: "", exitCode: 3 });
  });

  // With --hardened-malloc.
  test.skipIf(!isLinux || isASAN)("a program that leaves what the allocator keeps for others goes on", async () => {
    using dir = tempDir("c-little-memory", {
      "main.c": `#include <sys/mman.h>
        static unsigned t[256];
        #define S x = x * 31 + (x >> 3) + i, t[x >> 3 & 255] ^= x, x += t[x >> 5 & 255];
        unsigned f(unsigned x) { for (int i = 0; i < 100; i++) { ${Buffer.alloc(1280, "S ")} } return x; }
        int main(void) {
          void *left = mmap(0, 100 << 20, 3, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
          for (long n = 1 << 30; n >= 4096; n /= 2) while (mmap(0, n, 3, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0) != MAP_FAILED);
          munmap(left, 100 << 20);
          f(1);
          return 3;
        }`,
    });
    const result = await spawn(["sh", "-c", `ulimit -d 1000000 && exec "$0" main.c`, bunExe()], String(dir), {
      BUN_DEBUG_C_OPTIMIZE_AFTER: "20",
    });
    expect(result).toMatchObject({ stderr: "", exitCode: 3 });
  });

  test.skipIf(!isLinux || isASAN)("what lies between literals is not read ahead of time", async () => {
    const formats = Array.from({ length: 40 }, (_, i) => `"${i}%n${Buffer.alloc(1 << 15, "a")}"`);
    using dir = tempDir("c-between-literals", {
      "main.c": `const char *formats[] = { ${formats} };
        int on[] = { 1, 0 }, sum;
        __attribute__((noinline)) void add(unsigned at, int from) {
          for (int i = from; i < 2; i++) if (on[i]) sum += "abcdefgh"[at & 0xfffffff];
        }
        int main(void) { for (int i = 0; i < 100; i++) add(i & 7, 0); add(30000000, 1); return 3; }`,
    });
    const result = await spawn(["sh", "-c", `ulimit -d 1000000 && exec "$0" main.c`, bunExe()], String(dir), {
      BUN_DEBUG_C_OPTIMIZE_AFTER: "20",
    });
    expect(result).toMatchObject({ stderr: "", exitCode: 3 });
  });

  test.skipIf(isWindows)("an error that comes to light on another thread is reported", async () => {
    const source = `#include <pthread.h>
      void missing(void);
      static void *start(void *it) { missing(); return it; }
      int main(void) { pthread_t thread; pthread_create(&thread, 0, start, 0); pthread_join(thread, 0); }`;
    const { stderr, exitCode } = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect({ stderr, exitCode }).toEqual({ stderr: 'error: undefined symbol "missing"', exitCode: 1 });
  });

  test
    .skipIf(isWindows)
    .each([
      "static void f(void) { seen = &absent; }",
      "static void f(void) { static void (*table)(void) = missing; table(); }",
      "static void g(void) { seen = &absent; } static void f(void) { g(); }",
      "static inline void f(void) { static int *one = &absent, **other = &one; seen = other; }",
    ])("all that is left is compiled for a handler, and nothing calls %s", async never => {
    const source = `#include <pthread.h>
      #include <signal.h>
      void missing(void); extern int absent; const void *volatile seen; volatile int count;
      static int off(void) { return 0; }
      ${never}
      static inline void pick(int k) { if (__builtin_constant_p(k) && off()) f(); else count++; }
      static void handler(int number) { ((void (*)(void))seen)(); }
      static void raised(int number) { if (off()) f(); count++; }
      static void *start(void *it) { return it; }
      int main(void) {
        for (int i = 0; i < 100; i++) pick(3);
        signal(SIGUSR2, raised), raise(SIGUSR2);
        pthread_t thread;
        signal(SIGUSR1, handler), pthread_create(&thread, 0, start, 0), pthread_join(thread, 0);
        for (int i = 0; i < 100; i++) pick(3);
        return count;
      }`;
    using dir = tempDir("c-all-that-is-left", { "main.c": source + Buffer.alloc(1 << 20, "\n") });
    const result = await spawn([bunExe(), "main.c"], String(dir), { BUN_DEBUG_C_OPTIMIZE_AFTER: "20" });
    expect(result).toMatchObject({ stderr: "", exitCode: 201 });
  });

  test.each([
    ["0 1 2", "if (i == 3) seen = &absent;"],
    ["0 1 2", "count += i == 3 ? absent : 1;"],
    ["0 1 2", "seen = i == 3 ? &absent : 0;"],
    ["0 1 2", "static int *one = &absent; if (i == 3) seen = one;"],
    ["0 1 2", "static int *one = &absent; seen = i == 3 ? one : 0;"],
    ["0 1 2", "static int *one = &absent, **other = &one; if (i == 3) seen = other;"],
    ["0 1 2", "static struct own one = { &one, &absent }; if (i == 3) seen = one.it;"],
    ["0 1 2", "if (i == 3) seen = &absent; count = count ? i + 1 : i + 2;"],
    ["0 1 2", "static int *one = &absent; if (i == 3) seen = one; count = count ? i + 1 : i + 2;"],
    ["", "static int *one = &absent; static __attribute__((used)) int **other = &one;"],
    ["", "static __attribute__((used)) int *one = &absent;"],
    ["", "static int *one LABEL = &absent;"],
    ["", "static void *all[2] = { (void *)sizeof(({ static void *inner LABEL = all; 1; })), &absent };"],
    ["", "static int *one = &absent; static _Thread_local int **other = &one; seen = other;"],
    ["", "static int *one = &absent; static void *all[] = { &&here, &one }; goto *all[0]; here:;"],
    ["", "static const struct own one = { &one, &absent }; static const void *other = one.it; seen = other;"],
    [
      "",
      "static const struct own all[2] = { { &all[1] }, { 0, &absent } }; static struct own one = all[0]; seen = &one;",
    ],
    ...(isLinux
      ? [
          ["", 'static int *one __attribute__((section("own"))) = &absent;'],
          ["", "static int *one = &absent; NAME(one);"],
          ["", "static int *all[2] = { 0, &absent }; SET(all);"],
        ]
      : []),
    ...(isArm64 ? [] : [["", "needs_constant(three()); seen = &absent;"]]),
  ])("a large program prints %p before it misses a symbol in %s", async (prints, body) => {
    const source = `#include <stdio.h>
      #define NAME(it) __asm__ volatile(".pushsection .data; .quad %c0; .popsection" : : "X"(&it))
      #define SET(it) __asm__(".globl other; .set other, %c0 + 8" : : "X"(it))
      #define LABEL __asm__("label")
      extern int absent; const void *volatile seen; volatile int count;
      struct own { const struct own *it; int *to; };
      static int three(void) { int sum = 0; for (int i = 0; i < 3; i++) sum++; return sum; }
      static inline void needs_constant(int it) { __asm__ volatile("addl %0, %%eax" : : "i"(it) : "eax"); }
      void f(int i) { ${body} }
      int main(void) { for (int i = 0; i < 5; i++) f(i), printf("%d ", i), fflush(stdout); }`;
    for (const after of ["1", "1000"]) {
      using dir = tempDir("c-misses-late", { "main.c": source + Buffer.alloc(1 << 20, "\n") });
      const result = await spawn([bunExe(), "main.c"], String(dir), { BUN_DEBUG_C_OPTIMIZE_AFTER: after });
      expect(result).toMatchObject({ stdout: prints, stderr: 'error: undefined symbol "absent"', exitCode: 1 });
    }
  });

  test.skipIf(!isLinux).each(["hook __attribute__((weak))", "end"])(
    "a static variable with the address of %s is the same one in all that is inlined",
    async declarator => {
      const source = `extern int ${declarator};
        static inline __attribute__((always_inline)) int *count(void) {
          static struct { int *to, count; } it = { &${declarator.split(" ")[0]} };
          return &it.count;
        }
        static void add(int times) { for (int i = 0; i < times; i++) *count() += 2; }
        void *volatile to; volatile int two = 2;
        void first(void) { to = &&here; goto *to; here: add(two); }
        __attribute__((noinline)) int hot(int times) { *count() = 1; add(times); return *count(); }
        int main(void) { first(); int sum = 0; for (int i = 0; i < 40; i++) sum += hot(two); return sum; }`;
      using dir = tempDir("c-same-variable", { "main.c": source + Buffer.alloc(1 << 20, "\n") });
      const result = await spawn([bunExe(), "main.c"], String(dir), { BUN_DEBUG_C_OPTIMIZE_AFTER: "1" });
      expect(result).toMatchObject({ stderr: "", exitCode: 200 });
    },
  );

  test.skipIf(!isLinux || isArm64)("a weak address stays zero when assembly names the symbol later", async () => {
    const source = `#define NAME __asm__(".pushsection .data; .quad hook; .popsection")
      extern int hook __attribute__((weak)); int *volatile seen; void *volatile to;
      static int *get(void) { return &hook; }
      int first(void) { to = &&here; goto *to; here: return get() == 0; }
      void name(void) { NAME; }
      static int three(void) { int sum = 0; for (int i = 0; i < 3; i++) sum++; return sum; }
      static inline int add(int x, int more) { __asm__("addl %1, %0" : "+r"(x) : "i"(more)); return x; }
      int last(void) { seen = get(); return add(seen == 0, three()); }
      int main(void) { int sum = first(); name(); return sum + last(); }`;
    const result = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(result).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.skipIf(!isLinux || isDebug || isASAN)("variables that multiply by inlining come to an end", async () => {
    using dir = tempDir("c-more-and-more", {
      "main.c": `#define MORE return f(n, 1, 2, 3, 4, 5, 6, 7, 8, __builtin_va_arg_pack());
        static inline __attribute__((always_inline)) int f(int n, ...) { ${Buffer.alloc(50, "MORE ")} }
        int main(void) { return f(1); }`,
    });
    const script = `ulimit -d 2000000 && exec "$0" build --target=bun main.c --outdir=out`;
    const { stderr, exitCode } = await spawn(["sh", "-c", script, bunExe()], String(dir));
    expect(stderr).toContain("the program is too large");
    expect(exitCode).toBe(1);
  });

  test.skipIf(isWindows).each([
    ["if (number) seen = &absent;", ""],
    ["if (number) seen = &absent;", "handle(0);"],
    ["static int *it = &absent; if (number) seen = it;", ""],
  ])("an address that a handler misses is reported when it gets there: %s %s", async (body, first) => {
    const source = `#include <signal.h>
      #include <stdio.h>
      extern int absent; int *volatile seen;
      __attribute__((noinline)) static void handle(int number) { ${body} }
      int main(void) { ${first} signal(SIGUSR2, handle); puts("set"); raise(SIGUSR2); puts("handled"); }`;
    const result = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(result).toMatchObject({ stdout: "set", stderr: 'error: undefined symbol "absent"', exitCode: 1 });
  });

  test.skipIf(isWindows).each([
    ["if (never) seen = &absent;", "signal(SIGUSR2, handle);"],
    ["if (never) seen = &absent;", "signal(SIGUSR1, set); raise(SIGUSR1);"],
    ["BARRIER; if (off()) seen = &absent;", "other(); signal(SIGUSR2, handle);"],
    ["static int *it = &absent; if (off()) seen = it;", "other(); handle(0); signal(SIGUSR2, handle);"],
  ])("and not if it never does: %s %s", async (body, first) => {
    const source = `#include <signal.h>
      #define BARRIER __asm__ volatile("" ::: "memory")
      extern int absent; int *volatile seen; volatile int last; static int never;
      static int off(void) { return 0; }
      __attribute__((noinline)) static void handle(int number) { ${body} last = number; }
      static void set(int unused) { signal(SIGUSR2, handle); }
      static void other(void) { if (off()) seen = &absent; if (off()) handle(0); }
      int main(void) { ${first} raise(SIGUSR2); return last == SIGUSR2 ? 5 : 6; }`;
    const result = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(result).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.skipIf(!isLinux)("a handler does not answer for what is compiled along with it", async () => {
    const source = `#include <signal.h>
      #define NOP __asm__ volatile("nop")
      #define MAKE __asm__(".pushsection .data; made: .long 5; .popsection")
      extern int absent, made; int *volatile seen;
      static void never(void) { NOP; seen = &absent; }
      void make(void) { MAKE; }
      static void handle(int number) { seen = &made; }
      int main(void) { signal(SIGUSR2, handle); raise(SIGUSR2); return *seen; }`;
    const result = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(result).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test("a late error ends the process without the handlers of atexit", async () => {
    const source = `#include <stdio.h>
      #include <stdlib.h>
      static void last(void) { printf(" last"); }
      int late(void) { return missing; }
      int main(void) { atexit(last); printf("first"); return late(); }`;
    const { stdout, stderr, exitCode } = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(stderr).toContain("missing is not declared");
    expect({ stdout, exitCode }).toEqual({ stdout: "first", exitCode: 1 });
  });

  test.skipIf(isWindows)("though the thread is about to be cancelled", async () => {
    const source = `#include <pthread.h>
      #include <stdio.h>
      void absent(void);
      int main(void) { printf("first"); pthread_cancel(pthread_self()); absent(); }`;
    const result = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(result).toMatchObject({ stdout: "first", stderr: 'error: undefined symbol "absent"', exitCode: 1 });
  });

  // There it is no variable.
  test.skipIf(isWindows || isMusl)("whatever has become of stdout", async () => {
    const source = `#include <stdio.h>
      void absent(void);
      int main(void) { fclose(stdout); stdout = 0; absent(); }`;
    const result = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(result).toMatchObject({ stderr: 'error: undefined symbol "absent"', exitCode: 1 });
  });

  describe.skipIf(isWindows)("a thread that holds a stream", () => {
    const holding = (stream: string, how: string) => `#include <pthread.h>
      #include <sched.h>
      #include <stdio.h>
      #include <unistd.h>
      static FILE *file; static volatile int goes;
      static void *hold(void *unused) { ${how} return 0; }
      __attribute__((destructor)) static void last(void) { goes = 1; }
      static void start(void) {
        int ends[2]; pthread_t thread;
        pipe(ends), dup2(ends[0], 0), file = fopen("file.txt", "a+");
        pthread_create(&thread, 0, hold, 0);
        while (!ftrylockfile(${stream})) funlockfile(${stream}), sched_yield();
      }`;
    async function written(source: string, end = "") {
      using dir = tempDir("c-stream", { "held.c": source, "index.js": `require("./held.c").run(); ${end}` });
      const result = await spawn([bunExe(), "index.js"], String(dir));
      return { ...result, file: readFileSync(join(String(dir), "file.txt"), "utf8") };
    }

    // With ASAN the C library has the last word.
    test.skipIf(isASAN).each(["", "process.exit();"])("for input does not hold up the exit: %s", async end => {
      const source = `${holding("stdin", "getchar();")}
        void run(void) { start(); fputs("kept", file); printf("flushed"); }`;
      expect(await written(source, end)).toMatchObject({ stdout: "flushed", file: "kept", stderr: "", exitCode: 0 });
    });

    test.each([
      ["stdout", "", { stdout: "end" }],
      ["file", "getc(file); fseek(file, 0, SEEK_END);", { file: "end" }],
    ])("for output gets to its end: %s", async (it, first, expected) => {
      const how = `flockfile(${it}); ${first} while (!goes); usleep(20000); fputs("end", ${it}); funlockfile(${it});`;
      const source = `${holding(it, how)}\nvoid run(void) { start(); }`;
      expect(await written(source)).toMatchObject({ ...expected, stderr: "", exitCode: 0 });
    });

    test("does not hold up a late error", async () => {
      const source = `${holding("stdout", "flockfile(stdout); pause();")}
        void absent(void);
        int main(void) { start(); absent(); }`;
      const result = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
      expect(result).toMatchObject({ stderr: 'error: undefined symbol "absent"', exitCode: 1 });
    });
  });

  const compiler = Bun.which("clang") ?? Bun.which("gcc") ?? Bun.which("cc");
  test.skipIf(isWindows || !compiler)("the thread-local variables of a library", async () => {
    const head = `#pragma comment(lib, "./shared.so")\n`;
    const source = `${head}#include <pthread.h>
      #include <stdio.h>
      extern __thread int first[2]; extern __thread long each; long *where(void);
      static void *add(void *what) { each += (long)what; printf("%d %ld %d|", &each == where(), *where(), first[1]++); return 0; }
      int main(void) { pthread_t thread; add((void *)1); pthread_create(&thread, 0, add, (void *)2); pthread_join(thread, 0); add((void *)4); }`;
    using dir = tempDir("c-thread-local", {
      // With few bytes, glibc may give each thread its copies from the start.
      "shared.c": `__thread int first[4096] = { 1, 2 }; __thread long each = 40; int plain; long *where(void) { return &each; }`,
      "main.c": source,
      "large.c": source + Buffer.alloc(1 << 20, "\n"),
      "wrong.c": `${head}extern __thread int plain; int main(void) { return plain; }`,
      "idle.c": `${head}#define _GNU_SOURCE
        #include <dlfcn.h>
        #include <pthread.h>
        extern __thread long each; volatile int never, turns = 5, sum;
        static void *idle(void *data) {
          for (int i = 0; i < turns; i++) if (never) sum += each;
        #ifdef __GLIBC__
          dlinfo(dlopen("./shared.so", RTLD_NOW), RTLD_DI_TLS_DATA, &data);
        #endif
          return data;
        }
        int main(void) { pthread_t thread; void *data; pthread_create(&thread, 0, idle, 0); pthread_join(thread, &data); return !!data; }`,
      "weak.c": `extern __thread long each __attribute__((weak)); int get(void) { return each; }`,
      "both.js": `require("./main.c"); console.log(require("./weak.js").default.get());`,
      "alias.c": `${head}#pragma comment(linker, "/alternatename:hook=own")
        __thread int own = 5; extern __thread int hook; int main(void) { hook++; return own; }`,
    });
    for (const command of [
      [compiler!, "-shared", "-fPIC", "shared.c", "-o", "shared.so"],
      [bunExe(), "build", "--target=bun", "main.c", "wrong.c", "alias.c", "idle.c", "weak.c", "--outdir=."],
      [bunExe(), "build", "--compile", "main.c", "--outfile=out"],
    ])
      expect(await spawn(command, String(dir))).toMatchObject({ stderr: "", exitCode: 0 });
    const results = (...programs: string[]) => Promise.all(programs.map(it => spawn([bunExe(), it], String(dir))));
    for (const result of [...(await results("main.c", "large.c", "main.js")), await spawn([executable], String(dir))])
      expect(result).toMatchObject({ stdout: "1 41 2|1 42 2|1 45 3|", stderr: "", exitCode: 0 });
    expect(await results("alias.js", "idle.js", "both.js")).toMatchObject([
      { stderr: "", exitCode: 6 },
      { stderr: "", exitCode: 0 },
      { stdout: "40", stderr: "", exitCode: 0 },
    ]);
    for (const { stderr, exitCode } of await results("wrong.c", "wrong.js")) {
      expect(stderr).toContain('undefined symbol "plain", which is thread-local');
      expect(exitCode).toBe(1);
    }
  });

  test.skipIf(!isLinux)("a variable is shared with the library beside a missing thread-local one", async () => {
    const source = `int getopt(int, char *const *, const char *); extern _Thread_local int absent;
      int optind = 1;
      int main(void) { getopt(2, (char *[]){ "main", "-a", 0 }, "a"); return optind + sizeof absent; }`;
    expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 6 });
  });

  test
    .skipIf(!isLinux)
    .each([
      `__asm__(".section .tdata, \\"awT\\"; .globl errno; errno: .long 9; .text");`,
      `__asm__(".section .tdata, \\"awT\\"; errno: .long 9; .text");`,
      `void f(void) { __asm__(".pushsection .tdata, \\"awT\\"; errno: .long 9; .popsection"); }`,
    ])("the library does not stand in for a thread-local variable of assembly: %s", async definition => {
    const source = `extern __thread int errno;\n${definition}\nint main(void) { return errno; }`;
    const result = await run({ "main.c": source }, "main.c");
    expect(result).toMatchObject({ stderr: 'error: undefined symbol "errno", which is thread-local', exitCode: 1 });
  });

  test.skipIf(!isLinux)("a handler inside dl_iterate_phdr names a missing thread-local variable", async () => {
    const source = `#define _GNU_SOURCE
      #include <link.h>
      #include <signal.h>
      extern __thread int absent __attribute__((weak)); static volatile int never, sum;
      static int f(void) { return never ? absent : 5; }
      static int (*volatile p)(void) = f;
      static void handle(int number) { sum += p(); }
      static int visit(struct dl_phdr_info *it, size_t size, void *data) { return !raise(SIGUSR1); }
      int main(void) { signal(SIGUSR1, handle); dl_iterate_phdr(visit, 0); return sum; }`;
    const result = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(result).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.skipIf(!isLinux)("a label does not do for a thread-local variable that has a name of the library", async () => {
    const source = `#define MAKE __asm__(".pushsection .data; .globl optind; optind: .long 42; .popsection")
      extern __thread int optind;
      void make(void) { MAKE; }
      int main(void) { return optind; }`;
    const { stderr, exitCode } = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(stderr).toBe('error: undefined symbol "optind", which is thread-local');
    expect(exitCode).toBe(1);
  });

  test.skipIf(!isLinux || isArm64)("a weak thread-local declaration hides no variable of the library", async () => {
    const source = `#define GET(it) __asm__("movq optind@GOTPCREL(%%rip), %0" : "=r"(it))
      extern int optind; extern __thread int each __asm__("optind") __attribute__((weak));
      int first(void) { return sizeof each; }
      int last(void) { int *it; GET(it); return *it; }
      int main(void) { int size = first(); return size + last(); }`;
    const result = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(result).toMatchObject({ stderr: "", exitCode: 5 });
  });

  test.skipIf(!isLinux).each([
    [
      "an ordinary label",
      ".globl it; it: .long 42",
      `extern __thread int each __asm__("it");
      int first(void) { return sizeof each; }
      __attribute__((noinline)) static inline void make(void) { MAKE; }`,
    ],
    [
      "an alias of an ordinary variable",
      ".globl it; .set it, plain",
      `int plain = 42; extern __thread int each __asm__("it");
      int first(void) { return sizeof each; }
      __attribute__((noinline)) static inline void make(void) { MAKE; }`,
    ],
    [
      "a name that has been weak",
      ".quad it",
      `extern int it, weak __asm__("it") __attribute__((weak)); extern __thread int each __asm__("it");
      int *first(void) { return &weak; }
      void make(void) { MAKE; }`,
    ],
  ])("%s does not do for a thread-local variable", async (_, assembly, before) => {
    const source = `#define MAKE __asm__(".pushsection .data; ${assembly}; .popsection")
      ${before}
      int last(void) { return each; }
      int main(void) { first(); make(); return last(); }`;
    const { stderr, exitCode } = await run({ "main.c": source + Buffer.alloc(1 << 20, "\n") }, "main.c");
    expect(stderr).toBe('error: undefined symbol "it", which is thread-local');
    expect(exitCode).toBe(1);
  });

  test.skipIf(isWindows)("--hot starts the program afresh", async () => {
    const source = `#include <stdio.h>
      #include <unistd.h>
      static int runs, is_ready;
      __attribute__((constructor)) static void start(void) { is_ready = 1; }
      __attribute__((destructor)) static void end(void) { is_ready = 0; }
      int main(int argc, char **argv) { int next = optind; printf("%d %d %d %d\\n", ++runs, is_ready, next, getopt(argc, argv, "x")); }`;
    using dir = tempDir("hot-c", { "main.c": source });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--hot", "--no-clear-screen", "main.c", "-x"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "ignore",
    });
    let output = "";
    for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
      output += chunk;
      if (output.split("\n").length > 2) break;
      await Bun.write(join(String(dir), "main.c"), source);
    }
    proc.kill();
    expect(output).toStartWith("1 1 1 120\n1 1 1 120\n");
  });

  describe.skipIf(!isLinux)("variables of the C library", () => {
    const head = `#include <stdio.h>
      int getopt(int, char **, const char *);
      static int parse(void) { return getopt(3, (char *[]){"a", "-x", "y", 0}, "x:"); }\n`;
    test.each([
      [
        "which a program defines",
        `int mine __asm__("optind") = 1, *to_mine = &mine, opterr, opterr = 5;
        __attribute__((weak)) char *optarg;
        __attribute__((visibility(("default")))) char *__progname;
        static int at_first; __attribute__((constructor(101))) static void start(void) { at_first = opterr; }
        void *dlsym(void *, const char *);
        int main(void) { parse(); printf("%d %s %d %d %d", *to_mine, optarg, at_first, !__progname, dlsym(0, "optind") == &mine); }`,
        "3 y 5 0 1",
      ],
      [
        "which only have their names",
        `const char __progname[8] = "mine";
        const char *__progname_full(void) { return "function"; }
        _Thread_local int optind = 1;
        static int optopt = 5;
        int getdate_err = 6, getdate(void) { return getdate_err; }
        void *dlsym(void *, const char *);
        int main(void) { printf("%s %s %d %d %d %d", __progname, __progname_full(), optind, optopt, getdate(), dlsym(0, "getdate_err") == &getdate_err); }`,
        "mine function 1 5 6 0",
      ],
      [
        "which are common",
        `__attribute__((common)) int optind, opterr;
        int main(void) { printf("%d %d", optind, opterr); }`,
        "1 1",
      ],
      [
        "which something else counts on",
        `volatile int mine = 7; extern volatile int optind __attribute__((weak, alias("mine")));
        int opterr = 7;
        #pragma weak other = opterr
        extern int other;
        _Alignas(256) int optopt;
        char *optarg = "abc"; asm(".globl same\\n.set same, optarg"); extern char *same;
        extern int label; int *to_label = &label; int getdate_err = 7; extern int getdate_err asm("label");
        int main(void) { mine++, other++, same++; printf("%d %d %d %s %d", optind, opterr, (int)((long)&optopt & 255), optarg, to_label == &getdate_err); }`,
        "8 8 0 bc 1",
      ],
      [
        "beside what is said late for nothing",
        `int optind = 1; const int five = 5; static int copy = five;
        #pragma weak five
        int main(void) { parse(); printf("%d %d", copy, optind); }`,
        "5 3",
      ],
      [
        "beside assembly and a dead call of what is missing",
        `int optind = 1; void nowhere(void); static int is_on(void) { return 0; }
        int main(void) { __asm__ volatile("nop"); if (is_on()) nowhere(); parse(); printf("%d", optind); }`,
        "3",
      ],
      [
        "which turn out to be needed here",
        `int optind = 1, mine; static int differs = &optind != &mine; const int five = 5; static int copy = five;
        #pragma weak five
        int main(void) { printf("%d %d", differs, copy); }`,
        "1 5",
      ],
      [
        "which are operands",
        `int optind = 1;
        int main(void) { parse(); asm volatile("# %0" : "+m"(optind)); printf("%d", optind); }`,
        "3",
      ],
      [
        "beside an unused table with what is missing",
        `int optind = 1; void missing(void); static void (*const unused[])(void) = { missing };
        int main(void) { parse(); printf("%d", optind); }`,
        "3",
      ],
      [
        "which are defined over and over",
        `${Array.from({ length: 5000 }, (_, i) => `int g${i};`).join("")} ${Buffer.alloc(11 * 2000, "int optind;")}
        int main(void) { parse(); printf("%d", optind); }`,
        "3",
      ],
      [
        "which turn out to be aligned",
        `#define ALIGN(name) extern int name __attribute__((aligned(256)))
        int optopt = 3;
        int main(void) { ALIGN(optopt); printf("%d", (int)((long)&optopt & 255)); }`,
        "0",
      ],
    ])("%s", async (_, source, stdout) => {
      using dir = tempDir("c-variables", { "main.c": head + source });
      expect(await spawn([bunExe(), "main.c"], String(dir))).toMatchObject({ stdout, stderr: "", exitCode: 0 });
      const built = await spawn([bunExe(), "build", "--target=bun", "main.c", "--outdir=out"], String(dir));
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await spawn([bunExe(), "out/main.js"], String(dir))).toMatchObject({ stdout, stderr: "", exitCode: 0 });
    });

    test("are left alone by what is imported", async () => {
      const files = {
        "a.c": head + `int optind = 7; int main(void) { return optind++; }`,
        "b.c": head + `int optind = 5; int main(void) { return optind++; }`,
        "index.js": `const [a, b] = [require("./a.c"), require("./b.c")]; console.log(a.main(), b.main(), a.main());`,
      };
      expect(await run(files, "index.js")).toMatchObject({ stdout: "7 5 8", stderr: "", exitCode: 0 });
    });

    test("are left alone by workers", async () => {
      const files = {
        "a.c": head + `int optind = 7; int main(void) { return optind++; }`,
        "b.c": head + `int optind = 5; int main(void) { return optind++; }`,
        "index.js": `for (const it of ["./a.c", "./b.c"]) await new Promise(done => new Worker(it).addEventListener("close", done));
          const [a, b] = [require("./a.c"), require("./b.c")]; console.log(a.main(), b.main(), a.main());`,
      };
      expect(await run(files, "index.js")).toMatchObject({ stdout: "7 5 8", stderr: "", exitCode: 0 });
    });

    test("are left alone by what has no main, and stay when it has returned", async () => {
      using dir = tempDir("c-variables", {
        "a.c": head + `int optind = 7; int next(void) { return optind++; }`,
        "b.c": head + `int optind = 5; int next(void) { return optind++; }`,
        "c.c": head + `char *optarg = "own"; int first(void) { return *optarg; } int main(void) {}`,
        "index.js": `const [a, b, c] = ["a", "b", "c"].map(name => require("./out/" + name + ".js").default);
          console.log(a.next(), b.next(), a.next(), c.first());`,
      });
      const built = await spawn([bunExe(), "build", "--target=bun", "a.c", "b.c", "c.c", "--outdir=out"], String(dir));
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await spawn([bunExe(), "index.js"], String(dir))).toMatchObject({ stdout: "7 5 8 111", exitCode: 0 });
    });

    const archiver = Bun.which("llvm-ar") ?? Bun.which("ar");
    test.skipIf(!compiler || !archiver)("beside what another compiler has made", async () => {
      using dir = tempDir("c-variables", {
        "shared.c": `extern int optind; extern char *optarg; int *behind = &optind + 1;
          int sum(void) { return optind * 100 + behind[-1] * 10 + !!optarg; }`,
        "unused.c": `int optind = 5, missing(void); int call(void) { return missing(); }`,
        "used.c": `__attribute__((weak)) int opterr = 5; int get(void) { return opterr; }`,
        "main.c": `#include <dlfcn.h>\n#pragma comment(lib, "./static.a")\n${head} int optind = 1, opterr = 7, get(void); char *optarg;
          int main(void) { parse(); printf("%d %d", ((int (*)(void))dlsym(dlopen("./shared.so", RTLD_NOW), "sum"))(), get()); }`,
      });
      for (const command of [
        [compiler!, "-shared", "-fPIC", "shared.c", "-o", "shared.so"],
        [compiler!, "-c", "-fPIC", "unused.c", "used.c"],
        [archiver!, "rcs", "static.a", "unused.o", "used.o"],
        [bunExe(), "build", "--target=bun", "main.c", "--outdir=out"],
      ])
        expect(await spawn(command, String(dir))).toMatchObject({ stderr: "", exitCode: 0 });
      for (const program of ["main.c", "out/main.js"])
        expect(await spawn([bunExe(), program], String(dir))).toMatchObject({ stdout: "331 7", exitCode: 0 });
    });
  });

  test.each(["main.c", "includes.c"])("a large program is compiled function by function: %s", async entry => {
    const functions = Array.from({ length: 3000 }, (_, i) => `int f${i}(int x) { return x + ${i}; }`);
    const filler = functions.join("\n") + Buffer.alloc(1 << 20, "\n");
    const files = {
      "main.c": `#include <stdio.h>\n${filler}
        int broken(void) { return missing; }
        int hot(int argc) { return argc > 1 ? broken() : 0; }
        int main(int argc, char **argv) { printf("%d", f2999(1)); for (int i = 0; i < 10000; i++) hot(argc); }`,
      "includes.c": `#include "./parts/all.c"`,
      "parts/all.c": `#if 0\n#include "nothing.c"\n#include "./all.c"\n#endif\n#include "../main.c"`,
    };
    const [unused, used] = await Promise.all([run(files, entry), run(files, entry, "call")]);
    expect(unused).toMatchObject({ stdout: "3000", stderr: "", exitCode: 0 });
    expect(used.stderr).toContain("missing");
    expect(used).toMatchObject({ stdout: "3000", exitCode: 1 });
  });
});

describe.skipIf(!isLinux || isMusl).concurrent("a program has its process to itself", () => {
  const hasProtectionKeys = isLinux && readFileSync("/proc/cpuinfo", "utf8").includes(" ospke");
  const source = `
    #define _GNU_SOURCE
    #include <dlfcn.h>
    #include <elf.h>
    #include <fcntl.h>
    #include <limits.h>
    #include <linux/filter.h>
    #include <linux/seccomp.h>
    #include <pthread.h>
    #include <sched.h>
    #include <setjmp.h>
    #include <signal.h>
    #include <stddef.h>
    #include <stdio.h>
    #include <stdlib.h>
    #include <string.h>
    #include <sys/mman.h>
    #include <sys/prctl.h>
    #include <sys/syscall.h>
    #include <sys/wait.h>
    #include <termios.h>
    #include <unistd.h>
    #define TEN(m, a) m(a##0) m(a##1) m(a##2) m(a##3) m(a##4) m(a##5) m(a##6) m(a##7) m(a##8) m(a##9)
    #define FORTY(m) TEN(m, 1) TEN(m, 2) TEN(m, 3) TEN(m, 4)
    #define HEAT() for (int i = 0; i < 3000000; i++) x += i
    static volatile unsigned x, y, go;
    static pthread_t first, thread;
    static pthread_key_t key;
    static _Thread_local int own = 5;
    static void say(void *text) { printf("%s ", (char *)text); }
    static void a(void) { say("a"); }
    static void b(void) { say("b"); fflush(stdout); }
    static void c(int status, void *it) { say("c"); }
    static void ignore(int number) {}
    static void leave(int number) { write(1, "handled", 7); _exit(0); }
    static void fault(int status, void *at) { *(volatile int *)at = 1; }
    static void *same(void *it) { return it; }
    static void *join_first(void *cancels) {
      void *result;
      if (cancels) pthread_cancel(first);
      pthread_join(first, &result);
      say(cancels && result == PTHREAD_CANCELED ? "cancelled" : result);
      return 0;
    }
    static void again(void *it) { printf("%d ", own++); pthread_setspecific(key, it); }
    static void *set_key(void *it) { own = 100; pthread_setspecific(key, it); return 0; }
    // Ahead of LeakSanitizer, which misses the stack of a main thread that has ended.
    static void end(void) { fflush(stdout); _exit(0); }
    static void count(void) { x++; }
    static void tell(void) { printf("%u", x); }
    static void forks(void) { fflush(stdout); if (!fork()) _exit(0); wait(0); say("forked"); }

    #define SPIN(n) static void *spin##n(void *it) { pthread_setcanceltype(PTHREAD_CANCEL_ASYNCHRONOUS, 0); go = 1; for (;;) y += n; }
    #define ADD(n) __attribute__((noinline)) static void f##n(void) { for (int i = 0; i < 9000; i++) x += n; } static void g##n(void) { y += n; } static void h##n(void) { x += n; }
    FORTY(SPIN) FORTY(ADD)
    #define S(n) spin##n,
    #define F(n) f##n,
    #define G(n) g##n,
    #define H(n) h##n,
    static void *(*spins[])(void *) = { FORTY(S) };
    static void (*fs[])(void) = { FORTY(F) }, (*gs[])(void) = { FORTY(G) }, (*hs[])(void) = { FORTY(H) };

    static char stack[1 << 16] __attribute__((aligned(4096))), *lowest;
    static int shares_memory(void *it) { go = 1; for (int i = 0; i < 40; i++) gs[i](); return 0; }
    static sigjmp_buf back;
    static void recover(int number) { siglongjmp(back, 1); }
    __attribute__((noinline)) static void leaving(long left, void (*f)(void)) {
      char here;
      volatile char *room = __builtin_alloca(&here - lowest - left);
      room[0] = 1, f(), room[0] = 2;
    }
    static void *overflow(void *it) {
      pthread_attr_t attributes;
      size_t size;
      pthread_getattr_np(pthread_self(), &attributes);
      pthread_attr_getstack(&attributes, (void **)&lowest, &size);
      sigaltstack(&(stack_t){ .ss_sp = stack, .ss_size = sizeof stack }, 0);
      for (volatile int i = 0; i < 40; i++) if (!sigsetjmp(back, 1)) leaving(4096 - i * 90, fs[i]);
      forks();
      return 0;
    }
    static const char table[8192] __attribute__((aligned(4096))) = { 1 };
    static const int numbers[4] __attribute__((aligned(4096))) = { 1 };
    __attribute__((noinline)) static void later(int i) { static const double k[] = { 1.5, 2.5 }; printf("%g", k[i]); }
    static void *use_stack(void *it) { volatile char room[6000]; for (int i = 0; i < 6000; i++) room[i] = i; return it; }
    static void *tell_mask(void *it) { sigset_t set; pthread_sigmask(SIG_BLOCK, 0, &set); printf("%d", sigismember(&set, SIGUSR1)); return it; }
    static _Thread_local char large[1 << 20];
    static void *fill(void *it) { memset(large, 1, sizeof large); return it; }
    static long pages(void) { long all, in_use; FILE *f = fopen("/proc/self/statm", "r"); fscanf(f, "%ld %ld", &all, &in_use); fclose(f); return in_use; }
    __attribute__((constructor)) static void use_keys_up(int argc, char **argv) {
      if (!strcmp(argv[argc - 1], "a constructor uses the keys up")) while (!pthread_key_create(&key, 0));
    }
    static void start_with(pthread_attr_t *attributes) {
      void *result = "failed";
      if (!pthread_create(&thread, attributes, use_stack, "ran")) pthread_join(thread, &result);
      say(result);
    }
    #define ALLOW(n) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_##n, 0, 1), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW)
    static int flags_of(int terminal) { struct termios t; tcgetattr(terminal, &t); return t.c_lflag; }

    #define CASE(name) if (!strcmp(argv[argc - 1], name))
    int main(int argc, char **argv) {
      first = pthread_self();
      if (getenv("LSAN_OPTIONS")) atexit(end);
      CASE("pthread_exit") {
        pthread_key_create(&key, say);
        pthread_setspecific(key, "destructor");
        pthread_create(&thread, 0, join_first, 0);
        pthread_cleanup_push(say, "cleanup");
        pthread_exit("joined");
        pthread_cleanup_pop(0);
      }
      CASE("main is cancelled") { signal(SIGUSR1, ignore); pthread_create(&thread, 0, join_first, ""); for (;;) pause(); }
      CASE("SYS_exit") { signal(SIGUSR1, ignore); write(1, "a", 1); syscall(SYS_exit, 0); }
      CASE("handlers outlast main") { signal(SIGSEGV, leave); on_exit(fault, (void *)8); }
      CASE("handlers take turns with those of libraries") {
        atexit(a);
        on_exit(c, 0);
        atexit(a);
      }
      CASE("many handlers") { atexit(tell); for (int i = 0; i < 100000; i++) atexit(count); }
      CASE("a constructor uses the keys up") printf("%d", own);
      CASE("threads give their variables back") {
        long before = pages();
        for (int i = 0; i < 300; i++) pthread_create(&thread, 0, fill, 0), pthread_join(thread, 0);
        printf("%d", (pages() - before) * getpagesize() < 150 << 20);
      }
      CASE("quick_exit from dlsym") { atexit(a); at_quick_exit(b); ((void (*)(int))dlsym(RTLD_DEFAULT, "quick_exit"))(0); }
      CASE("the last round of destructors") {
        pthread_create(&thread, 0, same, 0), pthread_join(thread, 0);
        pthread_key_create(&key, again);
        for (int i = 0; i < 2; i++) pthread_create(&thread, 0, set_key, ""), pthread_join(thread, 0);
      }
      CASE("no keys are left") {
        while (!pthread_key_create(&key, 0));
        pthread_create(&thread, 0, same, 0), pthread_join(thread, 0);
        HEAT();
        printf("%d", ++own);
      }
      CASE("asynchronous cancellation") {
        for (int i = 0; i < 40; i++) {
          go = 0;
          pthread_create(&thread, 0, spins[i], 0);
          while (!go);
          for (volatile int j = 0; j < i * 200; j++);
          pthread_cancel(thread), pthread_join(thread, 0);
        }
        forks();
      }
      CASE("overflows of the stack") {
        sigaction(SIGSEGV, &(struct sigaction){ .sa_handler = recover, .sa_flags = SA_ONSTACK }, 0);
        pthread_create(&thread, 0, overflow, 0), pthread_join(thread, 0);
      }
      CASE("CLONE_VM") {
        int child = clone(shares_memory, stack + sizeof stack, CLONE_VM | SIGCHLD, 0), status;
        while (!go);
        for (int i = 0; i < 40; i++) hs[i]();
        waitpid(child, &status, 0);
        printf("%u %u %d", x, y, status);
      }
      CASE("constants that cannot be read") {
        mprotect((void *)table, 4096, PROT_NONE);
        for (int i = 0; i < 3000000; i++) x += x == 77 ? table[1] : 78;
        say("done");
      }
      CASE("a key for constants that cannot be read") {
        int key = pkey_alloc(0, PKEY_DISABLE_ACCESS);
        printf("%d %d ", key > 0, pkey_mprotect((void *)table, 4096, PROT_READ, key));
        for (int i = 0; i < 3000000; i++) x += x == 77 ? table[1] : 78;
        say("done");
      }
      CASE("constants that cannot be written") { mprotect((void *)numbers, 4096, PROT_READ); later(numbers[x]); }
      struct sock_filter rules[] = {
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
        ALLOW(write), ALLOW(writev), ALLOW(exit_group), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS) };
      struct sock_fprog filter = { sizeof rules / sizeof *rules, rules };
      CASE("a filter for system calls") {
        setvbuf(stdout, stack, _IOFBF, 4096);
        prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0);
        prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &filter);
        HEAT();
        a();
      }
      CASE("a filter for all threads") {
        setvbuf(stdout, stack, _IOFBF, 4096);
        signal(SIGUSR1, ignore);
        prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0);
        printf("%ld", syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, &filter));
        for (int i = 0; i < 30000000; i++) x += i;
      }
      CASE("small stacks") {
        pthread_attr_t attributes;
        pthread_attr_init(&attributes);
        pthread_attr_setstack(&attributes, aligned_alloc(4096, PTHREAD_STACK_MIN), PTHREAD_STACK_MIN);
        start_with(&attributes);
        pthread_attr_init(&attributes);
        pthread_attr_setstacksize(&attributes, PTHREAD_STACK_MIN);
        pthread_setattr_default_np(&attributes);
        start_with(0);
      }
      CASE("attributes of a thread with a small stack") {
        int (*set_mask)(pthread_attr_t *, sigset_t *) = dlsym(RTLD_DEFAULT, "pthread_attr_setsigmask_np");
        pthread_attr_t attributes;
        sigset_t set;
        sigemptyset(&set), sigaddset(&set, SIGUSR1);
        pthread_attr_init(&attributes);
        pthread_attr_setstack(&attributes, aligned_alloc(4096, PTHREAD_STACK_MIN), PTHREAD_STACK_MIN);
        if (set_mask) set_mask(&attributes, &set); else pthread_sigmask(SIG_BLOCK, &set, 0);
        pthread_create(&thread, &attributes, tell_mask, 0), pthread_join(thread, 0);
      }
      CASE("what follows the arguments") {
        char **at = argv + argc + 1;
        while (*at && strcmp(*at, "GIVEN=1")) at++;
        say(*at);
        while (*at++);
        for (Elf64_auxv_t *it = (void *)at; it->a_type; it++) if (it->a_type == AT_PAGESZ) printf("%d", it->a_un.a_val == getpagesize());
      }
      CASE("the loader") {
        Dl_info info;
        printf("%d %d %d", dladdr(main, &info), dladdr(stack, &info),
               dlvsym(RTLD_NEXT, "pthread_getattr_default_np", "GLIBC_2.18") != 0);
        dlopen("there is no such library", RTLD_NOW), dladdr(main, &info);
        printf(" %d %.3s", dlerror() != 0, (char *)info.dli_fbase + 1);
      }
      CASE("on a terminal") {
        struct termios t;
        tcgetattr(0, &t), t.c_lflag &= ~ECHO, tcsetattr(0, TCSANOW, &t);
        if (!fork()) exit(0);
        wait(0);
        return (flags_of(0) & ECHO ? 1 : 0) + (signal(SIGINT, SIG_DFL) != SIG_IGN) * 2 + (signal(SIGTERM, SIG_DFL) != SIG_DFL) * 4;
      }
      CASE("the terminal") {
        int master = posix_openpt(O_RDWR | O_NOCTTY), status;
        grantpt(master), unlockpt(master);
        int slave = open(ptsname(master), O_RDWR | O_NOCTTY);
        if (!fork()) {
          for (int i = 0; i < 3; i++) dup2(slave, i);
          signal(SIGINT, SIG_IGN);
          argv[argc - 1] = "on a terminal";
          execv(argv[1], argv + 1);
        }
        wait(&status);
        printf("%d %d", status, flags_of(slave) & ECHO);
      }
    }`;
  let dir: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    dir = tempDir("c-process", { "main.c": source, "large.c": source + Buffer.alloc(1 << 20, "\n") });
    const built = await spawn([bunExe(), "build", "--compile", "main.c", "--outfile=main"], String(dir));
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
  });
  afterAll(() => dir[Symbol.dispose]());

  describe.each(["main.c", "large.c", "main"])("%s", entry => {
    test.each([
      ["pthread_exit", "cleanup destructor joined"],
      ["main is cancelled", "cancelled"],
      ["SYS_exit", "a"],
      ["handlers outlast main", "handled"],
      ["handlers take turns with those of libraries", "a c a"],
      ["many handlers", "100000"],
      ["a constructor uses the keys up", "5"],
      ["threads give their variables back", "1"],
      ["quick_exit from dlsym", "b"],
      ["the last round of destructors", "100 101 102 103 100 101 102 103"],
      ["no keys are left", "6"],
      ["asynchronous cancellation", "forked"],
      ["overflows of the stack", "forked"],
      ["CLONE_VM", "1180 1180 0"],
      ["constants that cannot be read", "done"],
      ...(hasProtectionKeys ? [["a key for constants that cannot be read", "1 0 done"]] : []),
      ["constants that cannot be written", "2.5"],
      ...(isASAN
        ? []
        : [
            ["a filter for system calls", "a"],
            ["a filter for all threads", "0"],
          ]),
      ["small stacks", "ran ran"],
      ["attributes of a thread with a small stack", "1"],
      ["what follows the arguments", "GIVEN=1 1"],
      ["the loader", "1 1 1 1 ELF"],
      ["the terminal", "0 0"],
    ])("%s", async (name, stdout) => {
      const command = entry === "main" ? [join(String(dir), entry)] : [bunExe(), entry];
      const result = await spawn([...command, ...command, name], String(dir), { GIVEN: "1" });
      expect(result).toEqual({ stdout, stderr: "", exitCode: 0, signalCode: null });
    });
  });
});

describe.skipIf(!isSupported).concurrent("a crash", () => {
  const files = {
    "leaf.h": `__attribute__((optnone)) static int leaf(volatile int *p) { return *p; }`,
    "lib.c": `
      #include <assert.h>
      #include <node_api.h>
      #include <stdio.h>
      #include <stdlib.h>
      #include <string.h>
      #include "leaf.h"
      #ifndef _WIN32
      #include <dlfcn.h>
      #include <signal.h>
      #include <sys/resource.h>
      __attribute__((constructor)) static void start(void) { setrlimit(RLIMIT_CORE, &(struct rlimit){ 0, 0 }); }
      __attribute__((noinline)) int acts(struct sigaction *to) { return sigaction(SIGUSR2, to, 0); }
      int hands_over(void) { return acts((void *)8) + 1; }
      int masks(void) { return sigprocmask(SIG_BLOCK, (void *)8, 0) + 1; }
      __attribute__((noinline)) int looks_up(void) { return !dlsym(0, "puts"); }
      __attribute__((noinline)) int looks_below(void) { return looks_up() + 1; }
      int misleads_later(napi_env env) { napi_valuetype t; looks_up(); return napi_typeof(env, (napi_value)8, &t) + 1; }
      int misleads_below(napi_env env) { looks_below(); return napi_create_double(env, 1.5, (napi_value *)8) + 1; }
      #endif
      __attribute__((optnone)) static int middle(void) { return leaf((int *)8) + 1; }
      __attribute__((optnone)) int reads(void) { return middle() + 1; }
      int hot(void) { unsigned s = 0; for (unsigned i = 0; i < 1000; i++) s += i ^ s; return s ? *(volatile int *)8 : 0; }
      __attribute__((noinline)) int measures(void) { const char *volatile s = (char *)8; return strlen(s) + 1; }
      int asserts(void) { volatile int one = 1; assert(!one); return 1; }
      int prints(napi_env env) { napi_value v; napi_get_global(env, &v); return printf("%s %d", (char *)8, 1) + 1; }
      int compares(void) { volatile size_t n = 40; return memcmp((char *)8, "0123456789012345678901234567890123456789", n) + 1; }
      int divides(void) { volatile int a = 1, b = 0; return a / b + 1; }
      int divides_more(void) { volatile __int128 a = 1, b = 0; return a / b + 1; }
      int count; __attribute__((noinline)) size_t passes_on(const char *s) { count++; return strlen(s); }
      int tails(void) { return passes_on((char *)8) + passes_on((char *)16); }
      size_t (*volatile measure)(const char *) = strlen;
      __attribute__((noinline)) size_t jumps_on(const char *s) { return measure(s); }
      int points(void) { return jumps_on((char *)8) + 1; }
      const char *nowhere = (char *)8;
      int ends(void) { return strcmp(nowhere, nowhere + 8); }
      int scans(void) { return sscanf("1", "%d", (int *)8) + 1; }
      __attribute__((optnone)) static int order(const void *a, const void *b) { return *(volatile int *)8; }
      int sorts(void) { int all[] = { 3, 1, 2 }; qsort(all, 3, sizeof *all, order); return *all; }
      #ifdef __linux__
      #include <pthread.h>
      #include <sys/mman.h>
      #include <unistd.h>
      __attribute__((optnone)) static void handles(int number) { *(volatile int *)8; }
      int signals(void) { signal(SIGALRM, handles); return raise(SIGALRM) + 1; }
      int dl_iterate_phdr(int (*)(void *, size_t, void *), void *);
      static _Atomic int is_held;
      static int stays(void *library, size_t size, void *data) { for (is_held = 1;;) pause(); }
      static void *holds_loader(void *unused) { dl_iterate_phdr(stays, 0); return 0; }
      int is_locked_out(void) { pthread_t t; pthread_create(&t, 0, holds_loader, 0); while (!is_held); return measures() + 1; }
      int calls_stranger(void) {
        // push %rbp; mov $1, %ebp; call 1f; 1: push %rbp; mov %rsp, %rbp; sub $256, %rsp; mov 8, %eax
        static const char code[] = "\\x55\\xbd\\1\\0\\0\\0\\xe8\\0\\0\\0\\0\\x55\\x48\\x89\\xe5\\x48\\x81\\xec\\0\\1\\0\\0\\x8b\\4\\x25\\10\\0\\0\\0";
        char *page = mmap(0, 4096, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
        return ((int (*)(void))(char *)memcpy(page + 64, code, sizeof code))() + 1;
      }
      #endif
      int jumps(void) { int (*volatile f)(void) = (void *)16; return f() + 1; }
      int misleads(napi_env env) { return napi_get_undefined((napi_env)64, (napi_value *)8) + 1; }
      int misleads_further(napi_env env) { return napi_throw_error(env, (char *)8, "message") + 1; }
      __attribute__((noinline)) int throws(napi_env env) { return napi_throw_error(env, (char *)8, "message"); }
      int misleads_at_last(napi_env env) { return throws(env) + 1; }`,
    "large.js": `require("./large.c")[process.argv[2]]();`,
    "large.c": `#include "lib.c"\n${Buffer.alloc(1 << 20, "\n")}`,
    "index.js": `require("./lib.c")[process.argv[2]]();`,
    "far.c": `__asm__(".text\\n.globl far\\n.type far, @function\\nnear: ret\\nfar = near + 1000000"); int f(void) { return 0; }`,
    "far.js": `require("./far.c").f(); require("./lib.c").reads();`,
    "cc.js": `
      import { cc } from "bun:ffi";
      cc({ source: import.meta.dir + "/lib.c", symbols: { reads: { returns: "int" } } }).close();
      cc({ source: import.meta.dir + "/lib.c", symbols: { reads: { returns: "int" } } }).symbols.reads();`,
  };
  let dir: ReturnType<typeof tempDir>, server: Bun.Server<undefined>;
  const reported: string[] = [];
  const last = Promise.withResolvers<void>();
  beforeAll(() => {
    dir = tempDir("crash-c", files);
    server = Bun.serve({
      port: 0,
      fetch({ url }) {
        reported.push(new URL(url).pathname.split("/")[1]);
        last.resolve();
        return new Response();
      },
    });
  });
  afterAll(() => {
    server.stop(true);
    dir[Symbol.dispose]();
  });

  async function crash(cmd: string[], env = {}, reportsAs = "unwanted") {
    const { stderr } = await spawn(cmd, String(dir), { BUN_CRASH_REPORT_URL: server.url + reportsAs, ...env });
    const frames = stderr.split("C code on the stack:\n")[1]?.split("\n\n")[0].split("\n");
    return { blames: stderr.match(/oh no: (.*)/)?.[1], frames: frames?.map(it => it.trim()), stderr };
  }
  const blames = "C code has crashed. This indicates a bug in that code, or in how Bun has compiled it.";

  // The sanitizer handles the signals.
  describe.skipIf(isASAN)("in C", () => {
    test.each([
      ["reads", {}, ["leaf (<dir>/leaf.h)", "middle (<dir>/lib.c)", "reads (<dir>/lib.c)"]],
      ["hot", { BUN_DEBUG_C_OPTIMIZE_AFTER: "1" }, ["hot (<dir>/lib.c)"]],
      ["hot", { BUN_DEBUG_C_OPTIMIZE_AFTER: "20" }, Array(isWindows ? 2 : 1).fill("hot (<dir>/lib.c)")],
      ["measures", {}, ["measures (<dir>/lib.c)"]],
      ["measures", { BUN_DEBUG_C_OPTIMIZE_AFTER: "1" }, ["measures (<dir>/lib.c)"]],
      ["jumps", {}, ["jumps (<dir>/lib.c)"]],
      ["compares", {}, ["compares (<dir>/lib.c)"]],
      ["tails", { BUN_DEBUG_C_OPTIMIZE_AFTER: "1" }, expect.arrayContaining(["passes_on (<dir>/lib.c)"])],
      ["points", {}, ["points (<dir>/lib.c)"]],
      ["ends", {}, ["ends (<dir>/lib.c)"]],
      ["ends", { BUN_DEBUG_C_OPTIMIZE_AFTER: "1" }, ["ends (<dir>/lib.c)"]],
      ...(isArm64 ? [] : ["divides", "divides_more"]).map(it => [it, {}, [it + " (<dir>/lib.c)"]] as const),
      ["prints", {}, expect.arrayContaining(["prints (<dir>/lib.c)"])],
      ...(isWindows ? [] : [["asserts", {}, ["asserts (<dir>/lib.c)"]] as const]),
      ...(isWindows ? [] : [["hands_over", {}, ["acts (<dir>/lib.c)", "hands_over (<dir>/lib.c)"]] as const]),
      ...(isLinux && !isMusl ? [["masks", {}, ["masks (<dir>/lib.c)"]] as const] : []),
      // There the library says nothing about its frames.
      ...(isMusl && !isArm64
        ? []
        : ([
            ["scans", {}, expect.arrayContaining(["scans (<dir>/lib.c)"])],
            ["sorts", {}, ["order (<dir>/lib.c)", "sorts (<dir>/lib.c)"]],
          ] as const)),
      ...(isLinux ? [["is_locked_out", {}, expect.arrayContaining(["measures (<dir>/lib.c)"])] as const] : []),
      ...(isLinux && !isMusl && !isArm64
        ? [["signals", {}, ["handles (<dir>/lib.c)", "signals (<dir>/lib.c)"]] as const]
        : []),
    ] as const)("%s %j", async (name, env, frames) => {
      const result = await crash([bunExe(), "index.js", name], env);
      expect(result).toMatchObject({ blames, frames });
      expect(result.stderr).toMatch(/^Features:.* c_code/m);
      expect(result.stderr).not.toContain(server.url.host);
    });

    test.skipIf(isWindows)("asserts, function by function", async () => {
      expect(await crash([bunExe(), "large.js", "asserts"])).toMatchObject({
        blames,
        frames: ["asserts (<dir>/lib.c)"],
      });
    });

    test.each([
      ["misleads_further"],
      ["misleads_at_last", "throws"],
      ...(isWindows ? [] : [["misleads_later"], ["misleads_below"]]),
    ])("in what Bun calls for it: %s", async (...names) => {
      expect(await crash([bunExe(), "index.js", names[0]], { BUN_CRASH_REPORT_URL: "" })).toMatchObject({
        blames: "Bun has crashed. This indicates a bug in Bun, or in the C code that has called it.",
        frames: names.toReversed().map(it => it + " (<dir>/lib.c)"),
      });
    });

    test.skipIf(!isLinux || isArm64)("below code that says nothing about its frames", async () => {
      expect(await crash([bunExe(), "index.js", "calls_stranger"], { BUN_CRASH_REPORT_URL: "" })).toMatchObject({
        blames: "Bun has crashed. This indicates a bug in Bun, or in the C code that has called it.",
        frames: ["calls_stranger (<dir>/lib.c)"],
      });
    });

    test("cc()", async () => {
      const frames = ["leaf (<dir>/leaf.h)", "middle (<dir>/lib.c)", "reads (<dir>/lib.c)"];
      expect(await crash([bunExe(), "cc.js"])).toMatchObject({ blames, frames });
    });

    test.each([
      ["bundled", ["--target=bun"], ["leaf", "middle", "reads"]],
      ["executable", ["--compile"], ["leaf", "middle", "reads"]],
      ["minified", ["--compile", "--minify"], Array(3).fill(expect.stringMatching(/^0x[0-9a-f]{1,3}$/))],
    ] as const)("%s", async (name, flags, frames) => {
      const output = name == "bundled" ? "--outdir=bundled" : "--outfile=" + name;
      const built = await spawn([bunExe(), "build", ...flags, "index.js", output], String(dir));
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      const program = join(String(dir), name + (isWindows ? ".exe" : ""));
      const cmd = name == "bundled" ? [bunExe(), "bundled/index.js"] : [program];
      expect(await crash([...cmd, "reads"])).toMatchObject({ blames, frames });
      if (name == "minified") expect(readFileSync(program).includes("\x06\0\0\0middle")).toBe(false);
    });

    test.skipIf(!isLinux)("beside a symbol that lies behind the code of its file", async () => {
      const built = await spawn([bunExe(), "build", "--compile", "far.js", "--outfile=far"], String(dir));
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await crash([join(String(dir), "far")])).toMatchObject({ blames, frames: ["leaf", "middle", "reads"] });
    });

    test("is not reported, unlike one in what it calls of Bun", async () => {
      await crash([bunExe(), "index.js", "reads"]);
      expect(await crash([bunExe(), "index.js", "misleads"], {}, "wanted")).toMatchObject({
        blames: "Bun has crashed. This indicates a bug in Bun, or in the C code that has called it.",
        frames: ["misleads (<dir>/lib.c)"],
      });
      await last.promise;
      expect(reported).toEqual(["wanted"]);
    });
  });

  test.skipIf(!isDebug).each([
    ["index.js", "hot"],
    ["build", "--target=bun", "index.js", "--outdir=never"],
  ])("in the optimizer: %s", async (...args) => {
    const { blames, stderr } = await crash([bunExe(), ...args, "--debug-crash-handler-use-trace-string"], {
      BUN_CRASH_REPORT_URL: "",
      BUN_DEBUG_C_OPTIMIZE_AFTER: "1",
      BUN_DEBUG_C_OPTIMIZER: "crash=hot",
    });
    expect(stderr).toContain("Crashed while optimizing the C function hot\n");
    expect(blames).toBe("Bun has crashed. This indicates a bug in Bun, not your code.");
  });
});

test.skipIf(!isSupported || !isDebug).each([[[]], [["build", "--target=bun", "--outdir=out"]]])(
  "a function whose labels get around is optimized: %j",
  async args => {
    using dir = tempDir("c-labels", {
      "main.c": `int main(int argc, char **argv) { void *to = argc ? &&a : &&b; goto *to; a: return 0; b: return 1; }`,
    });
    const env = { BUN_DEBUG_C_OPTIMIZER: "limit=0 show=main" };
    const { stderr, exitCode } = await spawn([bunExe(), ...args, "main.c"], String(dir), env);
    expect(stderr).toContain("labeladdr");
    expect(exitCode).toBe(0);
  },
);

test.skipIf(!isSupported || !isDebug)("-O0 does not keep the optimizer away", async () => {
  using dir = tempDir("c-O0", {
    "add.c": add,
    "index.js": `
      const symbols = { add: { args: ["int", "int"], returns: "int" } };
      console.log(require("bun:ffi").cc({ source: "add.c", flags: "-O0", symbols }).symbols.add(1, 2));`,
  });
  const env = { BUN_DEBUG_C_OPTIMIZE_AFTER: "1", BUN_DEBUG_C_OPTIMIZER: "show=add" };
  const { stdout, stderr, exitCode } = await spawn([bunExe(), "index.js"], String(dir), env);
  expect(stderr).toContain("=== add:");
  expect({ stdout, exitCode }).toEqual({ stdout: "3", exitCode: 0 });
});

test.skipIf(!isSupported || isDebug || isASAN)("there may be any number of thread-local variables", async () => {
  const names = Array.from({ length: 70_000 }, (_, i) => "v" + i);
  const source = `_Thread_local char ${names.map(name => name + "=1")};
    int main(void) { int all = 0; ${names.map(name => `all += ${name};`).join("")} return all != ${names.length}; }`;
  expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!isSupported)("jumps to one label share their cleanups", async () => {
  const each = (_: unknown, i: number) => `int a${i} __attribute__((cleanup(add))) = 1; if (c == ${i}) goto out;`;
  const source = `static int sum;
    static void add(int *p) { sum += *p; }
    static void f(int c) { { ${Array.from({ length: 3000 }, each).join("")} } out:; }
    int main(void) { f(0); f(99); f(-1); return sum != 1 + 100 + 3000; }`;
  expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!isSupported)("splices and `__COUNTER__` are found wherever they are in a file", async () => {
  const files: Record<string, string> = {};
  const counters = ["__COUNTER__", "__COUN\\\nTER__", "__COUNTE\\ \nR__", "\\\n__COUNTER__"];
  for (let i = 0; i < 68; i++) {
    const [ahead, behind] = [Buffer.alloc(i, " "), Buffer.alloc(67 - i, " ")];
    const counter = counters[i % counters.length];
    files[`a${i}.c`] = `${ahead}static inline int a(void) { return ${counter}; } int f(void) { return ${counter}; }`;
    files[`b${i}.c`] = `${ahead}int f(void) { ret\\\r\nurn 1; }${behind}\\\n`;
  }
  const names = JSON.stringify(Object.keys(files));
  files["index.js"] = `console.log(${names}.filter(name => require("./" + name).f() !== 1).join());`;
  expect(await run(files, "index.js")).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!isSupported)("a table that is longer than what is stored at once", async () => {
  const numbers = Array.from({ length: 40_000 }, (_, i) => (i % 7 ? i : -i));
  const source = `static const int flat[] = { ${numbers}, }, rows[][3] = { ${numbers}, };
    int main(void) {
      for (int i = 0; i < ${numbers.length}; i++) if (flat[i] != (i % 7 ? i : -i) || rows[i / 3][i % 3] != flat[i]) return 1;
      return sizeof flat != ${numbers.length * 4} || sizeof rows != ${Math.ceil(numbers.length / 3) * 12};
    }`;
  expect(await run({ "main.c": source }, "main.c")).toMatchObject({ stderr: "", exitCode: 0 });
});

// Every fixture prints what is in the file beside it, which is the output of clang's build.
describe.skipIf(!isSupported).concurrent("programs", () => {
  const fixtures = join(import.meta.dir, "fixtures");
  const forOthers = isWindows ? ["end-of-threads.c", "endless.c", "process.c"] : ["windows.c"];
  const names = readdirSync(fixtures).filter(name => name.endsWith(".c") && !forOthers.includes(name));
  let bundles: ReturnType<typeof tempDir>, large: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    large = tempDir("large-c", {});
    cpSync(fixtures, String(large), { recursive: true });
    for (const name of names) appendFileSync(join(String(large), name), Buffer.alloc(1 << 20, "\n"));
    bundles = tempDir("bundled-c", {});
    const built = await spawn([bunExe(), "build", "--target=bun", ...names, "--outdir=" + bundles], fixtures);
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    const start = join(String(large), "start.js");
    await Bun.write(start, `require(import.meta.dir + "/" + process.env.PROGRAM);`);
    const all = ["--compile", "start.js", ...names, "--outfile=" + join(String(bundles), "out")];
    expect(await spawn([bunExe(), "build", ...all], String(large))).toMatchObject({ stderr: "", exitCode: 0 });
  });
  afterAll(() => {
    bundles[Symbol.dispose]();
    large[Symbol.dispose]();
  });

  async function check(name: string, entry: string | undefined, cwd = fixtures, env = {}) {
    const digits = isWindows || (isArm64 && isMacOS) ? 53 : isArm64 ? 113 : 64;
    const variants = [...(isWindows ? [".windows"] : []), "." + digits, ""];
    const outputs = variants.map(variant => join(fixtures, name.replace(/\.c$/, variant + ".out")));
    const expected = await Bun.file(outputs.find(path => existsSync(path))!).text();
    const cmd = entry ? [bunExe(), entry] : [join(String(bundles), executable)];
    const { stdout, stderr, exitCode } = await spawn(cmd, cwd, env);
    expect(stderr).toBe("");
    expect(stdout).toBe(normalizeBunSnapshot(expected));
    expect(exitCode).toBe(0);
  }
  test.each(names)("%s", name => check(name, name));
  test.each(names)("%s, function by function", name => check(name, name, String(large)));
  test.each(names)("%s, optimized early", name => check(name, name, fixtures, { BUN_DEBUG_C_OPTIMIZE_AFTER: "20" }));
  test.each(names)("%s, bundled", name => check(name, join(String(bundles), name.replace(/\.c$/, ".js"))));
  test.each(names)("%s, in an executable", name =>
    check(name, undefined, fixtures, { PROGRAM: name.replace(/\.c$/, ".js") }),
  );
});

// "//// where it applies: title", "//// the lines that it prints, with | between them", and the program.
describe.skipIf(!isSupported).concurrent("small programs", () => {
  const applies = {
    all: true,
    posix: !isWindows,
    linux: isLinux,
    glibc: isLinux && !isMusl,
    macos: isMacOS,
    windows: isWindows,
    x64: !isArm64,
    arm64: isArm64,
    small: true,
  };
  const text = readFileSync(join(import.meta.dir, "small-programs.txt"), "utf8").replaceAll("\r", "");
  const all = [...text.matchAll(/^\/{4} ([\w ]+): (.*)\n\/{4} ?(.*)\n((?:(?!\/{4} ).*\n)*)/gm)]
    .map(([, where, title, prints, source]) => ({ where: where.split(" "), title, prints, source }))
    .filter(it => it.where.every(name => applies[name]));
  const withControls = (source: string) =>
    source.replace(/[\u2400-\u241f]/g, it => String.fromCharCode(it.charCodeAt(0) - 0x2400));
  const groups = Array.from({ length: Math.ceil(all.length / 24) }, (_, i) => all.slice(i * 24, i * 24 + 24));

  async function check(programs: typeof all, { padding = "", env = {}, isBundled = false } = {}) {
    using dir = tempDir("small-c", {
      ...Object.fromEntries(programs.map((it, i) => [i + ".c", withControls(it.source) + padding])),
      "next.c": `#include <stdio.h>\nvoid next(void) { puts("\\n////"); fflush(stdout); }
        char **argv(void) { static char *all[] = { "main", 0 }; return all; }`,
      "index.js": `const { next, argv } = require("./next.c");
        ${programs.map((_, i) => `require("./${i}.c").main(1, argv()); next();`).join("\n")}`,
    });
    if (isBundled) {
      const built = await spawn([bunExe(), "build", "--target=bun", "index.js", "--outdir=out"], String(dir));
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    }
    const { stdout, stderr, exitCode } = await spawn(
      [bunExe(), isBundled ? "out/index.js" : "index.js"],
      String(dir),
      env,
    );
    const printed = stdout.split("////").map(it => it.trim().replaceAll("\n", "|"));
    expect(programs.map((it, i) => `${it.title}: ${printed[i]}`)).toEqual(
      programs.map(it => `${it.title}: ${it.prints.trim()}`),
    );
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  }
  describe.each(groups.map(it => [it[0].title, it] as const))('from "%s" on', (_, group) => {
    test("as they are", () => check(group));
    test("function by function", () =>
      check(
        group.filter(it => !it.where.includes("small")),
        { padding: Buffer.alloc(1 << 20, "\n").toString() },
      ));
    test.each(["1", "20"])("optimized after %s", n => check(group, { env: { BUN_DEBUG_C_OPTIMIZE_AFTER: n } }));
    test("bundled", () => check(group, { isBundled: true }));
  });
});

const ofGcc =
  isLinux && !isMusl && [...new Bun.Glob("gcc/*-linux-*/*/include/quadmath.h").scanSync("/usr/lib")].length > 0;
test.concurrent.skipIf(!isSupported || !ofGcc)("what comes with GCC", async () => {
  const files = {
    "main.c": `
      #include <quadmath.h>
      #pragma comment(lib, "quadmath")
      #pragma comment(lib, "gcc")
      int __popcountdi2(long);
      int main(void) { volatile __float128 x = 16; return sqrtq(x) + crealq(x + 1.qi) + __popcountdi2(7); }`,
  };
  expect(await run(files, "main.c")).toMatchObject({ stderr: "", exitCode: 23 });
});
test.concurrent.skipIf(!isSupported || !ofGcc)("what comes with GCC is not always looked for", async () => {
  const files = {
    "main.c": `#if __has_include(<quadmath.h>)\n#error found\n#endif\n#pragma comment(lib, "gcc")\nint f(void) { return 3; }`,
    "index.js": `process.exit(require("bun:ffi").cc({ source: "main.c", flags: "-nostdinc", symbols: { f: { returns: "int" } } }).symbols.f());`,
  };
  expect(await run(files, "index.js")).toMatchObject({ stderr: "", exitCode: 3 });
});

test.concurrent.skipIf(!isMacOS).each(["term.h", "xar/xar.h", "Accelerate/Accelerate.h"])("<%s>", async header => {
  const files = { "main.c": `#include <${header}>\nint main(void) { return 3; }` };
  expect(await run(files, "main.c")).toMatchObject({ stderr: "", exitCode: 3 });
});

describe.skipIf(!isSupported).concurrent("bun build", () => {
  test("a constant with more parts than can be visited", async () => {
    const types = Array.from({ length: 60 }, (_, i) => `union u${i + 1} { union u${i} a, b; };`);
    const files = { "main.c": `union u0 { char c; }; ${types.join("")} const union u60 all = {}; int main(void) {}` };
    expect(await run(files, "build", "--target=bun", "main.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(isArm64)("registers that are named in passing do not keep the optimizer away", async () => {
    using dir = tempDir("c-registers", {
      "main.c": `
        static volatile int never;
        #define IS_OPTIMIZED ({ int y = 5; while (never) y = 5; __builtin_constant_p(y); })
        static int hint(const int *from) { register const int *p asm("r14"); p = from; return *p + IS_OPTIMIZED; }
        static inline __attribute__((always_inline)) long long sp(void) { register long long r asm("rsp"); asm("" : "=r"(r)); return r; }
        static int stack(void) { return !sp() + IS_OPTIMIZED; }
        static int fence(void) { asm volatile("lock; addl $0,0(%%rsp)" : : : "memory", "cc"); return IS_OPTIMIZED; }
        static int comment(void) { asm volatile("addl $0, %eax # (%rsp)"); return IS_OPTIMIZED; }
        static inline __attribute__((always_inline)) long long ticks(void) { register long long a asm("rax"), d asm("rdx"); asm volatile("rdtsc" : "=r"(a), "=r"(d)); return d << 32 | a; }
        static int clock(void) { return !ticks() + IS_OPTIMIZED; }
        static inline __attribute__((always_inline)) long long kept(void) { register long long r asm("r15"); asm("" : "=r"(r)); return r; }
        static int constant(void) { int y = 1, o; while (never) y = 1; asm("mov %1, %0" : "=r"(o) : "i"(y)); return (kept() & 0) + o; }
        int main(void) { return comment() * 32 + constant() * 16 + clock() * 8 + hint((int[]){0}) * 4 + stack() * 2 + fence(); }`,
    });
    const built = await spawn([bunExe(), "build", "--target=bun", "main.c", "--outdir=out"], String(dir));
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await spawn([bunExe(), join("out", "main.js")], String(dir))).toMatchObject({ stderr: "", exitCode: 31 });
  });

  test("the code grows no faster than a chain of tests", async () => {
    using dir = tempDir("c-chain", {
      "main.c": `
        __attribute__((weak)) int passes(int sum) { return 1; }
        int main(void) { int ok = 1, sum = 0; ${Buffer.alloc(100 * 34, "ok = ok && passes(sum); sum += ok;")} return sum; }`,
    });
    const built = await spawn([bunExe(), "build", "--target=bun", "main.c", "--outdir=out"], String(dir));
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    const sizes = readdirSync(join(String(dir), "out")).map(name => Bun.file(join(String(dir), "out", name)).size);
    expect(Math.max(...sizes)).toBeLessThan(20_000);
    expect(await spawn([bunExe(), join("out", "main.js")], String(dir))).toMatchObject({ stderr: "", exitCode: 100 });
  });

  const files = {
    "table.h": `static const char *const names[] = { "zero", "one", "two" };`,
    "lib.c": `
      #include <stdio.h>
      #include "table.h"
      static int started;
      __attribute__((constructor)) static void start(void) { started = 40; }
      static int (*const print)(char *, size_t, const char *, ...) = snprintf;
      const char *name(int i) { static char text[32]; print(text, sizeof text, "%s %d", names[i], started + i); return text; }
    `,
    "index.js": `import { name } from "./lib.c"; console.log(name(2));`,
    "main.c": `#include <stdio.h>\nint main(int argc, char **argv) { printf("%d %s", argc, argv[1]); return 5; }`,
    "start.c": `#include <stdio.h>\n__attribute__((constructor)) static void start(void) { puts("constructor"); }`,
    "large.c": `char a[200 << 20] = { 1 }; int main(int n) { a[sizeof a - n] = 2; return a[0] + a[sizeof a - 1]; }`,
    "bare.js": `import "./start.c";`,
    "twins.js": `import { next as a } from "./a/next.c"; import { next as b } from "./b/next.c"; console.log(a(), b(), a());`,
    "a/next.c": `int next(void) { static int n; return ++n; }`,
    "b/next.c": `int next(void) { static int n; return ++n; }`,
    "add.txt": add,
    "attribute.js": `import { add } from "./add.txt" with { type: "c" }; console.log(add(1, 2));`,
    "lacks.c": `#include <nothing.h>`,
    "broken.js": `import "./broken.c";`,
    "broken.c": `int f(void) {\n  return missing;\n}`,
    "idioms.c": String.raw`
      typedef long long v2 __attribute__((vector_size(16)));
      volatile unsigned sink;
      void early(void) { asm volatile(".intel_syntax noprefix\n nop\n .att_syntax noprefix"); }
      #define CASE(name, ...) \
        static inline __attribute__((always_inline)) unsigned name##_(unsigned h) { __VA_ARGS__; return h; } \
        __attribute__((noinline)) int name(unsigned h) { int a = 2, b = a * 3; __VA_ARGS__; sink = name##_(h); return __builtin_constant_p(b); }
      CASE(alignments, asm(".p2align 6"); asm("nop"); asm(".p2align 5"))
      CASE(instruction, v2 x = { h }; asm("palignr $8, %0, %0" : "+x"(x)); h = x[1])
      CASE(macro, asm(".macro R r\n roll $5,\\r\n.endm\n R %0\n.purgem R" : "+r"(h)))
      CASE(counter, asm(".set i,0\n.rept 2\n addl $i,%0\n.set i,i+1\n.endr" : "+r"(h)))
      int main(void) { return alignments(1) + instruction(1) * 2 + macro(1) * 4 + counter(1) * 8; }`,
    "tail.c": `
      __attribute__((noinline)) static void *deepest(void) { return __builtin_frame_address(0); }
      __attribute__((noinline)) static void *down(int n) { return n ? down(n - 1) : deepest(); }
      int main(void) { return down(0) == down(9) ? 5 : 6; }`,
    "lanes.c": `
      __attribute__((noinline)) void add(float *to, const float *from, int n) { for (int i = 0; i < n; i++) to[i] = from[i] + 1; }
      int main(void) {
        const unsigned char *at = (const unsigned char *)add;
        for (int i = 0; i < 256; i++, at++)
      #ifdef __aarch64__
          if (i % 4 == 0 && (*(const unsigned *)at & 0xffe0fc00) == 0x4e20d400) return 5; // fadd v.4s
      #else
          if (at[0] == 0xc5 && (at[1] & 7) == 4 && at[2] == 0x58) return 5; // vaddps ymm
      #endif
        return 6;
      }`,
    "rows.c": `
      __attribute__((noinline)) void twice(float *v) { v[0] += v[0]; v[1] += v[1]; v[2] += v[2]; v[3] += v[3]; }
      __attribute__((noinline)) unsigned big(const unsigned char *p) { return (unsigned)p[0] << 24 | p[1] << 16 | p[2] << 8 | p[3]; }
      int main(void) {
        const unsigned char *sum = (const unsigned char *)twice, *swap = (const unsigned char *)big;
        int found = 0;
        for (int i = 0; i < 8; i++) {
      #ifdef __aarch64__
          found |= (((const unsigned *)sum)[i] & 0xffe0fc00) == 0x4e20d400; // fadd v.4s
          found |= ((((const unsigned *)swap)[i] & 0xfffffc00) == 0x5ac00800) << 1; // rev w
      #else
          found |= i && sum[i - 1] != 0xf3 && sum[i] == 0x0f && sum[i + 1] == 0x58; // addps
          found |= (swap[i] == 0x0f && (swap[i + 1] & 0xf8) == 0xc8) << 1; // bswap
      #endif
        }
        return found;
      }`,
    "carry.c": `
      __attribute__((noinline)) unsigned __int128 add(unsigned __int128 a, unsigned __int128 b) { return a + b; }
      __attribute__((noinline)) unsigned __int128 subtract(unsigned __int128 a, unsigned __int128 b) { return a - b; }
      static int has(const void *function, int subtracts) {
        for (int i = 0; i < 20; i++) {
      #ifdef __aarch64__
          if ((((const unsigned *)function)[i / 8] & 0xffe0fc00) == (subtracts ? 0xda000000 : 0x9a000000)) return 1; // sbc x, adc x
      #else
          const unsigned char *at = (const unsigned char *)function + i;
          if ((at[0] & 0xf8) == 0x48 && (at[1] | 2) == (subtracts ? 0x1b : 0x13)) return 1; // sbb r64, adc r64
      #endif
        }
        return 0;
      }
      int main(void) { return has(add, 0) + 2 * has(subtract, 1); }`,
    "bits.c": `
      __attribute__((noinline)) int needed(unsigned x) { int n = 0; while (x) x >>= 1, n++; return n; }
      __attribute__((noinline)) int set(unsigned x) { int n = 0; for (; x; x &= x - 1) n++; return n; }
      int main(void) {
        const unsigned char *highest = (const unsigned char *)needed, *count = (const unsigned char *)set;
        int found = 0;
        for (int i = 0; i < 32; i++) {
      #ifdef __aarch64__
          found |= (((const unsigned *)highest)[i / 4] & 0x7ffffc00) == 0x5ac01000; // clz
          found |= ((((const unsigned *)count)[i / 4] & 0xbffffc00) == 0x0e205800) << 1; // cnt
      #else
          found |= highest[i] == 0x0f && highest[i + 1] == 0xbd; // bsr
          found |= (count[i] == 0x0f && count[i + 1] == 0xb8) << 1; // popcnt
      #endif
        }
        return found;
      }`,
    "recursion.c": `
      struct pair { long long a, b; };
      __attribute__((noinline)) long long sum(long long n) { return n ? n + sum(n - 1) : 0; }
      #ifdef __x86_64__
      #include <immintrin.h>
      __attribute__((noinline)) unsigned bits(unsigned n) { return n ? bits(n - 1) + _pext_u32(n, 1) : 0; }
      #define BITS(n) (__builtin_cpu_supports("bmi2") ? bits(n) : (n) / 2)
      #else
      #define BITS(n) ((n) / 2)
      #endif
      __attribute__((noinline)) struct pair odd(long long n);
      __attribute__((noinline)) struct pair even(long long n) { if (n) return odd(n - 1); return (struct pair){ 1, 2 }; }
      __attribute__((noinline)) struct pair odd(long long n) { if (n) return even(n - 1); return (struct pair){ 3, 4 }; }
      int main(void) {
        volatile long long n = 10000000;
        if (BITS(n) != n / 2) return 9;
      #ifdef _WIN32
        return (sum(n) == n * (n + 1) / 2) + 2;
      #else
        return (sum(n) == n * (n + 1) / 2) + even(n).b;
      #endif
      }`,
    "frame.c": `
      __attribute__((noinline)) int twice(int x) { static volatile int two = 2; return x * two; }
      __attribute__((noinline)) int rarely(int a, int b) { if (__builtin_expect(a < 0, 0)) a = twice(a) + twice(b); a += b; a ^= a >> 3; a *= 5; a ^= a >> 7; a *= 9; a ^= b; a += a >> 2; return a * 11; }
      int main(void) {
        const unsigned char *at = (const unsigned char *)rarely;
      #ifdef __aarch64__
        unsigned first = *(const unsigned *)at;
        return (first >> 5 & 31) == 31 && ((first >> 22) == 0x2a6 || (first >> 24) == 0xd1) ? 6 : 5; // stp [sp, #n]!, sub sp
      #else
        at += (at[0] & 0xf0) == 0x40;
        return (at[0] & 0xf8) == 0x50 || ((at[0] | 2) == 0x83 && at[1] == 0xec) ? 6 : 5; // push, sub rsp
      #endif
      }`,
    "has.h": `
      #define APART __attribute__((noinline))
      #ifdef __aarch64__
      #define STEP 4
      #else
      #define STEP 1
      #endif
      static int has(const void *function, int bytes, unsigned mask, unsigned bits) {
        for (int i = 0; i < bytes; i += STEP) {
          unsigned word;
          __builtin_memcpy(&word, (const char *)function + i, 4);
          if ((word & mask) == bits) return 1;
        }
        return 0;
      }`,
    "joined.c": `
      #include "has.h"
      APART float absolute(float x) { return __builtin_fabs(x); }
      APART long long both(const long long *p) { long long a = p[0] * 3; a ^= a >> 7; a *= 5; a ^= a >> 9; return a + p[1]; }
      APART int either(int a, int b, volatile int *p) { if (a < 3 || b == 9) return *p; return a; }
      APART void rotate(unsigned *p) { for (int i = 0; i < 4; i++) p[i] = p[i] << 9 | p[i] >> 23; }
      APART void some(float *to, const float *from, int n) { for (int i = 0; i < n; i++) if (from[i] > 0) to[i] = from[i] * 3; }
      APART void only_if(int *p, int a, int b) { int v = b; if (a) v = *p; *p = v + 1; }
      APART int handed_over(int *p, int keeps) { p[0] = 5; __atomic_store_n(p + 1, !keeps, __ATOMIC_RELEASE); int v = 0; if (keeps) v = p[0]; return v; }
      int main(void) {
      #ifdef __aarch64__
        return !has(absolute, 8, 0xfffffc00, 0x1e22c000) // fcvt d, s
          | has(only_if, 16, 0xffe00c00, 0x1a800000) << 1 // csel w
          | !has(handed_over, 40, 0xffe00c00, 0x1a800000) << 2
          | (has(both, 8, 0xffc00000, 0xa9400000) // ldp x
            && has(either, 12, 0xffe00c10, 0x7a400800)) << 3 // ccmp w, #n
          | has(rotate, 16, 0xffe0fc00, 0x6f204400) << 4 // sri v.4s
          | has(some, 512, 0xffe0fc00, 0x6e20dc00) << 5; // fmul v.4s
      #else
        return !has(absolute, 8, 0xffffff, 0x5a0ff3) // cvtss2sd
          | has(only_if, 12, 0xf0ff, 0x400f) << 1 // cmov
          | !has(handed_over, 24, 0xf0ff, 0x400f) << 2;
      #endif
      }`,
    "seen-through.c": `
      #include "has.h"
      APART int below(float x) { int i = x; return i - (x < i); }
      APART float fraction(int x) { return x / 65536.f; }
      APART float products(const float *a, const float *b, int n) { float s = 0, t = 0; for (int i = 0; i < n; i++) s += a[i] * b[i], t += a[i] * a[i]; return s + t; }
      APART void reads_back(float *to, float *also, const float *from, int n) { for (int i = 0; i < n; i++) to[i] = from[i], also[i] = 1, to[i] = 3 / to[i]; }
      APART void alike(float *to, const float *from, int n) { for (; n > 0; n--, to += 3, from += 3) to[0] -= from[0], to[1] -= from[1], to[2] -= from[2]; }
      int main(void) {
      #ifdef __aarch64__
        return has(below, 4, 0xfffffc00, 0x1e300000) // fcvtms w, s
          | has(products, 256, 0xffe0fc00, 0x6e20dc00) << 1 // fmul v.4s
          | has(reads_back, 256, 0xffe0fc00, 0x6e20fc00) << 2 // fdiv v.4s
          | (has(alike, 256, 0xffe0fc00, 0x4ea0d400) // fsub v.4s
            && !has(alike, 256, 0xbf60f000, 0x0c404000)) << 3 // ld3
          | has(fraction, 4, 0xfffffc00, 0x1e02c000) << 4; // scvtf s, w, #16
      #else
        #define WITH_YMM(function, code) (has(function, 256, 0xff07ff, code << 16 | 0x04c5) || has(function, 256, 0xff071fff, code << 24 | 0x0401c4))
        return has(below, 16, 0xffffffff, 0x0a3a0f66) // roundss
          | WITH_YMM(products, 0x59) << 1 // vmulps
          | WITH_YMM(reads_back, 0x5e) << 2 // vdivps
          | (WITH_YMM(alike, 0x5c) // vsubps
            && !has(alike, 256, 0xff071fff, 0x180503c4)) << 3; // vinsertf128
      #endif
      }`,
    "as-left.c": asLeftByParent,
    "address-in-code.c": `void f(void) {}\n__asm__(".text\\n.quad ${isMacOS ? "_" : ""}f");`,
    "unused.c": `void nowhere(void);\nstatic void unused(void) { nowhere(); }\nint main(void) {}`,
    "unused-and-broken.c": `static int unused(void) { return missing; }\nint main(void) {}`,
  };

  async function build(run: string[], ...args: string[]) {
    using dir = tempDir("build-c", files);
    const built = await spawn([bunExe(), "build", ...args], String(dir));
    expect(built.stderr).not.toContain("error");
    expect(built.exitCode).toBe(0);
    for (const name of Object.keys(files)) rmSync(join(String(dir), name));
    return await spawn(run, String(dir));
  }

  test("--compile embeds machine code", async () => {
    expect(await build([executable], "--compile", "index.js", "--outfile=out")).toMatchObject({
      stdout: "two 42",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--compile with --disallow-code-generation-from-strings=strict runs embedded C only", async () => {
    using dir = tempDir("strict-c", {
      "add.c": add,
      "index.js": `
        import { add } from "./add.c";
        console.log(add(1, 2));
        try { require(process.cwd() + "/add.c"); } catch (e) { console.log(e.name); }
      `,
    });
    const flags = ["--compile", "--disallow-code-generation-from-strings=strict", "--outfile=out"];
    expect(await spawn([bunExe(), "build", ...flags, "index.js"], String(dir))).toMatchObject({ exitCode: 0 });
    expect(await spawn([executable], String(dir))).toMatchObject({ stdout: "3\nEvalError", stderr: "", exitCode: 0 });
  });

  test("--compile embeds a file for cc()", async () => {
    using dir = tempDir("embedded-c", {
      "add.c": add,
      "index.js": `
        import { cc } from "bun:ffi";
        import source from "./add.c" with { type: "file" };
        console.log(cc({ source, symbols: { add: { args: ["int", "int"], returns: "int" } } }).symbols.add(1, 2));
      `,
    });
    const built = await spawn([bunExe(), "build", "--compile", "index.js", "--outfile=out"], String(dir));
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    rmSync(join(String(dir), "add.c"));
    expect(await spawn([executable], String(dir))).toMatchObject({ stdout: "3", stderr: "", exitCode: 0 });
  });

  test.skipIf(!isWindows)("--compile leaves a fault to the __try of what JavaScript calls", async () => {
    using dir = tempDir("try-c", {
      "lib.c": `int catches(void) { __try { return *(volatile int *)8; } __except (1) { return 7; } }`,
      "index.js": `console.log(require("./lib.c").catches());`,
    });
    await spawn([bunExe(), "build", "--compile", "index.js", "--outfile=out"], String(dir));
    expect(await spawn([executable], String(dir))).toMatchObject({ stdout: "7", stderr: "", exitCode: 0 });
  });

  test("--compile of a C program", async () => {
    expect(await build([executable, "arg"], "--compile", "main.c", "--outfile=out")).toMatchObject({
      stdout: "2 arg",
      stderr: "",
      exitCode: 5,
    });
  });

  test("--compile of a C program starts no script but that of the build", async () => {
    using dir = tempDir("c-alone", {
      "main.c": files["main.c"],
      "bunfig.toml": `preload = ["./preload.js"]`,
      "preload.js": `console.log("preload")`,
    });
    const resultOf = async (...flags: string[]) => {
      const built = await spawn([bunExe(), "build", "--compile", ...flags, "main.c", "--outfile=out"], String(dir));
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      return await spawn([executable, "arg"], String(dir));
    };
    expect(await resultOf()).toMatchObject({ stdout: "2 arg", stderr: "", exitCode: 5 });
    expect(await resultOf(`--banner=console.log("banner")`)).toMatchObject({
      stdout: "preload\nbanner\n2 arg",
      stderr: "",
      exitCode: 5,
    });
  });

  test.skipIf(isWindows)("--compile of a C program leaves the process as it is", async () => {
    expect(await build(["sh", "-c", "./out a b <&- 7>&1"], "--compile", "as-left.c", "--outfile=out")).toMatchObject({
      stdout: "3 b 1 -1 0",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--compile for another processor", async () => {
    using dir = tempDir("cross-c", {
      "add.c": `#include <stdint.h>\nvoid missing_here(void);\nstatic int32_t half = 0x1234;\nint32_t whole(void) { return half * 2; }\nvoid call(void) { missing_here(); }`,
      "index.js": `try { require("./add.c"); } catch (error) { console.log(error.message); }`,
    });
    const args = ["--target=bun-" + otherProcessor, "--compile-executable-path=" + bunExe(), "--outfile=out"];
    expect(await spawn([bunExe(), "build", "--compile", ...args, "index.js"], String(dir))).toMatchObject({
      exitCode: 0,
    });
    const file = readFileSync(join(String(dir), executable));
    const segments = file.subarray(file.lastIndexOf("\0bun c \0"));
    const code = segments.subarray(segments.readUInt32LE(16), segments.readUInt32LE(20));
    expect(code.toString("hex")).toContain(isArm64 ? "b868240000" : "008d8452");
    expect(await spawn([executable], String(dir))).toMatchObject({
      stdout: "the compiled C code of this executable is damaged, or for another platform or version of Bun",
      exitCode: 0,
    });
  });

  describe("the segments of an executable", () => {
    const expected =
      "code r-x executable\nliteral r-- executable\nconstant r-- executable\naddress r-- executable\ndata rw- executable";
    let dir: ReturnType<typeof tempDir>;
    beforeAll(async () => {
      dir = tempDir("segments-c", {
        "main.c": files["main.c"],
        "index.js": "console.log(1)",
        "deny.c": `
          #include <sys/prctl.h>
          #include <unistd.h>
          int main(void) { return prctl(65, 1, 0, 0, 0) ? 77 : execl("out", "out", NULL); }`,
        "fix.c": `
          #include <sys/personality.h>
          #include <unistd.h>
          int main(void) { return personality(ADDR_NO_RANDOMIZE) < 0 ? 77 : execl("out", "out", NULL); }`,
      });
      const args = ["build", "--compile", join(import.meta.dir, "protection.c"), "--outfile=out"];
      expect(await spawn([bunExe(), ...args], String(dir))).toMatchObject({ stderr: "", exitCode: 0 });
    });
    afterAll(() => dir[Symbol.dispose]());

    test("hold code, constants and data", async () => {
      expect(await spawn([executable], String(dir))).toMatchObject({ stdout: expected, exitCode: 0 });
    });

    test.skipIf(!isLinux || isASAN)("have another address each time", async () => {
      const [first, second] = await Promise.all([1, 2].map(() => spawn([executable], String(dir))));
      expect(first.stderr).not.toBe(second.stderr);
    });

    test.skipIf(!isLinux)("need no memory that is written and then run", async () => {
      const { stdout, exitCode } = await spawn([bunExe(), "deny.c"], String(dir));
      expect({ stdout, exitCode }).toEqual(
        exitCode === 77 ? { stdout: "", exitCode } : { stdout: expected, exitCode: 0 },
      );
    });

    test.skipIf(!isLinux)("stay where they are without address randomization", async () => {
      const [first, second] = await Promise.all([1, 2].map(() => spawn([bunExe(), "fix.c"], String(dir))));
      expect(first).toEqual(second);
      expect(first.stdout).toBe(first.exitCode === 77 ? "" : expected);
    });

    test.skipIf(!isLinux)("are moved if the file cannot be read", async () => {
      const copy = join(String(dir), "unreadable");
      cpSync(join(String(dir), "out"), copy);
      chmodSync(copy, 0o111);
      expect(await spawn([copy], String(dir))).toMatchObject({
        stderr: expect.stringMatching(/^0x[0-9a-f]{9,}$/),
        exitCode: 0,
      });
    });

    test.skipIf(!isWindows)("stay where they are when resources grow", async () => {
      const icon = Buffer.alloc(22 + (1 << 20));
      icon.set([0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 32, 0, 0, 0, 16, 0, 22]);
      using dir = tempDir("icon-c", {
        "icon.ico": icon,
        "main.c": `
          #include <stdio.h>
          int main(void) {
            __try { *(volatile int *)0 = 1; } __except (1) { puts("caught"); }
          }`,
      });
      const args = ["build", "--compile", "main.c", "--windows-icon=icon.ico", "--outfile=out"];
      expect(await spawn([bunExe(), ...args], String(dir))).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await spawn([executable], String(dir))).toMatchObject({ stdout: "caught", exitCode: 0 });
    });

    test.each([
      ["main.c", "2 arg", 5],
      ["index.js", "1", 0],
    ])("are replaced in an executable that is made of this one: %s", async (entry, stdout, exitCode) => {
      const outfile = join(String(dir), "again-" + entry + ".exe");
      const args = ["build", "--compile", entry, "--outfile=" + outfile];
      expect(await spawn([executable, ...args], String(dir), { BUN_BE_BUN: "1" })).toMatchObject({ exitCode: 0 });
      expect(await spawn([outfile, "arg"], String(dir))).toMatchObject({ stdout, stderr: "", exitCode });
    });
  });

  test.each(["esm", "cjs"])("--target=bun --format=%s", async format => {
    const args = ["--target=bun", "--format=" + format, "index.js", "--outdir=out"];
    expect(await build([bunExe(), "out/index.js"], ...args)).toMatchObject({
      stdout: "two 42",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    ["bare.js", "constructor"],
    ["attribute.js", "3"],
    ["twins.js", "1 1 2"],
  ])("%s", async (entry, stdout) => {
    const args = ["--target=bun", entry, "--outdir=out"];
    expect(await build([bunExe(), "out/" + entry], ...args)).toMatchObject({ stdout, stderr: "", exitCode: 0 });
  });

  test("the code is optimized", async () => {
    expect(await build([bunExe(), "out/tail.js"], "--target=bun", "tail.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 5,
    });
  });

  test.skipIf(isArm64)("assembly that stands on its own does not keep the optimizer away", async () => {
    expect(await build([bunExe(), "out/idioms.js"], "--target=bun", "idioms.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 15,
    });
  });

  test("loops take several turns at once", async () => {
    expect(await build([executable], "--compile", "lanes.c", "--outfile=out")).toMatchObject({
      stderr: "",
      exitCode: 5,
    });
  });

  test("operations on neighbours are done at once", async () => {
    expect(await build([bunExe(), "out/rows.js"], "--target=bun", "rows.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 3,
    });
  });

  test("additions and subtractions hand on their carry", async () => {
    expect(await build([bunExe(), "out/carry.js"], "--target=bun", "carry.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 3,
    });
  });

  test("loops that count bits are single instructions", async () => {
    expect(await build([bunExe(), "out/bits.js"], "--target=bun", "bits.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 3,
    });
  });

  test("one instruction does the work of two", async () => {
    expect(await build([bunExe(), "out/joined.js"], "--target=bun", "joined.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: isArm64 ? 0b111111 : 0b111,
    });
  });

  test("what is written out at length is seen through", async () => {
    const args = ["--compile", "seen-through.c", "--outfile=out"];
    expect(await build([executable], ...args)).toMatchObject({ stderr: "", exitCode: isArm64 ? 0b11111 : 0b1111 });
  });

  test("calls with which a function ends take no stack", async () => {
    expect(await build([bunExe(), "out/recursion.js"], "--target=bun", "recursion.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 3,
    });
  });

  test.skipIf(isWindows)("a frame is set up only where it is needed", async () => {
    expect(await build([bunExe(), "out/frame.js"], "--target=bun", "frame.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 5,
    });
  });

  test("a large object with an initializer", async () => {
    expect(await build([bunExe(), "out/large.js"], "--target=bun", "large.c", "--outdir=out")).toMatchObject({
      stderr: "",
      exitCode: 3,
    });
  });

  test.each([
    ["unused.c", 0, ""],
    ["unused-and-broken.c", 1, "missing is not declared"],
  ])("%s", async (entry, exitCode, message) => {
    for (const args of [[entry], ["build", "--target=bun", entry, "--outdir=out"]]) {
      const result = await run(files, ...args);
      expect(result.stderr).toContain(message);
      expect(result.exitCode).toBe(exitCode);
    }
  });

  test("a plugin's C is compiled", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "add.virtual": "",
        "index.js": `import { add } from "./add.virtual"; console.log(add(1, 2));`,
        "build.js": `
          const setup = build => build.onLoad({ filter: /virtual$/ }, () => ({ contents: ${JSON.stringify(add)}, loader: "c" }));
          const { outputs } = await Bun.build({ entrypoints: ["index.js"], target: "bun", outdir: "out", plugins: [{ name: "c", setup }] });
          console.log((await outputs[1].text()).includes("return"));
          await import("./out/index.js");
        `,
      },
      "build.js",
    );
    expect({ stdout, stderr }).toEqual({ stdout: "false\n3", stderr: "" });
    expect(exitCode).toBe(0);
  });

  test("--watch builds again when a header changes", async () => {
    using dir = tempDir("watch-c", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--watch", "--no-clear-screen", "--target=bun", "index.js", "--outdir=out"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "ignore",
    });
    let output = "";
    let hasChanged = false;
    for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
      output += chunk;
      const builds = output.split("(asset)").length - 1;
      if (builds >= 2) break;
      if (builds === 1 && !hasChanged) {
        hasChanged = true;
        await Bun.write(join(String(dir), "table.h"), files["table.h"].replace("two", "dos"));
      }
    }
    proc.kill();
    expect(await spawn([bunExe(), "out/index.js"], String(dir))).toMatchObject({ stdout: "dos 42", exitCode: 0 });
  });

  test.each([
    [["--target=browser", "index.js"], 'To import a C file, set target to "bun"'],
    [["--target=node", "index.js"], 'To import a C file, set target to "bun"'],
    [["--compile", "--target=bun-freebsd-x64", "index.js"], "C cannot be compiled for this target yet"],
    [["--compile", "--target=bun-" + otherProcessor, "lacks.c"], `could not find "nothing.h" for ${otherProcessor}`],
    [["--target=bun", "broken.js"], "broken.c:2:"],
    [["--target=bun", "address-in-code.c"], "It has to be position-independent"],
  ])("%j fails", async (args, message) => {
    const { stderr, exitCode } = await run(files, "build", ...args);
    expect(stderr).toContain(message);
    expect(exitCode).toBe(1);
  });
});
