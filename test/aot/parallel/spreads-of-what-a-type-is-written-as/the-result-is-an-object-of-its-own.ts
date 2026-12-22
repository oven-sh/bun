type State = { a: number; b: number };
function written(state: State, c: number) {
  return { ...state, c };
}
(globalThis as any).keep = written;
const widen: typeof written = (globalThis as any).keep;
(globalThis as any).literal = { a: 0, b: 0, c: 0 };
function show(value: object) {
  return Reflect.ownKeys(value)
    .map(key => {
      const d = Object.getOwnPropertyDescriptor(value, key)!;
      const held = Object.is(d.value, -0) ? "-0" : typeof d.value === "object" && d.value ? "object" : String(d.value);
      return (
        String(key) + "=" + held + (d.writable ? "w" : "") + (d.enumerable ? "e" : "") + (d.configurable ? "c" : "")
      );
    })
    .join(" ");
}
const source: State = { a: 1, b: 2 };
const wide = widen(source, 3);
wide.a = 10;
source.b = 20;
console.log(show(source), "|", show(wide), "|", show(widen(source, 4)));
delete (wide as any).b;
console.log(show(source), "|", show(wide));
