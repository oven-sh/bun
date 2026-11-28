// README.md:115: "Before the first immediate, step 4 runs the tasks that the I/O callbacks queued on this thread".
// A MessagePort that always has messages left continues its drain with a task "after yield" (MessagePortPipe.cpp:178,
// "continue on its next loop iteration (after I/O and timers)"). auto_tick promotes that task into the local queue
// before the poll. Does it run before or after the timers of that turn?  argv[2]: imm (an immediate is queued each turn) | noimm
const { getEventLoopStats } = require("bun:internal-for-testing");
const iter = () => getEventLoopStats().iteration;
const { MessageChannel } = require("worker_threads");
const { port1, port2 } = new MessageChannel();
const WITH_IMM = process.argv[2] === "imm";
let stop = false, lastMsgIter = -1, timers = 0, batchBeforeTimer = 0;
port2.on("message", () => { lastMsgIter = iter(); if (!stop) port1.postMessage(1); });
port1.postMessage(1);
function hop() { if (!stop) setImmediate(hop); }
if (WITH_IMM) hop();
const t = setInterval(() => {
  timers++;
  if (lastMsgIter === iter()) batchBeforeTimer++;
  if (timers === 200) {
    stop = true; clearInterval(t); port1.close(); port2.close();
    console.log(`${WITH_IMM ? "an immediate queued each turn" : "no immediate"}: the yielded MessagePort drain ran before the timer of the same turn in ${batchBeforeTimer} of ${timers} timer callbacks`);
  }
}, 1);
