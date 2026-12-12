// What untyped libraries do all the time, raced in a compiled program. Arguments: [case] [scale].
import * as namespace from "./compiled-libraries-exports-fixture.js";

const scale = Number(process.argv[3] ?? 1);

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
function oneOf(actual, ...expected) {
  if (!expected.includes(actual)) throw new Error(`unexpected ${typeof actual} ${String(actual)}`);
}
function errorOf(fn) {
  try {
    fn();
  } catch (error) {
    return error.name;
  }
}
function together(...fns) {
  const arrived = new Int32Array(new SharedArrayBuffer(4));
  const start = fn => {
    Atomics.add(arrived, 0, 1);
    for (let seen; (seen = Atomics.load(arrived, 0)) < fns.length;) Atomics.wait(arrived, 0, seen, 0.1);
    return fn();
  };
  return fns.map(fn => new Thread(start, fn)).map(thread => thread.join());
}
// The others run until the writer has made its turns.
function whileWriting(turns, write, ...others) {
  const done = new Int32Array(new SharedArrayBuffer(4));
  const running = new Int32Array(new SharedArrayBuffer(4));
  together(
    () => {
      try {
        while (Atomics.load(running, 0) < others.length);
        for (let i = 0; i < turns * scale; i++) write(i);
      } finally {
        Atomics.store(done, 0, 1);
      }
    },
    ...others.map(other => () => {
      Atomics.add(running, 0, 1);
      for (let i = 0; !Atomics.load(done, 0); i++) other(i);
    }),
  );
}
// Every function visits every object, and they keep in step.
function lockstep(make, ...fns) {
  const objects = Array.from({ length: 2000 * scale }, (_, i) => make(i));
  const arrived = new Int32Array(new SharedArrayBuffer(4));
  let failure;
  const visitAll = fn => () => {
    for (let i = 0; i < objects.length; i++) {
      if (i % 20 === 0) {
        Atomics.add(arrived, 0, 1);
        for (let spins = 0, seen; (seen = Atomics.load(arrived, 0)) < (i / 20 + 1) * fns.length; spins++) {
          if (spins > 20000) Atomics.wait(arrived, 0, seen, 0.1);
        }
      }
      try {
        fn(objects[i], i);
      } catch (error) {
        failure ??= error;
      }
    }
  };
  together(...fns.map(visitAll));
  if (failure) throw failure;
  return objects;
}
// The compiler loses sight of the value.
const unknown = value => Object.assign(structuredClone(JSON.parse("{}")), { value })[JSON.parse('"value"')];
const sortedKeys = object => Object.keys(object).sort().join();

class Scanner {
  pos = 0;
  constructor(text) {
    this.text = text;
  }
  next() {
    while (this.text[this.pos] === " ") this.pos++;
    const code = this.text.charCodeAt(this.pos);
    this.pos++;
    return code;
  }
}

class Shape {
  turns = 0;
  turn() {
    this.turns++;
  }
}
class Circle extends Shape {
  finish() {
    return Object.freeze(this);
  }
}

// One thread counts until it is refused. What the other reads behind its freeze has to be the final count.
function raceFreeze(make, turn, freeze) {
  let current = make();
  const seen = [];
  whileWriting(
    1000,
    () => {
      const object = (current = make());
      for (let spins = 0; spins < 2000 && !object.turns;) spins++;
      seen.push([object, freeze(object).turns]);
    },
    () => {
      try {
        turn(current);
      } catch (error) {
        same(error.name, "TypeError");
      }
    },
  );
  for (const [object, turns] of seen) same(object.turns, turns);
}

class Syntax {
  kind = 1;
  set(which, value) {
    if (which === 0) this.f0 = value;
    if (which === 1) this.f1 = value;
    if (which === 2) this.f2 = value;
    if (which === 3) this.f3 = value;
    if (which === 4) this.f4 = value;
    if (which === 5) this.f5 = value;
    if (which === 6) this.f6 = value;
    if (which === 7) this.f7 = value;
    if (which === 8) this.f8 = value;
    if (which === 9) this.f9 = value;
    if (which === 10) this.f10 = value;
    if (which === 11) this.f11 = value;
  }
  declare() {
    this.f11 = undefined;
  }
}

const cases = {
  deleteFromUnknownObject() {
    class Node {
      constructor() {
        this.type = "File";
        this.parent = this;
      }
    }
    const node = new Node();
    const literal = { type: "File", parent: node, comments: "ab" };
    node.comments = "ab";
    const both = [unknown(node), unknown(literal)];
    whileWriting(
      10000,
      i => {
        const object = both[i & 1];
        delete object.parent;
        delete object.comments;
        object.comments = "ab";
        object.parent = node;
      },
      () => (oneOf(node.parent?.type, "File", undefined), oneOf(node.comments?.length, 2, undefined)),
      () => (oneOf(literal.parent?.type, "File", undefined), oneOf({ ...literal }.comments, "ab", undefined)),
      i => (oneOf(both[i & 1].parent?.type, "File", undefined), oneOf(both[i & 1].comments, "ab", undefined)),
      () => ((node.parent = literal.parent = node), (node.comments = literal.comments = "ab")),
    );
    for (const object of both) same(sortedKeys(object), "comments,parent,type");
  },

  otherTypeInGuessedField() {
    const values = unknown([-0, 0.5, 2 ** 40, "1"]);
    let scanner = new Scanner("aa");
    whileWriting(
      2000,
      i => {
        const own = new Scanner("aa");
        unknown(own).pos = values[i & 3];
        same(own.pos, values[i & 3]);
        unknown((scanner = new Scanner("aa"))).pos = values[i & 3];
      },
      () => oneOf(scanner.next(), 97, NaN),
      () => same(Object.keys(scanner).join(), "pos,text"),
    );
  },

  freezeUnknownLiteral() {
    raceFreeze(
      () => ({ turns: 0 }),
      object => object.turns++,
      object => Object.freeze(unknown(object)),
    );
  },

  freezeInstanceOfSubclass() {
    new Shape().turn();
    raceFreeze(
      () => new Circle(),
      circle => circle.turn(),
      circle => circle.finish(),
    );
  },

  preventExtensions() {
    const objects = lockstep(
      () => ({ keys: "" }),
      object => {
        try {
          object.late = 1;
        } catch (error) {
          same(error.name, "TypeError");
        }
      },
      object => (object.keys = sortedKeys(Object.preventExtensions(unknown(object)))),
    );
    for (const object of objects) same(sortedKeys(object), object.keys);
  },

  deleteComputedKey() {
    const user = { address: { zip: "1" }, score: 1.5 };
    const { address } = user;
    const [draft, keys] = unknown([user, ["address", "score"]]);
    whileWriting(
      10000,
      i => (delete draft[keys[i & 1]], (draft[keys[i & 1]] = i & 1 ? 1.5 : address)),
      () => (oneOf(user.address?.zip, "1", undefined), oneOf(user.score * 2, 3, NaN)),
      () => (
        oneOf({ ...user }.score, 1.5, undefined),
        oneOf(JSON.parse(JSON.stringify(user)).address?.zip, "1", undefined)
      ),
      () => ((user.address = address), (user.score = 1.5)),
    );
    same(sortedKeys(user), "address,score");
  },

  lateFieldsByName() {
    const nodes = lockstep(
      () => new Syntax(),
      (node, i) => ([10, 7, 4, 1].forEach(which => node.set(which, [i + which])), node.declare()),
      (node, i) => (node.declare(), [9, 6, 3, 0].forEach(which => node.set(which, [i + which]))),
      (node, i) => [8, 5, 2].forEach(which => (node["f" + which] = [i + which])),
    );
    Bun.gc(true);
    nodes.forEach((node, i) => {
      same(Object.keys(node).length, 13);
      for (let which = 0; which < 12; which++) same(node["f" + which]?.[0], which < 11 ? i + which : undefined);
    });
  },

  namesOnArrays() {
    const lists = lockstep(
      i => unknown([{ i }, i]),
      (list, i) => ((list.from = i), (list.to = i), (list.hasComma = i)),
      (list, i) => ((list.marks = i), (list.cache = i)),
      (list, i) => (list.push(i, i), (list[1] = -i)),
      (list, i) => (same(list[0].i, i), oneOf(list.from, i, undefined), oneOf(list.length, 2, 4)),
    );
    lists.forEach((list, i) => {
      same(sortedKeys(list), "0,1,2,3,cache,from,hasComma,marks,to");
      same(list.from + list.to + list.hasComma + list.marks + list.cache + list[1] + list[2] + list[3], 6 * i);
    });
  },

  shortenAndPush() {
    for (const item of [7, 0.5, "x"]) {
      const stack = unknown([item, item].map(x => x));
      whileWriting(
        10000,
        () => (stack.push(item, item), (stack.length = 2)),
        () => (stack.push(item, item), (stack.length = 2)),
        i => (same(stack[1], item), oneOf(stack[i & 7], item, undefined), oneOf(stack.length, 2, 4, 6)),
      );
      stack.length = 4;
      same(sortedKeys(stack), "0,1");
      for (const [length, list, name] of [
        [-1, stack, "RangeError"],
        [0, Object.freeze([item]), "TypeError"],
      ])
        same(
          errorOf(() => (list.length = length)),
          name,
        );
    }
  },

  elementsOfLiteral() {
    const table = { 1: "1", 2: "2", name: "table" };
    whileWriting(
      5000,
      i => (table[i + 3] = `${i + 3}`),
      i => (same(table[1 + (i & 1)], `${1 + (i & 1)}`), oneOf(table[i & 4095], `${i & 4095}`, undefined)),
      i => same(table[-1 - (i & 1)], undefined),
    );
  },

  tableThatIsFilledAndRead() {
    for (const table of [{ top: 0 }, unknown(JSON.parse('{ "top": 0 }'))]) {
      for (let i = 0; i < 200; i++) table["k" + i] = table.top;
      const filled = new Int32Array(new SharedArrayBuffer(4));
      const read = () => {
        const count = Atomics.load(filled, 0);
        same(table.hasOwnProperty("k" + (199 + count)), true);
        same(table.absent, undefined);
        if (count > 10) same(table.k210, 0);
      };
      whileWriting(
        20,
        i => {
          for (let turn = 0; turn < 1500; turn++) read();
          table["k" + (200 + i)] = 0;
          Atomics.store(filled, 0, i + 1);
        },
        read,
        read,
      );
      same(Object.keys(table).length, 201 + 20 * scale);
    }
  },

  namespaceObject() {
    const exported = unknown(namespace);
    let last = 0;
    whileWriting(
      20000,
      () => exported.step(),
      () => (same(last <= (last = exported.count), true), same(typeof exported.latest.count, "number")),
      () => (same(exported.absent, undefined), same("name" in exported, true), same("zebra" in exported, false)),
      () => (same(Object.keys(exported).join(), "count,latest,name,step"), same(Object.values(exported)[2], "exports")),
    );
    same(exported.count, 20000 * scale);
    same(Reflect.ownKeys(exported).at(-1), Symbol.toStringTag);
    same(
      JSON.stringify(Object.getOwnPropertyDescriptor(exported, "name")),
      '{"value":"exports","writable":true,"enumerable":true,"configurable":false}',
    );
  },

  prototypeOfArrow() {
    const arrows = lockstep(
      i => unknown(() => i),
      (arrow, i) => (same(arrow.prototype, undefined), (arrow.prototype = i), same(arrow.prototype, i)),
      (arrow, i) => oneOf(arrow.prototype, i, undefined),
    );
    arrows.forEach((arrow, i) => same(arrow.prototype, i));
  },

  restrictedElements() {
    const table = Thread.restrict({ 1: "1", name: "table" });
    together(() =>
      [1, 1, 1].forEach(index =>
        same(
          errorOf(() => table[index]),
          "ConcurrentAccessError",
        ),
      ),
    );
  },

  detach() {
    together(() => new ArrayBuffer(8).transfer());
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  cases[name]();
  console.log(name);
}
