// A position that an object keeps as a number is the key of reads and stores on values of which nothing is known.
// Env: KIND=list
const log = (...values) =>
  console.log(
    ...values.map(value =>
      Object.is(value, -0) ? "-0" : typeof value === "object" ? JSON.stringify(value) : String(value),
    ),
  );
class Reader {
  constructor(source) {
    this.source = source;
    this.position = 0;
  }
  step(by) {
    this.position += by;
    return this;
  }
  move(to) {
    this.position = +to;
    return this;
  }
  read() {
    return this.source[this.position];
  }
  take() {
    return this.source[this.position++];
  }
  word() {
    const source = this.source;
    let position = this.position;
    let value = source[position] & 127;
    if (source[position++] < 128) {
      this.position = position;
      return value;
    }
    value |= (source[position] & 127) << 7;
    if (source[position++] < 128) {
      this.position = position;
      return value;
    }
    value |= (source[position] & 127) << 14;
    position++;
    this.position = position;
    return value;
  }
  put(value) {
    this.source[this.position++] = value;
    return this;
  }
  sum(end) {
    let total = 0;
    for (let i = this.position; i < end; i += 1) total += this.source[i] | 0;
    return total;
  }
  fill(end, value) {
    for (let i = this.position; i < end; i += 0.5) this.source[i] = value;
  }
}
const bytes = [1, 200, 3, 129, 130, 4, 127, 255, 255, 255, 9, 0];
const sources = {
  buffer: () => Buffer.from(bytes),
  view: () => new Uint8Array(bytes),
  wide: () => new Float64Array(bytes),
  list: () => [...bytes],
  holes: () => {
    const list = [...bytes];
    delete list[2];
    list["-1"] = "below";
    list["0.5"] = "half";
    return list;
  },
  doubles: () => bytes.map(value => value + 0.5),
  record: () =>
    Object.assign(
      { "-1": "below", "0.5": "half", NaN: "none", Infinity: "all", undefined: "nothing", 4294967296: "far" },
      bytes,
    ),
  text: () => String.fromCharCode(...bytes),
  watched: () =>
    new Proxy([...bytes], {
      get: (target, key) => (typeof key === "string" && key !== "length" ? key + ":" + target[key] : target[key]),
    }),
};
for (const kind of [...Object.keys(sources), process.env.KIND]) {
  const reader = new Reader(sources[kind]());
  log(kind, reader.read(), reader.take(), reader.word(), reader.word(), reader.word(), reader.position);
  for (const to of [0, -0, 2, -1, 0.5, NaN, Infinity, 4294967296, 2147483647, 2147483648, 1e300, "3", undefined, null])
    log(String(to), reader.move(to).read());
  log(reader.move(2).sum(11), reader.move(0.5).sum(3));
}
for (const kind of ["buffer", "view", "wide", "list", "holes", "doubles", "record"]) {
  const reader = new Reader(sources[kind]());
  reader.move(1).put(7).put(300).put(-1).put(1.5).put("8");
  for (const to of [-0, -1, 0.5, NaN, 4294967296, 40]) reader.move(to).put(6);
  reader.move(5).fill(7, 5);
  log(
    kind,
    Object.keys(reader.source)
      .map(key => key + "=" + reader.source[key])
      .join(),
  );
}
const late = new Reader(Buffer.from(bytes));
let turns = 0;
for (let i = 0; i < 2000; i++) {
  late.move(i % 12);
  turns += late.take() + late.position;
  if (i % 100 === 0) late.source = i % 200 ? new Uint8Array(bytes) : [...bytes];
}
log(turns);
