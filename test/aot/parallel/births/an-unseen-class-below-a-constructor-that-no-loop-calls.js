// A class that the compiler cannot see is constructed through the constructor above it, which a handler also calls by itself. https://github.com/oven-sh/bun/issues/51838
// COUNT: operation:operationAOTTryFinishBirth <= 20
// STATISTIC: BirthsFinishedInline >= 1
class Reader {
  constructor(text) {
    this.text = text;
    this.position = 0;
    this.limit = text.length;
  }
  read() {
    if (this.position >= this.limit) this.position = 0;
    return this.text.charCodeAt(this.position++);
  }
}
const hidden = JSON.parse("{}");
hidden.plain = text => new Reader(text);
hidden.extend = Above => class Traced extends Above {};
hidden.Traced = hidden.extend(Reader);
hidden.traced = text => new hidden.Traced(text);
hidden.sum = reader => {
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += reader.read();
  return sum;
};
for (const name of ["plain", "traced"]) {
  let sum = 0;
  for (let i = 0; i < 2000; i++) sum += hidden.sum(hidden[name]("abc"));
  const made = hidden[name]("abc");
  console.log(name, sum, made.constructor.name, made instanceof hidden.Traced, JSON.stringify(made));
}
