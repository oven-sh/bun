import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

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

// Only a build with assertions reports the order of locks. The others check the answers.
test.concurrent.each([
  ["classes are defined and instances get prototypes", classes, "111111\n223333\n"],
  ["lazy classes are initialized", lazyClasses, "true,true,true,object,true\n"],
])(
  "%s in the order of the locks",
  async (_, program, stdout) => {
    using dir = tempDir("threads-compiled-lock-order", { "main.mjs": program });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    async function run(cmd: string[], env = bunEnv) {
      await using proc = Bun.spawn({ cmd, cwd: String(dir), env, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }
    expect(await run([bunExe(), "compile", "main.mjs", "--outfile", executable])).toMatchObject({ exitCode: 0 });
    const env = { ...bunEnv, BUN_JSC_validateCellLocks: "1" };
    const expected = { stdout, stderr: "", exitCode: 0 };
    expect({
      compiled: await run([executable], env),
      interpreted: await run([bunExe(), "--useJSThreads", "main.mjs"], env),
    }).toEqual({ compiled: expected, interpreted: expected });
  },
  120_000,
);
