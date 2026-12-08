function globalObject() {
  return this;
}

const found = [];

const holder = globalObject.call(null);
const records = [
  { first: 1 },
  { second: 1, more: 2 },
  { eval: 1 },
  { third: 1 },
  { fourth: 1 },
  { fifth: 1 },
  { sixth: 1 },
];
for (const record of records) {
  for (const [name] of Object.entries(record)) {
    const value = Reflect.get(holder, name);
    if (typeof value === "function") found.push(value("2 + 2"));
  }
}
console.log(found.join());
