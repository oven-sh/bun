// What was found of a shared value by one read says nothing of the next read, and what is stored is never taken back.
// Env: BUN_JSC_useJSThreads=1
const TURNS = 100_000;
const ctl = { stop: false, started: false };

function race(name, write, read) {
  ctl.stop = ctl.started = false;
  const thread = new Thread(() => {
    for (let i = 0; !ctl.stop; i++) {
      write(i);
      ctl.started = true;
    }
  });
  while (!ctl.started);
  const wrong = read();
  ctl.stop = true;
  thread.join();
  console.log(name, wrong);
}

function valueOfTurn(i) {
  switch (i & 3) {
    case 0:
      return 1;
    case 1:
      return { one: 1 };
    case 2:
      return 1.5;
    default:
      return "1";
  }
}
function isOneOfThem(value) {
  if (typeof value === "number") return value === 1 || value === 1.5;
  return typeof value === "string" ? value.length === 1 : value.one === 1;
}

let variable = 1;
race(
  "a variable",
  i => (variable = valueOfTurn(i)),
  () => {
    let wrong = 0;
    for (let i = 0; i < TURNS; i++) if (typeof variable === "object" && !isOneOfThem(variable)) wrong++;
    return wrong;
  },
);

const holder = { value: 1 };
race(
  "a field",
  i => (holder.value = valueOfTurn(i)),
  () => {
    let wrong = 0;
    for (let i = 0; i < TURNS; i++) if (typeof holder.value === "number" && !isOneOfThem(holder.value)) wrong++;
    return wrong;
  },
);

const stepped = { count: 0 };
const ten = { valueOf: () => 10 };
race(
  "a field that is stepped",
  i => (stepped.count = i & 1 ? ten : 10),
  () => {
    let wrong = 0;
    for (let i = 0; i < TURNS; i++) if (!(++stepped.count > 10)) wrong++;
    return wrong;
  },
);

let lazy = null;
function getLazy() {
  if (lazy === null) lazy = { one: 1 };
  return lazy;
}
race(
  "a variable that was just stored",
  () => (lazy = null),
  () => {
    let wrong = 0;
    for (let i = 0; i < TURNS; i++) if ((getLazy()?.one ?? 1) !== 1) wrong++;
    return wrong;
  },
);

const position = { at: 0 };
race(
  "an index that was just compared",
  i => (position.at = i & 1 ? 1 << 28 : 1),
  () => {
    const own = [1.5, 1.5, 1.5];
    const view = new Int32Array(3);
    let wrong = 0;
    for (let i = 0; i < TURNS; i++) {
      if (position.at < own.length && (own[position.at] ?? 1.5) !== 1.5) wrong++;
      if (position.at < view.length) view[position.at] = i;
    }
    return wrong;
  },
);

let limit = 4;
race(
  "the bound of a loop over a list of its own",
  i => (limit = i & 1 ? 40 : 4),
  () => {
    const own = [1, 1, 1, 1];
    let wrong = 0;
    for (let round = 0; round < TURNS; round++)
      for (let i = 0; i < limit; i++) if (own[i] !== (i < 4 ? 1 : undefined)) wrong++;
    return wrong;
  },
);

let current = new Int32Array(4).fill(4);
const views = [current, new Int32Array(4096).fill(4096)];
race(
  "a variable that holds a view",
  i => (current = views[i & 1]),
  () => {
    let wrong = 0;
    for (let i = 0; i < TURNS; i++) if ((current[4000] ?? 4096) !== 4096) wrong++;
    return wrong;
  },
);

const list = [1];
race(
  "a list that grows, shrinks and changes its kind",
  i => (list.length > 20 ? (list.length = 0) : list.push(valueOfTurn(i))),
  () => {
    let wrong = 0;
    for (let round = 0; round < TURNS / 20; round++) {
      for (let i = 0; i < list.length; i++) if (!isOneOfThem(list[i] ?? 1)) wrong++;
      for (const value of list) if (!isOneOfThem(value ?? 1)) wrong++;
    }
    return wrong;
  },
);

class Batch {
  items = [0, 0, 0];
  replace(i) {
    this.items = [i, i, i];
  }
  isWhole() {
    const items = this.items;
    return items.length === 3 && items[0] === items[2];
  }
}
const batch = new Batch();
race(
  "a list that its field lets go of",
  i => {
    for (let j = 0; j < 100; j++) batch.replace(i + j);
  },
  () => {
    let wrong = 0;
    for (let i = 0; i < TURNS; i++) if (!batch.isWhole()) wrong++;
    return wrong;
  },
);

const mailbox = { letter: { text: "draft" } };
race(
  "a field that is stored again once its object is handed over",
  () => {
    const letter = {};
    letter.text = "draft";
    mailbox.letter = letter;
    letter.text = "final";
  },
  () => {
    let wrong = 0;
    for (let i = 0; i < TURNS; i++) if (typeof mailbox.letter.text !== "string") wrong++;
    return wrong;
  },
);

// A turn that meets something other than a number would be undone and run again.
const clock = { now: 0 };
let ticks = 0;
function tick(values) {
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    clock.now++;
    ticks++;
    sum += values[i].weight * 2;
  }
  return sum;
}
race(
  "counters that only rise",
  () => tick([{ weight: 1 }, JSON.parse('{"other":1,"weight":"1"}')]),
  () => {
    let wrong = 0;
    for (let i = 0, lastNow = 0, lastTicks = 0; i < TURNS * 10; i++) {
      const now = clock.now;
      const count = ticks;
      if (now < lastNow || count < lastTicks) wrong++;
      lastNow = now;
      lastTicks = count;
    }
    return wrong;
  },
);
