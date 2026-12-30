// Tables of the shapes console.table accepts as rows.
//
//   bun console-table.mjs                                    timings of every shape at 1,000 rows
//   bun console-table.mjs <shape> <rows> <tables> [numbers]  prints exactly <tables> tables and exits: for an instruction count.
//                                                            0 tables only builds the rows, to subtract.
const table = "Bun" in globalThis ? (rows, properties) => Bun.inspect.table(rows, properties) : await tableOfNode();

async function tableOfNode() {
  const { Console } = await import("node:console");
  const { Writable } = await import("node:stream");
  const sink = new Console(new Writable({ write: (chunk, encoding, done) => done() }));
  return (rows, properties) => sink.table(rows, properties);
}

const elements = {
  objects: count => Array.from({ length: count }, (_, i) => ({ a: i, b: "x" })),
  numbers: count => Array.from({ length: count }, (_, i) => i),
};

class Result extends Array {
  count = 0;
  command = "SELECT";
}

// The `properties` argument of the shapes that have one.
const properties = {
  properties: ["a", "b"],
  holeyProperties: ["a", , "b"],
};

// Each shape gives what a table is printed of, made of the array `rows`. A function is called for each table.
const shapes = {
  array: rows => rows,
  properties: rows => rows,
  holeyProperties: rows => rows,
  frozen: rows => Object.freeze(rows),
  subclass: rows => Result.from(rows),
  // One hole in the middle.
  holey: rows => {
    delete rows[rows.length >> 1];
    return rows;
  },
  // Frozen, and every other index is a hole: the elements are in the sparse map of the array.
  frozenHoley: rows => {
    const holey = [];
    rows.forEach((row, i) => (holey[i * 2] = row));
    return Object.freeze(holey);
  },
  // The elements are 1,000 indexes apart, in the sparse map of the array.
  sparse: rows => {
    const sparse = [];
    rows.forEach((row, i) => (sparse[i * 1000] = row));
    return sparse;
  },
  proxy: rows => new Proxy(rows, {}),
  arguments: rows =>
    function () {
      return arguments;
    }.apply(null, rows),
  arrayLike: rows => Object.assign({ length: rows.length, [Symbol.iterator]: Array.prototype.values }, rows),
  typedArray: rows => new Float64Array(rows.length),
  set: rows => new Set(rows),
  map: rows => new Map(rows.map((row, i) => [i, row])),
  headers: rows => new Headers(rows.map((row, i) => ["x-header-" + i, String(i)])),
  generator: rows => () =>
    (function* () {
      for (let i = 0; i < rows.length; i++) yield rows[i];
    })(),
};

function printer(shape, count, kind = "objects") {
  const rows = shapes[shape](elements[kind](count));
  const names = properties[shape];
  return typeof rows === "function" ? () => table(rows()) : () => table(rows, names);
}

const [shape, rows, tables, kind] = process.argv.slice(2);
if (shape) {
  const print = printer(shape, Number(rows), kind);
  for (let i = 0; i < Number(tables); i++) print();
} else {
  const { bench, run } = await import("../runner.mjs");
  for (const shape of Object.keys(shapes)) bench(`console.table(${shape}) 1,000 rows`, printer(shape, 1000));
  bench("console.table(array) 1,000 numbers", printer("array", 1000, "numbers"));
  bench("console.table(array) 5 rows", printer("array", 5));
  await run();
}
