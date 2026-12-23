// A literal is stored as the prototype of what a member held before a new function was stored into it.
const space = { Point: 1 };
const before = space.Point;
space.Point = function () {
  this.x = 1;
};
before.prototype = {
  m() {
    return 1;
  },
};
console.log(typeof new space.Point().m);

var current = {};
function define() {
  const older = current;
  current = {};
  current.Line = function () {
    this.y = 1;
  };
  older.Line.prototype = {
    n() {
      return 1;
    },
  };
}
try {
  define();
} catch (error) {
  console.log(error.name);
}
console.log(typeof new current.Line().n);
module.exports = 1;
