// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/perf/event_loop_utilization.js
interface LoopTimes {
  idle: number;
  active: number;
}

function internalEventLoopUtilization(current: LoopTimes | null, util1?: LoopTimes, util2?: LoopTimes) {
  if (current === null) {
    return { idle: 0, active: 0, utilization: 0 };
  }

  let idle: number, active: number;
  if (util2) {
    idle = util1!.idle - util2.idle;
    active = util1!.active - util2.active;
  } else if (util1) {
    idle = current.idle - util1.idle;
    active = current.active - util1.active;
  } else {
    ({ idle, active } = current);
  }
  return { idle, active, utilization: active / (idle + active) };
}

export default { internalEventLoopUtilization };
