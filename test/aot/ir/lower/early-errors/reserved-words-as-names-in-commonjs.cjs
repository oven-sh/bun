// RUN: lower
// CHECK: Add

var let = 1,
  public = 2,
  static = 4;
module.exports = let + public + static;
console.log(module.exports);
