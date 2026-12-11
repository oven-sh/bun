// Each evaluation of a class has its own members, whichever thread makes the first.
// Env: BUN_JSC_useJSThreads=1
class Root {
  describe() {
    return "root";
  }
}
const mixIn = (Parent, id) =>
  class extends Parent {
    #id = id;
    static id = id;
    static of() {
      return new this();
    }
    describe() {
      return `${this.#id} ${super.describe()}`;
    }
    ["computed" + (id & 1)]() {
      return id;
    }
  };
function constructorFunction(id) {
  function Made() {
    this.own = id;
  }
  Made.prototype = Object.create(Root.prototype);
  Made.prototype.sum = function () {
    return this.own + id;
  };
  return Made;
}

const barrier = { arrivals: 0 };
function evaluate(first) {
  Atomics.add(barrier, "arrivals", 1);
  while (barrier.arrivals < 3);
  return Array.from({ length: 200 }, (_, i) => {
    const id = first + i;
    const made = { id, Class: mixIn(mixIn(Root, -1), id), Made: constructorFunction(id) };
    if (!works(made)) throw new Error(`class ${id}`);
    return made;
  });
}
function works({ id, Class, Made }) {
  const object = Class.of();
  class Below extends Made {}
  return (
    Class.id === id &&
    object instanceof Root &&
    object.describe() === `${id} -1 root` &&
    object["computed" + (id & 1)]() === id &&
    new Made().sum() === 2 * id &&
    new Below().sum() === 2 * id
  );
}
const classes = [1000, 2000, 3000].map(first => new Thread(evaluate, first)).flatMap(thread => thread.join());

// This one is evaluated once, when there are threads.
class Late extends Root {
  static instances = 0;
  describe() {
    return "late " + super.describe();
  }
}
const checkers = [0, 1].map(
  () => new Thread(() => `${classes.filter(works).length} ${new Late().describe()} ${Late.instances}`),
);
console.log(checkers.map(thread => thread.join()).join());
