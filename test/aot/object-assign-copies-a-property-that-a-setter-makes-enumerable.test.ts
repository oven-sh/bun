import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const common = `
const symbol = Symbol("symbol");
const shown = (object: any) =>
  Reflect.ownKeys(object).map(key => [String(key), Object.getOwnPropertyDescriptor(object, key)!.enumerable, "value" in Object.getOwnPropertyDescriptor(object, key)! ? object[key] : "accessor"]);
const hide = (object: any, key: PropertyKey) => Object.defineProperty(object, key, { enumerable: false });
const reveal = (object: any, key: PropertyKey) => Object.defineProperty(object, key, { enumerable: true });
function targetWithSetter(onSet: () => void, makes: () => any = () => JSON.parse("{}")) {
  return Object.defineProperty(makes(), "first", { get: () => "read", set: onSet, enumerable: true, configurable: true });
}
`;

const programs: Record<string, string> = {
  "a property of a record": `
const source = { first: 1, second: 2, third: 3 };
hide(source, "second");
console.log(JSON.stringify(shown(Object.assign(targetWithSetter(() => reveal(source, "second")), source))));`,
  "the last property of a record": `
const source = { first: 1, second: 2, third: 3 };
hide(source, "third");
console.log(JSON.stringify(shown(Object.assign(targetWithSetter(() => reveal(source, "third")), source))));`,
  "a property of a record that is added behind its fields": `
const source: any = { first: 1, second: 2 };
Object.defineProperty(source, "added", { value: 3, enumerable: false, configurable: true, writable: true });
console.log(JSON.stringify(shown(Object.assign(targetWithSetter(() => reveal(source, "added")), source))));`,
  "a property of an object of JSON.parse": `
const source = JSON.parse('{"first":1,"second":2,"third":3}');
hide(source, "second");
console.log(JSON.stringify(shown(Object.assign(targetWithSetter(() => reveal(source, "second")), source))));`,
  "a property under a symbol": `
const source: any = { first: 1, [symbol]: 2 };
hide(source, symbol);
console.log(shown(Object.assign(targetWithSetter(() => reveal(source, symbol)), source)).map(String).join(" "));`,
  "a property of an instance": `
class Instance { first = 1; second = 2; #third = 3; third() { return this.#third; } }
const source = new Instance();
hide(source, "second");
console.log(JSON.stringify(shown(Object.assign(targetWithSetter(() => reveal(source, "second")), source))), source.third());`,
  "a property behind a hundred others": `
const source: any = { first: 1 };
for (let index = 0; index < 100; index++) source["name" + index] = index;
hide(source, "name80");
const target = Object.assign(targetWithSetter(() => reveal(source, "name80")), source);
console.log(Reflect.ownKeys(target).length, target.name80);`,
  "a property that stays hidden": `
const source = { first: 1, second: 2, third: 3 };
hide(source, "second");
console.log(JSON.stringify(shown(Object.assign(targetWithSetter(() => {}), source))));`,
  "a property that no setter may make enumerable": `
const source = { first: 1, second: 2, third: 3 };
Object.defineProperty(source, "second", { enumerable: false, configurable: false });
console.log(JSON.stringify(shown(Object.assign(targetWithSetter(() => { try { reveal(source, "second"); } catch {} }), source))));`,
  "a property that is taken away and laid again": `
const source: any = { first: 1, second: 2, third: 3 };
hide(source, "second");
console.log(JSON.stringify(shown(Object.assign(targetWithSetter(() => { delete source.second; source.second = 8; }), source))));`,
  "a target that has no prototype, a function and a list": `
const makers = [() => Object.create(null), () => () => {}, () => []];
for (const makes of makers) {
  const source: any = { first: 1, second: 2, [symbol]: 3 };
  hide(source, "second");
  hide(source, symbol);
  const target = Object.assign(targetWithSetter(() => { reveal(source, "second"); reveal(source, symbol); }, makes), source);
  console.log(target.second, target[symbol]);
}`,
};

test.concurrent.each(Object.entries(programs))("Object.assign onto a target with a setter: %s", async (_, text) => {
  using dir = tempDir("aot-object-assign-enumerable", { "program.ts": `${common}${text}\n` });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "program.ts", "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "program.ts"], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
