// esbuild's __toCommonJS() also copies a name that a function declared further down has added by then.
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __markAsModule = target => __defProp(target, "__esModule", { value: true });
var __export = (target, all) => {
  for (var name in all) __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if ((from && typeof from === "object") || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, {
          get: () => from[key],
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable,
        });
  }
  return to;
};
var __toCommonJS = mod => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

var first = {};
__export(first, { a: () => 1 });
var firstCopy = (addToFirst(), __toCommonJS(first));
console.log(Object.keys(firstCopy));

var second = {};
__export(second, { a: () => 1 });
var { missing = addToSecond() } = {};
var secondCopy = __toCommonJS(second);
console.log(Object.keys(secondCopy), missing);

var third = {};
var other = {};
__export(third, { a: () => 1 });
__export(other, { b: addToThird() });
var thirdCopy = __toCommonJS(third);
console.log(Object.keys(thirdCopy));

var fourth = {};
var marked = {};
__export(fourth, { a: () => 1 });
__markAsModule(marked, addToFourth());
var fourthCopy = __toCommonJS(fourth);
console.log(Object.keys(fourthCopy));

Object.defineProperty(globalThis, "holder", { get: addToFifth });
var fifth = {};
__export(fifth, { a: () => 1 });
holder.copy = __toCommonJS(fifth);
console.log(Object.keys(module.exports.copy));

function addToThird() {
  third.added = 1;
  return () => 2;
}
function addToFirst() {
  first.added = 1;
}
function addToSecond() {
  second.added = 1;
}
function addToFourth() {
  fourth.added = 1;
}
function addToFifth() {
  fifth.added = 1;
  return module.exports;
}
