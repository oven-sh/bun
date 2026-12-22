// A constant object of strings that is written, directly, by a function that gets it or out of a list, names other fields from then on.
const direct = { a: "x" };
const handed = { a: "x" };
const kept = { a: "x" };
const list = [kept];
class Holder {
  constructor() {
    this.x = 1;
    this.y = 2;
  }
  byDirect(key) {
    this[direct[key]] = "laid";
    return this;
  }
  byHanded(key) {
    this[handed[key]] = "laid";
    return this;
  }
  byKept(key) {
    this[kept[key]] = "laid";
    return this;
  }
}
const change = table => {
  table.a = "y";
};
const show = holder => console.log(holder.x, holder.y);
const showAll = () => [new Holder().byDirect("a"), new Holder().byHanded("a"), new Holder().byKept("a")].forEach(show);
showAll();
direct.a = "y";
change(handed);
list[0].a = "y";
showAll();
