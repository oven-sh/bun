// Made by test/aot/tools/generate-lists-of-numbers.py.
function show(x: unknown): string {
  return Object.is(x, -0)
    ? "-0"
    : typeof x === "string"
      ? JSON.stringify(x)
      : typeof x === "object" && x !== null
        ? "object"
        : String(x);
}
function make(minus: number): number[] {
  const list: number[] = [];
  for (let i = 0; i < 6; i++) list.push(i);
  list.length = 2;
  return list;
}
function read(list: number[]): string {
  return [
    list.indexOf(1),
    list.indexOf(0.5),
    list.indexOf(NaN),
    list.includes(NaN),
    list.includes(-0),
    list.includes(undefined as any),
    list.lastIndexOf(1),
  ].join();
}
function safely(): string {
  try {
    return read(make(-1));
  } catch (error: any) {
    return "thrown: " + error.name;
  }
}
for (let turn = 0; turn < 3; turn++) console.log(safely());
