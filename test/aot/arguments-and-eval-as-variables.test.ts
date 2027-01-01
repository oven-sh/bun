// The variables of a body are not those of its parameters where these have expressions, and a call of the name `eval` is a tail call where it calls another function.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { built, spawned } from "./harness/commands";
import { describe, test } from "./supported";

const programs: Record<string, [program: string, stdout: string]> = {
  "arguments.cjs": [
    `
function stored(h = () => arguments) { var arguments = 0; return [typeof h(), arguments]; }
function unstored(h = () => arguments) { var arguments; return arguments === h() && arguments[0] === undefined; }
function storedLater(h = () => arguments) { var arguments; const same = arguments === h(); arguments = 1; return [same, arguments === h(), typeof h()]; }
function inClosure(h = () => arguments) { const read = () => arguments; var arguments; const first = read() === h(); arguments = "set"; return [first, read(), h().length]; }
function inBlock(h = () => arguments) { if (h) { var arguments = 2; } return [arguments, typeof h()]; }
function named(arguments, h = () => arguments) { var arguments = 3; return [arguments, h()]; }
function simple(a) { var arguments; return arguments.length; }
function rest(...a) { var arguments; return arguments.length; }
function declared(h = () => arguments) { function arguments() {} return [typeof arguments, typeof h()]; }
const answers = [stored(), unstored(), storedLater(), inClosure(undefined, 1), inBlock(), named(1), simple(1, 2), rest(1, 2, 3), declared()];
console.log(answers.map(answer => JSON.stringify(answer)).join(" "));
console.log({ method(h = () => arguments) { var arguments = 4; return [arguments, typeof h()]; } }.method());
for (const value of (function* (h = () => arguments) { var arguments = 5; yield arguments; yield typeof h(); })()) console.log(value);
`,
    `["object",0] true [true,false,"object"] [true,"set",2] [2,"object"] [3,1] 2 3 ["function","object"]
[ 4, "object" ]
5
object
`,
  ],
  "eval.cjs": [
    `
let calls = 0;
(function () {
  function f(n) { "use strict"; if (n === 0) { calls++; return "end"; } return eval(n - 1); }
  var eval = f;
  console.log(f(200000), calls);
})();
(function () {
  function f(n) { "use strict"; if (n === 0) { calls++; return "end"; } return n % 2 ? eval(n - 1) : (0, eval(n - 1)); }
  eval("var eval = f;");
  console.log(f(200000), calls);
})();
(function () {
  function f(n) { "use strict"; const own = n + 1; return eval("own"); }
  console.log(f(1));
})();
`,
    `end 1
end 2
2
`,
  ],
};

describe("compile/aot/arguments-and-eval-as-variables", () => {
  for (const [name, [program, stdout]] of Object.entries(programs)) {
    test(name, async () => {
      using dir = tempDir("aot-arguments-and-eval-as-variables", { [name]: program });
      const cwd = String(dir);
      built(
        await spawned([bunExe(), "build", "--compile", "--aot", name, "--outfile", join(cwd, "main")], cwd, bunEnv),
      );
      const compiled = await spawned([join(cwd, "main")], cwd, bunEnv);
      expect({ stdout: compiled.stdout, stderr: compiled.stderr, exitCode: compiled.exitCode }).toEqual({
        stdout,
        stderr: "",
        exitCode: 0,
      });
    });
  }
});
