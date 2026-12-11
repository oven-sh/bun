// What a method or a getter does to its receiver while it is printed or serialized is seen by the code behind the call.
// STATISTIC: InspectedSubjectsEscaped = 0
let kept;
class Serialized {
  count = 1;
  toJSON(key) {
    this.count = "key " + key;
    return 0;
  }
}
class Converted {
  count = 1;
  toString() {
    kept = this;
    return "converted";
  }
}
class Options {
  count = 1;
  get depth() {
    this.count += 0.5;
    return 0;
  }
}
for (let turn = 0; turn < 2; turn++) {
  const serialized = new Serialized();
  console.log(serialized.count + 1, JSON.stringify([serialized]), serialized.count + 1);

  const converted = new Converted();
  console.log("%s", converted, converted.count + 1);
  kept.count = "kept";
  console.log(converted.count + 1);

  const options = new Options();
  console.dir([[1]], options);
  console.log(options.count + 1);
}
