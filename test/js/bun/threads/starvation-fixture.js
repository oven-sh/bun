// Some Threads stay in native code until all the others have made progress. Arguments: how the others wait, their number, and the number of those.
import { dlopen } from "bun:ffi";
import { runInNewContext } from "node:vm";

const [way, count, stuck] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
const { arrive_and_wait } = dlopen(process.env.LIBRARY, { arrive_and_wait: { args: ["ptr", "ptr"] } }).symbols;
const words = new Int32Array(new SharedArrayBuffer(8));

const rounds = 6;
const state = { round: 0, arrivals: 0 };
const [lock, condition] = [new Lock(), new Condition()];
const arrive = () => (Atomics.add(state, "arrivals", 1), Atomics.notify(state, "arrivals"));
const isAt = round => Atomics.load(state, "round") === round;

const ways = {
  wait() {
    for (let round = 0; round < rounds; round++) for (arrive(); isAt(round);) Atomics.wait(state, "round", round);
  },
  timedWait() {
    for (let round = 0; round < rounds; round++) for (arrive(); isAt(round);) Atomics.wait(state, "round", round, 1e6);
  },
  condition() {
    for (let round = 0; round < rounds; round++) {
      lock.hold(() => {
        for (arrive(); isAt(round);) condition.wait(lock);
      });
    }
  },
  compute() {
    for (let round = 0; round < rounds; round++) for (arrive(); isAt(round););
  },
  async promise() {
    for (let round = 0; round < rounds; round++)
      for (arrive(); isAt(round);) await Atomics.waitAsync(state, "round", round).value;
  },
  async timer() {
    for (let round = 0; round < rounds; round++) for (arrive(); isAt(round);) await Bun.sleep(2);
  },
  join: () => new Thread(ways.wait).join(),
  newThreads() {
    for (let round = 0; round < rounds; round++)
      for (new Thread(arrive); isAt(round);) Atomics.wait(state, "round", round);
  },
};
const all = Object.values(ways).filter(each => each !== ways.compute);

function getStuck() {
  for (let round; (round = Atomics.load(state, "round")) < 2;) Atomics.wait(state, "round", round);
  // A call that is given memory that can move keeps its carrier, as a search of a regular expression does.
  arrive_and_wait(words, new Int32Array(new WebAssembly.Memory({ initial: 1 }).buffer));
}

// A crowd is too many to be kept apart. A burst leaves carriers behind, which are then set aside.
const earlier = { afterCrowd: 1000, afterBurst: 50 }[way];
if (earlier) {
  const gate = { isOpen: 0, left: earlier };
  const crowd = Array.from(
    { length: earlier },
    () => new Thread(() => (Atomics.sub(gate, "left", 1), Atomics.wait(gate, "isOpen", 0))),
  );
  while (Atomics.load(gate, "left")) Bun.sleepSync(1);
  Atomics.store(gate, "isOpen", 1);
  Atomics.notify(gate, "isOpen");
  for (const thread of crowd) thread.join();
  if (way === "afterBurst") Bun.sleepSync(100);
}

const threads = [];
const OtherThread = way === "twoRealms" ? runInNewContext("Thread") : Thread;
if (way === "twoRealms") {
  // The scheduler notes the realm of a Thread that starts while there is no other.
  new Thread(() => {}).join();
  Bun.sleepSync(20);
}
for (let i = 0; i < count; i++) {
  threads.push(new (i % 2 ? Thread : OtherThread)(ways[way] ?? all[i % all.length]));
  if (i < stuck) threads.push(new Thread(getStuck));
}
function waitFor(name, goal) {
  for (let seen; (seen = Atomics.load(state, name)) < goal;) Atomics.wait(state, name, seen);
}
for (let round = 1; round <= rounds; round++) {
  waitFor("arrivals", round * count);
  while (round === 3 && Atomics.load(words, 0) < stuck) Bun.sleepSync(1);
  lock.hold(() => (Atomics.store(state, "round", round), condition.notifyAll()));
  Atomics.notify(state, "round");
}
Atomics.store(words, 1, 1);
for (const thread of threads) thread.join();
console.log("done");
