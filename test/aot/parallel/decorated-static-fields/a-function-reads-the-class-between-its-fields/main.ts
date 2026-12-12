function mark(..._args: unknown[]) {}
function replace(Class: any): any { return class Replaced extends Class {}; }
function read() { return `${A.name} ${A.before} ${A.after}`; }
export default class A {
  static first = read();
  static before = 1;
  @mark static seen = read();
  static after = 2;
}
console.log(A.first, A.seen, read());
for (let i = 0; i < 2; i++) {
  const make = () => new B();
  @replace class B {
    id = i;
    @mark static instance = make();
  }
  console.log(B.instance.constructor.name, B.instance.id, make().constructor.name);
}
