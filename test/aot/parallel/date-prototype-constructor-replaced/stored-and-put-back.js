// Date.prototype.constructor is replaced for some turns of a loop and then put back: the reads of each turn find what lies there then.
const builtIn = Date;
class Clock extends Date {}
const early = new Date(0);
function named(date) {
  return date.constructor === builtIn ? "the built-in" : date.constructor === Clock ? "Clock" : "another";
}
function remade(date) {
  const made = new date.constructor(1);
  return (made instanceof Clock ? "a clock " : "a date ") + made.getTime();
}
const said = [];
for (let turn = 0; turn < 9; turn++) {
  if (turn % 3 === 1) Date.prototype.constructor = Clock;
  if (turn % 3 === 2) Date.prototype.constructor = builtIn;
  said.push([turn, named(early), named(new Date(turn)), remade(early), new Clock(0).constructor === builtIn].join(" "));
}
console.log(said.join("\n"));
