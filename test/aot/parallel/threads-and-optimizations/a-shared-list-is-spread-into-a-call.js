// Spread sees no push() or splice() half done, also where the copy that it makes is only handed to a call.
// Env: BUN_JSC_useJSThreads=1
const list = [];
let changes = 0;
let isOver = false;
const writer = new Thread(() => {
  while (!isOver) {
    const n = changes++ & 255;
    list.push(n, n, n, n, n, n, n, n, n);
    list.fill(n + 1);
    list.splice(0, 9);
  }
});

const isWhole = all => all.length === 0 || (all.length === 9 && all[0] !== undefined && all[0] === all[8]);
const alike = (a, b, c) => a === b && b === c;
const alikeBehindOne = (_, a, b, c) => a === b && b === c;
const wholeBehindOne = (_, ...all) => isWhole(all);
const callees = [
  (...all) => isWhole(all),
  (a, b, c) => a === c,
  function () {
    return isWhole(arguments);
  },
];
class Base {
  constructor(...all) {
    this.isWhole = isWhole(all);
  }
}
class Derived extends Base {
  constructor() {
    super(...list);
  }
}

function race(name, call) {
  let holds = true;
  for (let i = 0, end = changes + 2000; i < 2000 || changes < end; i++) if (!call(i)) holds = false;
  console.log(name, holds);
}
race("to parameters", () => alike(...list));
race("to parameters, behind a value", () => alikeBehindOne(0, ...list));
race("to a rest list, behind a value", () => wholeBehindOne(0, ...list));
race("to an unknown callee", i => callees[i % callees.length](...list));
race("to a constructor", () => new Base(...list).isWhole);
race("to a parent constructor", () => new Derived().isWhole);
race("to Math.max", () => !Number.isNaN(Math.max(...list)));
race("to Array.of", () => isWhole(Array.of(...list)));
isOver = true;
writer.join();
