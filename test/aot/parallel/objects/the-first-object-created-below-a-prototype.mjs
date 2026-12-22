// The first object that Object.create() makes below a prototype answers as those behind it: accessors, names it hides, changed and shared prototypes.
const above = {
  get size() {
    return this.held * 2;
  },
  set size(value) {
    this.held = value;
  },
  name() {
    return "above " + this.held;
  },
};
const other = {
  get size() {
    return "other";
  },
  name() {
    return "other " + this.held;
  },
};
const make = held => {
  const made = Object.create(above);
  made.held = held;
  return made;
};
const all = Array.from({ length: 5 }, (_, at) => make(at));
const show = label =>
  console.log(
    label,
    all
      .map(
        each =>
          String(each.size) +
          " " +
          each.name() +
          " " +
          Object.keys(each) +
          " " +
          (Object.getPrototypeOf(each) === above),
      )
      .join(" | "),
  );
for (let turn = 0; turn < 100; turn++) for (const each of all) each.size = each.size / 2 + (turn & 1 ? -1 : 1);
show("made");
Object.setPrototypeOf(all[0], other);
Object.setPrototypeOf(all[2], other);
show("below another");
Object.setPrototypeOf(all[0], above);
show("back");
Object.defineProperty(all[0], "size", { value: "own", configurable: true, enumerable: true });
all[1].name = () => "own name";
show("hidden");
delete all[0].size;
show("shown again");
Object.defineProperty(above, "size", {
  get() {
    return "redefined";
  },
  configurable: true,
});
show("redefined");
const below = Object.create(all[0]);
below.held = 9;
console.log(below.size, below.name(), Object.keys(below).join(), all[0].isPrototypeOf(below));
const first = Object.create(
  {
    get only() {
      return "only";
    },
  },
  { listed: { value: 1, enumerable: true } },
);
console.log(first.only, Object.keys(first).join(), Object.create(null) instanceof Object);
