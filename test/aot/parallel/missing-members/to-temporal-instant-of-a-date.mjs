// BUN_JSC_useTemporal=0 takes Date.prototype.toTemporalInstant away. The table of built-ins says that the member may be absent: compiled code reads it where the realm has it, and reads undefined where it has not.
// Env: BUN_JSC_useTemporal=0
const date = new Date(0);
try {
  console.log(typeof date.toTemporalInstant, String(date.toTemporalInstant()));
} catch (error) {
  console.log(error.constructor.name + ": " + error.message);
}
console.log(
  "toTemporalInstant" in date,
  Object.hasOwn(Date.prototype, "toTemporalInstant"),
  date.toTemporalInstant?.(),
);
console.log(date.toISOString());
