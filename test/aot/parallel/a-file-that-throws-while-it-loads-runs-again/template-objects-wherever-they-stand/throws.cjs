const tag = strings => strings;
class Fields {
  own = tag`field`;
  static shared = tag`static field`;
  #hidden = tag`private field`;
  static blocks;
  static {
    Fields.blocks = tag`block`;
  }
  get hidden() {
    return this.#hidden;
  }
  get read() {
    return tag`getter`;
  }
  set written(value) {
    this.kept = tag`setter`;
  }
  [(tag`computed name`, "computed")]() {
    return tag`method`;
  }
  async later() {
    await null;
    return tag`async method`;
  }
  async *steps() {
    for (let turn = 0; turn < 2; turn++) yield tag`async generator`;
  }
}
const byDefault = (value = tag`default`) => value;
const byPattern = ({ value = tag`pattern` } = {}) => value;
const nested = () => () => () => tag`nested`;
const inTag = () => tag(tag`outer ${tag`inner`}`);
const inner = () => {
  let found;
  tag`outer ${(found = tag`inner`)}`;
  return found;
};
function makeClass() {
  return class {
    own = tag`field of a class made again`;
    static shared = tag`static field of a class made again`;
  };
}
const inTry = () => {
  try {
    throw tag`thrown`;
  } catch (error) {
    return error;
  } finally {
    tag`finally`;
  }
};
const inSwitch = value => {
  switch (value) {
    case 0:
      return tag`case`;
    default:
      return tag`case`;
  }
};
const label = value => (value ? tag`yes` : tag`no`);
const makers = [
  () => new Fields().own,
  () => Fields.shared,
  () => new Fields().hidden,
  () => Fields.blocks,
  () => new Fields().read,
  () => {
    const one = new Fields();
    one.written = 1;
    return one.kept;
  },
  () => new Fields().computed(),
  () => new Fields().later(),
  async () => {
    let last;
    for await (const one of new Fields().steps()) last = one;
    return last;
  },
  () => byDefault(),
  () => byPattern(),
  () => nested()()(),
  inTag,
  inner,
  () => new (makeClass())().own,
  () => makeClass().shared,
  inTry,
  turn => inSwitch(turn & 1),
  turn => label(turn & 1),
];
globalThis.left.push(async () => {
  const found = [];
  for (const make of makers) {
    const made = new Set();
    for (let turn = 0; turn < 30; turn++) made.add(await make(turn));
    found.push(made);
  }
  return found;
});
if (++globalThis.attempt < 3) throw new Error(`attempt ${attempt}`);
