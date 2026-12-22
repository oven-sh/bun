// More questions under a key from outside that names a field nothing has used: Object.hasOwn, `in` through an object below, super[key], and the lookup that replace() makes before it calls a callback that reads a table. Only the first question under a name meets it without an atom, so every name is asked once: each question has a field and a key of its own.
// Env: K1=fieldForHasOwn
// Env: K2=fieldAskedBelowWithIn
// Env: K3=fieldReadThroughSuper
// Env: K4=fieldAlpha fieldBeta
const forHasOwn = { fieldForHasOwn: 3 };
const below = { fieldAskedBelowWithIn: 3 };
const above = { fieldReadThroughSuper: 3 };
const names = { fieldAlpha: "A", fieldBeta: "B" };
const reader = { __proto__: above, read(key) { return super[key]; } };
console.log(Object.hasOwn(forHasOwn, process.env.K1), process.env.K2 in Object.create(below), reader.read(process.env.K3));
console.log(process.env.K4.replace(/[a-zA-Z]+/g, name => names[name]));
