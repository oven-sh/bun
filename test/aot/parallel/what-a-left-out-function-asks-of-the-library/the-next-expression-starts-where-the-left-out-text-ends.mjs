// What runs begins at the very place where the text of a left-out function ends.
const name = ["from", "Entries"].join("");
const never = (from, key) => from[key],
  made = Object[name]([["a", 1]]).a;
function alsoNever(from, key) {
  return from[key];
}
console.log("EDGE", made, Object[name]([["b", 2]]).b);
