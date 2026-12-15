// What a parser in plain JavaScript does to its text, its state and its nodes, while another thread uses them.
// Prints the name of the case that has passed. Arguments: case.
const hide = new WeakRef([value => value]).deref()[process.argv.length ? 0 : "x"];

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}

function race(...steps) {
  let isDone = false;
  const repeat = step => {
    try {
      for (let i = 0, end = performance.now() + 500; !isDone && (i & 15 || performance.now() < end); i++) step(i);
    } finally {
      isDone = true;
    }
  };
  for (const thread of steps.map(step => new Thread(repeat, step))) thread.join();
}

const cases = {};

const codeAt = hide((text, position) => text.charCodeAt(position) + 0);
const checksum = hide(text => {
  let sum = 0;
  for (let i = 0; i < text.length; i++) sum = (sum * 31 + text.charCodeAt(i)) | 0;
  return sum;
});
const sumOfLengths = hide((source, count) => {
  let sum = 0;
  for (let i = 0; i < count; i++) sum += hide(source.text).length;
  return sum;
});

cases.textIsReplacedAndResolved = () => {
  const [front, back] = hide(["the first half of a text", " and the second half"]);
  const flat = [...front, ...back].join("");
  const charCodeAt = position => flat.charCodeAt(position);
  const makers = [
    () => flat,
    () => front + back,
    () => ("<" + flat + ">").slice(1, -1),
    () => ("世" + flat).slice(1),
    () => ("世" + front).slice(1) + back,
    () => new String(flat),
    () => ({ charCodeAt, length: flat.length }),
    () => Object.assign([...flat], { charCodeAt }),
  ];
  const positions = hide([0, flat.length - 1, flat.length, -1, 2 ** 31, 1.5, "2", undefined]);
  const codes = [116, 102, NaN, NaN, NaN, 104, 101, 116];
  const expected = Buffer.from(flat).reduce((sum, code) => (sum * 31 + code) | 0, 0);
  const source = hide({ text: flat });
  race(
    i => {
      const text = (source.text = makers[i % makers.length]());
      if (typeof text === "string") same(source[text], undefined);
    },
    i => {
      same(codeAt(source.text, positions[i & 7]), codes[i & 7]);
      same(checksum(source.text), expected);
      same(sumOfLengths(source, 10), 10 * flat.length);
    },
  );
};

// No node has most of these fields, so they are kept outside of the cell.
function Node(start) {
  this.type = "";
  this.start = start;
}
let latestNode = new Node(0);
const startNode = start => (latestNode = new Node(start));
const idle = new Int32Array(new SharedArrayBuffer(4));
const parse = hide(name => {
  for (let i = 0; i < 20; i++) Atomics.add(idle, 0, 1);
  return name;
});
const nodeMakers = [
  start => {
    const node = startNode(start);
    node.test = "test";
    node.body = parse("body");
    node.label = parse("label");
    node.param = parse("param");
    node.handler = parse("handler");
    return node;
  },
  start => {
    const node = startNode(start);
    node.handler = "handler";
    node.param = parse("param");
    node.label = parse("label");
    node.body = parse("body");
    node.test = parse("test");
    return node;
  },
  start => {
    const node = startNode(start);
    node.left = "left";
    node.operator = "operator";
    node.right = "right";
    node.prefix = "prefix";
    node.label = parse("label");
    return node;
  },
  start => {
    const node = startNode(start);
    node.callee = "callee";
    node.optional = "optional";
    node.property = parse("property");
    node.computed = parse("computed");
    node.body = parse("body");
    return node;
  },
];
function checkNode(node, numberOfKeys) {
  const keys = Object.keys(node).slice(2);
  same(keys.length, numberOfKeys);
  for (const key of keys) same(node[key], key);
}

cases.lateFieldsStayInPlaceForReaders = () => {
  const make = i => {
    const node = nodeMakers[i & 3](i);
    if (i % 101 === 0) checkNode(node, 5);
  };
  const read = () => {
    for (let i = 0; i < 1000; i++) {
      const { handler, param, label, body, test } = latestNode;
      if (handler !== undefined && handler !== "handler") same(handler, "handler");
      if (param !== undefined && param !== "param") same(param, "param");
      if (label !== undefined && label !== "label") same(label, "label");
      if (body !== undefined && body !== "body") same(body, "body");
      if (test !== undefined && test !== "test") same(test, "test");
    }
  };
  race(make, read, read);
};

cases.lateFieldsOfOthersAreKept = () => {
  const marked = new Set();
  nodeMakers[0](0);
  race(
    i => nodeMakers[i & 3](i),
    () => {
      const node = latestNode;
      node.comment = "comment";
      if (marked.size < 100_000) marked.add(node);
    },
  );
  for (const node of marked) checkNode(node, 6);
};

function Scanner(input) {
  this.input = input;
  this.position = hide(0);
  this.options = hide({ width: 1 });
}
const widthOf = options => (options === undefined ? 1 : options.width);
Scanner.prototype.skip = function () {
  let sum = widthOf(this.options) + this.input.charCodeAt(this.position) + widthOf(this.options);
  for (let i = 0; i < this.input.length; i++) sum += widthOf(this.options);
  return sum;
};
Scanner.prototype.nest = function (depth) {
  return widthOf(this.options) + (depth ? this.nest(depth - 1) : 0) + widthOf(this.options);
};

// The compiler does not expect that of an instance, so it is done with the reader stopped.
cases.fieldIsDeletedBetweenReads = () => {
  const remove = hide((object, key) => delete object[key]);
  const half = hide(Buffer.alloc(100, "a").toString());
  let latest = new Scanner(half);
  race(
    () => {
      const scanner = (latest = new Scanner(half + half));
      for (let i = 0; i < 100; i++) {
        same(scanner.skip(), 299);
        same(scanner.nest(20), 42);
      }
    },
    () => remove(latest, hide("options")),
  );
};

let latestMessage;
const marked = new Set();
function markLatest() {
  const message = latestMessage;
  message.mark = true;
  if (marked.size < 20_000) marked.add(message);
}
// Some have the field before the stores of their constructor, and are still their maker's.
const sometimesMark = hide(id => id % 100_000 === 7 && markLatest());
function markWhileTheyAreMade(make, keys) {
  make(0);
  race(make, markLatest);
  for (const message of marked) {
    same(message.mark, true);
    same(Reflect.ownKeys(message).map(String).sort().join(), keys);
  }
}

class Message {
  constructor(id) {
    latestMessage = this;
    sometimesMark(id);
    this.id = id;
    this.writable = true;
    this.finished = false;
  }
}
class Answer extends Message {}
class Question extends Message {}

cases.baseClassKeepsFieldsOfOthers = () => {
  markWhileTheyAreMade(i => (i & 1 ? new Answer(i) : new Question(i)), "finished,id,mark,writable");
};

cases.heirOfUnknownClassKeepsFieldsOfOthers = () => {
  class Notice extends hide(Message) {}
  markWhileTheyAreMade(i => new Notice(i), "finished,id,mark,writable");
};

const kHeaders = Symbol("headers");
const kStatus = Symbol("status");
function Reply(id) {
  latestMessage = this;
  sometimesMark(id);
  this.id = id;
  this[kStatus] = 200;
  this[kHeaders] = null;
  this.log = id;
}

cases.storesUnderSymbolsKeepFieldsOfOthers = () => {
  markWhileTheyAreMade(i => new Reply(i), "Symbol(headers),Symbol(status),id,log,mark");
};

cases[process.argv[2]]();
console.log(process.argv[2]);
