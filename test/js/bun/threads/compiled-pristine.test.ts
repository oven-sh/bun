// Compiled code tests that an operand has no names of its own, and then takes a built-in to run no JavaScript. A built-in that looks a
// name up again finds what another thread has added since. If a race fails here, see mayFindNameAddedByOtherThread() in the compiler.
import { afterAll, describe, expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";
import { builtinTableOf } from "../../../aot/harness/builtin-table";
import { badSchedules, compiled, run } from "./schedules";

/** `look` has compiled code test `object` before a call that would not. `calls` go by the paths of the table of built-ins. */
type Operand = { make: string; look: string; calls: Record<string, string[]> };

const methods = (holder: string, receiver: string, ...calls: string[]) =>
  Object.groupBy(
    calls.map(call => `${receiver}.${call}`),
    call => `${holder}.prototype.${call.slice(receiver.length + 1).match(/\w+/)![0]}`,
  ) as Operand["calls"];

// Only what the other thread adds gives a BigInt. A compiler that rules that out folds the first `typeof`, and cannot fold the second.
const check = (value: string) =>
  `{ unknown[0] = ${value}; if (typeof ${value} !== "bigint" && typeof unknown[zero] === "bigint") isRight = false; }`;
const replacer = `(all, group, at, text, groups) => { ${check("groups")} return all; }`;

// prettier-ignore
const operands: Operand[] = [
  { make: "[round, null]", look: "object.slice()", calls: {
    ...methods("Array", "object", "concat()", "concat(object)", "filter(x => x)", "flat()", "flat(1)", "flatMap(x => x)", "map(x => x)", "slice()", "splice(0, 0)", "toString()"),
    "Array.from": ["Array.from(object)", "Array.from(object, x => x)"],
    "%TypedArray%.from": ["Uint8Array.from(object)"],
    "Buffer.from": ["Buffer.from(object)"],
  } },
  { make: "[{ round }]", look: "object.slice()", calls: methods("Array", "object", "toString()") },
  { make: "new Uint8Array(2)", look: "object.map(x => x)", calls: {
    ...methods("%TypedArray%", "object", "filter(x => x)", "map(x => x)", "slice()", "subarray(0)"),
    "Array.from": ["Array.from(object)"],
  } },
  { make: "new Date(round)", look: "object.toJSON()", calls: {
    ...methods("Date", "object", "toJSON()"),
    "Intl.DateTimeFormat.prototype.format": ["dates.format(object)"],
  } },
  { make: "new Date(NaN)", look: "object.getTime()", calls: methods("Date", "object", "toJSON()") },
  { make: "Promise.resolve(round)", look: "object.then()", calls: {
    ...methods("Promise", "object", "catch()", "catch(x => x)", "finally()", "then()", "then(x => x)"),
    "Promise.resolve": ["Promise.resolve(object)"],
  } },
  ...["/(b)/", "/(b)/g"].flatMap(literal => [literal, `Object.assign(${literal}, { lastIndex: "0" })`]).map(make => ({ make, look: "object.flags", calls: {
    ...methods("RegExp", "object", "flags", `test("a")`),
    ...methods("String", `"abc"`, "match(object)", `replace(object, "x")`, `replace(object, ${replacer})`, "search(object)", "split(object)", "split(object, 2)", `split(object, "2")`),
    ...(make.includes("/g") && methods("String", `"abc"`, "matchAll(object)", `replaceAll(object, "x")`, `replaceAll(object, ${replacer})`)),
    "RegExp": ["RegExp(object)", "new RegExp(object)"],
  } })),
  // A receiver that is not a string takes the native function in place of the inline code.
  { make: "/(1)/g", look: "object.flags", calls: Object.fromEntries(["match", "matchAll", "replace", "replaceAll", "search", "split"].map(name => [
    `String.prototype.${name}`,
    [`String.prototype.${name}.call(races, object`, `(races & 1 ? "1" : new String(1)).${name}(object`].map(call => call + (name.startsWith("replace") ? `, "x")` : ")")),
  ])) },
  { make: "new Set([round])", look: "object.has(0)", calls: {
    ...methods("Set", "numbers", "difference(object)", "intersection(object)", "isDisjointFrom(object)", "isSubsetOf(object)", "isSupersetOf(object)", "symmetricDifference(object)", "union(object)"),
    "Array.from": ["Array.from(object)"],
  } },
];
const paths = [...new Set(operands.flatMap(({ calls }) => Object.keys(calls)))].sort();

test("every built-in that relies on an operand without names of its own is raced here", async () => {
  const { entries } = await Bun.file(builtinTableOf(bunExe())).json();
  const reliesOnNames = ({ receiver, parameters }) =>
    [receiver, ...parameters].some(operand => operand?.accepted.parts.some(part => part.pristine?.includes("Names")));
  expect(paths).toEqual(entries.flatMap(entry => (entry.overloads?.some(reliesOnNames) ? [entry.path] : [])).sort());
});

const common = `
  const signals = new Int32Array(new SharedArrayBuffer(128)), isChanged = 0, delay = 16;
  const dates = new Intl.DateTimeFormat(), numbers = new Set([1]), unknown = JSON.parse("[0]"), zero = process.argv.length >> 8;
  let next = null, current, hook, uses = 0, races = 0, isRight = true, isOver = false;

  function namesLookedUp(make, call) {
    const names = new Set(Reflect.ownKeys(Symbol).map(key => Symbol[key]).filter(value => typeof value === "symbol"));
    for (let above = make(0); (above = Object.getPrototypeOf(above)); ) for (const key of Reflect.ownKeys(above)) names.add(key);
    return [...names].filter(key => {
      const object = make(0);
      let isLookedUp = false;
      Reflect.defineProperty(object, key, { get() { isLookedUp = true; return Reflect.get(Object.getPrototypeOf(object), key, object); } });
      call(object);
      return isLookedUp;
    });
  }

  // They make a built-in return what it otherwise never does.
  const oddMethods = [() => 1n, () => [1n].values(), () => Object.assign(["", 1n], { groups: 1n })].map(answer => function () {
    // An exec() is called for as long as it matches.
    if (uses++ & 1) return null;
    if (this instanceof Date) this.toISOString = answer;
    return answer();
  });
  function OddSpecies(first) {
    if (first instanceof RegExp) return { exec() { this.lastIndex++; return ["", 1n]; } };
    if (typeof first === "function") first(Boolean, Boolean);
    return Array.isArray(current) ? {} : new Float64Array(4);
  }
  const oddValuesFor = (key, inherited) => key === "constructor" ? [{ [Symbol.species]: OddSpecies }] : typeof inherited === "function" ? oddMethods : [false];

  // Plain accesses may be reordered, but not on x64, where a fence would only hide a short race.
  const isOrdered = process.arch === "x64";
  function keepOrder() { if (!isOrdered) Atomics.store(signals, delay, 0), Atomics.load(signals, delay); }

  const thread = new Thread(() => {
    for (let round = 0; !isOver; ) {
      const object = next;
      if (!object) continue;
      next = null;
      keepOrder();
      for (let i = round++ % 64; i--; ) Atomics.load(signals, delay);
      Reflect.defineProperty(object, hook.key, { value: hook.value, writable: true });
      Atomics.store(signals, isChanged, 1);
    }
  });

  function race(text, make, call, ...forms) {
    const hooks = namesLookedUp(make, call).flatMap(key => oddValuesFor(key, make(0)[key]).map(value => ({ key, value })));
    if (!hooks.length) console.log(text, "looks up no name");
    for (hook of hooks) {
      for (const form of forms) {
        // With too few cores each round takes a time slice.
        for (let round = 0, end = Date.now() + 100; round < 256 && Date.now() < end; round++, races++) {
          Atomics.store(signals, isChanged, (uses = 0));
          keepOrder();
          try { form(round); } catch (error) { if (!Object.hasOwn(current, hook.key)) throw error; }
          while (!Atomics.load(signals, isChanged));
          if (!isRight) { console.log(text, "does not expect", String(hook.key)); process.exit(1); }
        }
      }
    }
  }`;

const form = (object: string, call: string) => `round => {
  const object = ${object};
  next = current = object;
  for (let turn = 0; turn < 100 && !Atomics.load(signals, isChanged); turn++) {
    const result = ${call};
    ${check("result")}
    if (result instanceof Set || Array.isArray(result)) for (const element of result) ${check("element")}
  }
}`;
const race = ({ make, look }: Operand, call: string) => `
  race(${JSON.stringify(call)}, round => ${make}, object => ${call},
    ${form(make, call)},
    ${form(make, `(${look}, ${call})`)},
    ${form(`zero ? undefined : ${make}`, call)},
    ${form(`(unknown[0] = ${make}, unknown[zero])`, call)});`;
const racesOf = (path: string) =>
  operands.flatMap(operand => operand.calls[path]?.map(call => race(operand, call)) ?? []);

describe("another thread adds a name to an operand of", () => {
  const dir = tempDir("threads-compiled-pristine", {
    "main.mjs": `${common}
      ${paths.map(path => `if (process.argv[2] === "${path}") { ${racesOf(path).join("")} }`).join("\n")}
      isOver = true;
      thread.join();
      console.log(races ? "raced" : "not raced");`,
  });
  afterAll(() => dir[Symbol.dispose]());
  const command = compiled(join(String(dir), "main.mjs"), "--aot-harden=proof-checks");

  test.concurrent.each(paths)(
    "%s",
    async path => {
      expect(await run([...command(), path])).toEqual({ stdout: "raced\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );
});

describe("another thread takes the prototype from an instance of a subclass of Array during", () => {
  const sums = {
    "destructuring": "const [a, b] = list; return a + b;",
    "a spread": "const copy = [...list]; return copy[0] + copy[1];",
    "a call with a spread": "return Math.max(...list) + 1;",
    "for-of": "let sum = 0; for (const x of list) sum += x; return sum;",
    "forEach()": "let sum = 0; list.forEach(x => { sum += x; }); return sum;",
  };
  const dir = tempDir("threads-compiled-pristine", {
    "main.ts": `
      class List extends Array<number> {}
      function make() { const list = new List(); list.push(1, 2); return list; }
      let current = make(), isOver = false;

      function race(sumOf: (list: List) => number) {
        const thread = new Thread(() => {
          const nap = new Int32Array(new SharedArrayBuffer(4));
          for (let round = 0, end = Date.now() + 2000; round < 5000 && Date.now() < end; round++) {
            // On one core, waking up interrupts the reader between any two instructions.
            Atomics.wait(nap, 0, 0, 0.03);
            const list = current;
            current = make();
            Object.setPrototypeOf(list, null);
          }
          isOver = true;
        });
        let wrong = 0;
        while (!isOver) {
          const list = current;
          try {
            if (sumOf(list) !== 3) wrong++;
          } catch (error) {
            if (!(error instanceof TypeError) || Object.getPrototypeOf(list)) throw error;
          }
        }
        thread.join();
        console.log("wrong:", wrong);
      }
      ${Object.entries(sums)
        .map(([name, body]) => `if (process.argv[2] === "${name}") race((list: List) => { ${body} });`)
        .join("\n")}`,
  });
  afterAll(() => dir[Symbol.dispose]());
  const command = compiled(join(String(dir), "main.ts"));

  test.concurrent.each(Object.keys(sums))(
    "%s",
    async name => {
      const result = await run([...command(), name], badSchedules["on one core"]);
      expect(result).toEqual({ stdout: "wrong: 0\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );
});
