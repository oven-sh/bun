// import.defer() runs a module at the first read of an export, and what awaits at its top level before that.
const lazy = await import.defer("./lazy.mjs");
console.log("loaded", lazy[Symbol.toStringTag], lazy === (await import.defer("./lazy.mjs")));
lazy.bump();
console.log(lazy.count, (await import("./lazy.mjs")).count);

const throws = await import.defer("./throws.mjs");
try {
  console.log(throws.never);
} catch (error) {
  console.log(error.message);
}
console.log((await import.defer("./cjs.cjs")).a);
console.log((await import.defer("./note.txt", { with: { type: "text" } })).default);
console.log("unread options", lazy === (await import.defer("./lazy.mjs", JSON.parse("{}"))));
console.log(String(() => import.defer("./lazy.mjs")).replaceAll(" ", ""));
