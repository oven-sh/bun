// With "experimentalDecorators" a text given to eval in the body of the class reads what the class decorator has returned.
function swap(original: any): any {
  return class Replacement extends original { static tag = "replacement"; };
}
@swap
class Branch {
  who() { return eval("Branch.tag"); }
}
@swap
class Leaf {
  static eager = eval("typeof Leaf");
  who() { return eval("Leaf.tag"); }
}
console.log(new Branch().who(), Leaf.eager, new Leaf().who());
