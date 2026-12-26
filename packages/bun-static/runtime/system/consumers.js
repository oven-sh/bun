// What reads a whole stream, as BunStreamConsumers.cpp. "how" is "text", "json", "bytes", "arrayBuffer", "blob" or "array".
// Spelled: readableStreamTo|stream/consumers

// prettier-ignore
const { codedError, anyBytesIn, joinBytes, joinOwned, textOfOwned, joinShort, compactOwned, joinText, isListFull } = require("./interfaces");
const { OPEN, ERRORED, DONE, upon, react, Deferred, quietly, refusal, Source, Lock } = require("./readable");

const isFulfilled = promise => $prelude.stateOfPromise(promise)[0] === 1;
/** The result is settled at once if the promise is fulfilled. */
function converted(promise, convert) {
  const [state, value] = $prelude.stateOfPromise(promise);
  try {
    return state === 1 ? Promise.resolve(convert(value)) : upon(promise, convert);
  } catch (error) {
    return Promise.reject(error);
  }
}

/** "compact" may join some of them, if nothing else has them. */
function chunksOf(source, how, compact) {
  const [chunks, result] = [[], new Deferred()];
  let [lock, size, counted] = [undefined, 0, 0];
  const fail = error => (result.reject(error), lock?.release());
  function fill(step) {
    try {
      if (!step) ((lock = new Lock(source)), (source.isDisturbed = true));
      else if (!step.done) chunks.push(step.value);
      while (source.queue.items.length) source.takeChunks(chunks);
      while (how !== "array" && counted < chunks.length) size += $prelude.sizeOfView(chunks[counted++]);
      if (compact) (compact(chunks), (counted = chunks.length));
      if (source.state === ERRORED) return step ? fail(source.error) : result.reject(source.error);
      const isOpen = source.state === OPEN;
      // No text or buffer could be made of more.
      const isFull =
        (isOpen && size > (how === "text" ? 2 ** 31 : 2 ** 32)) ||
        isListFull(chunks.length - 1, how === "text" ? 8 : 16);
      if (isFull || (isOpen && chunks.length > 8 && $prelude.isHeapNearlyFull())) {
        chunks.length = 0;
        // What needs their room next may be unable to collect, like the read of a string that they have evicted.
        $prelude.collectFully();
        const error = new RangeError("Out of memory");
        throw (quietly(source.cancel(error)), error);
      }
      isOpen ? react(lock.read(), fill, fail) : (result.resolve(chunks), lock.release());
    } catch (error) {
      fail(error);
    }
  }
  return (fill(), result.promise);
}
/** Undefined unless the feed can give it all at once. */
function readFeed(source, how) {
  const promise = source.feed?.read?.(how);
  if (!promise) return;
  source.takeFeed();
  source.isDisturbed = source.isHeld = true;
  const end = () => ((source.isHeld = false), source.finish());
  if (isFulfilled(promise)) return (end(), promise);
  return upon(
    promise,
    value => (end(), value),
    error => {
      throw (end(), error);
    },
  );
}
const isDetached = chunk => chunk?.byteLength === 0 && (chunk.buffer ?? chunk).detached;
function joinArray(chunks) {
  if (chunks.length > 1 && chunks.some(isDetached) && !chunks.some(chunk => typeof chunk === "string"))
    throw codedError(Error, "ERR_INVALID_STATE", "Invalid state: Cannot validate on a detached buffer");
  return joinBytes(chunks);
}
const joinBuffer = chunks => joinArray(chunks).buffer;
const joinBlob = chunks => new (require("./blobs").Blob)(chunks);
function consume(source, how) {
  const isDerived = how === "json" || how === "blob";
  if (source.direct && !isDerived && !source.isLocked) return source.gather(how);
  if (source.isLocked && !source.isConsumed) return refusal("ReadableStream is locked");
  if (source.isDisturbed) return refusal("ReadableStream has already been used");
  const whole = how !== "array" && how !== "json" && readFeed(source, how);
  if (whole) return whole;
  if (how === "json") return converted(consume(source, "text"), $prelude.parseJSON);
  if (how === "blob")
    return upon(source.feed?.ownsChunks ? chunksOf(source, "array", joinShort) : consume(source, "array"), joinBlob);
  if (how === "array") return chunksOf(source, how);
  if (source.feed?.ownsChunks)
    return converted(chunksOf(source, how, compactOwned), chunks => {
      if (how === "text") return textOfOwned(chunks);
      return how === "bytes" ? joinOwned(chunks) : joinOwned(chunks).buffer;
    });
  return converted(chunksOf(source, how), how === "text" ? joinText : how === "bytes" ? joinArray : joinBuffer);
}

/** The state of a stream of the text of another. */
function decodedSource(bytes) {
  const [lock, decoder] = [new Lock(bytes), new TextDecoder()];
  function resolve({ value, done }) {
    if (!done && !anyBytesIn(value)) {
      const error = new TypeError("Body.textStream() received a chunk that is not a BufferSource");
      return (source.fail(error), quietly(bytes.cancel(error)));
    }
    const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
    if (text) source.enqueue(text);
    if (done) (source.close(), lock.release());
    else if (!text) source.pull();
  }
  function cancel(reason) {
    const promise = bytes.cancel(reason);
    return (lock.release(), promise);
  }
  const request = { resolve, reject: error => source.fail(error) };
  const source = new Source(() => (bytes.read(request), DONE), cancel, 0);
  bytes.isDisturbed = true;
  return source.start();
}

function consumer(what, how) {
  const name = `readableStreamTo${what}`;
  return {
    [name](stream) {
      const source = $readableStateOf(stream, true);
      return source ? consume(source, how) : $inEngine(`Bun.${name}`)(stream);
    },
  }[name];
}
$provide("Bun.readableStreamToArray", consumer("Array", "array"));
$provide("Bun.readableStreamToArrayBuffer", consumer("ArrayBuffer", "arrayBuffer"));
$provide("Bun.readableStreamToBlob", consumer("Blob", "blob"));
$provide("Bun.readableStreamToBytes", consumer("Bytes", "bytes"));
$provide("Bun.readableStreamToJSON", consumer("JSON", "json"));
$provide("Bun.readableStreamToText", consumer("Text", "text"));
module.exports = { consume, converted, decodedSource };
