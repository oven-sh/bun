// An object lists 4,095 fields, and a class with more private names than that was refused by the build. The names behind those lie beside the object's fields.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { join } from "node:path";
import { built, spawned } from "./harness/commands";
import { describe, test } from "./supported";

const names = 9_000;
const last = names - 1;
const each = (body: (index: number) => string) => Array.from({ length: names }, (_, index) => body(index)).join("\n");

const checks = `
const attempt = run => { try { return run(); } catch (error) { return error.constructor.name; } };
`;

const programs: Record<string, string> = {
  "fields.js": `${checks}
function make() {
  return class A {
${each(index => `#p${index} = ${index};`)}
    read() { return [this.#p0, this.#p4500, this.#p${last}]; }
    write(value) { this.#p${last} = value; return this; }
    add() { this.#p8999 += "!"; return () => this.#p8999; }
    static has(object) { return [#p0 in object, #p${last} in object]; }
    static peek(object) { return object.#p${last}; }
    evaluated() { return eval("this.#p8999 + '|' + (#p8999 in this)"); }
  };
}
const A = make(), B = make();
const a = new A(), b = new B();
console.log(a.read(), a.write("x").read(), b.read(), a.add()(), a.evaluated());
console.log(A.has(a), A.has(b), A.has({}), attempt(() => A.peek({})), attempt(() => A.peek(b)), attempt(() => A.peek(null)));
class Other { constructor(object) { return object; } }
class Stamp extends Other {
${each(index => `#q${index} = "q${index}";`)}
  static read(object) { return object.#q${last}; }
}
for (const object of [{}, [], a]) console.log(Stamp.read(new Stamp(object)), attempt(() => new Stamp(object)));
console.log(Object.keys(a), Reflect.ownKeys(a), JSON.stringify(a));
`,
  "accessors.js": `${checks}
class A {
${each(index => (index % 2 ? `accessor p${index} = ${index};` : `accessor #p${index} = ${index};`))}
  read() { return this.#p8998; }
  write(value) { this.#p8998 = value; }
}
const a = new A();
a.p8999 = "set";
a.write("written");
console.log(a.p1, a.p8997, a.p8999, a.read(), attempt(() => a.p8999.call), attempt(() => A.prototype.p8999), attempt(() => A.prototype.read.call({})));
`,
};

describe("compile/aot/a-class-has-any-number-of-private-names", () => {
  for (const [name, program] of Object.entries(programs)) {
    test.skipIf(isDebug || isASAN)(
      name,
      async () => {
        using dir = tempDir("aot-a-class-has-any-number-of-private-names", { [name]: program });
        const cwd = String(dir);
        built(
          await spawned([bunExe(), "build", "--compile", "--aot", name, "--outfile", join(cwd, "main")], cwd, bunEnv),
        );
        const [compiled, plain] = await Promise.all([
          spawned([join(cwd, "main")], cwd, bunEnv),
          spawned([bunExe(), name], cwd, bunEnv),
        ]);
        expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({
          stdout: plain.stdout,
          exitCode: plain.exitCode,
        });
        expect(plain.exitCode).toBe(0);
      },
      120_000,
    );
  }
});
