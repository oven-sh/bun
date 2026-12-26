// Bun.stdin and its only stream, which process.stdin and the console read too. That reads ahead, so both tiers have to share it.

const part = require("./bunfile").partOfFile(0);
const blob = require("./blobs").blobOf(part);
let stream, feed;

/** It is the engine's if that has asked first. */
function streamOfInput() {
  if ((stream ??= $prelude.lendInput(streamOfInput))) return stream;
  const source = part.source();
  (feed = source.feed).useReader(source);
  source.fileStream.readsWhileUnlocked = true;
  return (stream = require("./readable").streamOf(source));
}
/** Its "$bunNativePtr". */
function handleOfInput() {
  const source = $readableStateOf?.(stream);
  if (!source) return $prelude.engine("handleOfStream", stream);
  // A native sink only locks it.
  if (!source.isConsumed || feed.isForSink) return source.fileStream.reader;
}
/** Gets a reader for process.stdin. */
function lockInputFor(stdin) {
  const reader = stream.getReader();
  const source = $readableStateOf?.(stream);
  if (source)
    source.fileStream.reader.hasListeners = () => stdin.listenerCount("data") + stdin.listenerCount("readable") > 0;
  return reader;
}

module.exports = { blob, streamOfInput, handleOfInput, lockInputFor };
