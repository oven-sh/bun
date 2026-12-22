// Numbers that stay boxed between a sum and the key it makes.
class Table {
  constructor(list, base) {
    this.list = list;
    this.base = base;
    this.last = -1;
  }
  at(step) {
    return this.list[this.base + step];
  }
  sum(other) {
    return this.list[this.base + other.base];
  }
  set(other, value) {
    this.list[this.base - other.base] = value;
  }
  walk(text) {
    let found = 0;
    let lead = this.last;
    for (let i = 0; i < text.length; i++) {
      let code = text.charCodeAt(i);
      if (lead !== -1) {
        code = 65 + (lead - 65) * 2 + (code - 65);
        lead = -1;
      } else if (code < 67) {
        lead = code;
        continue;
      }
      const entry = this.list[code];
      if (typeof entry === "number") found += entry;
      else if (typeof entry === "object" && entry) found += entry[code + this.base] ?? 1;
    }
    this.last = lead;
    return found;
  }
}
const make = kind =>
  kind === "list"
    ? Array.from({ length: 200 }, (_, i) => (i % 7 ? i : { 70: 3, 71: i }))
    : kind === "bytes"
      ? new Uint8Array(200).fill(9)
      : Object.fromEntries(Array.from({ length: 200 }, (_, i) => [i, i]));
for (const kind of ["list", "bytes", "record", "list"]) {
  const table = new Table(make(kind), 3);
  const other = new Table(make(kind), kind === "record" ? 0.5 : 1);
  console.log(
    kind,
    String(table.at(2)),
    String(table.sum(other)),
    table.walk("ABCDEABzzACxyA"),
    table.last,
    table.walk("BQ"),
  );
  other.set(table, 5);
  table.set(other, 6);
  other.base = table.base = NaN;
  console.log(String(table.at(1)), String(other.sum(table)), Object.keys(other.list).length);
}

const START = -10;
function Encoder(tables, sequences, spare) {
  this.tables = tables;
  this.sequences = sequences;
  this.spare = spare;
  this.lead = -1;
  this.sequence = undefined;
}
Encoder.prototype.write = function (text) {
  const bytes = Buffer.alloc(text.length * 3);
  let lead = this.lead;
  let sequence = this.sequence;
  let next = -1;
  let i = 0;
  let j = 0;
  while (true) {
    let code;
    if (next === -1) {
      if (i == text.length) break;
      code = text.charCodeAt(i++);
    } else {
      code = next;
      next = -1;
    }
    if (code >= 0xd800 && code < 0xe000) {
      if (code < 0xdc00) {
        if (lead === -1) {
          lead = code;
          continue;
        }
        lead = code;
        code = -1;
      } else if (lead !== -1) {
        code = 0x10000 + (lead - 0xd800) * 0x400 + (code - 0xdc00);
        lead = -1;
      } else code = -1;
    } else if (lead !== -1) {
      next = code;
      code = -1;
      lead = -1;
    }
    let found = -1;
    if (sequence !== undefined && code != -1) {
      let result = sequence[code];
      if (typeof result === "object") {
        sequence = result;
        continue;
      }
      if (typeof result === "number") found = result;
      else if (result == undefined) {
        result = sequence[-1];
        if (result !== undefined) {
          found = result;
          next = code;
        }
      }
      sequence = undefined;
    } else if (code >= 0) {
      const table = this.tables[code >> 8];
      if (table !== undefined) found = table[code & 0xff];
      if (found <= START) {
        sequence = this.sequences[START - found];
        continue;
      }
      if (found == -1 && this.spare) {
        found = this.spare.bytes[0] + (code - this.spare.first[0]);
        bytes[j++] = 0x81 + Math.floor(found / 12600);
        found = found % 12600;
        bytes[j++] = 0x30 + found;
        continue;
      }
    }
    if (found === -1) found = 63;
    if (found < 0x100) bytes[j++] = found;
    else {
      bytes[j++] = found >> 8;
      bytes[j++] = found & 0xff;
    }
  }
  this.lead = lead;
  this.sequence = sequence;
  return bytes.slice(0, j);
};
const row = Array.from({ length: 256 }, (_, i) =>
  i === 66 ? -10 : i === 67 ? -11 : i === 68 ? -1 : i === 69 ? -12 : i * 3,
);
const encoder = new Encoder([row, undefined, row], [{ 65: 300, 66: 7, "-1": 8 }, { 67: { 68: 9 } }], undefined);
console.log(
  encoder.write("ABACCDBZE\u0205\ud83d\ude00x\ud83dq").toString("hex"),
  encoder.write("hello").toString("hex"),
);
const spare = new Encoder([row], [{}], { bytes: [12345.5], first: [60] });
console.log(spare.write("DADzB").toString("hex"));
