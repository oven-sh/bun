// A loop that tests a missing property keeps that it is missing, until an object on the chain gets it. https://github.com/oven-sh/bun/issues/51837
// COUNT: operation:operationAOTFillSiteAnswers <= 50
// STATISTIC: SiteCachedReadsGrouped = 7
// STATISTIC: SiteCachedReadGroupsEmitted = 6
const rounds = JSON.parse("2000") | 0;

function equals(list) {
  let count = 0;
  for (let i = 0; i < rounds; i++) if (list[i & 1].tag === 1) count++;
  return count;
}
function isTruthy(list) {
  let count = 0;
  for (let i = 0; i < rounds; i++) {
    const row = list[i & 1];
    count = (count + row.n) | 0;
    if (row.tag) count++;
  }
  return count;
}
function hasType(list) {
  let count = 0;
  for (let i = 0; i < rounds; i++) {
    // Only here do two reads share a group.
    const { n, tag } = list[i & 1];
    count = (count + n) | 0;
    if (typeof tag === "number") count++;
  }
  return count;
}
function switches(list) {
  let count = 0;
  for (let i = 0; i < rounds; i++) {
    const row = list[i & 1];
    count = (count + row.n) | 0;
    switch (row.tag) {
      case 1:
        count += 1;
        break;
      case 2:
        count += 20;
        break;
      case 3:
        count += 300;
    }
  }
  return count;
}
const answers = list => [equals(list), isTruthy(list), hasType(list), switches(list)].join();
const lay = (holder, name, descriptor) =>
  Object.defineProperty(holder, JSON.parse(`"${name}"`), { configurable: true, ...descriptor });

// Each change gets a chain of its own, on which the loops have just found the name missing.
function change(label, deed) {
  const [list, middle, top] = JSON.parse('[[{"n":1},{"n":2}], {}, {}]');
  Object.setPrototypeOf(middle, top);
  for (const row of list) Object.setPrototypeOf(row, middle);
  const before = answers(list);
  deed(list, middle, top);
  console.log(label, before, answers(list));
}

let reads = 0;
change("laid at the top", (list, middle, top) => lay(top, "tag", { value: 1 }));
change("a getter", (list, middle) => lay(middle, "tag", { get: () => (reads++, 2) }));
change("assigned", (list, middle) => (middle.tag = 3));
change("another prototype", (list, middle) => Object.setPrototypeOf(middle, JSON.parse('{"tag":1}')));
change("one has its own", list => (list[0].tag = 1));
change("beside a property that lies out of line", (list, middle) => {
  for (let at = 0; at < 2; at++) {
    const row = Object.setPrototypeOf(JSON.parse("{}"), middle);
    for (let i = 0; i < 12; i++) row["more" + i] = i;
    row.n = at + 5;
    list[at] = row;
  }
});
console.log("reads", reads);
