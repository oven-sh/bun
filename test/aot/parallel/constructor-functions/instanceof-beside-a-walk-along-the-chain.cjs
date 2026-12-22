"use strict";
// Every answer of instanceof is set beside a walk along the chain, while links, prototypes and constructors change.
var seed = 7;
function next(n) {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return (seed >> 8) % n;
}
function walk(value, constructor) {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return false;
  var wanted = constructor.prototype;
  if (wanted === null || (typeof wanted !== "object" && typeof wanted !== "function")) return "TypeError";
  for (var at = Object.getPrototypeOf(value); at !== null; at = Object.getPrototypeOf(at))
    if (at === wanted) return true;
  return false;
}
function ask(value, constructor) {
  try {
    return value instanceof constructor;
  } catch (error) {
    return error.name;
  }
}
var asked = 0,
  wrong = 0,
  found = 0;
function check(value, constructor) {
  var answer = ask(value, constructor);
  asked++;
  if (answer === true) found++;
  if (answer !== walk(value, constructor) && ++wrong < 10) console.log("wrong", asked, answer, constructor.label);
}
function make(label, above) {
  var made = function () {
    this[label] = 1;
  };
  made.label = label;
  made["only" + label] = label.length;
  if (above) {
    made.prototype = Object.create(above.prototype);
    made.prototype.constructor = made;
  }
  made.prototype["of" + label] = function () {
    return this[label];
  };
  return made;
}
function grow(count, depth) {
  var list = [];
  for (var i = 0; i < count; i++) {
    var above = i % depth === 0 ? null : list[i - 1];
    if (i % 7 === 5) above = list[next(list.length)];
    list.push(make("c" + i, above));
  }
  return list;
}
function askAll(constructors, values, times) {
  for (var t = 0; t < times; t++)
    for (var v = 0; v < values.length; v++)
      for (var k = 0; k < 12; k++) check(values[v], constructors[(v * 5 + k * 7 + t) % constructors.length]);
}

class A {}
class B extends A {}
class C extends B {}
class D extends C {}
class E extends D {}
var classes = [A, B, C, D, E, Object, Function, Array, Error, Map, RegExp];
var constructors = grow(300, 9).concat(classes);
var values = [
  null,
  undefined,
  1,
  "text",
  {},
  [],
  function () {},
  new Error("e"),
  new Map(),
  /r/,
  new Uint8Array(1),
  Object.create(null),
  new Proxy({}, {}),
];
for (var i = 0; i < 150; i++) values.push(new constructors[i * 2]());
for (var i = 0; i < 5; i++) values.push(new classes[i]());
values.push(Object.create(values[40]), Object.create(new Proxy(values[41], {})), new Proxy(values[42], {}));

askAll(constructors, values, 3);
console.log("as made", asked, found, wrong);

for (var round = 0; round < 60; round++) {
  var one = constructors[next(300)],
    other = constructors[next(300)],
    value = values[13 + next(150)];
  switch (round % 10) {
    case 0:
      one.prototype = Object.create(other.prototype);
      break;
    case 1:
      try {
        Object.setPrototypeOf(one.prototype, other.prototype);
      } catch (error) {
        console.log(round, error.name);
      }
      break;
    case 2:
      try {
        Object.setPrototypeOf(value, other.prototype);
      } catch (error) {
        console.log(round, error.name);
      }
      break;
    case 3:
      one.prototype = ["text", 5, null, undefined, true, Symbol.iterator][next(6)];
      break;
    case 4:
      one.prototype = other.prototype;
      break;
    case 5:
      values[13 + next(150)] = new other();
      break;
    case 6:
      try {
        Object.setPrototypeOf(one.prototype, null);
      } catch (error) {
        console.log(round, error.name);
      }
      break;
    case 7:
      one.prototype = new other();
      if (typeof Bun !== "undefined") Bun.gc(true);
      break;
    case 8:
      one.later = round;
      delete one["only" + one.label];
      break;
    case 9:
      try {
        Object.setPrototypeOf(one.prototype, new Proxy(other.prototype, {}));
      } catch (error) {
        console.log(round, error.name);
      }
      break;
  }
  askAll(constructors, values, 1);
}
console.log("changed", asked, found, wrong);

var last = constructors[20],
  held = values[30];
for (var i = 0; i < 100; i++) check(held, last);
Object.defineProperty(last, Symbol.hasInstance, {
  configurable: true,
  value: function () {
    return 1;
  },
});
console.log(held instanceof last, 5 instanceof last);
delete last[Symbol.hasInstance];
check(held, last);
console.log("at the end", asked, found, wrong);
