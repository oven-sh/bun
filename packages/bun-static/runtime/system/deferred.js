// What has kept output for the end of the turn, as in Bun's DeferredTaskQueue.
const unflushed = new Set();
$prelude.hooks.deferred = () => {
  $flushFileSinks = undefined;
  for (const writer of unflushed) (unflushed.delete(writer), writer.flushAtEndOfTurn());
};
function flushLater(writer) {
  (unflushed.add(writer), $prelude.askForDeferred());
}

module.exports = { unflushed, flushLater };
