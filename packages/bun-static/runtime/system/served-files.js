// The engine's node:http2 opens files with the engine's node:fs, and so misses a check that the program has put there.
// Spelled: \brespondWithF(ile|D)\b

const KEYS = ["open", "fstat", "read", "createReadStream"];
const isHook = d => !!d && [d.value, d.get].some(f => typeof f === "function" && !$prelude.isOfLibrary(f));

const fs = $prelude.knownModule("node:fs");
let isFollowed = false;
/** The engine's call of that function then warns, as it does once there is other code. */
function note(key, d) {
  if (isFollowed || !KEYS.includes(key) || !isHook(d)) return;
  isFollowed = true;
  $prelude.engine("followFiles");
}
for (const key of KEYS) note(key, Reflect.getOwnPropertyDescriptor(fs, key));
$prelude.beforeEachChange(fs, note);
