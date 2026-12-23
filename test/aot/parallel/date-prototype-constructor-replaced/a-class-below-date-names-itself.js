// A function is stored under constructor on Date.prototype. A class below Date has a constructor of its own on its prototype, and its dates go on naming the class.
function Clock() {}
class Stamp extends Date {
  again() {
    return new this.constructor(this.getTime() + 1);
  }
}
const stamp = new Stamp(5);
const said = [];
for (let turn = 0; turn < 6; turn++) {
  if (turn === 3) Date.prototype.constructor = Clock;
  const next = stamp.again();
  said.push([turn, stamp.constructor === Stamp, next instanceof Stamp, next.getTime(), new Date(turn).constructor === Date, Object.getPrototypeOf(Stamp.prototype).constructor.name].join(" "));
}
console.log(said.join("\n"));
