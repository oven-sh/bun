const name = globalThis.otherName ?? "pro" + "cess".slice(0);
const module = await import(name);
console.log(Object.keys(module).length > 0);
