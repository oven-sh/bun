// The compiler expects none of these changes. The first ones stop the other threads, and the rest take only the object's lock.
const [name, rounds] = [process.argv[2], Number(process.argv[3])];
const [key, count] = JSON.parse(`["value", "count"]`);

// Nothing is known of what comes out.
const opaque = detail => new CustomEvent("", { detail }).detail;
const define = (object, key, descriptor) => Object.defineProperty(opaque(object), key, descriptor);
const remove = (object, key) => delete opaque(object)[key];

function check(isRight, what) {
  if (!isRight) throw new Error(what);
}

class Item {
  #own = 0;
  count = 0;
  value = 1;
  sum() {
    let sum = 0;
    for (let i = 0; i < 16; i++) sum += this.value;
    return sum;
  }
  fill(first) {
    this.#own = first;
    for (let i = 0; i < 16; i++) this.value = first + i;
  }
}

// Each use runs on a thread with the newest item, until every item has been changed. It gets the item typed and untyped.
function race(change, ...uses) {
  const flags = new Int32Array(new SharedArrayBuffer(8));
  const items = [new Item()];
  let current = items[0];
  const untyped = opaque({ current });
  const users = uses.map(
    use =>
      new Thread(() => {
        let sum = 0;
        Atomics.add(flags, 0, 1);
        for (let turn = 2; !Atomics.load(flags, 1); turn++) sum += use(current, untyped.current, turn & 0xfffff) ?? 0;
        return sum;
      }),
  );
  const results = [];
  try {
    while (Atomics.load(flags, 0) < users.length);
    for (let i = 0; i < rounds; i++) {
      const item = new Item();
      items.push((untyped.current = current = item));
      for (let turns = i % 200; turns--;) Atomics.load(flags, 1);
      results.push([item, change(item)]);
    }
  } finally {
    Atomics.store(flags, 1, 1);
  }
  const sum = users.reduce((sum, thread) => sum + thread.join(), 0);
  return { results, sum, counted: items.reduce((sum, item) => sum + item.count, 0) };
}

// An error takes longer than many turns, so each gives up on an item after its first.
function untilRefused(use) {
  let refused;
  return (item, any, turn) => {
    try {
      if (item !== refused) return use(item, any, turn);
    } catch (error) {
      check(error instanceof TypeError && /read-?only|writable/.test(error.message), error);
      refused = item;
    }
  };
}
const stores = [
  (item, _, turn) => item.fill(turn),
  (_, any, turn) => void (any.value = turn),
  (_, any, turn) => void (any[key] = turn),
];
const additions = [
  item => (Atomics.add(item, "count", 1), 1),
  (_, any) => (Atomics.add(any, "count", 1), 1),
  (_, any) => (Atomics.load(any, count), Atomics.add(any, count, 1), 1),
];

const cases = {
  "a field that becomes a getter is always there"() {
    for (const read of [
      item => item.value === 1 && item.sum() === 16,
      (_, any) => any.value === 1 && any[key] === 1,
      (item, any) => "value" in item && key in any && Object.hasOwn(item, "value"),
      (item, any) => ({ ...item }).value === 1 && Object.assign({}, any).value === 1,
      item => JSON.stringify(item) === `{"count":0,"value":1}` && Object.values(item)[1] === 1,
    ]) {
      const use = (item, any) => check(read(item, any), read);
      race(item => define(item, key, { get: () => 1 }), use, use, use);
    }
  },
  "a deleted field is read as its value or as absent"() {
    race(
      item => remove(item, key),
      item => check([16, NaN].includes(item.sum()), "sum"),
      (item, any) => check((item.value ?? 1) === 1 && (any.value ?? 1) === 1 && (any[key] ?? 1) === 1, "read"),
      item => check(({ ...item }.value ?? 1) === 1 && Object.values(item).every(value => value <= 1), "copy"),
    );
  },
  "a field that is stored while it is deleted is listed if it is there"() {
    for (const [item] of race(item => remove(item, key), ...stores).results)
      check(Object.keys(item).join() === (item.value === undefined ? "count" : "count,value"), "listed");
  },
  "no store gets past the accessor that replaces a deleted field"() {
    const change = item => (remove(item, key), define(item, key, { get: () => -1, set() {} }));
    for (const [item] of race(change, ...stores).results) check(item.value === -1, "stored");
  },
  "no store follows a definition"() {
    const change = item => define(item, key, { value: -1, writable: false });
    for (const [item] of race(change, ...stores.map(untilRefused)).results) check(item.value === -1, "stored");
  },
  "no store follows a freeze"() {
    const change = item => Object.freeze(opaque(item))[key];
    for (const [item, last] of race(change, ...stores.map(untilRefused)).results) check(item.value === last, "stored");
  },
  "no store is lost to a definition"() {
    const { sum, counted } = race(
      item => define(item, count, { enumerable: false }),
      item => (item.count++, 1),
    );
    check(sum === counted, "lost");
  },
  "no addition is lost to a definition"() {
    const { sum, counted } = race(item => define(item, count, { enumerable: false }), ...additions);
    check(sum === counted, "lost");
  },
  "no addition follows a freeze"() {
    const { results, sum, counted } = race(item => Object.freeze(opaque(item))[count], ...additions.map(untilRefused));
    check(sum === counted && results.every(([item, last]) => item.count === last), "added");
  },
};
cases[name]();
console.log("ok");
