import { check, opaque } from "./check.js";

check("arguments is looked at while a loop or a callback has it", log => {
  const handler = opaque({ apply: (_, list) => list.length });
  function applies() {
    for (const each of arguments) log(each.apply(this, arguments));
  }
  function reads() {
    const all = arguments;
    for (const key of all) if ((log(arguments[key]), key === "0")) break;
  }
  function marks(key) {
    Array.prototype.forEach.call(arguments, (x, n, list) => (list.mark = n));
    log(arguments[key]);
  }
  applies(handler, handler);
  reads("1", "0", "2");
  marks("mark", 1);
});

check("arguments as the receiver of Reflect.apply", log => {
  function receives() {
    log(Array.isArray(this), this.length);
  }
  (function () {
    Reflect.apply(receives, arguments, []);
  })(1, 2);
});

check("an argument behind the last one", log => {
  function at(n) {
    return arguments[n];
  }
  const restAt = (n, ...rest) => rest[n];
  for (const n of [-1, -0, 1, 1.5, 2, 3, 4, 5, 6, 2 ** 20, 2 ** 32 + 1, NaN, "1", null])
    log(at(n), at(n, 7), at(n, 7, 8, 9, 10, 11), restAt(n, 7), restAt(n, 7, 8, 9, 10, 11));
});

check("the shortcuts of a filled array and of the rest of a pattern", log => {
  for (const count of [0, -0, 1, 5, 29, 1024, 1025, "3", null, 1.5]) {
    const list = new Array(count).fill(opaque({ count }));
    const [, first, ...rest] = (delete list[3], list);
    log(list.length, first, rest.length, 1 in rest, rest[1], rest.at(-1), rest.push(1), list.push(2));
  }
});
