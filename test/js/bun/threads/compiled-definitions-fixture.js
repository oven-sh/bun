// Races on definitions and on computed keys. Prints the name of the case if it has passed. Arguments: case [scale].
const scale = Number(process.argv[3] ?? 1);

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
function oneOf(actual, ...expected) {
  if (!expected.includes(actual)) throw new Error(`unexpected ${typeof actual} ${String(actual)}`);
}
function nameOfError(fn) {
  try {
    fn();
  } catch (error) {
    return error.name;
  }
}
// The build knows nothing of what comes out.
const hidden = value => new WeakRef([value]).deref()[process.argv.length ? 0 : "x"];

// Every function visits every object, and they keep in step for as long as each has a core.
function lockstep(count, make, ...fns) {
  const objects = Array.from({ length: count * scale }, (_, i) => make(i));
  const arrived = new Int32Array(objects.length);
  const threads = fns.map(
    (fn, id) =>
      new Thread(() => {
        for (let i = 0; i < objects.length; i++) {
          Atomics.add(arrived, i, 1);
          for (let spins = 0; spins < 5000 && Atomics.load(arrived, i) < fns.length; spins++);
          for (let delay = (i * (1 + 6 * id)) % 127; delay--;) Atomics.load(arrived, i);
          fn(objects[i], i);
        }
      }),
  );
  for (const thread of threads) thread.join();
  return objects;
}

const getOne = () => 1;
const toGetter = o => Object.defineProperty(o, "lazy", { get: getOne, enumerable: true, configurable: true });
const toValue = o =>
  Object.defineProperty(o, "lazy", { value: 2, writable: true, enumerable: true, configurable: true });

const many = {
  get a() { return 1; }, get b() { return 2; }, get c() { return 3; }, get d() { return 4; }, get e() { return 5; },
  get f() { return 6; }, get g() { return 7; }, get h() { return 8; }, get i() { return 9; }, get j() { return 10; },
}; // prettier-ignore

const cases = {
  definePropertiesOnEmptyObject() {
    const descriptors = hidden(Object.getOwnPropertyDescriptors(hidden({ a: 1, b: 1, c: 1, get d() {}, last: 1 })));
    const { defineProperties } = hidden(Object);
    const objects = lockstep(
      3000,
      () => hidden(structuredClone)({}),
      object => oneOf(nameOfError(() => defineProperties(object, descriptors)), undefined, "TypeError"),
      object => Object.defineProperty(object, "last", { value: 2, writable: false, configurable: false }),
    ); // prettier-ignore
    for (const object of objects) same(object.last, 2);
  },
  descriptorsOfChangingObject() {
    const describe = object => {
      const all = Object.getOwnPropertyDescriptors(object);
      oneOf(Object.keys(all).join(), "p,q", "p,q,r", "q,r", "q,r,s");
      for (const name in all) same(all[name].value, name);
    };
    lockstep(
      1000,
      i => (i & 1 ? hidden(structuredClone) : hidden)({ p: "p", q: "q" }),
      describe,
      describe,
      object => ((object.r = "r"), delete object.p, (object.s = "s")),
    );
  },
  getterIsReplacedByValue() {
    const read = object => {
      for (let n = 0, last = 1; n < 20; n++) {
        const value = object.lazy;
        oneOf(value, last, 2);
        last = value;
      }
      same(Object.keys(object).join(), "first,lazy");
    };
    const objects = lockstep(3000, i => toGetter({ first: i, lazy: 0 }), read, read, toValue);
    for (const object of objects) same(object.lazy, 2);
  },
  getterOfPrototypeIsReplacedByValue() {
    const read = heir => {
      for (let n = 0; n < 2000; n++) oneOf(heir.lazy, 1, 2);
    };
    const change = heir => {
      for (let n = 0; n < 1000; n++) heir.lazy;
      toGetter(toValue(Object.getPrototypeOf(heir)));
      for (let n = 0; n < 200; n++) heir.lazy;
      toValue(Object.getPrototypeOf(heir));
    };
    lockstep(100, i => Object.create(toGetter({ first: i, lazy: 0 })), read, read, change);
  },
  getterDefinesValueOverItself() {
    class Shape {
      side = 3;
      get area() {
        Object.defineProperty(this, "area", { value: this.side * this.side, configurable: true });
        return this.area;
      }
    }
    const read = shape => (same(shape.area, 9), same(shape.area, 9), same(Object.hasOwn(shape, "area"), true));
    lockstep(2000, () => new Shape(), read, read, read);
  },
  definitionsFillFields() {
    const define = (object, name) => Object.defineProperty(object, name, { value: name, writable: true, enumerable: true, configurable: true }); // prettier-ignore
    const make = i => {
      const object = { number: "number" };
      if (i < 0 || process.argv.length > 9) object.left = object.right = "";
      return object;
    };
    const objects = lockstep(
      3000,
      make,
      object => define(object, "left"),
      object => define(object, "right"),
      object => Object.keys(object).forEach(name => same(object[name], name)),
    );
    for (const object of objects) same(Object.keys(object).sort().join(), "left,number,right");
  },
  tableIsListedBySeveralThreads() {
    const names = Array.from({ length: 12 }, (_, i) => "name" + i);
    const make = () => {
      const table = { head: 0, tail: 0 };
      for (const name of names) table[name] = 1;
      delete table[hidden("tail")];
      table.tail = 2;
      delete table[names[3]];
      return table;
    };
    const values = table => same(Object.values(table).join(""), "0111111111112");
    const keys = table => (same(Object.keys(table).at(-1), "tail"), same(Object.entries(table).length, 13));
    lockstep(1000, make, values, values, keys, table => values(JSON.parse(JSON.stringify(table))));
  },
  joinedKeysAreResolvedMeanwhile() {
    const heads = hidden(["a long name that is joined ", "ein längerer Name ✓ ", "1234"]);
    const use = key => {
      const own = {};
      own[key] = 1;
      same(own[key] + (key in own), 2);
      same(Object.keys(own)[0], key);
    };
    const table = {};
    const share = key => ((table[key] = key.length), same(table[key], key.length), same(key + 0 in table, false));
    lockstep(3000, i => heads[i % 3] + (10000 + (i % 7)), use, share, key => /\d$/.test(key)); // prettier-ignore
    same(Object.keys(table).length, 21);
  },
  elementsUnderTexts() {
    // A stub takes a flat text of digits for its number, and leaves joined texts and objects to the runtime.
    const [one, ...digits] = hidden(["1", "00", "01", "02", "000000"]);
    const [first, second, absent] = [0, 1, 2].map(i => ({ toString: () => one + digits[i] }));
    const store = (object, i, value) => (object[hidden(one + digits[i])] = value);
    const objects = lockstep(
      2000,
      i => Object.assign({ name: i }, { 100: 1, 101: 1 }),
      object => (store(object, 0, 2), store(object, 0, 3)),
      object => (store(object, 1, 1.5), (object[400] = "far"), store(object, 3, 0), store(object, 3, 10)),
      object => (oneOf(object[first], 1, 2, 3), same(second in object, true), same(absent in object, false)),
    );
    for (const object of objects) same(object[100] + object[101] + object[1e6], 14.5);
  },
  ropesAsKeysOfCollections() {
    const text = Array.from({ length: 3000 * scale }, (_, i) => String(1e6 + i).padEnd(20, "-")).join("");
    const map = new Map([["first", 0]]);
    const set = new Set(["first"]);
    const add = suffix => key => (map.set(key, 1), map.set(key + suffix, 1), set.add(key + suffix));
    const cut = i => text.slice(20 * i, 20 * i + 20);
    const keys = lockstep(3000, cut, add("a"), add("b"), key => /-$/.test(key));
    same(map.size, 3 * keys.length + 1);
    same(set.size, 2 * keys.length + 1);
    keys.forEach((_, i) => same(map.get(cut(i)), 1));
  },
  literalsOfData() {
    const make = () => ({ id: 1, list: [], rows: [{ n: 1, list: [] }, { n: 2, list: [] }, { n: 3, list: [] }, { n: 4, list: [] }, { n: 5, list: [] }, { n: 6, list: [] }, { n: 7, list: [] }, { n: 8, list: [] }], inner: { list: [], words: ["if", "do", "for", "let", "new", "try", "var", "case", "else", "enum", "null", "this", "true", "void", "with", "break", "catch"] } }); // prettier-ignore
    const fill = box => {
      Atomics.compareExchange(box, "data", null, make());
      const { list, inner } = box.data;
      for (let n = 0; n < 4; n++) (list.push(n), inner.list.push(n + 0.5));
      same(inner.words.indexOf(hidden("void")), 13);
      inner.words.push("more");
      same(many.a + many.e + many.j, 16);
    };
    for (const { data } of lockstep(1000, () => ({ data: null }), fill, fill, fill)) {
      same([data.list.length, data.inner.list.length, data.inner.words.length].join(), "12,12,20");
    }
  },
  restrictedObject() {
    class Stamp extends class { constructor(object) { return object; } } { lazy = 3; } // prettier-ignore
    class Other extends class { constructor(object) { return object; } } { extra = 3; } // prettier-ignore
    const object = { first: 0, lazy: 0 };
    object[hidden("extra")] = object[0] = 0;
    Thread.restrict(object);
    new Stamp(toValue(object));
    const key = { toString: () => "0" };
    const [nameOfField, nameOfOther, nameOfNothing] = ["first", "extra", "none"].map(text => ({
      toString: () => text,
    }));
    const ask = name => [name in object, Object.hasOwn(object, name), Reflect.has(object, name)].join();
    const valuesOf = text => text.replace(/\w+/g, name => object[name]);
    for (let n = 0; n < 50; n++) {
      same(
        [nameOfField, nameOfOther, nameOfNothing].map(ask).join(),
        "true,true,true,true,true,true,false,false,false",
      );
      same(valuesOf("first extra"), "0 0");
    }
    new Thread(() => {
      for (const use of [
        () => object.lazy,
        () => new Stamp(object),
        () => new Other(object),
        () => toValue(object),
        () => object[key],
        () => key in object,
        () => nameOfField in object,
        () => nameOfOther in object,
        () => nameOfNothing in object,
        () => Object.hasOwn(object, nameOfField),
        () => Object.hasOwn(object, nameOfOther),
        () => Reflect.has(object, nameOfField),
        () => Reflect.has(object, nameOfOther),
        () => valuesOf("extra"),
        () => valuesOf("first"),
        () => object[hidden("0")],
        () => (object[hidden("0")] = 1),
        () => Object.getOwnPropertyDescriptors(object),
      ]) {
        for (let n = 0; n < 50; n++) same(nameOfError(use), "ConcurrentAccessError");
      }
    }).join();
    same(JSON.stringify(object), `{"0":0,"first":0,"lazy":3,"extra":0}`);
  },
  restrictedObjectOfEngine() {
    // No literal has these names, so that the objects are the engine's own.
    const text = hidden('{"stored":1,"kept":2}');
    const objects = {
      parsed: JSON.parse(text),
      cloned: structuredClone(JSON.parse(text)),
      withoutPrototype: Object.assign(Object.create(null), JSON.parse(text)),
    };
    const key = hidden("stored");
    const changes = {
      byName: (object, value) => (object.stored = value),
      byKey: (object, value) => (object[key] = value),
      byAssign: (object, value) => Object.assign(object, { stored: value }),
      byReflect: (object, value) => Reflect.set(object, "stored", value),
      byDefinition: (object, value) => Object.defineProperty(object, "stored", { value }),
      byAddition: (object, value) => (object.added = value),
      byDelete: object => delete object.kept,
    };
    for (const object of Object.values(objects)) Thread.restrict(object);
    const missed = new Thread(() => {
      const missed = [];
      for (const [nameOfObject, object] of Object.entries(objects)) {
        for (const [nameOfChange, change] of Object.entries(changes)) {
          const errors = new Set();
          for (let n = 0; n < 50; n++) errors.add(nameOfError(() => change(object, n)));
          if ([...errors].join() !== "ConcurrentAccessError") missed.push(`${nameOfObject} ${nameOfChange}`);
        }
      }
      return missed.join();
    }).join();
    same(missed, "");
    for (const object of Object.values(objects)) {
      same(JSON.stringify(object), `{"stored":1,"kept":2}`);
      for (const change of Object.values(changes)) {
        for (let n = 0; n < 50; n++) change(object, n);
      }
      same(JSON.stringify(object), `{"stored":49,"added":49}`);
    }
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
