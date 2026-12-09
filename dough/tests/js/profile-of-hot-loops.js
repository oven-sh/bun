// The time of a loop goes to the function that it is in.
const { Session } = require("node:inspector/promises");
const spent = () => process.cpuUsage().user / 1000;

async function hottest(run) {
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.start");
  run(spent() + 120);
  const { profile } = await session.post("Profiler.stop");
  session.disconnect();
  const hits = new Map();
  for (const it of profile.nodes) hits.set(it.callFrame.functionName, (hits.get(it.callFrame.functionName) ?? 0) + it.hitCount);
  console.log([...hits].sort((a, b) => b[1] - a[1])[0][0]);
}

function alone() {
  let x = 0;
  for (let i = 0; i < 4e7; i++) x += Math.sqrt(i);
  return x;
}
async function called(n) {
  let s = 0;
  for (let k = 0; k < n; k++) s += Math.sqrt(k);
  return s;
}
function caller(end) {
  while (spent() < end) called(1e5);
}
hottest(alone).then(() => hottest(caller));
