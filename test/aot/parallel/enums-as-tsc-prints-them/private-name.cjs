// A store under a private name is no member of an enum.
class Holder {
  #member;
  static make() {
    return (function (e) {
      e.#member = 1;
      return e;
    })({});
  }
}
try {
  console.log(Holder.make());
} catch (error) {
  console.log(error.name);
}
