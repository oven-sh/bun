import { eq, ok, par, rounds } from "./shared.ts";

export const N = 8;
export const me = () => Thread.current.id;
export const on = (f, ...args) => new Thread(f, ...args).asyncJoin();

export function counter() {
  const state = { count: 0 };
  return { add: (n = 1) => Atomics.add(state, "count", n), get: () => Atomics.load(state, "count") };
}

/** On threads that start together, and that `f` must not leave. */
export function together(f, n = N) {
  const started = counter();
  return par(n, async i => {
    started.add();
    while (n <= N && started.get() < n);
    const id = me();
    const result = await f(i);
    eq(me(), id, "thread");
    return result;
  });
}

export async function fails(f) {
  try {
    await f();
  } catch (error) {
    return error;
  }
  ok(false, "no error");
}

export const refused = async f => eq((await fails(f)).name, "ConcurrentAccessError");

export async function until(condition, what) {
  const deadline = performance.now() + 60_000;
  while (!(await condition())) {
    ok(performance.now() < deadline, what);
    await Bun.sleep(5);
  }
}

/** One in each round. Any of them can be the first to use an API. */
export async function runInTurn(scenarios) {
  const all = Object.entries(scenarios);
  for await (const round of rounds()) {
    const [name, scenario] = all[(process.pid + round) % all.length];
    await scenario().catch(cause => Promise.reject(new Error(name, { cause })));
  }
}
