// The handler of the last item returns what "resolve" or "reject" does.
class Answering {
  constructor(executor) {
    executor(
      () => "resolved",
      () => "rejected",
    );
  }
  static resolve(value) {
    return value;
  }
}
for (const C of [Answering, Promise])
  for (const combine of [Promise.all, Promise.allSettled, Promise.any, Promise.race])
    for (const side of [0, 1]) {
      const [item, handlers] = [Promise.resolve(), []];
      item.then = (...both) => void handlers.push(both[side]);
      combine.call(C, [item, item]).catch?.(() => {});
      console.log(C.name, combine.name, side, ...[1, 1, 0, 0].map(n => handlers[n](n)));
    }
