// Functions that make one constructor inherit from another and let the parent or its prototype out besides: handed back by an inner function, stored on a third
// function, or passed on behind a test that it is no function. A method stored on the prototype later is found.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const modules = {
  "handed-back-by-an-inner-function.mjs": `
let kept; function mark(a, b) { a.i = 1; return b; }
function inherit(c, p) { c.prototype = Object.create(p.prototype); kept = mark(c, p); }
function P() {} P.prototype.m = () => 1;
function C() {}
inherit(C, P);
kept.prototype.m = () => "s";
console.log(new C().m());
`,
  "stored-on-a-third-function.mjs": `
function G() {}
function inherit(c, p) { c.prototype = Object.create(p.prototype); G.prototype = p.prototype; }
function P() {} P.prototype.m = () => 1;
function C() {}
inherit(C, P);
G.prototype.m = () => "s";
console.log(new C().m());
`,
  "passed-on-behind-a-test.mjs": `
let kept; function keep(x) { kept = x; }
function inherit(c, p) { c.prototype = Object.create(p.prototype); const q = p.prototype; if (typeof q !== "function") keep(q); }
function P() {} P.prototype.m = () => 1;
function C() {}
inherit(C, P);
kept.m = () => "s";
console.log(new C().m());
`,
};

for (const [name, text] of Object.entries(modules))
  test(`a prototype that a helper lets out is changed as in plain Bun: ${name}`, async () => {
    using folder = tempDir("a-prototype-that-a-helper-lets-out-is-changed-as-in-plain-bun-", { [name]: text });
    const cwd = String(folder);
    const executable = join(cwd, isWindows ? "app.exe" : "app");
    const built = await run([bunExe(), "build", "--compile", "--aot", name, "--outfile", executable], cwd, bunEnv);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
    const [plain, compiled] = await Promise.all([run([bunExe(), name], cwd), run([executable], cwd)]);
    expect(plain.exitCode).toBe(0);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  });
