// Small members of Bun and of performance.

/** There is nothing to tune until the engine runs. */
const onceEngineLeads = (key, ...args) => ($prelude.engineLeads() ? $leaveToEngine(key, ...args) : undefined);

$provide("Bun.isStandaloneExecutable", true);
$provide("Bun.isMainThread", true);
$provide("Bun.main", import.meta.path);

function collectBoth(key, ...args) {
  $prelude.collect();
  if ($prelude.engineLeads()) $prelude.engine("collect");
  const size = sizeOfBoth(key, ...args);
  $prelude.hooks.afterDemandedCollection?.();
  return size;
}
/** For a function of the engine that returns the size of its own heap. */
const sizeOfBoth = (key, ...args) => (onceEngineLeads(key, ...args) ?? 0) + $prelude.heapSize();
$provide("Bun.gc", function gc(isFull) {
  return (isFull ? collectBoth : sizeOfBoth)("Bun.gc", isFull);
});
$provide("bun:jsc.fullGC", function fullGC(_) {
  return collectBoth("bun:jsc.fullGC");
});
$provide("bun:jsc.gcAndSweep", function gcAndSweep(_) {
  return collectBoth("bun:jsc.gcAndSweep");
});
$provide("bun:jsc.edenGC", function edenGC(_) {
  return sizeOfBoth("bun:jsc.edenGC");
});
$provide("bun:jsc.heapSize", function heapSize(_) {
  return sizeOfBoth("bun:jsc.heapSize");
});
$provide("bun:jsc.heapStats", function heapStats(options) {
  const [stats, size] = [$leaveToEngine("bun:jsc.heapStats", options), $prelude.heapSize()];
  return ((stats.heapSize += size), (stats.heapCapacity += size), stats);
});
$provide("bun:jsc.bytecodeOrderStats", function bytecodeOrderStats() {
  return null;
});
$provide("Bun.shrink", function shrink() {
  onceEngineLeads("Bun.shrink");
});
$provideLazily("Bun.unsafe", () => {
  const setJITPolicy = scale =>
    (scale >= 1 && Number.isFinite(scale) ? onceEngineLeads : $leaveToEngine)("Bun.unsafe.setJITPolicy", scale);
  return $completeFromEngine({ setJITPolicy }, "Bun.unsafe", $data.unsafeNames);
});
$provideLazily("Bun.peek", () => {
  const stateOf = x => (x instanceof Promise ? $prelude.stateOfPromise(x) : [1, x]);
  const peek = x => ($prelude.isHost(x) ? $leaveToEngine("Bun.peek", x) : stateOf(x)[0] ? stateOf(x)[1] : x);
  peek.status = x =>
    $prelude.isHost(x) ? $leaveToEngine("Bun.peek.status", x) : ["pending", "fulfilled", "rejected"][stateOf(x)[0]];
  return peek;
});
$provide("Bun.semver", {
  satisfies(...args) {
    if (args.length < 2) return $leaveToEngine("Bun.semver.satisfies", ...args);
    return !!$sys.semverCompare(`${args[0]}`, `${args[1]}`, true);
  },
  order(...args) {
    if (args.length < 2) return $leaveToEngine("Bun.semver.order", ...args);
    const texts = [`${args[0]}`, `${args[1]}`];
    const order = $sys.semverCompare(texts[0], texts[1], false);
    if (order > 1) throw new Error(`Invalid SemVer: ${texts[order - 2]}\n`);
    return order;
  },
});
$provide("Buffer.poolSize", $data.poolSize);
$provideLazily("performance.timeOrigin", () => $prelude.timeOrigin());
$provideLazily("node:perf_hooks.performance", () => performance);
