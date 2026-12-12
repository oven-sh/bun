// What a compiler does to its nodes, symbols and tables, while another thread uses them.
// Prints the name of each case that has passed. Arguments: [case] [scale].
import { edenGC } from "bun:jsc";

const scale = Number(process.argv[3] ?? 1);
// Other processors may reorder plain accesses to different properties.
const isOrdered = process.arch === "x64";

function same(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
function until(word: Int32Array, index: number, goal: number) {
  for (let spins = 0, seen; (seen = Atomics.load(word, index)) < goal; spins++) {
    if (spins > 20000) Atomics.wait(word, index, seen, 0.1);
  }
}

// The maker is in the middle of its steps when the other thread gets the object.
function intrude<T>(
  rounds: number,
  make: () => T,
  step: (o: T, i: number) => void,
  visit: (o: T) => void,
  check: (o: T) => void,
) {
  const word = new Int32Array(new SharedArrayBuffer(256));
  let object: T;
  let failure: unknown;
  const guarded = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      failure ??= error;
    }
  };
  const other = new Thread(() => {
    for (let round = 1; round <= rounds * scale; round++) {
      until(word, 0, round);
      guarded(() => visit(object));
      Atomics.add(word, 32, 1);
    }
  });
  for (let round = 1; round <= rounds * scale; round++) {
    const made = (object = make());
    Atomics.store(word, 0, round);
    guarded(() => {
      for (let i = 0; i < 2000 && (i & 15 || Atomics.load(word, 32) < round); i++) step(made, i);
    });
    until(word, 32, round);
    guarded(() => check(made));
  }
  other.join();
  if (failure) throw failure;
}

class Expression {
  pos: number;
  declare mark: number;
  declare right: string;
  declare operator: string;
  declare left: string;
  constructor(pos: number) {
    this.pos = pos;
  }
}
class Parser {
  latest: Expression | undefined = undefined;
  made: Expression[] = [];
  marked: Expression[] = [];
}
function createBase(parser: Parser, pos: number) {
  const node = new Expression(pos);
  parser.latest = node;
  parser.made.push(node);
  if (pos === 7) markLatest(parser);
  return node;
}
function markLatest(parser: Parser) {
  const node = parser.latest;
  if (node) node.mark = 1;
  return node;
}
function createBinary(parser: Parser, pos: number) {
  const node = createBase(parser, pos);
  node.left = "a";
  node.operator = "+";
  node.right = "b";
  return node;
}

// So many of its fields are rare that they are kept outside of the cell.
interface Binding {
  name: string;
  exported?: Binding;
  members?: Binding;
  depth?: number;
  uses?: number;
  line?: number;
  column?: number;
  width?: number;
  height?: number;
  first?: number;
  last?: number;
}
function BindingObject(this: Binding, name: string) {
  this.name = name;
  this.exported = undefined;
  this.members = undefined;
}
const newBinding = (name: string) => new (BindingObject as unknown as new (name: string) => Binding)(name);
function note(binding: Binding, what: number, given: number) {
  // An integer needs no write barrier of its own.
  const value = given | 0;
  if (what === 0) binding.last = value;
  else if (what === 1) binding.depth = value;
  else if (what === 2) binding.width = value;
  else if (what === 3) binding.uses = value;
  else if (what === 4) binding.first = value;
  else if (what === 5) binding.column = value;
  else if (what === 6) binding.height = value;
  else binding.line = value;
}
function sumOfNotes(b: Binding) {
  return (
    (b.last ?? 0) +
    (b.depth ?? 0) +
    (b.width ?? 0) +
    (b.uses ?? 0) +
    (b.first ?? 0) +
    (b.column ?? 0) +
    (b.height ?? 0) +
    (b.line ?? 0)
  );
}
function declare(binding: Binding, what: number, other: Binding) {
  if (what === 0 && !binding.exported) binding.exported = other;
  if (what === 1 && !binding.members) binding.members = other;
}
const newBindings = (count: number) => Array.from({ length: count }, (_, i) => newBinding("name" + (i & 7)));

class Export {
  binding = newBinding("name" + scale);
  sought = newBinding("name" + scale);
  isDone = false;
  isPublished = false;
}
function missesExport(state: Export, binding: Binding, sought: Binding) {
  if (binding.name === sought.name && binding.exported) return false;
  const wasDone = state.isDone;
  if (binding.name === sought.name && binding.exported) return false;
  return wasDone;
}
function missesPublishedExport(state: Export, binding: Binding, sought: Binding) {
  if (binding.name === sought.name && binding.exported) return false;
  const wasPublished = Atomics.load(state, "isPublished");
  if (binding.name === sought.name && binding.exported) return false;
  return wasPublished;
}

const names = Array.from({ length: 200 }, (_, i) => `a rather long name, number ${i}`);
function checkTable(table: Map<string, string>) {
  let count = 0;
  for (const [key, value] of table) {
    same(value, key);
    same(table.get(key), key);
    count++;
  }
  same(table.size, count);
  same([...table.keys()].length, count);
  same(names.filter(name => table.has(name)).length, count);
}

function firstKeyOf(table: Map<string, string>) {
  for (const key of table.keys()) return key;
}

class Scope {
  latest: Map<string, string> | undefined = undefined;
  tables: Map<string, string>[] = [];
  inherited = names.slice(10, 22);
}
function createTable(scope: Scope, first: string | undefined) {
  const table = new Map<string, string>();
  scope.latest = table;
  if (first) table.set(first, first);
  scope.tables.push(table);
  return table;
}
function inherit(scope: Scope, keys: string[], first: string | undefined) {
  const table = createTable(scope, first);
  for (const key of keys) table.set(key, key);
}

// Fields of such a type have slots of four bytes, if the layout has narrow ones.
const enum Small {
  Zero,
  One,
}
class Counted {
  id: Small = Small.Zero;
  uses: Small = Small.Zero;
}
const newCounters = (length: number): { id: number; uses: number }[] => Array.from({ length }, () => new Counted());

const cases: Record<string, () => void> = {
  factoryKeepsFieldsOfOthers() {
    intrude(
      300,
      () => new Parser(),
      createBinary,
      parser => {
        for (let i = 0; i < 200; i++) {
          const node = markLatest(parser);
          if (node) parser.marked.push(node);
        }
      },
      parser => {
        for (const node of parser.marked) same(node.mark, 1);
        for (const node of parser.made) {
          same(Object.keys(node).length, node.mark ? 5 : 4);
          same(node.left + node.operator + node.right, "a+b");
        }
      },
    );
  },
  oldObjectsKeepNewExtensions() {
    const old = newBindings(4000);
    for (let what = 0; what < 8; what += 2) {
      Bun.gc(true);
      const other = new Thread(() => old.forEach((binding, i) => note(binding, what, i)));
      old.forEach((binding, i) => note(binding, what + 1, i));
      other.join();
      edenGC();
      for (const binding of newBindings(4000)) for (let k = 0; k < what + 2; k++) note(binding, k, -1);
      old.forEach((binding, i) => same(sumOfNotes(binding), (what + 2) * i));
    }
  },
  undefinedFieldsKeepTheirPlaces() {
    intrude(
      200,
      () => newBindings(100),
      (bindings, i) => declare(bindings[i % 100], 0, bindings[0]),
      bindings => bindings.forEach(binding => declare(binding, 1, binding)),
      bindings => {
        for (const binding of bindings) {
          same(Object.keys(binding).join(), "name,exported,members");
          same(binding.members, binding);
        }
      },
    );
  },
  comparisonSeesNewField() {
    intrude(
      3000,
      () => new Export(),
      state => same(missesExport(state, state.binding, state.sought) && isOrdered, false),
      state => {
        declare(state.binding, 0, state.sought);
        state.isDone = true;
      },
      state => same(missesExport(state, state.binding, state.sought), false),
    );
  },
  comparisonSeesPublishedField() {
    intrude(
      3000,
      () => new Export(),
      state => same(missesPublishedExport(state, state.binding, state.sought), false),
      state => {
        declare(state.binding, 0, state.sought);
        Atomics.store(state, "isPublished", true);
      },
      state => same(missesPublishedExport(state, state.binding, state.sought), false),
    );
  },
  clearMeetsInsertions() {
    intrude(
      1000,
      () => new Map<string, string>(),
      (table, i) => {
        table.clear();
        same(table.has(names[0]), false);
        if (i & 1) table.set(names[0], names[0]);
      },
      table => {
        for (let i = 1; i < 30; i++) table.set(names[i], names[i]);
      },
      checkTable,
    );
  },
  walkGoesOnBehindClear() {
    intrude(
      20,
      () => new Scope(),
      scope => {
        const table = createTable(scope, names[0]).set(names[1], names[1]);
        let last;
        for (const key of table.keys()) {
          last = key;
          if (key !== names[1]) continue;
          table.clear();
          table.set(names[2], names[2]);
        }
        same(last, names[2]);
      },
      scope => scope.latest?.delete(names[3]),
      () => {},
    );
  },
  joinedKeysAreFound() {
    const halves = [names[0].slice(0, 14), names[0].slice(14)];
    const joined = { key: "" };
    intrude(
      500,
      () => new Map<string, string>().set(names[0], names[0]),
      table => {
        joined.key = halves[0] + halves[1];
        same(table.get(joined.key), names[0]);
        same(joined.key, names[0]);
        joined.key = halves[1] + halves[0];
        same(table.has(joined.key), false);
      },
      table => {
        for (const name of names) {
          table.set(name, name);
          const key = joined.key;
          same(table.has(key), key === names[0]);
        }
      },
      checkTable,
    );
  },
  idsAreClaimedOnce() {
    const objects = newCounters(10000);
    const started = new Int32Array(new SharedArrayBuffer(4));
    const claim = (id: number) => {
      Atomics.add(started, 0, 1);
      until(started, 0, 2);
      let claimed = 0;
      for (const object of objects) {
        if (!Atomics.compareExchange(object, "id", 0, id)) claimed++;
        for (let i = 0; i < 50; i++) Atomics.add(objects[0], "uses", 1);
      }
      return claimed;
    };
    const other = new Thread(claim, 1);
    same(claim(2) + other.join(), objects.length);
    same(objects[0].uses, 100 * objects.length);
  },
  // A slot of four bytes has these bits for undefined, null and no value.
  atomicsTellLowestIntegersFromNone() {
    const objects = newCounters(32);
    new Thread(() => {
      for (let i = 0; i < 8; i++) {
        const low = -0x80000000 + i;
        const [stored, lowered, cleared] = objects.slice(4 * i);
        same(Atomics.load(stored, "id"), 0);
        same(Atomics.store(stored, "id", low), low);
        same(stored.id, low);
        same(Atomics.exchange(lowered, "id", low + 100), 0);
        same(Atomics.sub(lowered, "id", 100), low + 100);
        same(lowered.id, low);
        cleared.id = undefined!;
        same(Atomics.load(cleared, "id"), undefined);
        same(Atomics.compareExchange(cleared, "id", low, 1), undefined);
        same(cleared.id, undefined);
      }
    }).join();
  },
  reservationHidesNoEntry() {
    intrude(
      100,
      () => new Scope(),
      (scope, i) => i < 100 && inherit(scope, scope.inherited, i % 10 ? undefined : names[8]),
      scope => {
        for (let i = 0; i < 100; i++) scope.latest?.set(names[9], names[9]);
      },
      scope => {
        for (const table of scope.tables) {
          const keys = [...table.keys()];
          same(keys.length, table.size);
          // The capacity is reserved in the word that later tells a walk how many of the first entries are deleted.
          for (const key of keys) {
            same(firstKeyOf(table), key);
            same(table.keys().next().value, key);
            table.delete(key);
          }
        }
      },
    );
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  cases[name]();
  console.log(name);
}
