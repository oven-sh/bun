// In a loop, a call that may be one of Object.assign copies the first source into a new object and stores the values of the literals behind it.
// RUN: lower
// OPTIONS: builtin-modules
// CHECK: CopyObject {{*}} [assigns] @
// CHECK: PropSet {{*}} key="nested" calledBuiltin=ObjectAssign @
// CHECK: CopyObject {{*}} [assigns] @
// CHECK: PropSet {{*}} key="flat" calledBuiltin=ObjectAssign @
// CHECK: CopyObject {{*}} [assigns] @
// CHECK: PropSet {{*}} key="ofProperty" calledBuiltin=ObjectAssign @
// CHECK: CopyObject {{*}} [assigns] @
// CHECK: PropSet {{*}} key="direct" calledBuiltin=ObjectAssign @
"use strict";
var __assign = function () {
  __assign = Object.assign || function (t) { return t; };
  return __assign.apply(this, arguments);
};
function copyNested(rows, all) {
  for (const row of rows) all.push(__assign(__assign({}, row), { nested: row }));
}
function copyFlat(rows, all) {
  for (const row of rows) all.push(__assign({}, row, { flat: row }));
}
function copyWithProperty(library, rows, all) {
  for (const row of rows) all.push(library.__assign({}, row, { ofProperty: row }));
}
function copyDirectly(rows, all) {
  for (const row of rows) all.push(Object.assign({}, row, { direct: row }));
}
const rows = JSON.parse('[{"a":1}]');
const all = [];
copyNested(rows, all);
copyFlat(rows, all);
copyWithProperty({ __assign }, rows, all);
copyDirectly(rows, all);
console.log(all.length);
