// Random programs that alias, overwrite, capture and throw across an object graph, compared with Bun under --check.
// bun test/fuzz.ts <first seed> <count> [graph | weak | keys | strings | numbers | patterns]

import { $ } from "bun";
import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { generators } from "./generators";

function generate(seed: number): string {
  let state = Bun.hash.crc32(`${seed}`);
  const below = (n: number) => ((state = (Math.imul(state, 1664525) + 1013904223) | 0) >>> 10) % n;
  const pick = <T>(list: T[]) => list[below(list.length)];
  // Each program uses a few of the forms. With all of them, nothing could be proven about any class.
  const some = (list: string[]) => list.filter((_, n) => n < 2 || below(3) === 0);
  // prettier-ignore
  const forms: Record<string, string[]> = {
    V: ["a", "b", "c"],
    F: ["left", "right"],
    E: some([
      "@V", "new Node(@E, @E)", "null", "@V?.@F", "(@E)?.@F", "(@E).@F", "root", "(@E)?.first", "either(@E, @E)", "(@C ? @E : @E)",
      "(@E ?? @E)", "list[next() % 4]", "list.pop()", "list.shift()", "map.get(next() % 5)", "table['k' + next() % 12]", "pair(@E, @E).@F",
      "@G(@E, @E)", "(() => @E)()", "saved()", "region(() => @E)", "[@E, @E][next() % 2]", "(@V = @E)", "({ ...pair(@E, @E) }).@F",
      "new Leaf(@E)", "new Box(@E).swap(@E)", "[@E, @E].map(x => x?.@F).find(x => x)", "@V?.both?.@F", "walk(@E).next().value",
    ]),
    C: ["next() % 2", "next() % 3", "@V", "@V === @V", "@V instanceof Leaf"],
    S: some([
      "@V = @E;", "see(@E);", "if (a) a.@F = @E;", "if (b) b.@F = null;", "root = @E;", "list.push(@E);", "list[next() % 4] = @E;", "list.length = 0;",
      "map.set(next() % 5, @E);", "map.delete(next() % 5);", "table['k' + next() % 12] = @E;", "delete table['k' + next() % 12];",
      "if (@C) { @S @S } else { @S }", "for (let i = 0; i < 3; i++) { @S if (@C) continue; @S if (@C) break; }", "if (@C) return @E;",
      "try { @S @S } catch { @S }", "try { @S @S } finally { @S }", "if (next() % 5 === 0) throw @E;", "[a, b] = [b, a];",
      "{ const t = @E; @S @S see(t); }", "{ const t = @V?.name; @S sum += t?.length ?? 0; }", "if (c) c.name += next();", "if (a) a.both = pair(@E, @E);",
      "{ const t = @E; saved = () => t; }", "for (const t of walk(@E)) { @S see(t); if (@C) break; }", "for (const t of list.slice(0, 3)) { @S see(t); }",
      "region(() => { let a = new Node(null, null), b = new Node(a, c); @S @S see(b); });", "later(@E);", "@G(@E, @E);",
      "for (let t = @E, i = 0; t && i < 4; t = t.@F, i++) { @S see(t); }", "for (const [k, t] of map) { map.delete(k); see(t); }",
    ]),
    G: ["either"],
  };
  const expand = (text: string, depth: number): string =>
    text.replace(/@(\w)/g, (_, kind) =>
      expand(depth > 3 && "ES".includes(kind) ? forms[kind][0] : pick(forms[kind]), depth + 1),
    );
  let functions = "";
  for (let n = 0; n < 4; n++) {
    functions += expand(`function f${n}(a, b) { let c = a?.@F;\n@S\n@S\n@S\n@S\nsee(@V); return @E; }\n`, 0);
    forms.G.push(`f${n}`);
  }
  const call = "see(f3(new Node(new Node(null, null), root), f2(f1(root, null), f0(new Leaf(null), root))));";
  return `const region = globalThis.__annotations?.region ?? (f => f());
    let state = 1, sum = 0, root = null, saved = () => null;
    const list = [], map = new Map(), table = {};
    const next = () => (state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 16;
    class Node { constructor(left, right) { this.left = left; this.right = right; this.name = "n" + next(); } get first() { return this.left; } }
    class Leaf extends Node { constructor(x) { super(x, x); if (next() % 16 === 0) throw null; this.right = null; } }
    class Box { constructor(x) { this.x = x; } swap(y) { const old = this.x; this.x = y; return old; } }
    const pair = (left, right) => ({ left, right });
    const either = (x, y) => (next() % 2 ? x : y?.left);
    function see(x) { sum = (sum * 31 + (x ? x.name.charCodeAt(1) + (x.left?.name.length ?? 0) : 7)) % 1000003; }
    function* walk(x) { try { for (let i = 0; x && i < 3; i++, x = x.left) yield x; } finally { see(x); } }
    async function later(x) { const left = x?.left; see(await x); see(left); }
    ${functions}
    console.log("start");
    for (let i = 0; i < 300; i++) try { ${below(3) ? call : `region(() => { ${call} });`} } catch { sum++; }
    Promise.resolve().then(() => console.log(sum, state));`;
}

const [first, count] = process.argv.slice(2).map(Number);
const kind = process.argv[4] ?? "graph";
const directory = mkdtempSync(join(tmpdir(), "bun-static-fuzz-"));
const seeds = Array.from({ length: count }, (_, n) => first + n).values();
let failures = 0;
// The same graphs with a weak field may stop at a dead target, but may not differ or misuse memory.
let stopped = 0;
const signatures = kind === "weak" ? ["--signatures", join(directory, "weak.sig")] : [];
if (kind === "weak") await Bun.write(signatures[1], "weak Node.right");
await Promise.all(
  Array.from({ length: availableParallelism() }, async (_, worker) => {
    for (const seed of seeds) {
      const [file, exe] = [join(directory, `${seed}.mjs`), join(directory, `program${worker}`)];
      await Bun.write(file, kind === "graph" || kind === "weak" ? generate(seed) : generators[kind](seed));
      const expected = await $`${process.execPath} ${file}`.text();
      // Only the ordinary build reuses memory.
      for (const flags of [["--check"], []]) {
        const actual =
          await $`${process.execPath} ${import.meta.dir}/../cli.ts ${file} -o ${exe} --image ${flags} ${signatures} > /dev/null && timeout 60 ${exe}`
            .nothrow()
            .quiet();
        if (!actual.exitCode && actual.text() === expected) continue;
        if (actual.exitCode === 70 && actual.stderr.includes("does not hold")) {
          stopped += flags.length;
          continue;
        }
        console.log(file, ...flags, actual.exitCode, actual.stderr.toString().slice(0, 200).trim());
        failures++;
        break;
      }
    }
  }),
);
console.log(`${failures} of ${count} failed${stopped ? `, ${stopped} stopped at a dead target` : ""}`);
if (failures) process.exit(1);
rmSync(directory, { recursive: true });
