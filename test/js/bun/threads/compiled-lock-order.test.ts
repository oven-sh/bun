import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const program = /* js */ `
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

// Only a build with assertions reports the order of locks. The others check the answers.
test("classes are defined and instances get prototypes in the order of the locks", async () => {
  using dir = tempDir("threads-compiled-lock-order", { "main.mjs": program });
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  async function run(cmd: string[], env = bunEnv) {
    await using proc = Bun.spawn({ cmd, cwd: String(dir), env, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  expect(await run([bunExe(), "compile", "main.mjs", "--outfile", executable])).toMatchObject({ exitCode: 0 });
  expect(await run([executable], { ...bunEnv, BUN_JSC_validateCellLocks: "1" })).toEqual({
    stdout: "111111\n223333\n",
    stderr: "",
    exitCode: 0,
  });
}, 120_000);
