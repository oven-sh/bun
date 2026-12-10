import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const common = `
declare var absent: any, there: any, filed: any, changed: any;
const inner = Object.getPrototypeOf(globalThis);
const answer = (read: () => unknown) => {
  try {
    return String(read());
  } catch (error) {
    return String(error);
  }
};
const reads = [
  () => absent,
  () => typeof absent,
  () => absent(),
  () => absent ?? 1,
  () => absent === undefined,
  () => (0, eval)("absent"),
  () => (globalThis as any).absent,
  () => there,
  () => typeof there,
  () => filed,
  () => typeof filed,
  () => changed,
  () => "absent" in globalThis,
];
const show = (name: string) => console.log(name, reads.map(answer).join(" | "));
`;

const programs: Record<string, string> = {
  "no traps": `
show("before");
Object.setPrototypeOf(globalThis, new Proxy(inner, {}));
show("proxy");
show("again");
Object.setPrototypeOf(globalThis, inner);
show("after");`,
  "a get trap": `
show("before");
Object.setPrototypeOf(globalThis, new Proxy(inner, { get: (target, key) => (key === "absent" || key === "there" ? 7 : Reflect.get(target, key)) }));
show("proxy");`,
  "a has trap": `
Object.setPrototypeOf(globalThis, new Proxy(inner, { has: (target, key) => key === "there" || Reflect.has(target, key) }));
show("proxy");`,
  "both traps": `
Object.setPrototypeOf(globalThis, new Proxy(inner, { has: (target, key) => key === "there" || Reflect.has(target, key), get: (target, key) => (key === "there" ? 7 : Reflect.get(target, key)) }));
show("proxy");
for (let index = 0; index < 1000; index++) answer(reads[index % reads.length]);
show("again");`,
  "a proxy behind another object": `
Object.setPrototypeOf(globalThis, Object.create(new Proxy(inner, { get: () => 7 })));
show("proxy");`,
  "traps that throw": `
const traps = { has: undefined as any, get: undefined as any };
Object.setPrototypeOf(globalThis, new Proxy(inner, traps));
traps.has = (target: any, key: any) => { if (key === "absent") throw new RangeError("has " + key); return key === "there" || Reflect.has(target, key); };
traps.get = (target: any, key: any) => { if (key === "there") throw new RangeError("get " + key); return Reflect.get(target, key); };
show("proxy");`,
  "a has trap that answers by turns": `
let turn = 0;
Object.setPrototypeOf(globalThis, new Proxy(inner, { has: (target, key) => (key === "there" || key === "absent" ? turn++ % 2 === 1 : Reflect.has(target, key)), get: (target, key, receiver) => (key === "there" ? "turn " + turn : Reflect.get(target, key, receiver)) }));
for (const read of [() => there, () => absent, () => typeof there, () => there === undefined]) {
  turn = 0;
  console.log(answer(read), turn);
}`,
  "globals of its own": `
globalThis.changed = 3;
Object.defineProperty(globalThis, "filed", { get: () => 4, configurable: true });
show("before");
Object.setPrototypeOf(globalThis, new Proxy(inner, { has: () => { throw new RangeError("has"); } }));
console.log(answer(() => changed), answer(() => filed), answer(() => typeof changed));
Object.setPrototypeOf(globalThis, inner);
delete (globalThis as any).changed;
delete (globalThis as any).filed;
Object.setPrototypeOf(globalThis, new Proxy(inner, {}));
show("proxy");`,
  "names of an object between": `
const between = Object.create(new Proxy(inner, {}), { there: { value: 5, configurable: true } });
Object.setPrototypeOf(globalThis, between);
show("between");
delete between.there;
show("deleted");`,
};

const sloppyPrograms: Record<string, string> = {
  "writes by a has trap that throws": `
const inner = Object.getPrototypeOf(globalThis);
let throws = false;
const answer = act => {
  throws = true;
  try {
    return String(act());
  } catch (error) {
    return String(error);
  } finally {
    throws = false;
  }
};
Object.setPrototypeOf(globalThis, new Proxy(inner, { has: (target, key) => { if (throws && typeof key === "string" && key.startsWith("absent")) throw new RangeError("has " + key); return Reflect.has(target, key); } }));
console.log(answer(() => { absentWritten = 3; return absentWritten; }), Object.hasOwn(globalThis, "absentWritten"));
console.log(answer(() => { [absentList] = [3]; return 1; }), Object.hasOwn(globalThis, "absentList"));
console.log(answer(() => { for (absentItem of [1, 2]); return 1; }), Object.hasOwn(globalThis, "absentItem"));
globalThis.absentWritten = 4;
console.log(answer(() => { absentWritten = 5; return absentWritten; }), answer(() => delete absentWritten), Object.hasOwn(globalThis, "absentWritten"));
Object.setPrototypeOf(globalThis, inner);
console.log(answer(() => { absentWritten = 6; return absentWritten; }), answer(() => delete absentWritten), answer(() => delete absentDeleted));`,
};

const files = [
  ...Object.entries(programs).map(([name, text]) => [name, "program.ts", `${common}${text}\n`]),
  ...Object.entries(sloppyPrograms).map(([name, text]) => [name, "program.cjs", `${text}\n`]),
];

test.concurrent.each(files)(
  "a global that is absent, with a Proxy in the global object's prototype chain: %s",
  async (_, file, text) => {
    using dir = tempDir("aot-absent-global-proxy", { [file]: text });
    const directory = String(dir);
    const env = { ...bunEnv, NO_COLOR: "1" };
    const built = await run([bunExe(), "build", "--compile", "--aot", file, "--outfile", "program"], directory, env);
    expect(built).toMatchObject({ exitCode: 0 });
    const [plain, compiled] = await Promise.all([
      run([bunExe(), file], directory, env),
      run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
    ]);
    expect(plain).toMatchObject({ exitCode: 0 });
    expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
  },
);
