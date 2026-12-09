"use strict";
const declared = () => {};
var _default = declared;
exports.default = _default;
const Kind = class {};
exports.Other = Kind;
function below() {
  const moved = () => {};
  var there = moved;
  return there;
}
(function () {
  const inPlace = () => {};
  var elsewhere = inPlace;
  exports.third = elsewhere;
})();
console.log(exports.default.name, exports.Other.name, below().name, exports.third.name);
