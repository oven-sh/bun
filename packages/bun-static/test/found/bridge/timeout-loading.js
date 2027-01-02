// A script runs out of time just before the first use of a file of the system library.
import { runInNewContext } from "node:vm";

Bun.sleepSync(1);
function late() {
  Bun.sleepSync(200);
  Bun.spawn(["true"]);
}
try {
  runInNewContext("late(); for (;;);", { late }, { timeout: 50 });
} catch (error) {
  console.log(error.code);
}
console.log(await Bun.spawn(["true"]).exited);
