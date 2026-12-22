// Under: --aot-testing=CheckProofsAtRunTime --aot-check=Validate: a static name that is taken for absent gives the variable that takes the read no other type than undefined
globalThis.baseThatNobodyKnows = class {
  static extra = 7;
};
class Reader extends globalThis.baseThatNobodyKnows {
  constructor(text) {
    super();
    this.text = text;
    this.at = 0;
  }
  step() {
    this.at = this.at + 1;
    return this.at < this.text.length;
  }
}
let last = "none";
function tell() {
  console.log(typeof last, typeof last === "function" ? "function" : String(last));
}
function anyOf(a, b) {
  return process.argv.length > 90 ? a : b;
}
tell();

last = Reader.extra;
tell();
