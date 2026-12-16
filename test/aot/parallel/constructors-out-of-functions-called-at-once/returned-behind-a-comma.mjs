// Constructors that a function called at once returns behind a comma, as a minifier prints them, and objects created below their prototypes.
var Base = function () {
  function Base(size) {
    return this.size = size, this;
  }
  return Base.prototype.isBase = !0, Base.prototype.describe = function () { return `${this.constructor.name} of ${this.size}`; }, Base;
}();
var Table = function (Above) {
  function Table(entries) {
    return entries === void 0 ? makeTable(0, []) : makeTable(entries.length, entries);
  }
  return Above && (Table.__proto__ = Above), Table.prototype = Object.create(Above && Above.prototype), Table.prototype.constructor = Table, Table.prototype.first = function () { return this._entries[0]; }, Table;
}(Base);
var TablePrototype = Table.prototype;
TablePrototype.add = function (entry) { return makeTable(this.size + 1, [...this._entries, entry]); };
function makeTable(size, entries) {
  var table = Object.create(TablePrototype);
  return table.size = size, table._entries = entries, table.__altered = !1, table;
}
var Twice = function (Above) {
  function Twice() {}
  return Above, (Twice.prototype = Object.create(Above.prototype), Twice);
}(Base);
var Chosen = function (which) {
  function One() {}
  function Two() {}
  return One.prototype.name = "one", Two.prototype.name = "two", which ? One : Two;
}(process.argv.length > 9);
function below(constructor) {
  var made = Object.create(constructor.prototype);
  return made.size = 7, made;
}
let total = 0;
for (let i = 0; i < 300; i++) {
  let table = Table([i]);
  for (let k = 0; k < 4; k++) table = table.add(k);
  total += table.size + table.first() + (table instanceof Table) + (table instanceof Base) + table.isBase;
}
console.log(total, Table([1, 2]).describe(), Object.keys(Table()).join(), Table.prototype === Object.getPrototypeOf(Table()));
console.log(new Base(3).describe(), below(Twice).describe(), below(Chosen).name, below(Table).first === TablePrototype.first);
Table.prototype.late = 5;
console.log(Table().late, Object.create(TablePrototype).late, "late" in below(Table));
