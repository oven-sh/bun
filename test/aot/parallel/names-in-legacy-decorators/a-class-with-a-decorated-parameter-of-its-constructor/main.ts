// With "experimentalDecorators" a decorator of a parameter of the constructor can replace the class, and the body reads the replacement.
const replacements: any[] = [];
function swap(target: any, _key: any, _index: number): any {
  replacements.push(class Replacement extends target { static tag = "replacement"; });
}
function last(_original: any): any { return replacements[replacements.length - 1]; }
class Branch {
  static tag = "original";
  constructor(@swap _size: number) {}
  who() { return Branch.tag; }
}
@last
class Leaf {
  static tag = "original";
  constructor(@swap _size: number) {}
  who() { return Leaf.tag; }
}
console.log(new Branch(1).who(), new Leaf(1).who());
