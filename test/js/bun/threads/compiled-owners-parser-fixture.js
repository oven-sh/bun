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

cases[process.argv[2]]();
console.log(process.argv[2]);
