"use strict";
const out = [];
function say(...values) {
  out.push(values.map(v => (typeof v === "symbol" ? v.toString() : (JSON.stringify(v) ?? String(v)))).join(" "));
}
const mark = Symbol("mark");
function fill(record) {
  record.add = (a, b) => a + b;
  Object.defineProperty(record, "k0", { value: 0 });
  Object.defineProperty(record, "k1", { value: 1 });
  Object.defineProperty(record, "k2", { value: 2 });
  Object.defineProperty(record, "k3", { value: 3 });
  Object.defineProperty(record, "k4", { value: 4 });
  Object.defineProperty(record, "k5", { value: 5 });
  Object.defineProperty(record, "k6", { value: 6 });
  Object.defineProperty(record, "k7", { value: 7 });
  Object.defineProperty(record, "k8", { value: 8 });
  Object.defineProperty(record, "k9", { value: 9 });
  Object.defineProperty(record, "k10", { value: 10 });
  Object.defineProperty(record, "k11", { value: 11 });
  Object.defineProperty(record, "k12", { value: 12 });
  Object.defineProperty(record, "k13", { value: 13 });
  Object.defineProperty(record, "k14", { value: 14 });
  Object.defineProperty(record, "k15", { value: 15 });
  Object.defineProperty(record, "k16", { value: 16 });
  Object.defineProperty(record, "k17", { value: 17 });
  Object.defineProperty(record, "k18", { value: 18 });
  Object.defineProperty(record, "k19", { value: 19 });
  Object.defineProperty(record, "k20", { value: 20 });
  Object.defineProperty(record, "k21", { value: 21 });
  Object.defineProperty(record, "k22", { value: 22 });
  Object.defineProperty(record, "k23", { value: 23 });
  Object.defineProperty(record, "k24", { value: 24 });
  Object.defineProperty(record, "k25", { value: 25 });
  Object.defineProperty(record, "k26", { value: 26 });
  Object.defineProperty(record, "k27", { value: 27 });
  Object.defineProperty(record, "k28", { value: 28 });
  Object.defineProperty(record, "k29", { value: 29 });
  Object.defineProperty(record, "k30", { value: 30 });
  Object.defineProperty(record, "k31", { value: 31 });
  Object.defineProperty(record, "k32", { value: 32 });
  Object.defineProperty(record, "k33", { value: 33 });
  Object.defineProperty(record, "k34", { value: 34 });
  Object.defineProperty(record, "k35", { value: 35 });
  Object.defineProperty(record, "k36", { value: 36 });
  Object.defineProperty(record, "k37", { value: 37 });
  Object.defineProperty(record, "k38", { value: 38 });
  Object.defineProperty(record, "k39", { value: 39 });
  Object.defineProperty(record, "k40", { value: 40 });
  Object.defineProperty(record, "k41", { value: 41 });
  Object.defineProperty(record, "k42", { value: 42 });
  Object.defineProperty(record, "k43", { value: 43 });
  Object.defineProperty(record, "k44", { value: 44 });
  Object.defineProperty(record, "k45", { value: 45 });
  Object.defineProperty(record, "k46", { value: 46 });
  Object.defineProperty(record, "k47", { value: 47 });
  Object.defineProperty(record, "k48", { value: 48 });
  Object.defineProperty(record, "k49", { value: 49 });
  Object.defineProperty(record, "k50", { value: 50 });
  Object.defineProperty(record, "k51", { value: 51 });
  Object.defineProperty(record, "k52", { value: 52 });
  Object.defineProperty(record, "k53", { value: 53 });
  Object.defineProperty(record, "k54", { value: 54 });
  Object.defineProperty(record, "k55", { value: 55 });
  Object.defineProperty(record, "k56", { value: 56 });
  Object.defineProperty(record, "k57", { value: 57 });
  Object.defineProperty(record, "k58", { value: 58 });
  Object.defineProperty(record, "k59", { value: 59 });
  Object.defineProperty(record, "k60", { value: 60 });
  Object.defineProperty(record, "k61", { value: 61 });
  Object.defineProperty(record, "k62", { value: 62 });
  Object.defineProperty(record, "k63", { value: 63 });
  Object.defineProperty(record, "k64", { value: 64 });
  Object.defineProperty(record, "k65", { value: 65 });
  Object.defineProperty(record, "k66", { value: 66 });
  Object.defineProperty(record, "k67", { value: 67 });
  Object.defineProperty(record, "k68", { value: 68 });
  Object.defineProperty(record, "k69", { value: 69 });
  Object.defineProperty(record, "k70", { value: 70 });
  Object.defineProperty(record, "k71", { value: 71 });
  Object.defineProperty(record, "k72", { value: 72 });
  Object.defineProperty(record, "k73", { value: 73 });
  Object.defineProperty(record, "k74", { value: 74 });
  Object.defineProperty(record, "k75", { value: 75 });
  Object.defineProperty(record, "k76", { value: 76 });
  Object.defineProperty(record, "k77", { value: 77 });
  Object.defineProperty(record, "k78", { value: 78 });
  Object.defineProperty(record, "k79", { value: 79 });
  Object.defineProperty(record, "k80", { value: 80 });
  Object.defineProperty(record, "k81", { value: 81 });
  Object.defineProperty(record, "k82", { value: 82 });
  Object.defineProperty(record, "k83", { value: 83 });
  Object.defineProperty(record, "k84", { value: 84 });
  Object.defineProperty(record, "k85", { value: 85 });
  Object.defineProperty(record, "k86", { value: 86 });
  Object.defineProperty(record, "k87", { value: 87 });
  Object.defineProperty(record, "k88", { value: 88 });
  Object.defineProperty(record, "k89", { value: 89 });
  Object.defineProperty(record, "k90", { value: 90 });
  Object.defineProperty(record, "k91", { value: 91 });
  Object.defineProperty(record, "k92", { value: 92 });
  Object.defineProperty(record, "k93", { value: 93 });
  Object.defineProperty(record, "k94", { value: 94 });
  Object.defineProperty(record, "k95", { value: 95 });
  Object.defineProperty(record, "k96", { value: 96 });
  Object.defineProperty(record, "k97", { value: 97 });
  Object.defineProperty(record, "k98", { value: 98 });
  Object.defineProperty(record, "k99", { value: 99 });
  Object.defineProperty(record, "k100", { value: 100 });
  Object.defineProperty(record, "k101", { value: 101 });
  Object.defineProperty(record, "k102", { value: 102 });
  Object.defineProperty(record, "k103", { value: 103 });
  Object.defineProperty(record, "k104", { value: 104 });
  Object.defineProperty(record, "k105", { value: 105 });
  Object.defineProperty(record, "k106", { value: 106 });
  Object.defineProperty(record, "k107", { value: 107 });
  Object.defineProperty(record, "k108", { value: 108 });
  Object.defineProperty(record, "k109", { value: 109 });
  Object.defineProperty(record, "k110", { value: 110 });
  Object.defineProperty(record, "k111", { value: 111 });
  Object.defineProperty(record, "k112", { value: 112 });
  Object.defineProperty(record, "k113", { value: 113 });
  Object.defineProperty(record, "k114", { value: 114 });
  Object.defineProperty(record, "k115", { value: 115 });
  Object.defineProperty(record, "k116", { value: 116 });
  Object.defineProperty(record, "k117", { value: 117 });
  Object.defineProperty(record, "k118", { value: 118 });
  Object.defineProperty(record, "k119", { value: 119 });
  Object.defineProperty(record, "k120", { value: 120 });
  Object.defineProperty(record, "k121", { value: 121 });
  Object.defineProperty(record, "k122", { value: 122 });
  Object.defineProperty(record, "k123", { value: 123 });
  Object.defineProperty(record, "k124", { value: 124 });
  Object.defineProperty(record, "k125", { value: 125 });
  Object.defineProperty(record, "k126", { value: 126 });
  Object.defineProperty(record, "k127", { value: 127 });
  Object.defineProperty(record, "k128", { value: 128 });
  Object.defineProperty(record, "k129", { value: 129 });
  Object.defineProperty(record, "k130", { value: 130 });
  Object.defineProperty(record, "k131", { value: 131 });
  Object.defineProperty(record, "k132", { value: 132 });
  Object.defineProperty(record, "k133", { value: 133 });
  Object.defineProperty(record, "k134", { value: 134 });
  Object.defineProperty(record, "k135", { value: 135 });
  Object.defineProperty(record, "k136", { value: 136 });
  Object.defineProperty(record, "k137", { value: 137 });
  Object.defineProperty(record, "k138", { value: 138 });
  Object.defineProperty(record, "k139", { value: 139 });
}
function ask(record) {
  say(
    Object.keys(record),
    Object.getOwnPropertyNames(record).length,
    Reflect.ownKeys(record).length,
    JSON.stringify(record),
    Object.prototype.toString.call(record),
  );
  say(
    typeof record.add,
    record.other,
    "other" in record,
    "__esModule" in record,
    record.__esModule,
    record[0],
    record["7"],
    record[mark],
    typeof record.__proto__,
    Object.prototype.hasOwnProperty.call(record, "__proto__"),
    record.k39,
    record.k40,
  );
  let listed = "";
  for (const key in record) listed += key + ",";
  say(listed, Object.entries(record).length, Object.isExtensible(record), Object.isFrozen(record));
}
const record = {};
fill(record);
ask(record);
function hot(t) {
  let s = 0;
  for (let i = 0; i < 50; i++)
    s +=
      record.add(i, t) +
      (record.other === undefined ? 1 : 100) +
      (record.__esModule ? 1 : 2) +
      (record[0] === undefined ? 1 : 3) +
      (record.k39 | 0) +
      (record.k40 === undefined ? 1 : 100);
  return s;
}
const n = 50;
let sum = 0;
for (let t = 0; t < n; t++) sum = (sum + hot(t)) % 1000003;
console.log(out.join("\n"));
console.log(sum);
