"use dough";
import { NOTHING, Outcome, PIPE, Plan } from "node:io/child";

export { numberOf, which } from "node:io/child";

export function outcomeOf(pid) {
  const { code, signal } = new Outcome(pid);
  return [code, signal];
}

/** Each of `stdio` is a descriptor, "pipe", or nothing. What comes back has the near ends of the pipes. */
export function start(file, args, { cwd, env = process.env, stdio, detached, uid = -1, gid = -1 }) {
  const plan = Object.assign(new Plan(file), { cwd, isDetached: !!detached, user: uid, group: gid });
  for (const it of args) plan.add(it);
  for (const it of stdio) plan.give(it === "pipe" ? PIPE : (it ?? NOTHING));
  plan.setEnv(env);
  const made = plan.start();
  return { made, pid: made.pid, ends: made.ends.map(it => (it < 0 ? undefined : it)) };
}

/** To its end. `why` tells if it has been stopped. */
export function run({ made }, { input, timeout = 0, maxBuffer = Infinity, killSignal = 15 }) {
  const { code, signal, why, output } = made.run(input, timeout, maxBuffer, killSignal);
  return { outcome: [code, signal], why, output };
}
