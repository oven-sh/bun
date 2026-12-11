// What untyped libraries do all the time, raced in a compiled program. Arguments: [case] [scale].
const scale = Number(process.argv[3] ?? 1);

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
function oneOf(actual, ...expected) {
  if (!expected.includes(actual)) throw new Error(`unexpected ${typeof actual} ${String(actual)}`);
}
function together(...fns) {
  const arrived = new Int32Array(new SharedArrayBuffer(4));
  const start = fn => {
    Atomics.add(arrived, 0, 1);
    for (let seen; (seen = Atomics.load(arrived, 0)) < fns.length;) Atomics.wait(arrived, 0, seen, 0.1);
    return fn();
  };
  return fns.map(fn => new Thread(start, fn)).map(thread => thread.join());
}
// The others run until the writer has made its turns.
function whileWriting(turns, write, ...others) {
  const done = new Int32Array(new SharedArrayBuffer(4));
  const running = new Int32Array(new SharedArrayBuffer(4));
  together(
    () => {
      try {
        while (Atomics.load(running, 0) < others.length);
        for (let i = 0; i < turns * scale; i++) write(i);
      } finally {
        Atomics.store(done, 0, 1);
      }
    },
    ...others.map(other => () => {
      Atomics.add(running, 0, 1);
      for (let i = 0; !Atomics.load(done, 0); i++) other(i);
    }),
  );
}
// The compiler loses sight of the value.
const unknown = value => Object.assign(structuredClone(JSON.parse("{}")), { value })[JSON.parse('"value"')];
const sortedKeys = object => Object.keys(object).sort().join();

class Scanner {
  pos = 0;
  constructor(text) {
    this.text = text;
  }
  next() {
    while (this.text[this.pos] === " ") this.pos++;
    const code = this.text.charCodeAt(this.pos);
    this.pos++;
    return code;
  }
}

const cases = {
  deleteFromUnknownObject() {
    class Node {
      constructor() {
        this.type = "File";
        this.parent = this;
      }
    }
    const node = new Node();
    const literal = { type: "File", parent: node, comments: "ab" };
    node.comments = "ab";
    const both = [unknown(node), unknown(literal)];
    whileWriting(
      10000,
      i => {
        const object = both[i & 1];
        delete object.parent;
        delete object.comments;
        object.comments = "ab";
        object.parent = node;
      },
      () => (oneOf(node.parent?.type, "File", undefined), oneOf(node.comments?.length, 2, undefined)),
      () => (oneOf(literal.parent?.type, "File", undefined), oneOf({ ...literal }.comments, "ab", undefined)),
      i => (oneOf(both[i & 1].parent?.type, "File", undefined), oneOf(both[i & 1].comments, "ab", undefined)),
      () => ((node.parent = literal.parent = node), (node.comments = literal.comments = "ab")),
    );
    for (const object of both) same(sortedKeys(object), "comments,parent,type");
  },

  otherTypeInGuessedField() {
    const values = unknown([-0, 0.5, 2 ** 40, "1"]);
    let scanner = new Scanner("aa");
    whileWriting(
      2000,
      i => {
        const own = new Scanner("aa");
        unknown(own).pos = values[i & 3];
        same(own.pos, values[i & 3]);
        unknown((scanner = new Scanner("aa"))).pos = values[i & 3];
      },
      () => oneOf(scanner.next(), 97, NaN),
      () => same(Object.keys(scanner).join(), "pos,text"),
    );
  },

  detach() {
    together(() => new ArrayBuffer(8).transfer());
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  cases[name]();
  console.log(name);
}
