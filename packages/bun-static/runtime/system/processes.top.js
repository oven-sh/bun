/** Leaves a call of "process.kill" or "Bun.spawn" to the engine's own function, which also words the errors. */
function $leaveToEngine(key, ...args) {
  return $prelude.engine("call", $inEngine(key), key.startsWith("process.") ? process : undefined, ...args);
}
function $isCString(x) {
  return typeof x === "string" && !x.includes("\0");
}
function $startProcess() {
  $prelude.hooks.uncaught = (...args) => require("./process").uncaught(...args);
  $prelude.hooks.rejected = (...args) => require("./process").rejected(...args);
  $prelude.hooks.isQuiet = () => $sys.startupOptions().includes("--no-warnings");
  if ($sys.startupVariable("NODE_CHANNEL_FD") !== undefined) require("./process").openChannel();
}
/** What other code has put in its place leads to the engine's class, which would not write before the process exits. */
function $classOfStdio(fs, key) {
  const C = fs[key];
  let o = $prelude.isHost(C) ? C : C?.prototype;
  while ($isObject(o) && !$prelude.isHost(o)) o = Object.getPrototypeOf(o);
  return $isObject(o) ? $optional("internal/fs/streams")[key] : C;
}
