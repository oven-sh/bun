// With "experimentalDecorators" a static initializer that names its class reads the class as it is written, ahead of the class decorator.
function peek() { try { return typeof Branch; } catch (error) { return (error as Error).name; } }
function swap(original: any): any {
  return class Replacement extends original { static tag = "replacement"; };
}
@swap
class Branch {
  static tag = "original";
  static eager = (Branch as any).tag;
  static outside = peek();
  static later = () => (Branch as any).tag;
  static { console.log(typeof Branch, (Branch as any).tag, peek()); }
}
console.log(Branch.eager, Branch.outside, Branch.later());
