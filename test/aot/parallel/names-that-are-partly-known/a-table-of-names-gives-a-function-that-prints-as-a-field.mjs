// What an inherited function prints as may be the name of a field. A compiled executable may throw a TypeError there instead of finding the field.
const names = { a: "x" };
class Point {
  constructor() {
    this.x = 1;
    this.y = 2;
  }
  set(key, value) {
    this[names[key]] = value;
  }
}
Function.prototype.toString = () => "y";
Object.prototype.hasOwnProperty[Symbol.toPrimitive] = () => "y";
for (const key of (process.argv[9] ?? "valueOf hasOwnProperty").split(" ")) {
  const point = new Point();
  let isRight;
  try {
    point.set(key, "stored");
    isRight = point.y === "stored" && Object.keys(point).join() === "x,y";
  } catch (error) {
    isRight = error instanceof TypeError && point.y === 2;
  }
  console.log(key, isRight);
}
const point = new Point();
point.set("a", "stored");
console.log(point.x, point.y);
