// With "experimentalDecorators" the binding of a class is not initialized while static initializers that do not name the class run.
function peek() { try { return typeof Branch; } catch (error) { return (error as Error).name; } }
function swap(original: any): any {
  return class Replacement extends original { static tag = "replacement"; };
}
@swap
class Branch {
  static outside = peek();
  who() { return (Branch as any).tag; }
}
@swap
class Leaf {
  static outside = peekLeaf();
}
function peekLeaf() { try { return typeof Leaf; } catch (error) { return (error as Error).name; } }
console.log(Branch.outside, new Branch().who(), Leaf.outside);
