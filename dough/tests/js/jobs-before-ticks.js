// Only the ticks with which the queue is opened come before the jobs, and `node:fs` has opened it.
import "node:fs";
process.nextTick(() => console.log("tick"));
Promise.resolve().then(() => console.log("job"));
