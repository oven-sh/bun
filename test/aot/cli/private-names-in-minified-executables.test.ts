// `bun build --minify` renames the private names of classes. An executable built with --aot shows one in `name`, in a stack trace and in
// a message: with --minify or --obfuscate it shows a short one, and it does not hold what was written. A decorator is told the written
// name with --minify, as `bun build --minify` tells it, and a short one with --obfuscate. What a direct eval can ask for stays. The map
// that is written beside an obfuscated executable has the names as they are written.
import { expect } from "bun:test";
import { readFileSync, rmSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { built, spawned } from "../harness/commands";
import { afterAll } from "../harness/default-timeout";
import { bytesAndStoredStrings } from "../harness/executable-bytes";
import { buildFlags, compileCommand } from "../harness/flags";
import { withoutDebugInformation } from "../harness/without-debug-information";
import { beforeAll, describe, testOneByOne as test } from "../supported";

const sources = {
  "members.ts": `
export class Base {
  #fieldQ01 = 1;
  #unsetQ02?: string;
  #arrowQ03 = () => this.#fieldQ01 + 1;
  static #staticFieldQ04 = 4;
  static #staticArrowQ05 = () => Base.#staticFieldQ04 + 1;
  #methodQ06(by: number): number {
    return this.#fieldQ01 * by;
  }
  async #asyncMethodQ07(): Promise<number> {
    return this.#methodQ06(7);
  }
  *#generatorQ08(): Generator<number> {
    yield this.#fieldQ01;
    yield this.#methodQ06(8);
  }
  static #staticMethodQ09(of: Base): number {
    return of.#fieldQ01 + Base.#staticFieldQ04;
  }
  get #accessorQ10(): number {
    return this.#fieldQ01 * 10;
  }
  set #accessorQ10(value: number) {
    this.#fieldQ01 = value;
  }
  static get #staticAccessorQ11(): number {
    return Base.#staticFieldQ04 * 11;
  }
  accessor #autoAccessorQ12 = 12;
  static accessor #staticAutoAccessorQ13 = 13;
  #throwingMethodQ14(): void {
    throw new Error("thrown");
  }
  #throwingArrowQ15 = (): void => {
    throw new RangeError("thrown");
  };
  #listQ16: number[] = [];
  #notFunctionQ17: any = 5;
  static #neverSetQ18: any;

  static isInstance(value: object): string {
    return [#fieldQ01 in value, #methodQ06 in value, #accessorQ10 in value, #autoAccessorQ12 in value].join();
  }
  static isClass(value: object): string {
    return [#staticFieldQ04 in value, #staticMethodQ09 in value, #staticAutoAccessorQ13 in value].join();
  }
  static isIn(value: any): boolean {
    return #fieldQ01 in value;
  }
  static isInClass(value: any): boolean {
    return #staticFieldQ04 in value;
  }
  static read(value: any): unknown {
    return value.#fieldQ01;
  }
  static write(value: any): unknown {
    return (value.#fieldQ01 = 2);
  }
  static call(value: any): unknown {
    return value.#methodQ06(1);
  }
  static readStatic(value: any): unknown {
    return value.#staticFieldQ04;
  }
  static writeStatic(value: any): unknown {
    return (value.#staticFieldQ04 = 2);
  }
  static readInside(): unknown {
    return Base.#neverSetQ18.inside;
  }
  lengthOfUnset(): number {
    return this.#unsetQ02!.length;
  }
  callNoFunction(): unknown {
    return this.#notFunctionQ17.inside();
  }
  callField(): unknown {
    return this.#notFunctionQ17();
  }
  throwing(which: string): void {
    if (which === "method") this.#throwingMethodQ14();
    this.#throwingArrowQ15();
  }
  async values(): Promise<string> {
    this.#accessorQ10 = 3;
    this.#fieldQ01 += 1;
    this.#fieldQ01++;
    this.#unsetQ02 ??= "set";
    this.#listQ16.push(1, 2);
    const { length } = this.#listQ16;
    [this.#autoAccessorQ12] = [this.#autoAccessorQ12 + 1];
    return [
      this.#fieldQ01,
      this.#unsetQ02,
      this.#arrowQ03(),
      Base.#staticArrowQ05(),
      this.#methodQ06(6),
      await this.#asyncMethodQ07(),
      ...this.#generatorQ08(),
      Base.#staticMethodQ09(this),
      this.#accessorQ10,
      Base.#staticAccessorQ11,
      this.#autoAccessorQ12,
      Base.#staticAutoAccessorQ13++,
      length,
    ].join();
  }
  names(): string {
    const functions = [
      this.#methodQ06,
      this.#asyncMethodQ07,
      this.#generatorQ08,
      Base.#staticMethodQ09,
      this.#arrowQ03,
      Base.#staticArrowQ05,
    ];
    return functions.map(it => it.name).join();
  }
}
export class Derived extends Base {
  #fieldQ01 = "own";
  #onlyInDerivedQ19 = new Map([["key", "value"]]);
  own(): string {
    return this.#fieldQ01 + this.#onlyInDerivedQ19.get("key");
  }
}
`,
  "nested.ts": `
export class Outer {
  #outerQ20 = "outer";
  #shadowedQ21 = "shadowed outside";
  static Inner = class<T> {
    #innerQ22: T;
    #shadowedQ21 = "shadowed inside";
    constructor(value: T) {
      this.#innerQ22 = value;
    }
    read(outer: Outer): string {
      return [outer.#outerQ20, this.#shadowedQ21, this.#innerQ22].join();
    }
    isOuter(value: object): boolean {
      return #outerQ20 in value;
    }
  };
  shadowed(): string {
    const reads = () => this.#shadowedQ21;
    return reads();
  }
}
export const make = (start: number) => {
  class Local {
    #localQ23 = start;
    next(): number {
      return ++this.#localQ23;
    }
  }
  return new Local();
};
`,
  "decorated.ts": `
export const contexts: string[] = [];
const named: string[] = [];
export const namesOfContexts = () => named.join();
function field(_: unknown, context: ClassFieldDecoratorContext) {
  contexts.push([context.kind, context.static, context.private].join());
  named.push(String(context.name));
  return (value: number) => value + 1;
}
function method(wrapped: any, context: ClassMethodDecoratorContext): any {
  contexts.push([context.kind, context.static, context.private].join());
  named.push(String(context.name));
  return function (this: unknown, ...values: unknown[]) {
    return "wrapped " + wrapped.apply(this, values);
  };
}
function getter(wrapped: any, context: ClassGetterDecoratorContext): any {
  contexts.push([context.kind, context.static, context.private].join());
  named.push(String(context.name));
  return function (this: unknown) {
    return "got " + wrapped.call(this);
  };
}
function both(pair: any, context: ClassAccessorDecoratorContext): any {
  contexts.push([context.kind, context.static, context.private].join());
  named.push(String(context.name));
  return {
    get(this: unknown) {
      return pair.get.call(this) * 2;
    },
  };
}
export class Decorated {
  @field #decoratedFieldQ24 = 24;
  @field static #decoratedStaticFieldQ25 = 25;
  @method #decoratedMethodQ26(value: number): unknown {
    return value;
  }
  @getter get #decoratedGetterQ27(): number {
    return 27;
  }
  @both accessor #decoratedAccessorQ28 = 28;
  #besideDecoratorsQ29 = 29;
  values(): string {
    return [
      this.#decoratedFieldQ24,
      Decorated.#decoratedStaticFieldQ25,
      this.#decoratedMethodQ26(26),
      this.#decoratedGetterQ27,
      this.#decoratedAccessorQ28,
      this.#besideDecoratorsQ29,
    ].join();
  }
}
`,
  "compiled.js": `
var __classPrivateFieldSet = function (receiver, state, value, kind, f) {
    if (kind === "m") throw new TypeError("Private method is not writable");
    if (kind === "a" && !f) throw new TypeError("Private accessor was defined without a setter");
    if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot write private member to an object whose class did not declare it");
    return (kind === "a" ? f.call(receiver, value) : f ? f.value = value : state.set(receiver, value)), value;
};
var __classPrivateFieldGet = function (receiver, state, kind, f) {
    if (kind === "a" && !f) throw new TypeError("Private accessor was defined without a getter");
    if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot read private member from an object whose class did not declare it");
    return kind === "m" ? f : kind === "a" ? f.call(receiver) : f ? f.value : state.get(receiver);
};
var _Counter_instances, _Counter_countV30, _Counter_stepV31, _Counter_addV32;
export class Counter {
    constructor() {
        _Counter_instances.add(this);
        _Counter_countV30.set(this, 0);
        _Counter_stepV31.set(this, 2);
    }
    next() {
        __classPrivateFieldGet(this, _Counter_instances, "m", _Counter_addV32).call(this);
        return __classPrivateFieldGet(this, _Counter_countV30, "f");
    }
}
_Counter_countV30 = new WeakMap(), _Counter_stepV31 = new WeakMap(), _Counter_instances = new WeakSet(), _Counter_addV32 = function _Counter_addV32() {
    __classPrivateFieldSet(this, _Counter_countV30, __classPrivateFieldGet(this, _Counter_countV30, "f") + __classPrivateFieldGet(this, _Counter_stepV31, "f"), "f");
};
`,
  "untyped.js": `
export class Untyped {
  #fieldQ34 = 34;
  #methodQ35() {}
  get #accessorQ36() {
    return 36;
  }
  static readMaybe(value) {
    return value?.#fieldQ34;
  }
  static writeMethod(value) {
    return (value.#methodQ35 = 2);
  }
  static writeAccessor(value) {
    return (value.#accessorQ36 = 2);
  }
}
export class Copied {
  #copiedFieldQ37 = 37;
  static  async  #copiedMethodQ38 ( value ) { return #copiedFieldQ37 in value && value.#copiedFieldQ37; }
  #copiedArrowQ39 = value => value.#copiedFieldQ37 + 1;
  #copied\\u0045scapeQ42 = 42;
  get #copiedAccessorQ40() {
    return class { #copiedInnerQ41 = 41; static read(of) { return new this().#copiedInnerQ41 + of.#copiedFieldQ37; } }.read(this);
  }
  read() {
    return [this.#copiedEscapeQ42, this.#copied\\u{45}scapeQ42, this.#copiedArrowQ39(this), this.#copiedAccessorQ40, typeof Copied.#copiedMethodQ38].join();
  }
}
`,
  "evaluates.ts": `
export class Evaluates {
  #seenByEvalK01 = 1;
  static #seenByEvalK02 = 2;
  #seenByEvalK03(): number {
    return 3;
  }
  inside() {
    return class {
      #besideEvalK04 = 4;
      read(of: Evaluates): number {
        return of.#seenByEvalK01 + this.#besideEvalK04;
      }
    };
  }
  read(number: number): unknown {
    return eval((number === 2 ? "Evaluates" : "this") + ".#seenBy" + "EvalK0" + number + (number === 3 ? "()" : ""));
  }
}
`,
  "only-a-type.ts": `
export class OnlyAType {
  #ofOnlyATypeQ33 = 33;
  shown = 1;
  isOne(value: object): boolean {
    return #ofOnlyATypeQ33 in value;
  }
}
`,
  "main.ts": `
import { Base, Derived } from "./members";
import { Outer, make } from "./nested";
import { contexts, Decorated, namesOfContexts } from "./decorated";
import { Counter } from "./compiled.js";
import { Copied, Untyped } from "./untyped.js";
import { Evaluates } from "./evaluates";
import type { OnlyAType } from "./only-a-type";

function show(label: string, run: () => unknown): void {
  try {
    console.log(label, run());
  } catch (error) {
    console.log(label, (error as Error).name + ": " + (error as Error).message);
  }
}
const frame = (error: unknown) => String((error as Error).stack).split("\\n")[1]!.trim().split(" ")[1];
const base = new Base();
console.log("values", await base.values());
console.log("values", await new Derived().values(), new Derived().own());
for (const value of [base, new Derived(), Base, {}]) console.log("in", Base.isInstance(value), Base.isClass(value), Base.isIn(value));
for (const value of [{}, 5, undefined, null] as any[]) {
  show("in", () => Base.isIn(value));
  show("in the class", () => Base.isInClass(value));
  show("read", () => Base.read(value));
  show("read of a chain", () => Untyped.readMaybe(value));
  show("write", () => Base.write(value));
  show("call", () => Base.call(value));
  show("static read", () => Base.readStatic(value));
  show("static write", () => Base.writeStatic(value));
}
show("method", () => Untyped.writeMethod(new Untyped()));
show("setter", () => Untyped.writeAccessor(new Untyped()));
show("inside", () => Base.readInside());
show("unset", () => new Base().lengthOfUnset());
show("not a function", () => base.callNoFunction());
show("not a function", () => base.callField());
const inner = new Outer.Inner([1, 2]);
console.log("nested", inner.read(new Outer()), new Outer().shadowed(), inner.isOuter(new Outer()), inner.isOuter({}));
const local = make(1);
console.log("local", local.next(), local.next(), make(5).next());
console.log("decorated", new Decorated().values(), contexts.join(" "));
const counter = new Counter();
console.log("compiled", counter.next(), counter.next());
const evaluates = new Evaluates();
console.log("eval", evaluates.read(1), evaluates.read(2), evaluates.read(3), new (evaluates.inside())().read(evaluates));
const typed: OnlyAType | undefined = JSON.parse("null") ?? undefined;
console.log("type", typed?.shown);
console.log("own keys", Reflect.ownKeys(base).length, JSON.stringify(base));
const text = String(Copied);
if (!text.includes("[native code]")) console.log("text", new (new Function("return " + text)())().read());
console.log("names", base.names());
console.log("names of contexts", namesOfContexts());
for (const which of ["method", "arrow"]) {
  try {
    base.throwing(which);
  } catch (error) {
    console.log("frame", frame(error));
  }
}
`,
};

const written = [
  ...new Set(
    Object.values(sources)
      .join("\n")
      .match(/[A-Za-z]+Q\d\d\b/g),
  ),
];
// The text of a function has the names of its variables.
const variables = ["_Counter_countV30", "_Counter_stepV31"];
const toldToDecorators = [
  "decoratedFieldQ24",
  "decoratedStaticFieldQ25",
  "decoratedMethodQ26",
  "decoratedGetterQ27",
  "decoratedAccessorQ28",
];
const seenByEval = ["seenByEvalK01", "seenByEvalK02", "seenByEvalK03", "besideEvalK04"];

const folder = String(tempDir("aot-private-names", sources));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const showsNames = (line: string) => /^(names|frame) /.test(line);

async function build(name: string, flags: string[]) {
  const executable = join(folder, isWindows ? name + ".exe" : name);
  const command = [bunExe(), ...compileCommand, ...withoutDebugInformation, ...flags];
  built(await spawned([...command, "./main.ts", "--outfile", executable], folder, bunEnv));
  const bytes = bytesAndStoredStrings(executable);
  const run = await spawned([executable], folder, bunEnv);
  expect({ stderr: run.stderr, exitCode: run.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const lines = run.stdout.trimEnd().split("\n");
  // A message quotes short names of variables too.
  const quoted = lines.filter(line => !showsNames(line)).map(line => line.replace(/'[^']*#[^']*'|\S*#\S*/g, "#"));
  // Where the message of a private `in` test quotes the test, it names the operand as the build wrote it.
  const namesOperand = /\S+(?= is not an Object\. \(evaluating #\)$)/;
  return {
    executable,
    names: lines.filter(showsNames),
    printed: quoted.map(line => line.replace(namesOperand, "<operand>")),
    operands: quoted.flatMap(line => namesOperand.exec(line) ?? []),
    held: (names: string[]) =>
      names.filter(name => bytes.includes(name, 0, "latin1") || bytes.includes(name, 0, "utf16le")),
  };
}

const withoutText = [buildFlags.withoutFunctionSource];

describe("compile/aot/private names", () => {
  let plain: Awaited<ReturnType<typeof build>>;
  let plainWithText: Awaited<ReturnType<typeof build>>;
  beforeAll(async () => {
    plain = await build("plain", withoutText);
    plainWithText = await build("plain-with-text", []);
  }, 300_000);

  test("a build without the flags shows and holds them", async () => {
    const run = await spawned([bunExe(), "main.ts"], folder, bunEnv);
    const names = run.stdout.split("\n").filter(showsNames);
    expect(names).toContain("frame #throwingMethodQ14");
    for (const build of [plain, plainWithText]) {
      expect(build.names).toEqual(names);
      expect(build.held(seenByEval)).toEqual(seenByEval);
    }
    expect(plain.held(written)).toEqual(expect.arrayContaining(["fieldQ01", "staticArrowQ05", "methodQ06"]));
    expect(plain.held(variables)).toEqual(variables);
    expect(plainWithText.held(written)).toEqual(expect.arrayContaining(["neverSetQ18", "copiedInnerQ41"]));
  });

  describe.each([
    ["--minify-identifiers", [...withoutText, "--minify-identifiers"], "short"],
    ["--minify", ["--minify"], "short"],
    ["--minify --sourcemap=external", ["--minify", "--sourcemap=external"], "short"],
    ["--obfuscate", [buildFlags.obfuscate], "none"],
    ["--minify --obfuscate", ["--minify", buildFlags.obfuscate], "none"],
  ])("with %s", (flags, flagsOfBuild, shown) => {
    let short: Awaited<ReturnType<typeof build>>;
    beforeAll(async () => {
      short = await build("with" + flags.replaceAll(/\W+/g, "-"), flagsOfBuild);
    }, 300_000);

    test("the program prints what it prints without the flags", () => {
      expect(short.printed).toEqual((flags === "--minify" ? plainWithText : plain).printed);
    });

    test("the message of a private `in` test names a short operand where it quotes the test", () => {
      const withoutFlags = (flags === "--minify" ? plainWithText : plain).operands;
      expect(withoutFlags.length > 0).toBe(flags === "--minify");
      expect(short.operands).toHaveLength(withoutFlags.length);
      for (const operand of short.operands) expect(operand).toMatch(/^[A-Za-z_$][\w$]*$/);
      expect(short.operands.filter((operand, index) => operand.length >= withoutFlags[index].length)).toEqual([]);
    });

    test("the executable holds none of them but what a direct eval can see and a decorator is told", () => {
      expect(short.held(written)).toEqual(shown === "short" ? toldToDecorators : []);
      expect(short.held(variables)).toEqual(flags === "--minify" ? variables : []);
      expect(short.held(seenByEval)).toEqual(seenByEval);
    });

    test("the names that it prints are short or empty", () => {
      const ofFunctions = /^names (.*)$/
        .exec(short.names.find(line => line.startsWith("names ")) ?? "")![1]!
        .split(",");
      expect(ofFunctions).toHaveLength(6);
      for (const name of ofFunctions) expect(name).toMatch(shown === "short" ? /^#[A-Za-z_$][\w$]{0,4}$/ : /^$/);
      expect(new Set(ofFunctions).size).toBe(shown === "short" ? 6 : 1);
    });

    test("a decorator is told the written name unless the build is obfuscated", () => {
      const told = (names: string[]) =>
        names
          .find(line => line.startsWith("names of contexts "))!
          .split(" ")[3]!
          .split(",");
      if (shown === "short") {
        expect(told(short.names)).toEqual(told(plain.names));
      } else {
        const names = told(short.names);
        expect(new Set(names).size).toBe(toldToDecorators.length);
        for (const name of names) expect(name).toMatch(/^#[A-Za-z_$][\w$]{0,4}$/);
      }
    });

    if (flags === "--minify" || flags === "--minify-identifiers") return;
    test("the map has them as they are written", () => {
      const map: { names: string[] } = JSON.parse(readFileSync(short.executable + ".map", "utf8"));
      const shownOfMethods = map.names.filter(name => name.startsWith("#"));
      expect(shownOfMethods).toEqual(expect.arrayContaining(["#throwingMethodQ14", "#throwingArrowQ15", "#methodQ06"]));
      expect(
        shownOfMethods.filter(name => !written.includes(name.slice(1)) && !seenByEval.includes(name.slice(1))),
      ).toEqual([]);
    });
  });

  // There is no field that the decorator could be given. The build panicked.
  test.each(["declare", "abstract"])("a decorator of a name behind `%s` is an error", async modifier => {
    using dir = tempDir("aot-declared-private-name", {
      "main.ts": `
function decorator(..._: unknown[]): any {}
abstract class Declares {
  // @ts-ignore
  @decorator ${modifier} #name: number;
}
console.log(Declares.name);
`,
    });
    const run = await spawned([bunExe(), ...compileCommand, "./main.ts", "--outfile", "program"], String(dir), bunEnv);
    expect(run.stderr).toContain(`TS18019: '${modifier}' modifier cannot be used with a private identifier.`);
    expect(run.exitCode).toBe(1);
  });
});
