// Every Node-API function that can throw leaves its exception pending and says so with its status, and the next call finds it.
// ./calls-that-throw/addon.c is built with the system's C compiler against the headers in src/runtime/napi, without node-gyp.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join, resolve } from "path";

const compiler = process.env.CC || Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
const sources = join(import.meta.dir, "calls-that-throw");

if (!compiler)
  console.error("SKIPPED: test/napi/calls-that-throw.test.ts: there is no C compiler: not in $CC, no cc, gcc or clang");

// The statuses are those of Node 26.3, but Node answers 0 for a BigInt of 20,000 words.
// The messages are JavaScriptCore's.
const expected = `
get: 10 toString of the key
get: 10 getter
get: 2 null is not an object
set: 10 toString of the key
set: 10 setter
has: 10 toString of the key
has: 10 has
hasOwn: 10 getOwnPropertyDescriptor
del: 10 toString of the key
del: 10 deleteProperty
getNamed: 10 getter
setNamed: 10 setter
hasNamed: 10 has
getElement: 10 getter of 0
setElement: 10 setter of 0
hasElement: 10 has
deleteElement: 10 deleteProperty
names: 10 ownKeys
allNames: 10 ownKeys
allNames: 10 ownKeys
allNames: 10 getOwnPropertyDescriptor
allNames: 10 getPrototypeOf
allNames: 0
allNames: 0
define: 10 defineProperty
define: 9
freeze: 10 preventExtensions
seal: 10 preventExtensions
toText: 3 toString of the key
toText: 3 Cannot convert a symbol to a string
toNumber: 6 toPrimitive of the value
toNumber: 6 Conversion from 'BigInt' to 'number' is not allowed.
toObject: 2 null is not an object
instanceOf: 9 hasInstance
instanceOf: 5 Constructor must be a function
construct: 10 constructor
construct: 10 function is not a constructor
call: 10 function
makeCallback: 10 function
throwThenCall: 10 thrown before the call
runScript: 9 script
runScript: 9 Unexpected end of script
runScript: 0
bigint: 0
bigint: 10 Out of memory
dataView: 0
dataViewPastTheEnd: 10 byte_offset + byte_length should be less than or equal to the size in bytes of the array passed in
typedArrayOfADetachedBuffer: 10 Underlying ArrayBuffer has been detached from the view or out-of-bounds
bufferOfADetachedBuffer: 10 Underlying ArrayBuffer has been detached from the view or out-of-bounds
bufferThatIsTooLarge: 9 Out of memory
buffers: 0
wrapAgain: 0
wrapAgain: 0
wrapAgain: 0
`.trim();

describe.skipIf(!compiler)("Node-API calls that throw", () => {
  const folder = String(tempDir("calls-that-throw", {}));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const addon = join(folder, "addon.node");

  async function compile(source: string, output: string) {
    const functionsOfTheHost = join(folder, "functions-of-the-host.h");
    if (isWindows) {
      const called = new Set(readFileSync(join(sources, source), "utf8").match(/\b(?:node_api|napi)_\w+(?=\()/g));
      writeFileSync(
        functionsOfTheHost,
        `#include <node_api.h>\nvoid* GetModuleHandleW(const void*);\nvoid* GetProcAddress(void*, const char*);\n#define HOST(function) ((__typeof__(&function))GetProcAddress(GetModuleHandleW(NULL), #function))\n` +
          [...called].map(name => `#define ${name} HOST(${name})\n`).join(""),
      );
    }
    await using compilation = Bun.spawn({
      cmd: [
        compiler!,
        "-shared",
        ...(isWindows ? ["-include", functionsOfTheHost] : ["-fPIC"]),
        ...(process.platform === "darwin" ? ["-undefined", "dynamic_lookup"] : []),
        "-I" + resolve(import.meta.dir, "../../src/runtime/napi"),
        join(sources, source),
        "-o",
        output,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([compilation.stderr.text(), compilation.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: expect.not.stringContaining("error:"), exitCode: 0 });
  }

  async function run(args: string[]) {
    await using child = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: { ...bunEnv, ADDON: addon },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
    return { lines: stdout.trim().split(/\r?\n/), stderr, exitCode, signalCode: child.signalCode };
  }

  beforeAll(() => compile("addon.c", addon), 120_000);

  test("the status and the exception of each call", async () => {
    const { lines, stderr, exitCode, signalCode } = await run([join(sources, "calls.js")]);
    expect(lines).toEqual(expected.split("\n"));
    expect({ stderr, exitCode, signalCode }).toEqual({ stderr: "", exitCode: 0, signalCode: null });
  });

  // cl.exe has no constructor functions.
  test.skipIf(isWindows)("an init function of an addon that registers itself", async () => {
    const path = join(folder, "throws-in-init.node");
    await compile("throws-in-init.c", path);
    const load = `try { process.dlopen({ exports: {} }, ${JSON.stringify(path)}); console.log("loaded"); } catch (e) { console.log(e.code, e.message); }`;
    expect(await run(["-e", load])).toEqual({
      lines: ["ERR_INIT thrown by init"],
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});
