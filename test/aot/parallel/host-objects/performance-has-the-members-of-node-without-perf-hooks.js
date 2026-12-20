// No import leads to the module of these members: the build compiles it because the program names them.
console.log(typeof performance.timerify, performance.timerify(x => x + 1)(1));
console.log(Object.keys(performance.eventLoopUtilization()).join());
const { nodeTiming } = performance;
console.log(nodeTiming.name, nodeTiming === performance.nodeTiming, nodeTiming.duration > 0);
