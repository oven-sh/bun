const name = globalThis.otherName ?? "mod" + "ule".slice(0);
const module = await import(name);
console.log(Object.keys(module).length > 0);
