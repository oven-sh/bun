type Entry = { name: string; toJSON?: () => string };
function entry(name: string, custom: boolean): Entry {
  let work = 0;
  for (let i = 0; i < 2; i++) work = (work + i) | 0;
  if (custom) return { name, toJSON: () => "custom " + name + work };
  return { name };
}
function write(make: () => unknown): string {
  let work = 0;
  for (let i = 0; i < 2; i++) work = (work + i) | 0;
  return work + " " + String(JSON.stringify(make()));
}
console.log(
  write(() => [
    { id: 1, owner: entry("a", false) },
    { id: 2, owner: entry("b", true) },
  ]),
);
