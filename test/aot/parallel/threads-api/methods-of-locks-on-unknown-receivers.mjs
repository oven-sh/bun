// The names hold, wait and notify lead to a guess, which is right, wrong, or right about the method and wrong about the receiver.
// Env: BUN_OPTIONS=--useJSThreads
const hidden = value => new WeakRef([value]).deref()[process.argv.length ? 0 : "x"];
const lock = new Lock();
const condition = new Condition();
const own = { hold: body => body() + 10, wait: () => 11, notify: () => 12, notifyAll: () => 13 };
const borrowed = { hold: lock.hold, wait: condition.wait, notify: condition.notify, notifyAll: condition.notifyAll };
const calls = hidden([
  receiver => receiver.hold(() => 1),
  receiver => [receiver.hold(() => receiver.hold(() => 2))],
  receiver => [receiver.hold(hidden(3))],
  receiver => receiver?.hold?.(() => 4),
  receiver => receiver.wait(lock),
  receiver => [receiver.wait(receiver)],
  receiver => receiver.notify(),
  receiver => [receiver.notifyAll()],
]);
for (const receiver of [lock, condition, own, borrowed, 5, undefined, lock]) {
  const outcomes = [];
  for (const call of calls) {
    try {
      outcomes.push(call(receiver));
    } catch (error) {
      outcomes.push(error.name);
    }
  }
  console.log(outcomes.join());
}

const shared = hidden({ lock, condition, turn: 0 });
function play(state, side) {
  for (let i = 0; i < 100; i++) {
    state.lock.hold(() => {
      while ((state.turn & 1) !== side) state.condition.wait(state.lock);
      state.turn++;
      state.condition.notify();
    });
  }
}
const other = new Thread(play, shared, 1);
play(shared, 0);
other.join();
console.log(shared.turn);
