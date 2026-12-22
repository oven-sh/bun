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
const once = widen({ a: 1, b: 2 }, 3);
const twice = widen(once, 4);
console.log(show(once), "|", show(twice), once === (twice as object));
let state: State = { a: 0, b: 0 };
for (let i = 0; i < 5000; i++) state = widen(state, i);
console.log(show(state));
