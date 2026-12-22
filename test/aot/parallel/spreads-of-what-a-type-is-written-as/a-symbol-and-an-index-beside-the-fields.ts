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
const mixed: any = { a: 1, b: 2 };
mixed[Symbol.for("mark")] = 5;
console.log(show(widen(mixed, 3)));
mixed[3] = 4;
mixed["1"] = 6;
console.log(show(widen(mixed, 3)));
