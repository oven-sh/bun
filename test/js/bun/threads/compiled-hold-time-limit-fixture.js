// A time limit ends the holds that were begun under it, although it runs no finally block, and no other.
import { runInNewContext } from "node:vm";

const outer = new Lock();
const first = new Lock();
const second = new Lock();
const never = new Condition();

function stateOf(lock) {
  try {
    return lock.hold(() => "free");
  } catch {
    return "held";
  }
}

let waiter;
function stuck(waits) {
  first.hold(() => {
    waiter = new Thread(stateOf, first);
    second.hold(() => {
      for (;;) if (waits) never.wait(second);
    });
  });
}

for (const waits of [false, true]) {
  outer.hold(() => {
    let code;
    for (waiter = undefined; !waiter;) {
      try {
        runInNewContext("stuck(waits)", { stuck, waits }, { timeout: 50 });
      } catch (error) {
        code = error.code;
      }
    }
    console.log(code, stateOf(outer), stateOf(first), stateOf(second), waiter.join(), never.notify());
  });
  console.log(stateOf(outer));
}
