// require() that is kept in a field of an object finds the files of the program.
const held = { load: require, other: name => "other " + name, count: 1 };
const inner = { deeper: { require } };
console.log(held.load("./first.cjs").name, inner.deeper.require("./second.cjs").name, held.other("./first.cjs"));

const changed = { load: require };
if (process.argv.length > 0) changed.load = name => "changed " + name;
console.log(changed.load("./first.cjs"));

function Keeper() {
  const own = { load: require };
  return { read: () => own.load("./first.cjs").count() };
}
console.log(Keeper().read(), Keeper().read());
