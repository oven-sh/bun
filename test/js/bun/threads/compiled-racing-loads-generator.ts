// Writes a program of random functions. Each stores the old value in one place and reads that place several times, under two
// names, while another thread keeps storing the new value. The program prints every function that gave an answer
// which no moment of that change explains, and then "done".
//
// For other seeds: bun compiled-racing-loads-generator.ts SEED COUNT > program.ts && bun compile program.ts && ./program

// The type, the old value, the new value, and tests of `$`.
const kinds: Record<string, [string, string, string, string[]]> = {
  i: ["number", "5", "6", ["$ === 5", "$ !== 5", "$ < 6", "$ > 5", "($ & 1) !== 0", "($ & 2) !== 0", "$ === five"]],
  z: ["number", "0", "9", ["!$", "!!$", "$ === 0", "$ > 3", "($ & 8) !== 0", "$ === 9"]],
  d: ["number", "0.5", "1.5", ["$ < 1", "$ > 1", "$ === 0.5"]],
  b: ["boolean", "false", "true", ["$", "!$", "$ === true"]],
  r: ["Leaf | undefined", "undefined", "leaf", ["!$", "!!$", "$ === undefined", "$ === leaf", "$?.weight === 7"]],
  q: ["Leaf | undefined", "leaf", "undefined", ["!$", "!!$", "$ !== undefined", "$?.weight === 7"]],
  a: ["any", '"s"', "3", ['typeof $ === "string"', "$ === 3", '$ === "s"', 'typeof $ === "number"']],
};
const forEachKind = (write: (kind: string, type: string, old: string) => string) =>
  Object.entries(kinds)
    .map(([kind, [type, old]]) => write(kind, type, old))
    .join("\n");

// They call themselves, so that a call is left.
const helpers = `
function answer(n) { return n > 99 ? answer(n - 1) : n; }
${forEachKind(kind => `function read_${kind}(o, n) { return n > 4 ? read_${kind}(o, n - 1) : o.${kind}; }`)}`;

function makeCase(random: () => number) {
  const pick = <T>(choices: ArrayLike<T>) => choices[Math.floor(random() * choices.length)];
  const kind = pick("iiizzdbrqa");
  const [type, old, changed, tests] = kinds[kind];
  const field = `$.${kind}`;
  const captured = `$.scope.get_${kind}()`;
  const place = pick([field, field, field, field, `variable_${kind}`, `$.list_${kind}[0]`, captured]);
  const store = (value: string) =>
    place === captured ? `y.scope.set_${kind}(${value});` : `${place.replace("$", "y")} = ${value};`;
  const read = (name: string) =>
    place === field && random() < 0.08 ? `read_${kind}(${name}, five)` : place.replace("$", name);
  const usualTest = pick(tests);
  const usual = (value: string) => usualTest.replace("$", value);
  const other = (value: string) => (random() < 0.6 ? usualTest : pick(tests)).replace("$", value);

  function everyWay([test, ...rest]: string[], way = 1): string {
    if (!test) return `return answer(${way});`;
    return `if (${test}) { ${everyWay(rest, 2 * way)} } ${everyWay(rest, 2 * way + 1)}`;
  }

  function fewReads() {
    const both = `const p = ${read("x")}, q = ${read("y")}; `;
    return pick([
      everyWay([usual(read("x")), other(read("y")), usual(read("x"))]),
      everyWay([usual(read("x")), other(read("x")), usual(read("x"))]),
      `return ${usual(read("x"))} && !(${usual(read("y"))}) && ${usual(read("x"))} ? answer(100) : 0;`,
      both + everyWay([usual("p"), other("q")]),
      both + everyWay([usual("q"), other("p")]),
      both + everyWay([usual("p"), other("q"), usual(read("x"))]),
      both + everyWay(["q === p", other("q")]),
      `const p = ${usual(read("x"))}, q = ${other(read("y"))}; ` + everyWay([...pick(["pq", "qp"])]),
    ]);
  }

  function manyReads() {
    const locals = ["p", "q", "r"].slice(pick([0, 1, 2, 3, 3]));
    const declarations = locals.map(local => `const ${local} = ${read(pick("xxy"))}; `).join("");
    const value = () =>
      locals.length && random() < 0.7 ? locals.splice(locals.indexOf(pick(locals)), 1)[0] : read(pick("xxy"));
    function condition(depth: number): string {
      if (depth && random() < 0.15) return `!(${condition(depth - 1)})`;
      if (depth && random() < 0.5) return `(${condition(depth - 1)} ${pick(["&&", "||"])} ${condition(depth - 1)})`;
      if (random() < 0.8) return other(value());
      return `${value()} ${type === "number" ? pick(["<", "<=", ">", "==="]) : "==="} ${value()}`;
    }
    function tree(depth: number, way: number): string {
      if (depth && random() < 0.85)
        return `if (${condition(pick([0, 0, 1, 2]))}) { ${tree(depth - 1, 2 * way)} } ${tree(depth - 1, 2 * way + 1)}`;
      if (type === "number" && random() < 0.3) return `return ${value()} ${pick(["-", "* 2 +", "^ 4 *"])} ${value()};`;
      return `return ${100 * way};`;
    }
    const body = declarations + tree(pick([0, 1, 2, 3, 3]), 1);
    return random() < 0.1 ? `for (let n = 0; n < five; n++) { if (n < 4) continue; ${body} } return -1;` : body;
  }

  const body = random() < 0.3 ? manyReads() : fewReads();
  // The same text on one thread, with getters that change the value after so many reads.
  const model = new Function(
    "oldReads",
    `const leaf = { weight: 7 }, five = 5, next = () => (oldReads-- > 0 ? ${old} : ${changed});
    const x = { get ${kind}() { return next(); }, list_${kind}: { get 0() { return next(); } }, scope: { get_${kind}: next } }, y = x;
    ${helpers}
    ${body.replaceAll(`variable_${kind}`, "next()")}`,
  );
  const allowed = [...new Set(Array.from({ length: 32 }, (_, oldReads) => model(oldReads)))];
  // The test of `zero` ends the block that has the store. TypeScript takes many of the other tests to be decided.
  return `{
  text: ${JSON.stringify(body)},
  allowed: ${JSON.stringify(allowed)},
  change: (y: Holder) => { ${store(changed)} },
  // @ts-ignore
  run: (x: Holder, y: Holder, five: number): number => { ${store(old)} if (x.zero || y.zero) return -2; ${body} },
}`;
}

// With an odd seed the objects escape, so that their slots are tested before they are read.
export function generate(seed: number, count: number) {
  let state = seed;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return `
class Leaf { weight = 7; }
const leaf = new Leaf();
const word = new Int32Array(new SharedArrayBuffer(1024));
${forEachKind((kind, type, old) => `let variable_${kind}: ${type} = ${old};`)}
function makeScope() {
${forEachKind((kind, type, old) => `let ${kind}: ${type} = ${old};`)}
return { ${forEachKind((kind, type) => `get_${kind}: () => ${kind}, set_${kind}(value: ${type}) { ${kind} = value; },`)} };
}
class Holder {
zero = word[130];
scope = makeScope();
${forEachKind((kind, type, old) => `${kind}: ${type} = ${old}; list_${kind}: (${type})[] = [${old}, ${kinds[kind][2]}];`)}
}
${helpers}
const holders = [new Holder(), new Holder()], one = holders[word[128]], same = holders[word[129]];
${seed % 2 ? 'JSON.parse("{}")[process.argv[0]] = holders;' : ""}
const cases = [${Array.from({ length: count }, () => makeCase(random)).join(", ")}];

const writer = new Thread(() => {
  Atomics.store(word, 64, 1);
  for (let index; (index = Atomics.load(word, 0)) >= 0; ) cases[index].change(same);
});
try {
  while (!Atomics.load(word, 64));
  for (let index = 0; index < cases.length; index++) {
    const { text, allowed, run } = cases[index];
    const seen = new Set<number>();
    Atomics.store(word, 0, index);
    for (const end = performance.now() + 8; performance.now() < end; ) {
      for (let i = 0, last = NaN; i < 500; i++) {
        const result = run(one, same, 5 + word[131]);
        if (result !== last) seen.add((last = result));
      }
    }
    for (const result of seen) if (!allowed.includes(result)) console.log(result + " from " + text);
  }
} finally {
  Atomics.store(word, 0, -1);
  writer.join();
}
console.log("done");
`;
}

if (import.meta.main) console.log(generate(Number(process.argv[2]), Number(process.argv[3])));
