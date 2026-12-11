// A wrong guess does not repeat a store or a call that came before it.
// STATISTIC: SpeculativeBodies >= 1
// STATISTIC: UnprovenOperandsGuarded >= 1
// The compiler cannot tell which function this is, so what it is handed escapes.
const unseen = name => Reflect[process.argv[9] ?? name];
let steps = 0;
const trail = [];
class Body {
  position = 0.5;
  speed = 1.5;
  mass = 2.5;
  drag = 0.25;
}
function advance(body, time) {
  time = time * 0.5;
  body.position += body.speed * time;
  steps++;
  trail.push(body.mass * time);
  return body.position * body.drag;
}
for (const key of ["none", "position", "speed", "mass", "drag"]) {
  for (const value of ["3", undefined, { valueOf: () => steps++ }]) {
    const bodies = [new Body(), new Body(), new Body()];
    unseen("set")(bodies[1], key, value);
    for (const time of [0.5, 2, "4"]) {
      console.log(unseen("apply")(advance, null, [bodies[1], time]));
      console.log(steps, trail.splice(0).join(), bodies.map(body => body.position).join());
    }
  }
}
