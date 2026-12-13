// What an inherited function prints as names a field, once the function itself says so.
const names = { a: "x" };
class Point {
  constructor() { this.x = 1; this.y = "text"; }
  set(key, value) { this[names[key]] = value; }
  get(key) { return this[names[key]]; }
}
Object.prototype.valueOf[Symbol.toPrimitive] = () => "y";
const point = new Point();
console.log(point.get("a"), point.get(process.argv[9] ?? "valueOf"), point.get("none"));
point.set(process.argv[9] ?? "valueOf", 3);
console.log(point.y + 1, Object.keys(point).join());
