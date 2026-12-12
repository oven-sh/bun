// Makes a program in which one thread repeats a few steps on fresh containers while two others read one place of them.
// The steps are first run alone, which gives the history of that place. A reader has to see values of that history, in its
// order, none from before a step that it knows to be complete, and none from a step that has not begun. Each case has its own
// code, as a real program would.
//
// Arguments of the program: group, milliseconds for each case. It prints what was wrong, and then the number of cases.
// In the texts below `c` is the container, and `v` is a number that it has never held.

const cases = [];

// Each reader is a list of ways to read the same place, which take turns.
function add(group, makes, scripts, readers, repeats = 8) {
  for (const make of makes) {
    for (const script of scripts) cases.push({ group, make, steps: script.split("; "), readers, repeats });
  }
}

const literal = `[${Array.from({ length: 17 }, (_, i) => i)}]`;

// A reader that locks would take the list from its owner.
add(
  "ends of arrays",
  [literal, "list(17).map(x => x + 0.5)"],
  ["c.pop(); c.push(v)", "c.length = 16; c[16] = v", "c.length = 15; c.push(v, -v)"],
  [["c[16]"]],
  100,
);
add(
  "arrays",
  [literal, "list(300).map(String)"],
  [
    "c.shift(); c.unshift(v)",
    "c.splice(10, 1); c.splice(10, 0, v)",
    "c.reverse(); c.sort()",
    "c.fill(v, 4, 9); c.copyWithin(3, 9)",
    "c[5] = v + 0.5; c[6] = null",
    "delete c[5]; c[5] = v",
    "c.length = 5000; c[3e6] = v; c.length = 17",
  ],
  [["c[5]", "5 in c"], ["c.length"]],
);
add("long arrays", ["long.slice()"], ["c.splice(10, 1)", "c.splice(10, 0, v)", "c.shift()"], [["c[5]"]], 1);
add(
  "patterns",
  ["list(5)"],
  ["Object.seal(c)", "Object.preventExtensions(c)", "Object.freeze(c)"],
  [["fifthOf(c)"]],
  1,
);
add("spread entries", ["list(5)"], ["Object.seal(c)"], [["[...c.entries()][4][1]"]], 1);
add("apply", ["{ ...list(5), length: 5 }"], ["Object.seal(c)"], [["Math.max.apply(null, c)"]], 1);
add(
  "steps of for-in",
  ["{ a: 1, field: 2 }", "{ __proto__: { b: 1 }, a: 1, field: 2 }"],
  ["delete c.field"],
  [["listsDeletedField(c)"]],
  1,
);
add(
  "collections",
  ["new Map(list(4).entries())", "new Map(list(600).entries())"],
  ["c.delete(2); c.set(2, v)", "c.set(v, v); c.set(2, v + 0.5); c.set(`${v}`, c)", "c.clear(); c.set(2, v)"],
  [["c.get(2)", "c.has(2)"], ["c.size"]],
);
add("collections", ["new Set(list(4))"], ["c.delete(2); c.add(v); c.add(2)"], [["c.has(2)"], ["c.has(3)"]]);
add(
  "objects",
  [
    "{ a: 1, k: 2 }",
    `JSON.parse('{ "a": 1, "k": 2 }')`,
    "Object.fromEntries(list(140).map(i => [i ? `p${i}` : `k`, i]))",
  ],
  ["delete c.k; c.other = v; delete c.other; c.k = v", "c[`p${v}`] = v; c.k = v + 0.5", "c.k = v; Object.freeze(c)"],
  [["c.k", `"k" in c`]],
);
for (const way of [
  `Object.keys(c).includes("field")`,
  `Reflect.ownKeys(c).includes("field")`,
  "listsField(c)",
  `outsideLoops[group.length & 1](c).includes("field")`,
]) {
  add("keys", ["{ a: 1, field: 2 }"], ["delete c.field"], [["c.field", way]], 1);
  add("keys", ["{ a: 1 }"], ["c.field = v"], [["c.field", way]], 1);
}
add(
  "inherited keys",
  ["{ __proto__: { b: 1 }, a: 1 }", "Object.setPrototypeOf(structuredClone({ a: 1 }), { b: 1 })"],
  ["Object.getPrototypeOf(c).field = v; c.a = v; c.a = -v"],
  [["listsField(c)"]],
  20,
);

export const groups = Object.groupBy(cases, ({ group }) => group);

// On ARM64 without LSE an add is a load and a store, between which two reads can cross. On x64 more would only hide short races.
export function fenceAt(place) {
  return `Atomics.add(${place}, 0);` + (process.arch === "x64" ? "" : ` Atomics.load(${place});`);
}

const prelude = `"use strict";
const [group, milliseconds] = process.argv.slice(2);
let numberOfCases = 0;

function list(length) {
  const result = [];
  for (let i = 0; i < length; i++) result.push(i);
  return result;
}
const long = list(group === "long arrays" ? 100020 : 0);
const fifthOf = ([, , , , element]) => element;
const outsideLoops = [object => Object.keys(object), Object.keys];
const fenceOfSteps = new Int32Array(1);
function listsDeletedField(object) {
  let isDeleted = false;
  for (const key in object) {
    if (key === "field") return isDeleted;
    isDeleted = object.field === undefined;
    ${fenceAt("fenceOfSteps, 0")}
  }
  return false;
}
function listsField(object) {
  for (const key in object) if (key === "field") return true;
  return false;
}
`;

function textOfCase({ group, make, steps, readers, repeats }) {
  const ways = readers.flat();
  // Two ways need not load the same word, so only a fence between them keeps their order.
  const readOnce = (way, _, { length }) => `
      ${length > 1 ? fenceAt("fence, 0") : ""}
      {
        const seen = ${way}, history = histories[${ways.indexOf(way)}];
        if (seen !== history[at]) {
          const from = at;
          at = history.indexOf(seen, from);
          if (at < 0) return ${JSON.stringify(way)} + " gave " + seen + ", which is not in the history from step " + from;
          // Where values repeat, a stale one passes for a later one.
          const complete = round & 2 ? Atomics.add(done, 0, 0) : at;
          if (at > complete + 1) return ${JSON.stringify(way)} + " gave " + seen + ", which takes " + at + " steps, after " + complete;
        }
      }`;
  const readMany = (reader, index) => `
    if ((round + me) % ${readers.length} === ${index}) for (let i = 0; i < 40; i++) {${reader.map(readOnce).join("")}
    }`;
  return `
if (group === ${JSON.stringify(group)}) {
  const numberOfSteps = ${steps.length * repeats};
  const fresh = round => ({ c: ${make}, round, done: new Int32Array(1) });
  const change = (c, step) => {
    const v = 1e6 + step;
    try {
      switch (step % ${steps.length}) {${steps.map((step, index) => `\n        case ${index}: ${step}; break;`).join("")}
      }
    } catch (error) {
      if (!Object.isFrozen(c)) throw error;
    }
  };
  const histories = [${ways.map(() => "[]")}];
  for (let step = 0, { c } = fresh(0); step <= numberOfSteps; change(c, step++)) {
    ${ways.map((way, index) => `histories[${index}].push(${way});`).join(" ")}
  }

  const box = { latest: fresh(0) }, isOver = new Int32Array(1), roundBeingRead = new Int32Array(1);
  const read = ({ c, round, done }, me, fence) => {
    let at = Atomics.load(done, 0);${readers.map(readMany).join("")}
  };
  const threads = [0, 1].map(me => new Thread(() => {
    const fence = new Int32Array(32);
    let wrong;
    while (!Atomics.load(isOver, 0)) {
      const latest = box.latest;
      Atomics.store(roundBeingRead, 0, latest.round);
      try {
        wrong ??= read(latest, me, fence);
      } catch (error) {
        wrong = String(error);
      }
    }
    return wrong;
  }));
  for (let round = 1, end = performance.now() + Number(milliseconds); round < 4 || performance.now() < end; round++) {
    const { c, done } = (box.latest = fresh(round));
    while (Atomics.load(roundBeingRead, 0) !== round);
    for (let step = 0; step < numberOfSteps; step++) {
      change(c, step);
      // The next step's plain stores may pass an Atomics.store(). This also reads, so it synchronizes with a reader's Atomics.add().
      if (round & 2) Atomics.add(done, 0, 1);
    }
  }
  Atomics.store(isOver, 0, 1);
  for (const wrong of threads.map(thread => thread.join())) {
    if (wrong) console.log(${JSON.stringify(`${make}; ${steps.join("; ")}:`)}, wrong);
  }
  numberOfCases++;
}`;
}

export const program = `${prelude}${cases.map(textOfCase).join("\n")}\nconsole.log(numberOfCases);\n`;
