// What an inherited function prints as names a field, once Function.prototype.toString is replaced.
const names = { a: "x" };
class Point {
  constructor() { this.x = 1; this.y = 2; }
  set(key, value) { this[names[key]] = value; }
  get(key) { return this[names[key]]; }
}
Function.prototype.toString = () => "y";
const point = new Point();
console.log(point.get(process.argv[9] ?? "valueOf") + 1);
point.set(process.argv[9] ?? "valueOf", "stored");
console.log(point.y + 1, point.get("a"), point.get("none"), Object.keys(point).join());
