// A getter is defined under constructor on Date.prototype, in the middle of a loop that reads it off dates. Each read runs the getter.
const builtIn = Date;
function Clock(time) {
  this.time = time;
}
const early = new Date(0);
function named(date) {
  const found = date.constructor;
  return found === builtIn ? "the built-in" : found === Clock ? "Clock" : typeof found === "function" ? found.name : typeof found;
}
function remade(date) {
  try {
    const made = new date.constructor(1);
    return made instanceof builtIn ? "a date" : made instanceof Clock ? "a clock" : typeof made;
  } catch (error) {
    return error.constructor.name;
  }
}
const said = [];
for (let turn = 0; turn < 6; turn++) {
  if (turn === 3) Object.defineProperty(Date.prototype, "constructor", { get() { said.push("asked"); return Clock; } });
  const late = new Date(turn);
  said.push([turn, named(early), named(late), remade(early), remade(late)].join(" "));
}
console.log(said.join("\n"));
