import { readFileSync } from "node:fs";
import { join } from "node:path";
import { packages } from "./packages";

export interface Workload {
  name: string;
  /** The compiler has been tuned on every group but "npm-b". */
  group: "own" | "classic" | "npm-a" | "npm-b";
  extension: "ts" | "js";
  source(): string;
  /** The amount of work comes from the command line, so none of it can happen during the build. */
  args: string[];
  /** The contents of a file whose path is the last argument. */
  input?(): string;
  /** Edits that make the annotated version. */
  annotate?: [string, string][];
  allowTraps?: boolean;
}

const read = (...path: string[]) => readFileSync(join(...path), "utf8");
const JETSTREAM = process.env.JETSTREAM ?? join(import.meta.dir, "../../../../WebKit/PerformanceTests/JetStream2");
const ACORN = join(import.meta.dir, "../node_modules/acorn/dist/acorn.mjs");

function own(name: string, size: number, annotate?: Workload["annotate"]): Workload {
  return {
    name,
    group: "own",
    extension: "ts",
    source: () => read(import.meta.dir, "programs", `${name}.ts`),
    args: [`${size}`],
    annotate,
  };
}

// These check their own results and throw. Every variant gets the same `edit`.
function jetstream(
  name: string,
  group: Workload["group"],
  size: number,
  directory: string,
  files = name,
  edit = (s: string) => s,
  [setup, teardown] = ["", ""],
): Workload {
  const source = () => `
    let randomSeed = 49734321;
    const seededRandom = () => ((randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
    function alert(message) { throw new Error(message); }
    ${edit(
      files
        .split(" ")
        .map(f => read(JETSTREAM, directory, `${f}.js`))
        .join("\n"),
    )
      .replaceAll("Math.random()", "seededRandom()")
      .replace("this.performance && performance.now", "true")}
    function driver(iterations) {
      ${setup}
      const benchmark = new Benchmark();
      for (let i = 0; i < iterations; i++) benchmark.runIteration();
      ${teardown}
      console.log("ok", randomSeed);
    }
    driver(Number(process.argv[2]));`;
  return { name, group, extension: "js", source, args: [`${size}`] };
}

const AIR =
  "symbols tmp_base arg basic_block code frequented_block inst opcode reg stack_slot tmp util custom liveness insertion_set allocate_stack payload-gbemu-executeIteration payload-imaging-gaussian-blur-gaussianBlur payload-airjs-ACLj8C payload-typescript-scanIdentifier benchmark";
const CDJS =
  "constants util red_black_tree call_sign vector_2d vector_3d motion reduce_collision_set simulator collision collision_detector benchmark";
// There is no ICU here, so every variant compares the ASCII call signs with `<`.
const portableCdjs = (s: string) =>
  s.replace(
    "this._value.localeCompare(other._value)",
    "this._value < other._value ? -1 : this._value === other._value ? 0 : 1",
  );

export const workloads: Workload[] = [
  own("trees", 20, [
    ["count(build(max + 1))", "region(() => count(build(max + 1)))"],
    ["total += count(build(depth))", "total += region(() => count(build(depth)))"],
    ["1 + count(tree.left) + count(tree.right!)", "i32(1 + count(tree.left) + count(tree.right!))"],
    ["main(Number(process.argv[2]))", "main(i32(Number(process.argv[2])))"],
  ]),
  own("particles", 200),
  own("symbolic", 15, [["total += round(n)", "total += region(() => round(n))"]]),
  own("cache", 5000000),
  own("layout", 4000, [
    ["total += frame(n)", "total += region(() => frame(n))"],
    ["box.height += measure(child)", "box.height = i32(box.height + measure(child))"],
  ]),
  own("logs", 200),
  own("async", 200),
  own("json", 500),
  jetstream("splay", "classic", 200, "Octane", "splay", s => s.replace(/^SplaySetup\(\);/m, ""), [
    "SplaySetup();",
    "SplayTearDown();",
  ]),
  jetstream("richards", "classic", 200, "Octane"),
  {
    annotate: [["        deltaBlue();", "region(deltaBlue);"]],
    ...jetstream("deltablue", "classic", 400, "Octane", "deltablue", s =>
      // `bun compile` refuses additions to Object.prototype.
      s
        .replace(
          /Object\.defineProperty\(Object\.prototype[^]*?\(shuper\) \{([^]*?)\}\n\}\);/,
          (_, body) => `function inherits(sub, shuper) {${body.replaceAll("this", "sub")}}`,
        )
        .replace(/(\w+)\.inheritsFrom\(/g, "inherits($1, "),
    ),
  },
  jetstream("raytrace", "classic", 200, "Octane"),
  jetstream("hash-map", "classic", 100, "simple"),
  jetstream("cdjs", "classic", 40, "cdjs", CDJS, portableCdjs),
  {
    name: "acorn",
    group: "classic",
    extension: "js",
    allowTraps: true,
    args: ["150", ACORN],
    annotate: [
      [
        'for (const node of parse(text, { ecmaVersion: 2022, sourceType: "module" }).body) total += node.end + node.type.length;',
        "region(() => { $& });",
      ],
    ],
    source: () => `import { readFileSync } from "node:fs";
      ${read(ACORN).replace(/^export .*/m, "")}
      function driver(iterations, text) {
        let total = 0;
        for (let i = 0; i < iterations; i++)
          for (const node of parse(text, { ecmaVersion: 2022, sourceType: "module" }).body) total += node.end + node.type.length;
        console.log(total);
      }
      driver(Number(process.argv[2]), readFileSync(process.argv[3], "utf8"));`,
  },
  jetstream("air", "classic", 200, "ARES-6/Air", AIR),
  jetstream(
    "basic",
    "classic",
    200,
    "ARES-6/Basic",
    "ast basic caseless_map lexer number parser random state util benchmark",
  ),
  jetstream("ml", "classic", 10, "ARES-6/ml", "index benchmark"),
  {
    annotate: [
      ["function am3(i,x,w,j,c,n) {", "$& i = i32(i); j = i32(j); n = i32(n);"],
      ["((m&0x3fff)<<14)+w_array[j]+c", "((m&0x3fff)<<14)+i32(w_array[j])+i32(c)"],
    ],
    ...jetstream("crypto", "classic", 200, "Octane", "crypto", s =>
      s.replace(/^(setupEngine|\w+Value) *=/gm, "var $&"),
    ),
  },
  jetstream(
    "navier-stokes",
    "classic",
    200,
    "Octane",
    "navier-stokes",
    s => `var checked;${s.replaceAll("this.result", "checked")}`,
  ),
  jetstream("earley-boyer", "classic", 200, "Octane", "earley-boyer", s => `var result;${s}`),
  jetstream(
    "babylon",
    "classic",
    200,
    "ARES-6/Babylon",
    "index benchmark",
    s =>
      `import { readFileSync } from "node:fs"; const isInBrowser = false; const read = path => readFileSync(${JSON.stringify(JETSTREAM)} + "/" + path, "utf8");${s}`,
  ),
  ...packages,
];
