// Getters that the flow analysis cannot list: they come out of a place nobody sees, or there are too many of them.
const hidden: Record<string, unknown> = {};
(globalThis as any)[process.argv.length > 99 ? process.argv[9] : "makers"] = {
  plain: () => () => "plain",
  bound: () =>
    function (this: unknown) {
      return "bound";
    }.bind(null),
  native: () => Math.random,
  none: () => undefined,
};
function withUnknownGetter(kind: string): { readonly value: unknown; own: number } {
  const made = { own: 1 } as { readonly value: unknown; own: number };
  Object.defineProperty(made, "value", {
    get: (globalThis as any).makers[kind](),
    enumerable: true,
    configurable: true,
  });
  return made;
}
const plain = withUnknownGetter("plain"),
  bound = withUnknownGetter("bound"),
  native = withUnknownGetter("native"),
  none = withUnknownGetter("none");
function read(o: { readonly value: unknown }) {
  return o.value;
}
console.log(
  read(plain),
  read(bound),
  typeof read(native),
  read(none),
  Object.keys(none).join(),
  typeof Object.getOwnPropertyDescriptor(none, "value")!.get,
);

const makers: (() => number)[] = [];
makers.push(() => 0);
makers.push(() => 1);
makers.push(() => 2);
makers.push(() => 3);
makers.push(() => 4);
makers.push(() => 5);
makers.push(() => 6);
makers.push(() => 7);
makers.push(() => 8);
makers.push(() => 9);
makers.push(() => 10);
makers.push(() => 11);
makers.push(() => 12);
makers.push(() => 13);
makers.push(() => 14);
makers.push(() => 15);
makers.push(() => 16);
makers.push(() => 17);
makers.push(() => 18);
makers.push(() => 19);
makers.push(() => 20);
makers.push(() => 21);
makers.push(() => 22);
makers.push(() => 23);
makers.push(() => 24);
makers.push(() => 25);
makers.push(() => 26);
makers.push(() => 27);
makers.push(() => 28);
makers.push(() => 29);
makers.push(() => 30);
makers.push(() => 31);
makers.push(() => 32);
makers.push(() => 33);
makers.push(() => 34);
makers.push(() => 35);
makers.push(() => 36);
makers.push(() => 37);
makers.push(() => 38);
makers.push(() => 39);
makers.push(() => 40);
makers.push(() => 41);
makers.push(() => 42);
makers.push(() => 43);
makers.push(() => 44);
makers.push(() => 45);
makers.push(() => 46);
makers.push(() => 47);
makers.push(() => 48);
makers.push(() => 49);
makers.push(() => 50);
makers.push(() => 51);
makers.push(() => 52);
makers.push(() => 53);
makers.push(() => 54);
makers.push(() => 55);
makers.push(() => 56);
makers.push(() => 57);
makers.push(() => 58);
makers.push(() => 59);
makers.push(() => 60);
makers.push(() => 61);
makers.push(() => 62);
makers.push(() => 63);
makers.push(() => 64);
makers.push(() => 65);
makers.push(() => 66);
makers.push(() => 67);
makers.push(() => 68);
makers.push(() => 69);
makers.push(() => 70);
makers.push(() => 71);
makers.push(() => 72);
makers.push(() => 73);
makers.push(() => 74);
makers.push(() => 75);
makers.push(() => 76);
makers.push(() => 77);
makers.push(() => 78);
makers.push(() => 79);
const many = {} as Record<"a" | "b", number>;
function define(target: object, name: string, index: number) {
  Object.defineProperty(target, name, { get: makers[index], enumerable: true, configurable: true });
}
define(many, "a", 7);
define(many, "b", 79);
function readMany() {
  return many.a + many.b;
}
let sum = 0;
for (let i = 0; i < 1000; i++) sum += readMany();
define(many, "a", 8);
console.log(sum, readMany(), Object.keys(many).join());
