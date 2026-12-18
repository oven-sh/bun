var Maker = {};
Maker.create = function (members) {
  var Made = function (size) {
    this.size = size;
  };
  Made.prototype = members;
  return Made;
};
(function () {
  var Box = Maker.create({
    area() {
      return this.size * this.size;
    },
  });
  console.log(new Box(3).area(), Object.keys(new Box(2)).join());
})();
module.exports = Maker;
