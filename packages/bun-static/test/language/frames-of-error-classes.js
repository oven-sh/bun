class Plain extends Error {
  constructor() {
    super();
  }
}
class Typed extends TypeError {
  constructor() {
    super();
  }
}
function first(C) {
  const { stack } = new C();
  return stack.split("\n")[1].split("(")[0];
}
console.log(process.argv.length > 0, first(Plain), first(Typed));
