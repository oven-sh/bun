console.log("SAID body of tax");
let asked = 0;
exports.rate = 2;
exports.fee = function () {
  return ++asked;
};
exports.box = { n: 0 };
