const seen = [];
function run1(place, other) {
  const list = [];
  for (let i = 0; i < 9; i++) list.push({ id: i });
  Object.defineProperty(list, 3, {
    get() {
      seen.push("getter");
      return { id: 33 };
    },
  });
  const target = place < 0 ? other : list[place];
  let visits = 0;
  let sum = 0;
  for (let t = 0; t < 7; t++) {
    sum +=
      (list.forEach(x => {
        visits++;
        return x === target;
      }),
      1);
  }
  return sum + "/" + visits + "/" + list.length;
}
function run2(place, other) {
  const list = [];
  for (let i = 0; i < 9; i++) list.push({ id: i });
  Object.defineProperty(list, 3, {
    get() {
      seen.push("getter");
      return { id: 33 };
    },
  });
  const target = place < 0 ? other : list[place];
  let visits = 0;
  let sum = 0;
  for (let t = 0; t < 7; t++) {
    if (t === 3 && !Object.isFrozen(list)) list.length = Math.min(list.length, 4);
    sum +=
      (list.forEach(x => {
        visits++;
        return x === target;
      }),
      1);
  }
  return sum + "/" + visits + "/" + list.length;
}
function run3(place, other) {
  const list = [];
  for (let i = 0; i < 9; i++) list.push({ id: i });
  Object.defineProperty(list, 3, {
    get() {
      seen.push("getter");
      return { id: 33 };
    },
  });
  const target = place < 0 ? other : list[place];
  let visits = 0;
  let sum = 0;
  for (let t = 0; t < 7; t++) {
    if (t === 3 && !Object.isFrozen(list)) list.push({ id: 100 });
    sum +=
      (list.forEach(x => {
        visits++;
        return x === target;
      }),
      1);
  }
  return sum + "/" + visits + "/" + list.length;
}
function run4(place, other) {
  const list = [];
  for (let i = 0; i < 9; i++) list.push({ id: i });
  Object.defineProperty(list, 3, {
    get() {
      seen.push("getter");
      return { id: 33 };
    },
  });
  const target = place < 0 ? other : list[place];
  let visits = 0;
  let sum = 0;
  for (let t = 0; t < 7; t++) {
    if (t === 3 && !Object.isFrozen(list)) list[0] = 0.25;
    sum +=
      (list.forEach(x => {
        visits++;
        return x === target;
      }),
      1);
  }
  return sum + "/" + visits + "/" + list.length;
}
function run5(place, other) {
  const list = [];
  for (let i = 0; i < 9; i++) list.push({ id: i });
  Object.defineProperty(list, 3, {
    get() {
      seen.push("getter");
      return { id: 33 };
    },
  });
  const target = place < 0 ? other : list[place];
  let visits = 0;
  let sum = 0;
  for (let t = 0; t < 7; t++) {
    if (t === 3 && !Object.isFrozen(list)) delete list[1];
    sum +=
      (list.forEach(x => {
        visits++;
        return x === target;
      }),
      1);
  }
  return sum + "/" + visits + "/" + list.length;
}
const out = [];
for (const [place, other] of [[0], [4], [8], [3], [2], [-1, 0.25], [-1, undefined], [-1, 100], [-1, "none"]])
  out.push(
    [run1(place, other), run2(place, other), run3(place, other), run4(place, other), run5(place, other)].join(" "),
  );
out.push(String(seen.length));
console.log(out.join("\n"));
