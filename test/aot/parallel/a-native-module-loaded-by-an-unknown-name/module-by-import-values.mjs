const name = globalThis.otherName ?? "mod" + "ule".slice(0);
const module = await import(name);
let read = 0;
for (const key of Object.getOwnPropertyNames(module)) {
  try {
    void module[key];
  } catch {}
  read++;
}
console.log(read > 0);
