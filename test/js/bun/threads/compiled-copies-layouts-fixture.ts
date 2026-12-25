// @ts-nocheck
// Copies that have the layout of their source. The build has to see every use of these objects, and each source has one of two layouts.
function check(holds, what) {
  if (!holds) throw new Error(what);
}
const count = 5000;
const arrived = new Int32Array(count);
function meet(i) {
  Atomics.add(arrived, i, 1);
  for (let spins = 0; spins < 3000 && Atomics.load(arrived, i) < 3; spins++);
}
function race(...threads) {
  for (const thread of threads) thread.join();
  arrived.fill(0);
}

function onlyCopiesAreShared() {
  class Holder {
    constructor(source, i) {
      this.copy = { ...source, count: i };
    }
  }
  const holders = [];
  for (let i = 0; i < count; i++) {
    holders.push(
      new Holder(i & 1 ? { count: 0, ratio: 0.5, flag: false } : { flag: false, name: "n", ratio: 0.5, count: 0 }, i),
    );
  }
  const change = id => {
    for (let i = 0; i < count; i++) {
      meet(i);
      const copy = holders[i].copy;
      if (id === 0) ((copy.left = 1), (copy.flag = true));
      else if (id === 1) ((copy.right = 2), (copy.ratio = 1.5));
      else copy.middle = 3;
    }
  };
  race(new Thread(change, 0), new Thread(change, 1), new Thread(change, 2));
  for (const { copy } of holders) check(copy.left + copy.right + copy.middle + copy.ratio + copy.flag === 8.5, "lost");
}

function sourceGetsValueOfOtherType() {
  interface Sized {
    size: number;
    label: string;
  }
  interface Weighed {
    items: number[];
    on: boolean;
    size: number;
  }
  const sized = (i: number): Sized => ({ size: i, label: "a" });
  const weighed = (i: number): Weighed => ({ items: [i], on: true, size: i });
  class Holder {
    constructor(source: Sized | Weighed) {
      this.source = source;
    }
    copy() {
      return { ...this.source };
    }
  }
  const holders = [];
  for (let i = 0; i < count; i++) holders.push(new Holder(i & 1 ? sized(i) : weighed(i)));
  const wrong = JSON.parse('"text"');
  const change = () => {
    for (let i = 0; i < count; i++) (meet(i), (holders[i].source.size = wrong));
  };
  const read = () => {
    for (let i = 0; i < count; i++) {
      meet(i);
      for (let n = 0; n < 4; n++) {
        const copy = holders[i].copy();
        check(copy.size === i || copy.size === "text", "size");
        check(i & 1 ? copy.label === "a" && !copy.items : copy.items[0] === i && !copy.label, "layout");
      }
    }
  };
  race(new Thread(change), new Thread(read), new Thread(read));
}

function sourceGainsFields() {
  class Holder {
    constructor(source) {
      this.source = source;
    }
    copy() {
      return { ...this.source, v: "copy" };
    }
  }
  const holders = [];
  for (let i = 0; i < count; i++)
    holders.push(new Holder(i & 1 ? { u: 1, v: "v", w: 0.5 } : { w: 0.5, t: null, v: "v", u: 1 }));
  const change = () => {
    for (let i = 0; i < count; i++) {
      meet(i);
      const source = holders[i].source;
      ((source.u = 2), (source.late = { x: 1 }), (source.w = 1.5), (source.later = "later"));
    }
  };
  const read = () => {
    for (let i = 0; i < count; i++) {
      meet(i);
      for (let n = 0; n < 4; n++) {
        const copy = holders[i].copy();
        check(copy.v === "copy" && (copy.u === 1 || copy.u === 2) && (copy.w === 0.5 || copy.w === 1.5), "values");
        check(!copy.later || copy.late.x === 1, "order");
      }
    }
  };
  race(new Thread(change), new Thread(read), new Thread(read));
}

onlyCopiesAreShared();
sourceGetsValueOfOtherType();
sourceGainsFields();
console.log("done");
