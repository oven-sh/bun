// Stores that each construction makes in a test of `if`, in the value of a variable and in front of `switch`, as minifiers write them.
function Parser(strict, opt) {
  if (!(this instanceof Parser)) return new Parser(strict, opt);
  if (this.q = this.c = "", this.limit = 10, this.encoding = null, this.opt = opt || {}, this.strict = !!strict, this.strict)
    this.noscript = !0;
  var tags = this.tags = [], first = (this.line = 0, this.column = 0);
  switch (this.state = opt ? 2 : 1, this.state) {
    case 2:
      this.named = "two";
      break;
    default:
      this.named = "one";
  }
  if (this.opt.stop) return;
  if (this.late = 1, tags.length) this.never = 1;
  for (var i = this.counted = 0; i < 2; i++) this.inLoop = i;
}
Parser.prototype.write = function (text) {
  for (let i = 0; i < text.length; i++) this.column++, this.c = text[i], this.q += this.c, this.tags.push(this.state);
  return this;
};
class Below extends Parser {
  constructor(opt) {
    if (super(!0, opt), this.below = 1, opt) this.given = opt;
    else this.other = void 0;
  }
}
function Early(opt) {
  if (opt) return this;
  if (this.a = 1, this.b = 2, !opt) this.c = 3;
}
function Throws(opt) {
  var held = this.held = opt.value, next = this.next = opt.next();
  if (this.sum = held + next, held > 5) throw new RangeError(String(this.sum));
}
const shown = object => Object.keys(object).join() + " " + JSON.stringify(object);
for (let i = 0; i < 300; i++) new Parser(i & 1, i & 2 ? { stop: i & 4 } : void 0).write("abc"), new Below(i & 1 ? { stop: 0 } : void 0).write("de");
console.log(shown(new Parser(!0).write("abc")));
console.log(shown(Parser(!1, { stop: 1 }).write("x")));
console.log(shown(new Below({ stop: 0 })), shown(new Below()));
console.log(shown(new Early(1)), shown(new Early(0)), new Early(1).b, "b" in new Early(1));
for (const opt of [{ value: 1, next: () => 2 }, { value: 9, next: () => 1 }, { value: 1 }, null]) {
  try {
    console.log(shown(new Throws(opt)));
  } catch (error) {
    console.log(error.name);
  }
}
const proto = {};
Object.defineProperty(proto, "a", { set(value) { console.log("set", value); }, get() { return "got"; } });
Early.prototype = proto;
const last = new Early(0);
console.log(shown(last), last.a, last.b);
