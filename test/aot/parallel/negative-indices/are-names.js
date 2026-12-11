// A negative index is a name: it has attributes, is inherited, is listed in the order of its creation and can be deleted.
const indices = JSON.parse("[-1, -2, -300, -8192, -8193, -2147483648]");
let next = 0;
function exercise(holder) {
  const seen = [];
  for (let turn = 0; turn < 3; turn++) {
    for (const index of indices) {
      try {
        holder[index] = { n: next++ };
      } catch (error) {
        seen.push(error.name);
      }
      seen.push(holder[index]?.n, holder[String(index)] === holder[index]);
    }
  }
  console.log(seen.join(), Object.keys(holder).join(), holder.length);
}
for (const holder of [[1, 2], JSON.parse("{}"), Object.create(null), { a: 1 }, function () {}]) {
  exercise(holder);
  delete holder[-1];
  console.log(holder[indices[0]]);
  exercise(holder);
  Object.defineProperty(holder, -2, { writable: false });
  const held = { n: "got" };
  Object.defineProperty(holder, -300, { get: () => held, set: value => console.log("set", value.n) });
  exercise(holder);
  const below = Object.create(holder);
  let sum = 0;
  for (let i = 0; i < 200; i++) {
    holder[indices[0]] = { n: i };
    sum += below["-1"].n + below[indices[0]].n;
  }
  console.log(sum);
  exercise(below);
  exercise(Object.freeze(holder));
}
for (const holder of [[1, 2], JSON.parse("{}")]) {
  exercise(holder);
  exercise(Object.seal(holder));
  exercise(Object.freeze(holder));
}
exercise(new Uint8Array(2));
export {};
