// With "experimentalDecorators" a name of the class in its body reads what the class decorator has returned.
function swap(original: any): any {
  return class Replacement extends original { static tag = "replacement"; };
}
@swap
class Branch {
  static tag = "original";
  field = (Branch as any).tag;
  seen: string;
  constructor() { this.seen = (Branch as any).tag; }
  static make() { return new Branch(); }
  static later = () => (Branch as any).tag;
  who() { return (Branch as any).tag; }
}
const made = Branch.make();
console.log(made.who(), made.field, made.seen, Branch.later(), made instanceof Branch);
