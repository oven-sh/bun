// A method that the program adds to the prototype of lists or maps reaches what they hold.
const inList = { count: 1 };
const inMap = { total: 1 };
Array.prototype[Symbol.for("nodejs.util.inspect.custom")] = function () {
  return (this[0].count = "list");
};
Map.prototype.toJSON = function (key) {
  return (this.get(1).total = "map" + key);
};
console.log([inList]);
console.log(JSON.stringify(new Map([[1, inMap]])));
console.log(inList.count + 1, inMap.total + 1);
