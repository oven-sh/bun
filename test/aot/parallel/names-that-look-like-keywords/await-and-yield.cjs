// In sloppy code `yield` is a name outside of generators, and `await` is one in functions that are not async.
var yield = 1;
yield = yield + 1;
yield++;
console.log(yield, yield * 2, { yield }.yield, typeof yield);

yield: for (const value of [1, 2, 3]) {
  if (value === 2) break yield;
  console.log("label", value);
}

function declared() {
  var await = 3;
  await += yield;
  [await] = [await * 2];
  return { await, list: [await], text: `${await}` };
}
console.log(JSON.stringify(declared()));

function parameters(await, yield) {
  const add = value => await + yield + value;
  return add(1);
}
console.log(parameters(10, 20));

function called(await) {
  return [await(1), await.length, await`text`];
}
console.log(called(value => `with ${value}`).join());

const counts = function await(value) {
  return value === 0 ? "done" : await(value - 1);
};
console.log(counts(3), counts.name);

function both(yield) {
  const value = yield + 1;
  function* steps() {
    const sent = yield value;
    return sent;
  }
  async function waits() {
    return (await Promise.resolve(yield)) + 1;
  }
  const iterator = steps();
  console.log(iterator.next().value, iterator.next("sent").value);
  return waits();
}
both(5).then(value => console.log("waited", value));
