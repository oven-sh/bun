// Deleting an element parts it from its parameter for good.
function change(a, b) {
  arguments[0] = "first";
  delete arguments[0];
  arguments[0] = "second";
  arguments[1] = "third";
  const before = a;
  a = "fourth";
  return [before, b, arguments[0]].join();
}
const lists = { from: list => Array.isArray(list) };
function pass() {
  const all = [];
  all.push.call(all, arguments);
  return Array.isArray(all[0]);
}
function convert() {
  return lists.from(arguments);
}
console.log(process.argv.length > 0, change(1, 2), pass(1), convert(1));
