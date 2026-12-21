// `import.meta.hot.ours` is undefined, so Bun drops the statement, and the file is an ES module: `this` is undefined at its top level.
if (import.meta.hot.ours) module.exports = 1;
console.log(this === undefined);
