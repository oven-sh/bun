// With "experimentalDecorators" the body of an exported class and of a default export reads what the class decorator has returned.
function swap(original: any): any {
  return class Replacement extends original { static tag = "replacement"; };
}
export @swap class Branch {
  static tag = "original";
  static eager = Branch.tag;
  who() { return (Branch as any).tag; }
}
@swap export default class Other {
  static tag = "original";
  who() { return (Other as any).tag; }
}
console.log(new Branch().who(), Branch.eager, new Other().who());
