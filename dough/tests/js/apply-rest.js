"use strict";
function pass(f, self, ...rest) {
  return f.apply(self, rest);
}
function shifts(...rest) {
  return rest[0].apply(rest.shift(), rest);
}
function last(n, ...rest) {
  return n === 0 ? rest.length : last.apply(undefined, [n - 1, ...rest]);
}
function again(...rest) {
  return down.apply(undefined, rest);
}
function down(n, a) {
  return n === 0 ? a : again(n - 1, a + 1);
}
function show(...all) {
  return typeof this + ":" + all.join();
}
const out = [];
for (let round = 0; round < 300; round++) {
  out.length = 0;
  for (let n = 0; n < 7; n++) out.push(pass(show, "x", ...[1, 2, 3, 4, 5, 6].slice(0, n)));
  out.push(shifts(show, 1, 2), last(3, 1, 2), pass({ apply: (self, list) => self + list.length }, 1, 2, 3), pass(Math.max, null, 1, 5, 2));
  for (const wrong of [{ __proto__: Function.prototype }, class {}, {}]) {
    try {
      pass(wrong, 1, 2);
    } catch (e) {
      out.push(e.constructor.name);
    }
  }
}
out.push(again(200000, 0));
const { apply } = Function.prototype;
Function.prototype.apply = function (self, list) {
  return "mine" + list.length;
};
out.push(pass(show, 1, 2, 3));
Function.prototype.apply = apply;
out.push(pass(show, 1, 2, 3));
console.log(out.join(" "));
