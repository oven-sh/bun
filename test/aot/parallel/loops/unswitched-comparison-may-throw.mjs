// STATISTIC: BranchesUnswitched >= 1
// A comparison that is the same in every turn throws for a symbol only where the loop comes to it.
const off = Symbol("off");
function scale(list, level) {
  for (let place = 0; place < list.length; place++) {
    list[place] *= 2;
    if (level > 2) console.log("scaled", place);
  }
}
function sum(list, level) {
  let total = 0;
  for (let place = 0; place < list.length; place++) {
    total += list[place];
    if (list[place] > 100 && level > 2) console.log("large", place);
  }
  return total;
}
function sumUnderNumber(list, level) {
  let total = 0;
  for (let place = 0; place < list.length; place++) {
    total += list[place];
    if (level > 2) console.log("added", place);
  }
  return total;
}
for (const level of [0, 3, off]) {
  for (let length = 0; length < 4; length++) {
    const list = [];
    for (let place = 0; place < length; place++) list.push(place + 0.5);
    try {
      console.log(sumUnderNumber(list, length), sum(list, level));
    } catch (error) {
      console.log("sum:", error.name);
    }
    try {
      scale(list, level);
    } catch (error) {
      console.log("scale:", error.name);
    }
    console.log(list.join());
  }
}
