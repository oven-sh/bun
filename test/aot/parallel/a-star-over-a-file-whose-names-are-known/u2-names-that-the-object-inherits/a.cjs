"use strict";
module.exports = Object.create({
  above(a) {
    return a + 100;
  },
});
module.exports.add = function add(a, b) {
  return a + b;
};
