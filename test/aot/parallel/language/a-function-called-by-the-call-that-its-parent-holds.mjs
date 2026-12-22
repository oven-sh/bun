function Parent() {}
function init() {
  this.x = 1;
}
Parent.call = init;
Object.setPrototypeOf(init.prototype, Parent.prototype);
Object.setPrototypeOf(init, Parent);
function K() {
  init.call(this);
}
console.log(String(new K().x + 1));
