// Code that one thread has compiled has to use the exception and the stack limit of the thread that runs it.
function jitThrows(value) {
  throw value;
}

function jitRecurses(depth) {
  return jitRecurses(depth + 1) + 1;
}

function jitWorks(id) {
  const counts = { caught: 0, fromHost: 0, overflows: 0 };
  for (let i = 0; i < 1000; i++) {
    try {
      jitThrows(id);
    } catch (thrown) {
      counts.caught += thrown === id;
    }
    if (i % 250) continue;
    try {
      Math.abs(1n);
    } catch (error) {
      counts.fromHost += error instanceof TypeError;
    }
    try {
      jitRecurses(0);
    } catch (error) {
      counts.overflows += error instanceof RangeError;
    }
  }
  return counts;
}

const first = process.argv[2] === "a Thread" ? new Thread(jitWorks, 0).join() : jitWorks(0);
console.error("the others");
const threads = [1, 2, 3, 4].map(id => new Thread(jitWorks, id));
console.log(JSON.stringify([first, jitWorks(5), ...threads.map(thread => thread.join())]));
