// A turn of a loop that cannot start over guesses numbers too. A wrong guess repeats none of its stores or calls.
// STATISTIC: ArraysGuardedForReads >= 1
// STATISTIC: SpeculativeBodies = 0
// The compiler cannot tell which function this is, so what it is handed escapes.
const unseen = name => Reflect[process.argv[9] ?? name];
let steps = 0;
const moves = [];
function advanceAll(bodies, time, visit) {
  let energy = 0;
  for (let i = 0; i < bodies.length; i++) {
    const body = visit(bodies[i]);
    energy += body.speed * body.speed;
    moves.push(body.position + body.mass * time);
    steps++;
    energy -= body.drag * time;
  }
  return energy;
}
const parsed = () => JSON.parse(process.argv[9] ?? '{"position":0.5,"speed":1.5,"mass":2.5,"drag":0.25}');
for (const key of ["none", "position", "speed", "mass", "drag"]) {
  for (const value of ["3", undefined, { valueOf: () => steps++ }]) {
    const bodies = [parsed(), parsed(), parsed()];
    unseen("set")(bodies[1], key, value);
    for (const time of [0.5, 2, "4"]) {
      console.log(unseen("apply")(advanceAll, null, [bodies, time, body => (steps++, body)]));
      console.log(steps, moves.splice(0).join());
    }
  }
}
