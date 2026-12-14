// With "experimentalDecorators" a name of the class in its body reads the class decorator's result of its own activation.
function swap(tag: string) {
  return (original: any): any => class Replacement extends original { static tag = tag; };
}
function make(tag: string) {
  @swap(tag)
  class Branch {
    static tag = "original";
    static eager = Branch.tag;
    who() { return (Branch as any).tag + " " + Branch.eager; }
  }
  return new Branch();
}
const made: any[] = [];
for (let turn = 0; turn < 300; turn++) {
  @swap("turn " + turn)
  class Leaf {
    who() { return (Leaf as any).tag; }
  }
  made.push(new Leaf(), make("call " + turn));
}
const said = made.map((one) => one.who());
console.log(said[0], said[1], said[598], said[599], new Set(said).size);
