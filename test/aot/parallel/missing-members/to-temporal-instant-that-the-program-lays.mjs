// BUN_JSC_useTemporal=0 takes Date.prototype.toTemporalInstant away, and the program lays its own where the realm has none, as a polyfill does. The build sees the store, so the name stays open.
// Env: BUN_JSC_useTemporal=0
Date.prototype.toTemporalInstant ??= function () {
  return "laid by the program: " + this.getTime();
};
console.log(String(new Date(5).toTemporalInstant()));
