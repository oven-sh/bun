// Two captured variables hold the same value when a callback's loop is copied in, and the loop around it carries one of them.
// A test inside the copied loop gives that value a narrower name. The variable that the loop does not touch is not changed by its turns,
// so there is nothing to learn from it: the walk of the loop ends, where it once went round for ever and took 80 MB more each second.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./supported";

const loop = (turn: string) => `function go(a: number[], b: number): number {
  let i = 3;
  let n = 0;
  while (i > 0) {
    i--;
    a.some((x) => x > i);
    let p = i;
    ${turn}
    n += p;
  }
  return n;
}
console.log(go([10], 2), go([1, 2.5], 0.5), go([0, 3, 1, 2], 1), go([], 3));
`;

const programs: Record<string, string> = {
  "some": loop("a.some((x) => x > p); p *= b;"),
  "some, and the variable is a fraction": loop("a.some((x) => x > p); p = p * 0.5;"),
  "every": loop("a.every((x) => x > p && x < 100); p *= b;"),
  "filter": loop("n += a.filter((x) => x > p).length; p *= b;"),
  "reduce": loop("n += a.reduce((s, x) => (x > p ? s + 1 : s), 0); p *= b;"),
  "three variables": loop("let q = i; a.some((x) => x > p || x > q); p *= b; q *= b; n += q;"),
  // Here the turns do store what the loop around them carries.
  "the callback stores the variable": loop("a.some((x) => { if (x > p) p = x; return x > p; }); p *= b;"),
  "the callback stores the variable of the loop around it": loop(
    "a.forEach((x) => { if (x > p) i = x < 3 ? i : 0; }); p *= b;",
  ),
  // The shape that a drawn program had, as it was reduced: cases that fall through.
  "cases that fall through": `const out: string[] = [];
const tail: number[] = [1, 2.5, 3];
function help1(a0: number, a1: number | undefined): number | undefined {
  let acc = 0;
  {
    let i1 = 0;
    do {
      i1++;
      switch (acc & 3) {
        case 1: {
          a1 = tail.find((x) => x > acc);
        }
        case 0: {
          for (let i3 = 0, ei3 = acc; i3 < ei3; i3 += 2) {
            acc = tail.indexOf(i1);
          }
        }
        {
          switch (true) {
            case acc > 1: {
              for (let i5 = 0, ei5 = i1; i5 < ei5; i5 += 1) {
                acc++;
              }
            }
            case tail.some((x) => x > i1): {
            }
          }
        }
      }
    } while (i1 < 9);
  }
  return a1;
}
function go(a0: number): void {
  out.push(String(help1(1, 2)));
}
try {
  go(1e21);
} catch (e: any) {}
console.log(out.join());
`,
};

async function ended(cmd: string[], cwd: string) {
  await using child = Bun.spawn({ cmd, cwd, env: bunEnv, stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 });
  const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  return { stdout, stderr, exitCode, signal: child.signalCode };
}

test.concurrent.each(Object.entries(programs))(
  "%s",
  async (_, program) => {
    using dir = tempDir("aot-loops-that-end", { "package.json": `{ "name": "p" }`, "main.ts": program });
    const cwd = String(dir);
    const plain = await ended([bunExe(), "./main.ts"], cwd);
    expect(plain).toEqual({ stdout: expect.any(String), stderr: expect.any(String), exitCode: 0, signal: null });
    const built = await ended([bunExe(), "build", "--compile", "--aot", "./main.ts", "--outfile", "./main"], cwd);
    expect({ stderr: built.stderr, exitCode: built.exitCode, signal: built.signal }).toEqual({
      stderr: expect.not.stringMatching(/^error\b/m),
      exitCode: 0,
      signal: null,
    });
    const ran = await ended([join(cwd, "main")], cwd);
    expect({ stdout: ran.stdout, exitCode: ran.exitCode, signal: ran.signal }).toEqual({
      stdout: plain.stdout,
      exitCode: 0,
      signal: null,
    });
  },
  120_000,
);
