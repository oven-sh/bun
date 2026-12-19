// Writes a program of random functions. Each stores the old value in one place and reads that place several times, under two
// names, while another thread keeps storing the new value. The program prints every function that gave an answer
// which no moment of that change explains, and then "done".
//
// For other seeds: bun compiled-racing-loads-generator.ts SEED COUNT [loops] > program.ts && bun compile program.ts && ./program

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

const randomFrom = (state: number) => () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;

// With an odd seed the objects escape, so that their slots are tested before they are read.
export function generate(seed: number, count: number) {
  const random = randomFrom(seed);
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

// What holds the place, its type, the ways to read the place in `$`, and how to store `#` there. Each `@` is a position of zero.
const placesInLoops: [string, string, string[], string][] = [
  ["", "Holder", ["$.whole", "$.whole", "$.got", "$.read()"], "$.whole = #"],
  ["", "Holder", ["$.real"], "$.real = # + 0.5"],
  ["", "Holder", ["$.readHidden()"], "$.storeHidden(#)"],
  ["", "Holder", ["$.leaf.weight"], "$.leaf = leaves[#]"],
  ["", "Holder", ["$.row[@]"], "$.row = rows[#]"],
  ["", "Holder", ["$.wholes[@]"], "$.wholes[@] = #"],
  ["", "Holder", ["variable", "$.readVariable()"], "variable = #"],
  [".wholes", "number[]", ["$[@]", "$[@]", "$[@]", "$[@]", "$.at(@)", "first($)"], "$[@] = #"],
  [".wholes", "number[]", ["$[@]"], "$[@] = #"],
  [".reals", "number[]", ["$[@]"], "$[@] = # + 0.5"],
  [".reals", "number[]", ["$[@]"], "$[@] = # + 0.5"],
  [".leaves", "Leaf[]", ["$[@].weight"], "$[@] = leaves[#]"],
  [".rows", "number[][]", ["$[@][@]"], "$[@] = rows[#]"],
  [".rows", "number[][]", ["$[@][@]"], "$[@][@] = # + 0.5"],
  [".holey", "number[]", ["($[@] ?? 0)"], "$[@] = #"],
  ["", "Holder", ["($.maybe ?? 0)"], "$.maybe = #"],
  [".growing", "number[]", ["$.length"], "$.push(#)"],
  [".growing", "number[]", ["$.length"], "$.push(#)"],
  [".scope.read", "() => number", ["$()"], "same.scope.store(#)"],
  [".parsed", "any", ["$.count"], "$.count = #"],
];

function makeLoop(random: () => number) {
  const pick = <T>(choices: ArrayLike<T>) => choices[Math.floor(random() * choices.length)];
  const [path, type, forms, store] = pick(placesInLoops);
  // `z` is the same again, out of a list.
  const names = pick(["xy", "xy", "xz", "xyz", "x", "zw"]);
  const positions = pick([["0"], ["0", "zero"], ["0", "i & zero"], ["i & zero"], ["i & zero", "i * zero"]]);
  const spell = (form: string, name: string) => form.replace("$", name).replaceAll("@", () => pick(positions));
  const reads = Array.from({ length: pick([2, 3, 3, 4]) }, (_, index) =>
    spell(pick(forms), random() < 0.8 ? names[index % names.length] : pick(names)),
  );
  const locals = reads.map((read, index) => `const v${index} = ${read}; `).join("");
  const values = ["last", ...reads.map((_, index) => `v${index}`)];
  const compare = (write: (earlier: string, later: string) => string) =>
    locals + reads.map((_, index) => write(values[index], values[index + 1])).join("") + `last = ${values.at(-1)};`;
  let turn = pick([
    compare((earlier, later) => `if (${later} < ${earlier}) older = 1; `),
    compare((earlier, later) => `older |= (${later} - ${earlier}) >>> 31; `),
    reads.map(read => `{ const v = ${read}; if (v < last) older = 1; last = v; } `).join(""),
    reads
      .map(read => `if (i & ${pick([1, 3, 31])}) { const v = ${read}; if (v < last) return 1; last = v; } `)
      .join(""),
    `if (${reads[0]} > ${reads[1]} || ${reads[1]} > ${reads[0]}) older = 1;`,
    `older = Math.max(older, ${reads[0]} * 0 + ${reads[1]} - ${reads[0]});`,
  ]);
  if (store.includes("=") && random() < 0.15) turn = `${spell(store, names[0]).replace("#", "0")}; last = 0; ${turn}`;
  if (names.includes("w")) turn = `const w = all[i ^ 1]; ${turn}`;
  const body = names.includes("z")
    ? pick([
        `for (let i = 0; i < all.length; i++) { const z = all[i]; ${turn} }`,
        `let i = 0; for (const z of all) { ${turn} i++; }`,
        `all.forEach((z, i) => { ${turn} });`,
      ])
    : pick([
        `for (let i = 0; i < steps.length; i++) { older += steps[i]; ${turn} }`,
        `for (let i = 0; i < 24; i++) { older += word[140 + i]; ${turn} }`,
        `for (let i = 0; i < 24 + zero; i++) { ${turn} }`,
      ]);
  return writeLoop(path, type, body, store.replace("$", "y").replace("#", "i").replaceAll("@", "i & zero"));
}

// Loops that are run several turns or columns at once. Only one element is not zero, so a sum tells what was read of it.
// The writer also stores to `busy`, so that a read of that delays the read behind it.
function makeWideLoops() {
  const sums = (term: string) =>
    writeLoop(
      ".wide",
      "number[]",
      `const out = one.out[0], busy = one.busy; for (let i = 0; i < 20 + zero; i++) out[i] = ${term}; older = olderAmong(out, 20);`,
      "{ y[5 + (i & zero)] = i; busy[5] = 0; }",
    );
  const columns = (names: string, term: string, change: string, width = 8) =>
    writeLoop(
      "",
      "Holder",
      `const c = x.out, n = 8 + zero, m = ${width} + zero, ${names}; for (let j = 0; j < m; j++) { let sum = 0; ` +
        `for (let k = 0; k < n; k++) sum += ${term}; c[zero][j] = sum; } older = olderAmong(c[0], 8);`,
      change,
    );
  return [
    ...["x[i] + busy[i] + x[i + 1]", "x[i] + busy[i] + y[i + 1]", "x[i + 1] + y[i]", "x[i + 2] + x[i + 1] + x[i]"].map(
      sums,
    ),
    // These follow the end of a list.
    ...[
      ["x", "y"],
      ["z", "w"],
      ["x", "z"],
    ].map(([a, b]) =>
      writeLoop(
        ".growing",
        "number[]",
        `for (let i = 0, end = x.length & 65535; i < 23; i++) { const z = all[i], w = all[i + 1], p = ${a}[end], q = ${b}[end], r = ${a}[end + zero]; ` +
          `if (r !== undefined) end = (end + 1) & 65535; else if (p !== undefined || q !== undefined) older = 1; }`,
        "y.push(i)",
      ),
    ),
    ...[
      "x[5] * 65536 + busy[i] + y[i]",
      "x[5] * 65536 + busy[i] + y[5 + zero]",
      "x[i] * 0 + busy[i] + y[i + 3] * 65536 + x[i + 3]",
    ].map(sums),
    // The store to `x` is made behind the last test of the turn, and the last read takes its value.
    ...[
      "last = busy[i]; older += busy[i + 1] + y[i] - x[i]",
      "if (busy[i] === undefined) last++; older += busy[i + 1] + y[i] - x[i]",
      "word[150] = busy[i] | 0; older += busy[i + 1] + y[i] - x[i]",
      "out[i] = busy[i] + y[i] - x[i]; older += out[i]",
      "out[i] = busy[0] + busy[i] + y[i] - x[i]; older += out[i]",
    ].map(rest =>
      writeLoop(
        ".wide",
        "number[]",
        `const out = one.out[0], busy = one.busy; for (let i = 0; i < 20 + zero; i++) { x[i] = busy[i] * 0.5; ${rest}; older = Math.max(older, 0); }`,
        "{ y[5 + (i & zero)] = i; busy[5] = 0; }",
      ),
    ),
    columns(
      "a = x.square, d = y.square, b = x.rowsOfSquare",
      "a[zero][k] * 65536 + x.busy[k] + d[0][k] + b[k][j]",
      "{ y.square[i & zero] = wideRows[i]; y.busy = busy; }",
    ),
    // Here the test of the leaf is the last, so `y` is read behind the real store.
    writeLoop(
      ".wide",
      "number[]",
      "const busy = one.busy; for (let i = 0; i < 8 + zero; i++) { x[i] = busy[i] * 0.5; last += leaves[i].weight; older += busy[i + 1] + y[i] - x[i]; older = Math.max(older, 0); }",
      "{ y[5 + (i & zero)] = i; busy[5] = 0; }",
    ),
    // A sum is the number of the row that gave its terms. Only the first that is stored into a row can be of an older one.
    writeLoop(
      "",
      "Holder",
      "const a = x.square, b = x.rowsOfSquare, c = y.square, n = 4 + zero, m = 8 + zero, first = a[0][0]; " +
        "for (let j = 4; j < m; j++) { let sum = 0; for (let k = 0; k < n; k++) sum += a[zero][k] + b[k][j]; c[zero][j] = sum; } " +
        "for (let r = first, end = a[0][0]; r <= end; r++) { const row = wideRows[r]; let count = 0; for (let j = 4; j < 8; j++) { if (row[j] && row[j] < r) count++; row[j] = 0; } if (count > 1) older = 1; }",
      "y.square[i & zero] = wideRows[i]",
    ),
    // Each of these is `x[5]`, and is computed again only if that has changed.
    ...["Math.hypot(x[5], zero)", "Math.hypot(busy[0], x[5])", "x[5] ** (busy[0] + 1)", "x[5] / (busy[0] + 1)"].flatMap(
      read => [
        sums(`${read} * 65536 + busy[i] + y[i]`),
        writeLoop(
          ".wide",
          "number[]",
          `const busy = one.busy; for (let i = 0; i < 24 + zero; i++) { const p = ${read}, q = y[5 + (i & zero)] * 1; if (p < last || q < p) older = 1; last = q; }`,
          "y[5 + (i & zero)] = i",
        ),
      ],
    ),
    // A store to a view waits for no test of its turn.
    ...["busy[i] + y[i]", "busy[5] + y[5 + zero] + busy[i + 6]"].map(rest =>
      writeLoop(
        ".wide",
        "number[]",
        `const out = new Float64Array(24), busy = one.busy; for (let i = 0; i < 17 + zero; i++) out[i] = x[5] * 65536 + ${rest}; older = olderAmong([out[5], out[6]], 2);`,
        "{ y[5 + (i & zero)] = i; busy[5] = 0; }",
      ),
    ),
    // An odd number comes once, between two zeros.
    writeLoop(
      ".wide",
      "number[]",
      "const out = one.out[0], busy = one.busy; for (let i = 0; i < 20 + zero; i++) out[i] = busy[i] + y[i] * 65536 + x[13] * 4294967296 + x[i]; " +
        "if (out[13] && out[13] === (out[13] & 65535) * 65537) older = 1;",
      "{ y[13 + (i & zero)] = i * (i & 1); busy[5] = 0; busy[13] = 0; }",
    ),
    ...["x[i] * 65536 + y[i]", "x[i + 2] * 65536 + y[i + 2] + x[i]"].map(sums),
    columns(
      "a = x.wide, busy = x.busy, d = y.wide, b = x.square",
      "a[k] * 65536 + busy[k] + d[k] + b[k][j]",
      "{ wide[5 + (i & zero)] = i; busy[5] = 0; }",
    ),
    columns(
      "b = x.square",
      "x.wide[k] * 65536 + x.busy[k] + y.wide[k] + b[k][j]",
      "{ y.wide[5 + (i & zero)] = i; busy[5 + (i & zero)] = 0; }",
    ),
    columns("a = x.square[7], b = y.square", "a[k] * 65536 + b[k][j]", "y.square[7][i & zero] = i"),
    columns("a = x.square, b = y.square", "a[7][k] * 65536 + b[k][j]", "y.square[7][1 + (i & zero)] = i"),
    columns("a = x.square, b = y.square", "a[7][k] * 65536 + b[k][j]", "y.square[7 + (i & zero)] = wideRows[i]"),
    columns("a = x.square, b = y.rowsOfSquare", "a[7][k] * 65536 + b[k][j]", "y.square[7][i & zero] = i", 2),
    columns("a = x.square, b = y.rowsOfSquare", "a[7][k] * 65536 + b[k][j]", "y.square[7][i & zero] = i"),
    columns("b = x.square", "y.wide[k] * 65536 + x.wide[k] + b[k][j]", "y.wide = wideRows[i]"),
    columns("a = x.square, b = y.square", "a[zero][k] * 65536 + b[k][j]", "y.square[i & zero] = wideRows[i]"),
  ];
}

function writeLoop(path: string, type: string, body: string, change: string) {
  return `(() => {
  // @ts-ignore
  function run(x: ${type}, y: ${type}, all: (${type})[], zero: number) { let older = 0, last = 0; ${body} return older; }
  const all: (${type})[] = [];
  return {
    text: ${JSON.stringify(`${body} beside ${change}`)},
    prepare() { for (let i = 0; i < 24; i++) all[i] = same${path}; },
    run: () => run(one${path}, same${path}, all, word[130] & 1),
    change() { const y = same${path}, { wide, busy } = same, zero = word[130] & 1; for (let i = 1; i < last; i++) ${change}; },
  };
})()`;
}

// The same for loops, which may read a place in front of their turns. In each round another thread counts the place up.
export function generateLoops(seed: number, count: number) {
  const random = randomFrom(seed);
  return `
class Leaf { weight: number; constructor(weight: number) { this.weight = weight; } }
const word = new Int32Array(new SharedArrayBuffer(1024)), last = 20000;
const leaves: Leaf[] = [], rows: number[][] = [], wideRows: number[][] = [], steps: number[] = [];
function reals(length: number, first: number) { const list = [word[130] + 0.5]; while (list.length < length) list.push(0); list[0] = first; return list; }
function matrix() { const list: number[][] = []; while (list.length < 8) list.push(reals(8, 0)); return list; }
for (let i = 0; i < last; i++) { leaves.push(new Leaf(i)); rows.push([i + 0.5, 0.5]); wideRows.push(reals(8, i)); }
function olderAmong(sums: number[], count: number) {
  for (let i = 0, last = 0; i < 2 * count; i++) { const value = i & 1 ? sums[i >> 1] & 65535 : sums[i >> 1] >> 16; if (value && value < last) return 1; last = value || last; }
  return 0;
}
let variable = 0;
function first([value]: number[]) { return value; }
function makeScope() { let count = 0; return { read: () => count, store(value: number) { count = value; } }; }
class Holder {
  whole = 0; real = 0.5; #hidden = 0; leaf = leaves[0]; row = rows[0]; scope = makeScope(); parsed = JSON.parse('{"count":0}');
  wholes = [word[130], 0]; reals = [word[130] + 0.5, 0.5]; leaves = [leaves[0]]; rows = [[word[130] + 0.5, 0.5]]; growing = [word[130]];
  wide = reals(24, 0); busy = reals(24, 0); out = [reals(24, 0)]; square = matrix(); rowsOfSquare = this.square.slice();
  holey = [, word[130]] as number[]; maybe?: number;
  get got() { return this.whole; }
  read() { return this.whole; }
  readHidden() { return this.#hidden; }
  storeHidden(value: number) { this.#hidden = value; }
  readVariable() { return variable; }
}
let one = new Holder(), same = one;
${seed % 2 ? 'JSON.parse("{}")[process.argv[0]] = one;' : ""}
const cases = [${[...makeWideLoops(), ...Array.from({ length: count }, () => makeLoop(random))].join(", ")}];

const writer = new Thread(() => {
  for (let next; (next = Atomics.load(word, 0)) >= 0; ) {
    if (!next) continue;
    cases[next - 1].change();
    Atomics.compareExchange(word, 0, next, 0);
  }
});
try {
  for (let i = 0; i < 24; i++) steps.push(0);
  for (let index = 0; index < cases.length; index++) {
    const { text, prepare, run } = cases[index];
    let older = 0;
    for (const end = performance.now() + 8; !older && performance.now() < end; ) {
      one = same = new Holder();
      variable = 0;
      prepare();
      Atomics.store(word, 0, index + 1);
      while (Atomics.load(word, 0)) older += run();
    }
    if (older !== 0) console.log(older + " from " + text);
  }
} finally {
  Atomics.store(word, 0, -1);
  writer.join();
}
console.log("done");
export {};
`;
}

if (import.meta.main) {
  console.log((process.argv[4] ? generateLoops : generate)(Number(process.argv[2]), Number(process.argv[3])));
}

// The back end gives a read another form by what its one user is. No thread writes while these run, so the interpreter gives the answers.
export function generateUses(seed: number, count: number) {
  const random = randomFrom(seed);
  const pick = <T>(choices: ArrayLike<T>) => choices[Math.floor(random() * choices.length)];
  const uses = [
    "t += view[$]",
    "box.any = $",
    "t += $ | 0",
    "t += $ * 2",
    "t += $ >>> 1",
    "if ($) t++",
    "if ($ < i) t++",
    "if ($ === undefined) t++",
    "t += $ ?? 7",
    "view[8 + (i & 7)] = $",
    "reals[i & 7] = $",
    "t += Math.floor($)",
    "t += steps[$]",
    "kept = $",
    "out[i] = $ + steps[i]",
  ];
  const lists = ["wholes", "halves", "holey", "short"];
  const holders: [type: string, reads: string[], values: string[]][] = [
    ["number[]", ["$[0]", "$[0]", "$[zero]", "$[1]", "$[i]"], lists],
    ["number[]", ["$[0]", "$[1]"], lists],
    ["number[][]", ["$[0][0]", "$[zero][1]", "$[0][i]", "$[i][0]"], ["rows", "mixedRows"]],
    ["Item", ["$.whole", "$.whole", "$.real", "$.maybe", "$.list[0]"], ["items[0]", "items[1]"]],
    ["Item[]", ["$[0].whole", "$[zero].whole", "$[i & 1].whole"], ["items"]],
  ];
  const pairs =
    seed === 1
      ? uses.flatMap(one => uses.map(other => `${one.replace("$", "x[0]")}; ${other.replace("$", "y[0]")}`))
      : [];
  const cases = Array.from({ length: count }, (_, index) => {
    const [type, reads, values] = pairs[index] ? holders[0] : pick(holders);
    const turn =
      pairs[index] ??
      Array.from(pick(["xy", "xy", "xyx", "xx"]), name => pick(uses).replace("$", pick(reads).replace("$", name))).join(
        "; ",
      );
    const [one, other] = pairs[index] ? values : [pick(values), pick(values)];
    const calls = [
      [one, one],
      [one, other],
      [other, one],
    ].map(([x, y]) => `show(run${index}(${x}, word[0] ? ${x} : ${y}, 24 + word[0], word[0] & 1))`);
    return `function run${index}(x: ${type}, y: ${type}, n: number, zero: number) { let t = 0, kept = 0; for (let i = 0; i < n; i++) { ${turn}; } return [t, kept]; }
cases.push(() => console.log(${JSON.stringify(turn)}, ${calls.join(", ")}));`;
  });
  return `// @ts-nocheck
const word = new Int32Array(new SharedArrayBuffer(8)), view = new Int32Array(16), reals = new Float64Array(8);
for (let i = 0; i < 16; i++) view[i] = i * 3;
class Box { any: unknown = "text"; }
const box = new Box(), cases: (() => void)[] = [];
function count(first: number) { const list = [first]; while (list.length < 24) list.push(first + list.length); return list; }
const wholes = count(word[0] + 1), halves = count(1.5), holey: number[] = new Array(24), short = [2], steps = count(0.5), out = count(0.5);
const rows = wholes.map(i => count(i + 0.5)), mixedRows = wholes.map(i => (i & 1 ? wholes : halves));
class Item { whole = 1; real = 2.5; maybe: number | undefined = undefined; list = wholes; }
const items = [new Item(), new Item()];
const show = (result: number[]) => result[0] + " " + result[1] + " " + box.any + " " + view[8] + " " + reals[0] + " " + out[1];
${cases.join("\n")}
const writer = new Thread(() => {
  for (const list of [wholes, halves, holey, rows[0], steps, out]) list[1] = 3;
  short[0] = 2; rows[1] = rows[0]; mixedRows[2] = wholes; items[1] = new Item();
  items[1].whole = 2; items[1].real = 3.5; items[1].maybe = 4; items[1].list = halves;
  Atomics.store(word, 1, 1);
});
while (!Atomics.load(word, 1));
for (const run of cases) run();
writer.join();
export {};
`;
}

// The same for loops that become vectors, over lists that may be one.
export function generateSums(seed: number, count: number) {
  const random = randomFrom(seed);
  const pick = <T>(choices: ArrayLike<T>) => choices[Math.floor(random() * choices.length)];
  const cases = Array.from({ length: count }, (_, index) => {
    const element = (positions: string[]) => `${pick("xxy")}[${pick(positions)}]`;
    const dear = [
      "Math.sqrt(Math.abs($))",
      "Math.cos($)",
      "Math.cbrt($ * 2)",
      "Math.hypot($, $)",
      "($ / $)",
      "(at / $)",
      "1.01 ** $",
    ];
    const read = () =>
      index & 1 && random() < 0.5
        ? pick(dear).replaceAll("$", () => element(["0", "at", "at"]))
        : element(["i", "i", "i + 1", "i + 2", "0", "at", "at"]);
    // With `z[at]`, each turn may change the element that the next one reads.
    const turn = `z[${pick(["i", "i", "i + 1", "at"])}] ${pick(["=", "+="])} ${read()} * 0.5 + ${read()} ${pick("+-*")} ${read()}`;
    return `function run${index}(x: number[], y: number[], z: number[], n: number, at: number) { for (let i = 0; i < n; i++) ${turn}; }
for (let way = 0; way < 200; way++) { prepare(way); run${index}(lists[0], lists[1], lists[2], 19 + (word[0] & 1), places[way % 5] & 63); digest(); }
console.log(${JSON.stringify(turn)}, hash);`;
  });
  return `
const word = new Int32Array(new SharedArrayBuffer(8)), places = [0, 9, 20, 23, 24], lists: number[][] = [];
function count(first: number) { const list = [first]; while (list.length < 24) list.push(first + list.length); return list; }
function prepare(way: number) {
  const kind = (way / 40) | 0;
  lists[0] = count(kind === 1 ? word[0] + 1 : 1.5);
  lists[1] = way & 1 ? lists[0] : count(kind === 2 ? word[0] + 2 : 0.25);
  lists[2] = way & 2 ? lists[(way >> 2) & 1] : count(2.5);
  if (kind === 3) delete lists[0][23];
  if (kind === 4) delete lists[0][9];
}
let hash = 0;
function digest() { for (const value of lists[2]) hash = (hash * 31 + (value === value ? (value * 64) % 1e6 | 0 : 7)) | 0; }
prepare(0);
const writer = new Thread(() => { lists[0][0] = 0.5; Atomics.store(word, 1, 1); });
while (!Atomics.load(word, 1));
${cases.join("\n")}
writer.join();
export {};
`;
}
