// With "experimentalDecorators" a store to the name of the class in its body goes to the binding that the class decorator stores to.
function swap(original: any): any {
  return class Replacement extends original { static tag = "replacement"; };
}
@swap
class Branch {
  clear() { (Branch as any) = 1; return typeof Branch; }
}
const branch = new Branch();
console.log(typeof Branch, branch.clear(), typeof Branch);
