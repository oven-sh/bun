function List() {}
List.prototype.sum = function () {
  return this.size + this.level;
};
var ListPrototype = List.prototype;

function makeList(size, level, root, tail, owner) {
  var list = Object.create(ListPrototype);
  list.size = size;
  list.level = level;
  list.root = root;
  list.tail = tail;
  list.owner = owner;
  return list;
}

function describe(object) {
  var names = [];
  for (var name in object) if (Object.prototype.hasOwnProperty.call(object, name)) names.push(name);
  return (
    Object.keys(object).join() +
    " | " +
    names.join() +
    " | " +
    JSON.stringify(object) +
    " | " +
    (object instanceof List)
  );
}

var lists = [];
for (var i = 0; i < 2000; ++i) lists.push(makeList(i, 1, i % 3 ? [i] : undefined, null, i % 5 ? "x" : i + 0.5));
var sum = 0;
for (var list of lists) sum += list.sum();
console.log(sum, describe(lists[1]), describe(lists[15]));

lists[2].extra = 1;
delete lists[2].level;
lists[2].level = 4;
console.log(describe(lists[2]), lists[2].sum());
console.log(describe(Object.assign(new List(), lists[3])), describe({ ...lists[4] }));
console.log(describe(Object.freeze(makeList(1, 2, 3, 4, 5))));

function twice(way) {
  var list = Object.create(way ? ListPrototype : { other: 1 });
  list.owner = 1;
  list.size = 2;
  if (way) list.level = 3;
  list.size = 4;
  return list;
}
for (var k = 0; k < 4; ++k) console.log(describe(twice(k % 2)));

function attempt() {
  try {
    console.log(describe(makeList(7, 8, 9, 10, 11)));
  } catch (error) {
    console.log(error instanceof TypeError);
  }
}

var seen = [];
Object.defineProperty(ListPrototype, "root", {
  configurable: true,
  set(value) {
    seen.push(Object.keys(this).join() + "=" + value);
  },
});
console.log(describe(makeList(7, 8, 9, 10, 11)), seen.join(" "));
delete ListPrototype.root;
Object.defineProperty(ListPrototype, "tail", { configurable: true, writable: false, value: "fixed" });
attempt();
delete ListPrototype.tail;
