var Maker = {
  create(members) {
    function Made() {}
    Made.prototype = members;
    return Made;
  },
};
var First = Maker.create({
  value() {
    return 1;
  },
});
var Second = Maker.create({
  start: 4,
  value: function () {
    return this.start;
  },
  other() {
    return this.value() + 1;
  },
});
console.log(new First().value(), new Second().value(), new Second().other());
console.log(new First() instanceof First, new First() instanceof Second, First.name, First === Second);
exports.kinds = [typeof First, typeof Second.prototype.other];
