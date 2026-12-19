// A node that has left the queue leads to all later ones.
import { readFileSync } from "node:fs";

function make() {
  const state = { latest: { id: 0, name: "", scores: [0, 0, 0, 0], followers: [] } };
  return {
    step(id) {
      const last = state.latest,
        version = { ...last, id, scores: last.scores.slice(), followers: [] };
      last.followers.push(version);
      return (state.latest = version);
    },
  };
}

function main(count) {
  const q = make();
  let total = 0;
  for (let i = 0; i < count; i++) {
    const e = q.step(i);
    total += e.name.length + e.scores[i & 3];
  }
  console.log(total);
  console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);
}
main(Number(process.argv[2]));
