// A function reads a name off the result of an `import()` that stands behind a `throw` or an endless loop.
const show = error => console.log(error.message);

await import("./callback.mjs").catch(show);
await import("./pattern.cjs").catch(show);
await import("./hoisted.mjs").catch(show);
console.log((await import("./loop.mjs")).run());
