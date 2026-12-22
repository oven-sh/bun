// Arrays of every kind are frozen, sealed or closed, and then asked which of the three they are, before and after what else befalls them.
function say(name: string, list: unknown): void {
  console.log(name, Object.isFrozen(list), Object.isSealed(list), Object.isExtensible(list));
}
function attempt(name: string, change: () => unknown): void {
  try {
    console.log(name, String(change()));
  } catch (error) {
    console.log(name, (error as Error).name);
  }
}

const pushed: number[] = [];
for (let i = 0; i < 600; i++) pushed.push(i);
const closing: Record<string, (list: any[]) => readonly any[]> = {
  freeze: list => Object.freeze(list),
  seal: list => Object.seal(list),
  preventExtensions: list => Object.preventExtensions(list),
};
const makers: Record<string, () => any[]> = {
  empty: () => [],
  integers: () => pushed.slice(),
  doubles: () => pushed.map(n => n / 2),
  strings: () => pushed.map(String),
  objects: () => pushed.map(n => ({ n })),
  lists: () => [[1], [2, [3]]],
  literal: () => [1, 2, 3],
  hole: () => [1, , 3],
  sparse: () => {
    const list: number[] = [];
    list[100_000] = 1;
    return list;
  },
  named: () => Object.assign([1, 2], { extra: 3 }),
  match: () => /(?<a>.)(.)/d.exec("xy")!,
  derived: () => new (class extends Array<number> {})(3).fill(4),
  inherits: () => Object.setPrototypeOf([1, 2], [3, 4, 5]),
  parsed: () => JSON.parse("[1, 2.5, null, {}]"),
};

for (const [name, make] of Object.entries(makers)) {
  for (const [how, close] of Object.entries(closing)) {
    const list = make();
    say(`${name} as made`, list);
    console.log(close(list) === list);
    say(`${name} after ${how}`, list);
    for (let i = 0; i < 3; i++)
      if (Object.isFrozen(list) !== (how === "freeze" || !list.length)) say(`${name} again`, list);
    attempt("store", () => (list[0] = 9));
    attempt("add", () => list.push(9));
    attempt("length", () => (list.length = 0));
    attempt("name", () => ((list as any).other = 9));
    attempt("delete", () => delete list[0]);
    attempt("sort", () => list.sort().length);
    attempt("define", () => Object.defineProperty(list, 0, { value: list[0] }) === list);
    say(`${name} after attempts`, list);
    Object.seal(list);
    say(`${name} sealed`, list);
    Object.freeze(list);
    say(`${name} frozen`, list);
    say(`${name} copied`, list.slice());
    say(`${name} spread`, [...list]);
  }
}

class Marks extends (function (list: object) {
  return list;
} as unknown as new (list: object) => object) {
  #mark = 1;
  static has(list: object): boolean {
    return #mark in list;
  }
}
const marked = Object.freeze([1, 2, 3]);
attempt("mark", () => (new Marks(marked) as object) === marked && Marks.has(marked));
say("marked", marked);

const above = Object.freeze([1, 2, 3]);
const below = Object.create(above);
say("prototype", above);
attempt("store below", () => (below[0] = 4));
attempt("define below", () => Object.defineProperty(below, 0, { value: 4 })[0]);
say("prototype", above);
say("below", below);

const lists = Object.freeze([Object.freeze([1]), [2], Object.freeze([])]);
console.log(Object.isFrozen(lists), lists.map(Object.isFrozen).join(), lists.every(Object.isSealed));
