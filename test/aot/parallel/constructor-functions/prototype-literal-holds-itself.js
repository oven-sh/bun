// A literal that has become a prototype is stored into itself, and is used through that name.
function Query() {
  this.x = 1;
}
const members = {
  m() {
    return "called";
  },
};
Query.prototype = members;
members.fn = members;
console.log(new Query().fn.m());

new Query().fn.m = function () {
  return "replaced";
};
console.log(new Query().m());
