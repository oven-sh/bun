class Base {
  size() {
    return this.count;
  }
}
class Heir extends Base {
  count = 3;
  size() {
    return super.size() + 1;
  }
}
function bindOnRead(holder, key) {
  const method = holder[key];
  Object.defineProperty(holder, key, {
    get() {
      return method.bind(this);
    },
  });
}
if (process.argv.length) bindOnRead(Base.prototype, "size");
console.log(new Heir().size());
