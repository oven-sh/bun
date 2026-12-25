import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "../../../aot/hardened";

// The guards of a class end only once, so each attempt at a race needs a class of its own.
const times = (count: number, source: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => source(i)).join("\n");

const prelude = /* js */ `
  const spin = ms => { for (const end = performance.now() + ms; performance.now() < end; ); };
  function race(...functions) {
    const gate = { arrived: 0 };
    const start = f => new Thread(() => {
      for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < functions.length; );
      return f();
    });
    return functions.map(start).map(thread => thread.join());
  }
  const wrong = [];`;

// The scan of a long chain leaves time for the override.
const overrideDuringScan = /* js */ `
  class Link { constructor() { this.field = 1; } }
  const put = (object, key, value) => { object[process.argv[9] ?? key] = value; };
  function attempt(i, top, instance, call) {
    for (let depth = 0; depth < 200; depth++) {
      top = Object.create(top);
      for (let key = 0; key < 20; key++) put(top, "k" + key, key);
    }
    const first = Object.setPrototypeOf(new Link(), top);
    put(first, "extra", 1);
    put(first, "k0", 1);
    Object.create(first);
    race(() => Object.setPrototypeOf(instance, first), () => (spin(0.005 * 1.25 ** i), put(first, "m", () => "override")));
    if (call() !== "override") wrong.push(i);
  }
  ${times(
    32,
    i => `class C${i} { m() { return "own"; } }
  const instance${i} = new C${i}();
  attempt(${i}, C${i}.prototype, instance${i}, () => instance${i}.m());`,
  )}`;

// The scan has to get to the last object just when the other thread has locked it.
const relinkDuringScan = /* js */ `
  function attempt(i, prototype, instance, call) {
    const [last, other] = [Object.setPrototypeOf(JSON.parse('{"q":1}'), prototype), { m: () => "other" }];
    let first = last;
    for (let depth = 0; depth < 10; depth++) {
      first = Object.create(first);
      for (let key = 0; key < 20; key++) first["k" + key] = key;
    }
    Object.create(first), Object.create(other);
    race(() => Object.setPrototypeOf(instance, first), () => (spin(0.001 * 1.05 ** i), Object.setPrototypeOf(last, other)));
    if (call() !== "other") wrong.push(i);
  }
  ${times(
    96,
    i => `class C${i} { m() { return "own"; } }
  const instance${i} = new C${i}();
  attempt(${i}, C${i}.prototype, instance${i}, () => instance${i}.m());`,
  )}`;

const readOnlyDuringWalk = /* js */ `
  class Link { constructor() { this.field = 1; } }
  function attempt(i, make) {
    const [top, key] = [new Link(), process.argv[9] ?? "x"];
    top[key] = 0;
    let parent = top;
    for (let depth = 0; depth < 200; depth++) parent = Object.create(parent);
    Object.create(parent);
    const stores = () => { try { return Object.hasOwn(make(parent), "x"); } catch { return false; } };
    race(stores, () => (spin(0.002 * 1.25 ** i), Object.defineProperty(top, key, { writable: false })));
    if (stores()) wrong.push(i);
  }
  ${times(32, i => `attempt(${i}, parent => { const made = Object.create(parent); made.x = 1; made.y${i} = 2; return made; });`)}`;

// Each thread remembers the structures to which a stub may add elements.
const indexedSetterAfterStores = /* js */ `
  class Row { constructor() { this.name = "row"; } }
  const kinds = [() => new Row(), () => [], () => ({})];
  function fill(kind, count) {
    const row = kinds[kind]();
    for (let i = 0; i < count; i++) row[i] = "x";
    return Object.keys(row).join();
  }
  const state = { step: 0 };
  const thread = new Thread(() => {
    for (let i = 0; i < 99; i++) fill(i % 3, 3);
    for (Atomics.store(state, "step", 1); Atomics.load(state, "step") < 2; );
    return fill(0, 3);
  });
  while (Atomics.load(state, "step") < 1);
  Object.defineProperty(Row.prototype, 1, { set() {} });
  Atomics.store(state, "step", 2);
  const keys = thread.join();
  if (keys !== "0,2,name") wrong.push(keys);`;

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({
    cmd,
    cwd,
    env: { ...bunEnv, ...(!locksEnvironment && { BUN_JSC_validateCellLocks: "1" }) },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// One at a time: a race needs two cores.
test.each([
  ["a prototype gets an override while the first instance is laid below it", overrideDuringScan],
  ["a prototype is relinked while the first instance is laid below it", relinkDuringScan],
  ["a property becomes read-only while the first object is created below it", readOnlyDuringWalk],
  ["a prototype gets an indexed setter after another thread has added elements below it", indexedSetterAfterStores],
])(
  "%s",
  async (_, program) => {
    using dir = tempDir("threads-class-guards", {
      "main.mjs": `${prelude}${program}\nconsole.log("wrong:" + wrong);`,
    });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run([bunExe(), "compile", "main.mjs", "--outfile", executable], String(dir))).toMatchObject({
      exitCode: 0,
    });
    expect(await run([executable], String(dir))).toEqual({ stdout: "wrong:\n", stderr: "", exitCode: 0 });
  },
  120_000,
);
