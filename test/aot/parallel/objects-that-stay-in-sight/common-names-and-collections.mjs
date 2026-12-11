// Printing lets nothing escape: not a list, a map or a set, and not an object with a name that the formatter reads on errors or elements.
// STATISTIC: InspectedSubjectsEscaped = 0
class Node {
  constructor(name, next) {
    this.name = name;
    this.type = process.argv[9];
    this.next = next;
    this.children = [{ key: 1, data: [1.5, 2.5] }];
  }
  length() {
    return this.children.length;
  }
}
const first = new Node("first", new Node("second", null));
console.log(first, first.length());
console.log([first]);
console.log(new Map([["key", { size: 1 }]]));
console.log(new Set([{ message: "text" }]));
console.table([{ name: "row", line: 2 }]);
console.dir([[first]], { depth: 1 });
console.log(Bun.inspect([first.next]));
console.log(Bun.inspect.table([{ name: "row", size: 2 }], ["name"]));
