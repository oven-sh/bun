import * as b from "../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::event_loop" });

export const ActiveTasks = b.dictionary({
  activeTasks: b.usize,
  tasks: b.usize,
  immediateTasks: b.usize,
  concurrentTasksEmpty: b.bool,
  loopActive: b.bool,
  eventLoopAlive: b.bool,
  concurrentRef: b.i32,
  numPolls: b.i32,
  iteration: b.u64,
  sweepTimerCount: b.i32,
  sweepDeadline: b.f64,
});

export const getActiveTasks = b.fn({ returns: ActiveTasks, capability: "heap" });
export const runUntilSettled = b.fn({ args: { promise: b.any }, capability: "js", throws: true });

export const SlowPoolCounts = b.dictionary({ threads: b.usize, idle: b.usize, blocked: b.usize, parked: b.usize });

export const slowPoolCounts = b.fn({ returns: SlowPoolCounts });
export const holdWorkPool = b.fn({ args: { isHeld: b.bool } });
