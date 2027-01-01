import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { isHardened } from "../../../aot/hardened";

const classes = /* js */ `
  function A() { this.a = 1; }
  A.prototype.m = function () { return 1; };
  function B() { A.call(this); }
  Object.setPrototypeOf(B.prototype, A.prototype);
  function C() { B.call(this); }
  C.prototype = Object.create(B.prototype);
  function Sibling() { A.call(this); }
  Object.setPrototypeOf(Sibling.prototype, A.prototype);

  class K { m() { return 1; } }
  const dictionary = Object.create(K.prototype);
  for (let i = 0; i < 600; i++) dictionary["k" + i] = i;
  const between = [Object.create(Object.create(K.prototype)), new K(), Object.create(new K()), dictionary];
  const instances = between.map(() => new K());

  function use() {
    instances.forEach((instance, i) => Object.setPrototypeOf(instance, between[i]));
    return [new C(), new Sibling(), ...instances].map(object => object.m()).join("");
  }
  console.log(new Thread(use).join());
  A.prototype.m = () => 2;
  for (const object of between) object.m = () => 3;
  console.log(use());
`;

// Each parent exists before a thread first reads the lazy property that extends it.
const lazyClasses = /* js */ `
  const read = (holder, name) => holder[process.argv[9] ?? name];
  const pairs = [[globalThis, "Buffer", "Uint8Array"], [Bun, "WebView", "EventTarget"], [globalThis, "CloseEvent", "Event"]];
  const parents = pairs.map(([, , parent]) => read(globalThis, parent));
  const { prototype } = read(globalThis, "Crypto");
  function use() {
    const extended = pairs.map(([holder, name], i) => Object.getPrototypeOf(read(holder, name)) === parents[i]);
    return [...extended, typeof read(globalThis, "crypto").subtle, Object.hasOwn(prototype, "subtle")].join();
  }
  console.log(...new Set([1, 2, 3, 4].map(() => new Thread(use)).map(thread => thread.join())));
`;

const lazyExports = /* js */ `
  import * as namespace from "node:process";
  console.log(new Thread(() => ["versions", "release", "config"].map(name => typeof namespace[name]).join()).join());
  new Thread(() => Object.keys(namespace)).join();
`;

async function run(cmd: string[], cwd: string, env = bunEnv) {
  await using proc = Bun.spawn({ cmd, cwd, env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Only a build with assertions reports the order of locks. The others check the answers.
test.concurrent.each([
  ["classes are defined and instances get prototypes", classes, "111111\n223333\n"],
  ["lazy classes are initialized", lazyClasses, "true,true,true,object,true\n"],
  ["lazy exports are made", lazyExports, "object,object,object\n"],
  [
    "__esModule is stored through a Proxy of a namespace",
    `import * as namespace from "./main.mjs";
    export const a = 1;
    const proxy = new Proxy(namespace, {});
    console.log(new Thread(() => proxy.a).join());
    proxy.__esModule = true;
    console.log(Reflect.set(proxy, "__esModule", true), Reflect.set(namespace, "__esModule", true));`,
    "1\ntrue true\n",
  ],
])(
  "%s in the order of the locks",
  async (_, program, stdout) => {
    using dir = tempDir("threads-compiled-lock-order", { "main.mjs": program });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run([bunExe(), "compile", "main.mjs", "--outfile", executable], String(dir))).toMatchObject({
      exitCode: 0,
    });
    const env = { ...bunEnv, BUN_JSC_validateCellLocks: "1" };
    const expected = { stdout, stderr: "", exitCode: 0 };
    expect({
      compiled: await run([executable], String(dir), env),
      fromSource: await run([bunExe(), "--useJSThreads", "main.mjs"], String(dir), env),
      interpreted: await run([bunExe(), "--useJSThreads", "main.mjs"], String(dir), {
        ...env,
        BUN_JSC_useJSThreadsJIT: "0",
      }),
    }).toEqual({ compiled: expected, fromSource: expected, interpreted: expected });
  },
  120_000,
);

// A hardened build loads no code from disk.
test.concurrent.skipIf(isHardened).each([
  ["from disk", `import { deferred } from "package/defers.mjs";`],
  ["that is compiled", `import defer * as deferred from "./lib.mjs";`],
])(
  "a deferred module %s is evaluated in the order of the locks",
  async (_, statement) => {
    using dir = tempDir("threads-compiled-lock-order", {
      "main.mjs": `${statement}
        globalThis.read = object => object.value;
        console.log(new Thread(() => globalThis.read(deferred)).join());`,
      "lib.mjs": `import "package/lib.mjs"; export const value = 1;`,
      "node_modules/package/defers.mjs": `import defer * as deferred from "./lib.mjs"; export { deferred };`,
      "node_modules/package/lib.mjs": `import "./effect.mjs"; export const value = 1;`,
      "node_modules/package/effect.mjs": `globalThis.effect = {};`,
    });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const flags = ["--aot-allow-code-from-disk", "--external", "package/*", "--outfile", executable];
    expect(await run([bunExe(), "compile", "main.mjs", ...flags], String(dir))).toMatchObject({ exitCode: 0 });
    const env = { ...bunEnv, BUN_JSC_validateCellLocks: "1" };
    expect(await run([executable], String(dir), env)).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "an object that inherits from a namespace gets a property in the order of the locks",
  async () => {
    using dir = tempDir("threads-compiled-lock-order", {
      "main.mjs": `
        import * as namespace from "./lib.mjs";
        globalThis.shared = namespace;
        globalThis.read = object => object.value;
        const heir = Object.setPrototypeOf({ first: 1 }, globalThis.shared);
        new Thread(() => {
          for (let i = 0; i < 100; i++) globalThis.read(globalThis.shared);
          Object.defineProperty(heir, process.argv[9] ?? "second", { value: 2, writable: true, enumerable: true, configurable: true });
        }).join();
        console.log(heir.first, heir.second, heir.value);`,
      "lib.mjs": `export const value = 3;`,
    });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const compile = [bunExe(), "compile", "main.mjs", "--outfile", executable];
    expect(await run(compile, String(dir))).toMatchObject({ exitCode: 0 });
    const env = { ...bunEnv, BUN_JSC_validateCellLocks: "1" };
    expect(await run([executable], String(dir), env)).toEqual({ stdout: "1 2 3\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

// Such a constructor is marked as a prototype from its birth.
test.concurrent(
  "a lazy constructor takes a read-only copy of an inherited method until something inherits from it",
  async () => {
    using dir = tempDir("threads-compiled-lazy-constructors", {
      "main.mjs": /* js */ `
        const [plain, extended] = [["Map", "Number", "URL", "Response"], ["Set", "WeakMap", "WeakSet", "Event", "Uint8Array"]]
          .map(names => names.map(name => globalThis[process.argv[9] ?? name]));
        const takesCopy = constructor => Reflect.defineProperty(constructor, "apply", { value: constructor.apply });
        globalThis.heirs = new Thread(() => [
          class extends extended[0] {},
          Object.create(extended[1]),
          Object.setPrototypeOf(function () {}, extended[2]),
          CloseEvent,
          Buffer,
        ]).join();
        console.log(plain.map(takesCopy).join(), extended.map(takesCopy).join());
      `,
    });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const compile = [bunExe(), "compile", "main.mjs", "--outfile", executable];
    expect(await run(compile, String(dir))).toMatchObject({ exitCode: 0 });
    expect(await run([executable], String(dir))).toEqual({
      stdout: "true,true,true,true false,false,false,false,false\n",
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);
