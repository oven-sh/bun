import { joinAll, same, together } from "../lib.mjs";
import { onExit } from "signal-exit";

const emit = process.emit;

function work(id) {
  together();
  for (let i = 0; i < 2000; i++) onExit(() => console.log(`wrong: removed handler ${id} ${i} ran`))();
}

await joinAll(id => new Thread(work, id));
same("process.emit is restored", process.emit === emit, true);
same("SIGTERM listeners left", process.listenerCount("SIGTERM"), 0);
console.log("ok");
