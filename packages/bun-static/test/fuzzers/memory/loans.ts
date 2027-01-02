// Small cases, each with classes of its own, in which one thing ends a loan, lets a value escape or closes a cycle.
// In lifetimes.ts, so much may change that the compiler borrows little.

import { join } from "node:path";
import { build, count, crashOf, directory, kindOf, modes, randomOf, run, sectionsOf } from "./harness";

const DECLARATIONS = {
  Pair: "class Pair@ { constructor(a, b) { this.a = a; this.b = b; } }",
  Old: "function Old@(p) { this.p@ = p; } Old@.prototype.get = function () { return this.p@; };",
  Other: "function Other@(h, p) { Old@.call(h, p); Old@.call(this, p); }",
  Stamp:
    "let given@; class Base@ { constructor(h, p) { given@ = p; return h; } } class Stamp@ extends Base@ { p@ = given@; }",
  Secret:
    "class Secret@ { #p; constructor(p, h) { this.#p = p; if (h) h.#p = p; } get p() { return this.#p; } set p(p) { this.#p = p; } get() { return this.#p; } swap(p) { [this.#p, p] = [p, this.#p]; return p; } static of(h) { return h.#p; } }",
  Runs: "class Runs@ { constructor(f) { this.n = 1; f(); } }",
  Twice:
    "class Once@ { constructor(v) { this.v = v; } } class Twice@ extends Once@ { constructor(v, f, g) { super(v); const was = this.v; this.v = f(); g(was); g(this.v); } }",
  top: "let top@;",
};
const START = `import { region } from ${JSON.stringify(join(import.meta.dir, "../../../index.ts"))};
const KEY = Symbol();
let zero = 0, serial = 0;
const next = () => ++serial, text = () => "some text " + next(), same = s => "".padEnd(zero) + s;
// Writes over freed cells and dead frames.
function churn(n) { const a = [n, n, n, n, n, n], o = { s: "other text " + n, a: [n + ""] }; return n ? churn(n - 1) + a[n % 6] + o.s.length + o.a.length : 0; }`;

export function generate(seed: number, isDynamic: boolean, total: number) {
  const below = randomOf(seed);
  const pick = <T>(list: T[]) => list[below(list.length)];
  const { values, places, routes, loans } = sectionsOf("places.txt", { "!": isDynamic });
  const holders = sectionsOf("holders.txt", { "!": false }).holders.filter(
    line => />>/.test(line) && !/weak|lasting|Box|e6/.test(line),
  );
  const ways = places.flatMap(line =>
    line
      .split(" >> ")[2]
      .split(" | ")
      .map(kill => [...line.split(" >> ", 2), kill]),
  );
  const put = (form: string, name: string, text: string) => form.replaceAll(name, () => `(${text})`);
  return Array.from({ length: total }, (_, n) => {
    let [value, show] = pick(values).split(" >> ");
    const [place, reads, kill] = pick(ways);
    let [read, action] = [pick(reads.split(" | ")), kill];
    for (let depth = below(3); depth--;) action = put(pick(routes), "DO", action);
    if (!below(8)) action = `region(() => void (${action}))`;
    if (!below(12)) read = `region(() => (${read}))`;
    const [wrap, open] = pick(holders).replaceAll("count", "zero").replaceAll("p@", "w@").split(" >> ");
    const twist = below(6);
    if (twist === 0) read = `(h => ${open})((x => ${wrap})(${read}))`;
    // What is stored later leads back to the place.
    if (twist === 1)
      [value, show] = [`{ v: ${value}, back: (x => ${wrap})(back) }`, `(keep(x?.back), (x => ${show})(x?.v))`];
    // The first run then changes what the build has made.
    const early = twist === 2 ? `let early@ = ${put(place, "NEW", value)};` : "";
    let body = `let back, h = ${early ? "early@" : "PLACE"}; ${twist === 1 ? "back = h;" : ""} ${pick(loans)} ${below(2) ? "" : pick(loans)} ${below(2) ? "" : "SHOW(READ);"}`;
    if (twist === 1 && below(2)) ((body += " back = undefined;"), (value = value.replace("(back)", "(back ?? null)")));
    body = put(put(put(body, "KILL", action), "READ", read), "PLACE", place).replaceAll("SHOW", "show@");
    body = below(2) ? put(body, "NEW", value) : `const make = () => (${value}); ${put(body, "NEW", "make()")}`;
    const isAsync = body.includes("await");
    if (!isAsync && !below(6)) body = `region(() => { ${body} });`;
    const declarations = Object.entries(DECLARATIONS).filter(([name]) => (early + body).includes(name + "@"));
    const source = `${declarations.map(([, text]) => text).join(" ")} ${early} function show@(x) { churn(9 + zero); console.log("@ " + (${show})); }
${isAsync ? "async " : ""}function case@() { ${body} }`;
    return {
      source: source.replaceAll("@", `${n}`).replaceAll("keep(x?.back)", "(serial += +(x?.back === 5))"),
      call: `${isAsync ? "await " : ""}case${n}()`,
    };
  });
}

export async function loans(seed: number, cwd: string) {
  const below = randomOf(-seed);
  const mode = below(4) && modes.includes("default") ? "default" : modes[below(modes.length)];
  const [file, exe, checks] = [join(cwd, "program.mjs"), join(cwd, "program"), !!below(4)];
  // In parts, a tail call uses stack.
  const depth = /default|open|dynamic/.test(mode) ? "2000000" : "20000";
  let cases = generate(seed, mode !== "default", mode === "default" ? 5 : 100);
  async function test(some: typeof cases) {
    const calls = some.map(c => `serial = zero; try { ${c.call}; } catch (e) { console.log(e.name); }`);
    const source = `${START}\n${some.map(c => c.source).join("\n")}
zero = process.argv.length >> 9;
(async () => { for (let n = 0; n < +process.argv[2]; n++) {\n${calls.join("\n")}\n} })();\n`;
    await Bun.write(file, source);
    const expected = await run([process.execPath, file, "2", depth], cwd);
    if (expected.code) return void count("failed in Bun");
    const built = await build(file, exe, mode, checks, ["200", "10"]);
    if (built.code)
      return { finding: "no build: " + built.stderr.split("\n")[0].slice(0, 80), source, log: built.stderr };
    count(kindOf(built));
    const actual = await run([exe, "2", depth], cwd, { BUN_STATIC_STRESS: seed & 1 ? seed : -seed });
    const finding = crashOf(actual) ?? (actual.stdout !== expected.stdout && "another result");
    if (finding)
      return { finding, source, log: `${kindOf(built)}\n${expected.stdout}but got\n${actual.stdout}${actual.stderr}` };
  }
  count("loans", cases.length);
  let found = await test(cases);
  if (!found) return;
  while (cases.length > 1) {
    const [first, second] = [cases.slice(0, cases.length >> 1), cases.slice(cases.length >> 1)];
    const smaller = (await test((cases = first))) ?? (await test((cases = second)));
    if (!smaller) break;
    found = smaller;
  }
  const name = join(directory, `${seed}`);
  await Promise.all([Bun.write(name + ".mjs", found.source), Bun.write(name + ".txt", found.log)]);
  console.log([found.finding, mode + (checks ? " --check" : ""), name + ".mjs"].join("\t"));
  count("findings");
}
