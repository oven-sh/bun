// What packages ask about their surroundings while they load.

$provideAccessor("navigator.platform", () => $data.navigatorPlatform);
$provideAccessor("navigator.userAgent", () => $data.userAgent);
$provideLazily("process.config", () => Object.freeze($data.processConfig));

/** A worker has to load the engine's module, which connects it. */
const isPrimary = () => $sys.startupVariable("NODE_UNIQUE_ID") === undefined && !("NODE_UNIQUE_ID" in process.env);
const ofCluster = (key, inPrimary) => () => (isPrimary() ? inPrimary : $inEngine(`node:cluster.${key}`));
// Loggers listen to it in case there will be workers.
$provideLazily("node:cluster._events", () => {
  if (!isPrimary() || $prelude.engineLeads()) return $inEngine("node:cluster._events");
  const events = { __proto__: null };
  return ($prelude.defer(Reflect.set, require("node:cluster"), "_events", events), events);
});
$provideLazily("node:cluster._eventsCount", () =>
  isPrimary() && !$prelude.engineLeads() ? 0 : $inEngine("node:cluster._eventsCount"),
);
$provideLazily("node:cluster.isPrimary", ofCluster("isPrimary", true));
$provideLazily("node:cluster.isMaster", ofCluster("isMaster", true));
$provideLazily("node:cluster.isWorker", ofCluster("isWorker", false));
$provideLazily("node:cluster.worker", ofCluster("worker", undefined));

// As in Bun, which does not measure it.
function eventLoopUtilization(_later, _earlier) {
  return { idle: 0, active: 0, utilization: 0 };
}
$provide("performance.eventLoopUtilization", eventLoopUtilization);
$provide("node:perf_hooks.eventLoopUtilization", eventLoopUtilization);

let sourceMapsCall;
$provide("process.setSourceMapsEnabled", function setSourceMapsEnabled(isOn) {
  const original = $prelude.original("process.setSourceMapsEnabled");
  if (typeof isOn !== "boolean" || $prelude.engineLeads()) return original(isOn);
  $prelude.withdraw(sourceMapsCall);
  sourceMapsCall = $prelude.defer(original, isOn);
});

let constants;
$provide("process.binding", function binding(...args) {
  const real = () => $prelude.original("process.binding")(...args);
  if (args[0] !== "constants") return real();
  if (constants) return constants;
  const { os, fs, zlib } = require("binding/constants");
  constants = { __proto__: null, os, fs, crypto: undefined, zlib, trace: undefined };
  $lazyMembers(constants, ["crypto", "trace"], key => real()[key]);
  return constants;
});
$provideLazily("process.moduleLoadList", () => []);
$provideLazily("process._preload_modules", () => []);

$provideLazily("node:v8.startupSnapshot", () => {
  const ofEngine = name => () => $inEngine("node:v8.startupSnapshot")[name]();
  return {
    addDeserializeCallback: ofEngine("addDeserializeCallback"),
    addSerializeCallback: ofEngine("addSerializeCallback"),
    setDeserializeMainFunction: ofEngine("setDeserializeMainFunction"),
    isBuildingSnapshot: () => false,
  };
});

// These have nothing to find until the engine has been asked for it.

$provide("process.hasUncaughtExceptionCaptureCallback", function hasUncaughtExceptionCaptureCallback() {
  return $prelude.engineLeads() && $leaveToEngine("process.hasUncaughtExceptionCaptureCallback");
});
$provide("node:inspector.url", function url() {
  if ($prelude.engineLeads()) return $leaveToEngine("node:inspector.url");
});
$provide("node:worker_threads.getEnvironmentData", function getEnvironmentData(key) {
  if ($prelude.engineLeads()) return $leaveToEngine("node:worker_threads.getEnvironmentData", key);
});
