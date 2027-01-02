// A time limit stops the built-ins that try each position of a sparse array. Those that end at its first hole need no room for the rest.
import { runInNewContext } from "node:vm";

function sparse() {
  const list = Array(Number(process.env.NO_SUCH_LENGTH ?? 4e9));
  return ((list[5] = 1.5), list);
}
const refuse = () => JSON.parse("{");
for (const loop of [
  () => sparse().forEach(x => x),
  () => sparse().map(x => x).length,
  () => sparse().reduce((sum, x) => sum + x),
  () => sparse().indexOf(7),
  () => sparse().flat().length,
  () => sparse().slice(1).length,
  () => sparse().shift(),
  () => sparse().fill(0).length,
  () => new Set(sparse()).size,
  () => new Map(sparse()).size,
  () => void Object.fromEntries(sparse()),
  () => [...sparse()].length,
  () => {
    try {
      Buffer.concat(sparse());
    } catch {}
  },
  () => console.log(sparse().values().next().done),
  () => Array.from(sparse(), refuse).length,
  () => void Object.groupBy(sparse(), refuse),
]) {
  const start = process.cpuUsage();
  try {
    // One that skips the holes ends in time.
    runInNewContext("loop(); while (true);", { loop }, { timeout: 200 });
  } catch (error) {
    console.log(error.code ?? error.name, process.cpuUsage(start).user < 5e6);
  }
}
