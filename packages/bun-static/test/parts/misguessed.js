// Inlined code that would keep its operand, and an owned array that comes to the same place. With an argument, it does come.
let kept;
class Pair {
  constructor(x) {
    this.x = x;
  }
}
class Keeper {
  constructor(v) {
    kept = this.held = v;
  }
  itself() {
    return this;
  }
  get me() {
    return this;
  }
  unless(pair) {
    return new Pair(pair.x + 1).x < 0 ? 0 : this;
  }
  *each() {
    kept = this;
    yield 1;
  }
}
function byMethod(usual, text) {
  let last;
  for (let n = 0; n < 3000; n++) last = (text ? text.split(",") : usual).itself();
  return last;
}
function byGetter(usual, text) {
  let last;
  for (let n = 0; n < 3000; n++) last = (text ? text.split(",") : usual).me;
  return last;
}
function inStretch(usual, text) {
  let last;
  for (let n = 0; n < 3000; n++) last = (text ? text.split(",") : usual).unless(new Pair(n));
  return last;
}
function byGenerator(usual, text) {
  let sum = 0;
  for (let n = 0; n < 3000; n++) for (const x of (text ? text.split(",") : usual).each()) sum += x;
  return sum;
}

// The version that has been recorded has other callees.
const IS_OLD = false;
class Counter {
  constructor(v) {
    this.count = v.length;
  }
  put(v) {
    this.count += v.length;
  }
  push(v) {
    this.count += v.length;
  }
}
class Blank {
  constructor() {}
  put() {}
  push() {}
}
function inConstructor(text) {
  const Class = IS_OLD ? Keeper : text ? Counter : Blank;
  let last;
  for (let n = 0; n < 3000; n++) last = new Class([n, n]);
  return last;
}
function inBuiltin(text) {
  const list = IS_OLD ? Object.assign([], { put: [].push }) : text ? new Counter(text) : new Blank();
  for (let n = 0; n < 3000; n++) list.put([n, n]);
  return list.count;
}
function inSealedBuiltin(text) {
  const list = IS_OLD ? [] : text ? new Counter(text) : new Blank();
  for (let n = 0; n < 3000; n++) list.push([n, n]);
  return list.count;
}
class Holder {
  only() {
    return this;
  }
}
// The callee is proven, but the array lacks it. The profile has no name for a bound function.
function callOnly(o, isUsed) {
  return isUsed ? o.only() : 0;
}
function unlessLacking(_, text) {
  let last;
  for (let n = 0; n < 3000; n++) last = callOnly(text.split(","), text);
  return last;
}
setTimeout(() => {
  const [usual, text] = [new Keeper(1), process.argv.length > 2 ? "a,b," + process.argv.length : ""];
  for (let n = 0; n < 3000; n++) callOnly(IS_OLD ? { only: Number.bind() } : new Holder(), true);
  for (const f of [byMethod, byGetter, inStretch, byGenerator, unlessLacking])
    try {
      console.log(JSON.stringify([f(usual, text), kept]));
    } catch (error) {
      console.log(error.name);
    }
  console.log(JSON.stringify([inConstructor(text).count, inBuiltin(text), inSealedBuiltin(text), kept]));
});
export {};
