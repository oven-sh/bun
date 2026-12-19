// With "useDefineForClassFields": false, a static field without a value is not created until something stores it.
class Parent {
  static table: string = "inherited";
}
const computed = Symbol("computed");
class Child extends Parent {
  static table: string;
  static count: number;
  static ["literal"]: number;
  static [`template`]: number;
  static 0: number;
  static [computed]: number;
  static #hidden: number;
  static accessor stored: number;
  static given = #hidden in this;
  static next(): number {
    return (Child.count = (Child.count ?? 0) + 1);
  }
}
console.log(Object.keys(Child), Child.table, Child.count, Child.given, computed in Child, "stored" in Child);
console.log(Child.next(), Child.next());
Child.table = "own";
console.log(Object.keys(Child), Child.table, Parent.table);

class Single {
  private static instance?: Single;
  static get(): Single {
    return (Single.instance ??= new Single());
  }
}
console.log("instance" in Single, Single.get() === Single.get(), "instance" in Single);
