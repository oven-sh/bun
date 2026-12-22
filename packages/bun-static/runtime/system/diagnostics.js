// What node:diagnostics_channel needs of native code. The channels are static, and the engine's pass on what they get.

/** Static code does not publish these. It leaves such work to the engine, if that leads and they have subscribers. */
const OF_NATIVE_CODE = /^(undici:|sqlite\.db\.query$|process\.execve$)/;

/** Without "publish", the channel has lost its last subscriber. */
function hearEngine(name, publish) {
  if (typeof name !== "string") return;
  $prelude.subscribeLater(name, publish);
  if (publish && OF_NATIVE_CODE.test(name)) $inEngine("node:diagnostics_channel");
}
$provide("NodeDiagnosticsChannel.cpp:jsObservePromise", (promise, then, onValue, onError) => {
  if ($prelude.observePromise(promise, then, onValue, onError)) return true;
  // It may be one of another realm.
  if (!$prelude.isHost(promise)) return false;
  return $engineNative("NodeDiagnosticsChannel.cpp:jsObservePromise")(promise, then, onValue, onError);
});

/** What the engine is publishing, which its own subscribers get anyway. */
let passing;
function passOn(channel, message, name) {
  const outer = passing;
  passing = [message, name];
  try {
    name === "undici:request:create"
      ? require("./requestchannel").publishRequest(channel, message)
      : channel?.publish(message);
  } finally {
    passing = outer;
  }
}
const isFromEngine = (message, name) => passing?.[1] === name && Object.is(passing[0], message);

module.exports = { hearEngine, isFromEngine, passOn };
