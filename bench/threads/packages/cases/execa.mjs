// launches: 5 (one process can miss the race, so a run of run.mjs is this many, up to the first failure)
import { joinAll, same, together } from "../lib.mjs";
import { execa } from "execa";

const emit = process.emit;

async function work(id) {
  for (let i = 0; i < 100; i++) {
    together();
    same("stdout", (await execa("echo", [`${id} ${i}`])).stdout, `${id} ${i}`);
  }
}

await joinAll(id => new Thread(work, id));
same("process.emit is restored", process.emit === emit, true);
same("SIGTERM listeners left", process.listenerCount("SIGTERM"), 0);
console.log("ok");
