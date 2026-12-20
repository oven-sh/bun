// A method has the name of methods of built-ins and calls a built-in that writes outside of objects.
function Plain() {}
Plain.prototype.set = function () {
  performance.now();
};
class Other {
  constructor() {
    this.a = 1;
  }
  set() {}
}
function make() {
  return Object.create(Plain.prototype);
}
function read(object, times) {
  let found = "";
  for (let i = 0; i < times; i++) {
    found += typeof object.a;
    object.set();
  }
  return found;
}
for (let times = 0; times < 3; times++) console.log(read(make(), times));
