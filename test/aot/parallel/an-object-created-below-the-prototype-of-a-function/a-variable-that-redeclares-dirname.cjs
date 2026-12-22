function mk() {
  return Object.create(__dirname.prototype);
}
try {
  mk();
} catch (e) {
  console.log(e.name);
}
var __dirname = function (n) {
  this.a = n;
};
console.log(mk().a);
