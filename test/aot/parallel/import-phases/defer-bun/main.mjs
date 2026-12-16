// A statement that imports "bun" binds the Bun object. import.defer() gives the namespace, and its members work.
const bun = await import.defer("bun");
console.log(bun[Symbol.toStringTag], bun.default[Symbol.toStringTag], bun === (await import.defer("bun")));
console.log(await bun.$`echo shell`.text(), bun.peek(Promise.resolve(1)), new bun.Glob("*.js").match("a.js"));
console.log(bun === (await import.defer(process.argv.length > 0 ? "bun" : "node:path")));
