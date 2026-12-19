class Plain {}
exports.runs = Plain.runs = (Plain.runs || 0) + 1;

class WithStatics {
  static first = globalThis.attempt;
}
exports.added = [WithStatics.first, WithStatics.added];
WithStatics.added = "added";

class WithMethods {
  method() {}
}
exports.before = [WithMethods.prototype.extra, WithMethods.prototype.constructor === WithMethods];
WithMethods.prototype.extra = "extra";

class Heir extends WithMethods {}
exports.heir = [Heir.prototype.extra, Heir.prototype.own];
Heir.prototype.own = "own";

if (globalThis.attempt < 3) throw new Error(`attempt ${globalThis.attempt}`);
