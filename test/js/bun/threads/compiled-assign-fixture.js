// Object.assign() and spread, whose fast ways give up halfway or store in an order of their own.
// Prints the name of the case if it has passed. Argument: the case.
const hidden = value => new WeakRef([value]).deref()[process.argv.length ? 0 : "x"];

// Plain accesses may be reordered. x64 keeps two loads or two stores in order, and a fence would only hide a short race.
const fenceWord = new Int32Array(new SharedArrayBuffer(4));
const isOrdered = process.arch === "x64";
function keepOrder() {
  if (isOrdered) return;
  Atomics.store(fenceWord, 0, 0);
  Atomics.load(fenceWord, 0);
}

function race(...steps) {
  const box = { isDone: false };
  const repeat = step => {
    try {
      for (let i = 0, end = performance.now() + 700; !box.isDone && (i & 63 || performance.now() < end); i++) step(i);
    } finally {
      box.isDone = true;
    }
  };
  for (const thread of steps.map(step => new Thread(repeat, step))) thread.join();
}

// No fast way takes a string for a source.
function copyBeforeString(assign) {
  const source = { kept: 1, one: 1 };
  const text = hidden("t");
  race(
    () => {
      delete source.one;
      source.other = 1;
      delete source.other;
      source.one = 1;
    },
    () => {
      const copy = assign(source, text);
      if (("one" in copy && "other" in copy) || copy.kept !== 1 || copy[0] !== "t")
        throw new Error(JSON.stringify(copy));
    },
  );
}

class Empty {}
class Instance {
  field = 1;
}

const cases = {
  sourceIsAssignedOnceToDictionary() {
    copyBeforeString((source, text) => {
      let copy;
      for (let i = 0; i < text.length; i++) copy = Object.assign(Object.create(null), source, text);
      return copy;
    });
  },
  sourceIsAssignedOnceToInstance() {
    copyBeforeString((source, text) => {
      let copy;
      for (let i = 0; i < text.length; i++) copy = Object.assign(new Instance(), source, text);
      return copy;
    });
  },
  sourceIsAssignedOnceToUnusedObject() {
    copyBeforeString((source, text) => hidden(Object.assign(new Empty(), source, text)));
  },
  publishedTargetGetsPropertiesInOrder() {
    const source = JSON.parse('{"first":1,"second":2}');
    const second = Object.keys(source)[1];
    const box = { target: { first: 0 } };
    const read = () => {
      const target = box.target;
      if (!(second in target)) return;
      keepOrder();
      if (target.first !== 1) throw new Error("the second property came first");
    };
    race(() => Object.assign((box.target = { first: 0 }), source), read, read);
  },

  newNamesAppearBetweenTheirFields() {
    const sources = ['{"one":1,"two":1,"three":1,"four":1}', '{"two":1,"one":1,"three":1,"four":1}'].map(text =>
      JSON.parse(text),
    );
    const orders = sources.map(source => Object.keys(source));
    const box = { target: { number: 0, one: 0, four: 0 } };
    const tests = [
      (object, name) => name in object,
      (object, name) => Object.hasOwn(object, name),
      (object, name) => object[name],
      (object, name) => Object.keys(object).includes(name),
    ];
    const read = turn => {
      const target = box.target;
      const has = name =>
        name === "one" ? target.one : name === "four" ? target.four : tests[(turn >> 12) & 3](target, name);
      let hasLater = false;
      for (let i = 4; i--;) {
        if (has(orders[target.number][i])) hasLater = true;
        else if (hasLater) throw new Error(orders[target.number][i] + " came late");
        keepOrder();
      }
    };
    race(i => Object.assign((box.target = { number: i & 1, one: 0, four: 0 }), sources[i & 1]), read, read);
  },

  fieldsAreCreatedInOrder() {
    const source = JSON.parse('{"start":1,"middle":1,"end":1}');
    const make = () => ({ kind: 0 });
    const box = { target: make() };
    box.target.start = box.target.middle = box.target.end = 1;
    const read = turn => {
      const target = box.target;
      if (!target.end) return;
      keepOrder();
      if (!("start" in target && target.middle && (turn & 255 || Object.keys(target).length === 4)))
        throw new Error("the last field came first");
    };
    race(() => Object.assign((box.target = make()), source), read, read);
  },

  targetIsPublishedByBuiltInMethod() {
    const source = JSON.parse('{"early":1,"late":2}');
    const late = Object.keys(source)[1];
    const targets = [{ early: 0 }];
    const read = () => {
      const target = targets[0];
      if (target && late in target && target.early !== 1) throw new Error("the second property came first");
    };
    const write = () => {
      targets.pop();
      const target = { early: 0 };
      targets.push(target);
      Object.assign(target, source);
    };
    race(write, read, read);
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
