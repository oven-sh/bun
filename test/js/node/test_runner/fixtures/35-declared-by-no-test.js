// What comes from the top level of a file while a test runs has nothing to do with that test.
const { describe, test } = require("node:test");

const started = Promise.withResolvers();
const declared = Promise.withResolvers();

function declare(from) {
  for (const call of [test, describe]) {
    try {
      call(`${call.name} from ${from}`, () => console.log(`> ${call.name} from ${from} ran`));
    } catch (error) {
      console.log(`> ${call.name} from ${from}: ${error.message}`);
    }
  }
}

started.promise.then(() => declare("a promise"));

let hasStarted = false;
const timer = setInterval(() => {
  if (!hasStarted) return;
  clearInterval(timer);
  declare("a timer");
  declared.resolve();
}, 1);

test("unrelated", async () => {
  hasStarted = true;
  started.resolve();
  await declared.promise;
});
