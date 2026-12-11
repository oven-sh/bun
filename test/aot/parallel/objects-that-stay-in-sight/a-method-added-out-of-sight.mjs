// A method that is added to the prototype of lists or sets under names that the build does not know reaches what they hold.
const hidden = name => process.argv[9] ?? name;
const inList = { count: 1 };
const inSet = { total: 1 };
globalThis[hidden("Array")][hidden("prototype")][Symbol.for(hidden("nodejs.util.inspect.custom"))] = function () {
  return (this[0].count = "list");
};
new Set()[hidden("__proto__")][hidden("toJSON")] = function (key) {
  return ([...this][0].total = "set" + key);
};
console.log([inList]);
console.log(JSON.stringify(new Set([inSet])));
console.log(inList.count + 1, inSet.total + 1);
