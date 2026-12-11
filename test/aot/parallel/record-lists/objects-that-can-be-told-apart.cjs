// A literal stays an object, and its array an array, if anything can tell.
const assert = require("node:assert");

const one = process.argv.length > 9 ? 0 : 1;
{
  const list = [];
  list.push({ a: one, b: 2 }, { a: one, b: 2 });
  list.push(list.pop());
  assert.ok(list[0] !== list[1] && list[0] === list[0]);
}
{
  const list = [];
  const entry = { a: one, b: 2 };
  list.push(entry, entry);
  list.push(list.pop());
  list[0].a = 5;
  assert.strictEqual(list[1].a, 5);
}
{
  const list = [];
  list.push({ a: one, b: 2 }, { a: one, c: 3 });
  list.push(list.pop());
  assert.deepStrictEqual([list[0].c, list[1].c], [undefined, 3]);
}
{
  const holder = { list: [] };
  holder.list.push({ a: one, b: 2 });
  holder.list.push(holder.list.pop());
  assert.strictEqual(JSON.stringify(holder), '{"list":[{"a":1,"b":2}]}');
}
{
  const list = [];
  list.push({ a: one, self() { return this; } });
  list.push(list.pop());
  assert.deepStrictEqual(Object.keys(list[0].self()), ["a", "self"]);
}
{
  const list = [];
  list.push({ a: one, b: 2 });
  list.push(list.pop());
  assert.strictEqual(list[one ? "length" : 0], 1);
}
{
  let seen;
  Object.defineProperty(Array.prototype, "123456789012345678901234567890", { get() { seen = this; } });
  const lists = [[]];
  lists[0].push({ a: one, b: 2 });
  lists[0].push(lists[0].pop());
  lists[-BigInt("-123456789012345678901234567890")];
  assert.deepStrictEqual(seen, [[{ a: 1, b: 2 }]]);
}

function throughArguments(list) {
  list = [];
  list.push({ a: one, b: 2 });
  list.push(list.pop());
  return arguments[0];
}
assert.deepStrictEqual(throughArguments(0), [{ a: 1, b: 2 }]);
