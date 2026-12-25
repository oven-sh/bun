// Random control flow around closures, literals and assignments, for src/parts/delay.ts and settled.ts. SEEDS="2 3" runs others.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

function programOf(seed: number, count: number) {
  const below = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 10) % n;
  const pick = <T>(all: T[]) => all[below(all.length)];
  let [ids, suspension] = [0, ""];
  // In a form, V is a variable, O a constant, N and K are new ones, M makes an object, and B and L are blocks. That of L is in a loop.
  const MAKERS = `() => V # () => [V, V] # () => O # () => () => V # [] # [V] # [O] # ({}) # ({ a: V, b: O }) # ({ f: () => V }) # new Set
    # new Map() # ({ get a() { return V } }) # function () { return V } # () => V # () => V # () => V++ # [tick(), V]`;
  const SIMPLE = `const K = M; # const K = M; # const K = M; # const K = O; # let N = tick(); # let N = tick(); N = tick(); # let N; if (flip()) N = tick();
    # V = tick(); # V++; # see(O); # see(O); # see(M); # see(V); # flip() && see(O); # risk(); # if (flip()) return O; # see(O, risk());
    # function K() { return V } # flip() && see(K); V++; function K() { return V } # let N = 0; N = see(() => N); # let N = 0; N++, see(() => N);
    # let N = 0; [N = tick()] = [void see(() => N)]; # let N = 0; const { K = N++ } = [see(() => N)]; # const K = M; V++; flip() && see(K);
    # see(new (class { a = () => V })); # let N = 0; see(class { static a = () => N; [N++]() {} }.a); # S # S # J # J
    # let N = M; const K = N; N = tick(); flip() && see(K);`;
  const NESTED = `if (flip()) B # if (flip()) B # if (flip()) B else B # if (V++ & 1) B # while (flip()) L # do L while (flip());
    # for (let N = 0; N < 3 && flip(); N++) L # for (let N of [1, 2]) L # for (V of [tick(), tick()]) L # for (let N = 0; N++ < 2; see(() => N)) B
    # for (let N = 0, K = () => N; N < 2 && flip(); N++) { see(K); L } # for (; flip(); V++) L # for (; flip(); see(O)) L # try B catch (N) B # try B finally B
    # try { B risk(); B } catch { see(O); } finally B # switch (tick() % 3) { case 0: B case 1: B break; default: B }
    # let N = 0; switch (-1) { default: N++; case see(() => N): B } # const K = M; try { risk(); see(K); } catch { see(K); }`;
  const formOf = (forms: string) => pick(forms.split("#")).trim();
  function fill(form: string, variables: string[], constants: string[], depth: number, inLoop: boolean): string {
    const [N, K] = ["v" + ids, "k" + ids++];
    const inner = form.startsWith("for (let N") ? [...variables, N] : variables;
    const text = form.replace(/\b[VONKMBLSJ]\b/g, letter => {
      if (letter === "V" || letter === "O") return pick((letter === "V" ? variables : constants).slice(-3));
      if (letter === "M") return fill(formOf(MAKERS), variables, constants, depth, inLoop);
      if (letter === "B" || letter === "L")
        return block([...inner], [...constants], depth + 1, inLoop || letter === "L");
      if (letter === "J") return inLoop ? `if (flip()) ${pick(["break", "continue"])};` : "";
      return letter === "S" ? suspension : letter === "N" ? N : K;
    });
    if (form.startsWith("let N")) variables.push(N);
    if (/^(const|function) K/.test(form)) constants.push(K);
    return text;
  }
  function block(variables: string[], constants: string[], depth: number, inLoop: boolean) {
    const next = () => fill(formOf(depth < 3 && !below(3) ? NESTED : SIMPLE), variables, constants, depth, inLoop);
    return `{ ${Array.from({ length: 1 + below(depth ? 4 : 8) }, next).join(" ")} }`;
  }
  const cases = Array.from({ length: count }, () => {
    const head = pick(["function", "function", "function*", "async function"]);
    suspension = head === "function" ? "" : head === "function*" ? "yield tick();" : "await 0;";
    return `${head} (p, q${below(6) ? "" : " = () => p"}) ${block(["p"], ["q"], 0, false)},`;
  });
  return `
let state, ticks, seen, log;
const flip = () => (state = Math.imul(state, 1103515245) + 12345 | 0) >>> 29 < 5 && ticks++ < 200, tick = () => ++ticks;
function risk() { if (!flip()) throw tick(); }
function see(x) { return seen.includes(x) || seen.push(x), log += seen.indexOf(x) + " ", tick(); }
const show = (x, depth) => depth > 3 || Object(x) !== x ? typeof x === "number" ? x : typeof x :
  seen.indexOf(x) + "(" + (typeof x === "function" ? [x()] : Object.values(x)).map(y => show(y, depth + 1)) + ")";
const cases = [${cases.join("\n")}];
for (const [n, f] of cases.entries()) {
  log = "";
  for (let round = 0; round < +process.argv[2]; round++) {
    [state, ticks, seen] = [round * 7654321, 0, []];
    try {
      const result = await f(round);
      see(result?.next ? [...result] : result);
    } catch (error) { see(typeof error); }
    log += seen.map(x => show(x, 0));
  }
  console.log(n, [...log].reduce((sum, c) => Math.imul(sum, 31) + c.charCodeAt(0) | 0, 0));
}`;
}

async function compare(name: string, text: string | Blob) {
  using directory = scratch();
  const [source, exe, profile] = [name, "exe", "profile"].map(directory.file);
  await Bun.write(source, text);
  const expected = await run([process.execPath, source, "60"]);
  for (const flags of [[], ["--record", profile], ["--profile", profile, "--check"]]) {
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe];
    expect(await run([...cli, "--sealed", ...flags], {}, 600)).toMatchObject({ code: 0 });
    if (flags[0] === "--record") expect(await run([exe, "40"])).toMatchObject({ code: 0 });
    else expect(await run([exe, "60"])).toEqual({ ...expected, code: 0 });
  }
}

test.concurrent.skipIf(!hasTier).each((process.env.SEEDS ?? "1").split(" "))(
  "late objects and copied variables change nothing, seed %s",
  seed => compare("source.mjs", programOf(+seed, 600)),
  900_000,
);
test.concurrent.skipIf(!hasTier)(
  "rare forms",
  () => compare("source.cjs", Bun.file(join(import.meta.dir, "parts/settled.cjs"))),
  900_000,
);
test.concurrent.skipIf(!hasTier)(
  "the parts of a nested literal are not saved at a suspension",
  () => {
    const rows = `[${Array(260).fill("{ a: x.a, b: x.b, c: x.c, d: x.d }")}`;
    const tree = (depth: number): string => (depth ? `[${Array(6).fill(tree(depth - 1))}]` : "x.a");
    const bodies = [
      `for (x of [x, x]) log(${rows}, await x]);`,
      `const all = ${tree(4)}; if (x.a) await 0; log(all);`,
      `const all = ${tree(4)}; while (x.b--) await 0; log(all);`,
    ];
    const calls = bodies.map(body => `await (async x => { ${body} })({ a: process.argv[2], b: 2 });`);
    return compare("source.mjs", "const log = x => console.log(JSON.stringify(x).length);" + calls.join(""));
  },
  900_000,
);
