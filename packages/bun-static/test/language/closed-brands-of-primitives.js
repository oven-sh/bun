class Point {
  #x = 1;
  #move() {}
  static hasField(thing) {
    return #x in thing;
  }
  static hasMethod(holder) {
    return #move in holder.value;
  }
}
for (const value of [new Point(), {}, null, undefined, 7, "text", true])
  for (const check of [() => Point.hasField(value), () => Point.hasMethod({ value })])
    try {
      console.log(check());
    } catch (error) {
      console.log(error.message);
    }
