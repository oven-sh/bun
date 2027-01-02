// The body of a Request or a Response, as src/runtime/webcore/Body.rs.

const {
  codedTypeError,
  invalidState,
  bytesIn,
  copyOf,
  encodeText,
  newInEngine,
  callInEngine,
  readInEngine,
} = require("./interfaces");
// prettier-ignore
const { WAS_TEXT, NATIVE_STREAM, NO_TYPE, TEXT_TYPE, NO_BYTES, newType, isString, Part, partOfBytes, jsonOf, valueOfBytes } = require("./contents");

const [NULL, EMPTY, TEXT, BYTES, BLOB, STREAM, USED, FAILED] = [0, 1, 2, 3, 4, 5, 6, 7];
const alreadyUsed = message => codedTypeError("ERR_BODY_ALREADY_USED", message);
const FORM_TYPE = newType("application/x-www-form-urlencoded;charset=UTF-8");

function withUsualType(part, mime, orText) {
  if (part.type) return part;
  const type = !mime.header && orText && part.bytes !== NO_BYTES ? TEXT_TYPE : mime;
  return part.typed(type, !!type.header);
}
function endedSource(error, hasFailed) {
  const source = require("./readable").lazySource();
  return (hasFailed ? source.fail(error) : source.finish(), source);
}
const sourceOfPart = part => part.source(0, part.range?.forBody());
/** Unlike the branches of "tee", those of a body that is at hand do not wait for each other to be cancelled. */
function clonesInEngine(stream) {
  const response = newInEngine("Response", stream);
  const clone = callInEngine("Response", "clone", response, []);
  return [readInEngine("Response", "body", response), readInEngine("Response", "body", clone)];
}
const plainText = text => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

class Body {
  #kind;
  /** A string, bytes that nothing else has, a Part, or an error. */
  content;
  #facts = 0;
  /** Of a stream. */
  #mime = NO_TYPE;
  // A stream begins as one of these three, and gets the later ones when they are needed. One of the engine has only the last.
  #inflow;
  #source;
  #stream;
  /** Something reads all of the stream. */
  #hasConsumer = false;
  /** Its failure is that of a stream that the program has, and not one of a download. */
  hasFailedStream = false;
  #isFetched = false;
  constructor(kind, content) {
    this.#kind = kind;
    this.content = content;
  }
  static ofInflow(inflow) {
    const body = new Body(STREAM);
    return ((body.#inflow = inflow), body);
  }
  static ofSource(source, stream) {
    const body = new Body(STREAM);
    [body.#source, body.#stream, body.#facts] = [source, stream, source?.facts ?? 0];
    return body;
  }
  static ofDownload(source) {
    const body = Body.ofSource(source);
    return ((body.#isFetched = true), body);
  }
  get kind() {
    if (this.#inflow?.hasFailed && !this.#hasConsumer) this.#become(FAILED, this.#inflow.error);
    else if (this.#source?.error && this.#source.facts & NATIVE_STREAM && !this.isForeign && this.isUsable) {
      this.hasFailedStream = !!this.#stream && !this.isBroken && !this.#isFetched;
      this.#become(FAILED, this.#source.error);
    }
    return this.#kind;
  }
  #become(kind, content) {
    this.#kind = kind;
    this.content = content;
    this.#inflow = this.#source = undefined;
    this.#mime = NO_TYPE;
  }
  get facts() {
    return this.#kind === BLOB ? this.content.facts : this.#kind === TEXT ? WAS_TEXT : this.#facts;
  }
  get wasText() {
    return !!(this.facts & WAS_TEXT);
  }
  get mime() {
    return this.#kind === BLOB ? this.content.mime : this.#mime;
  }
  /** Only of a stream. */
  set mime(mime) {
    this.#mime = mime;
  }
  get type() {
    return this.mime.header;
  }
  /** That of a Blob whose unread stream this is. */
  get typeOfFeed() {
    return this.#source?.feed?.part?.type ?? "";
  }
  /** The feed and the content of an unread stream of a file, if the body has a type and that can move to the engine. */
  get movableFile() {
    const source = this.#source;
    const part =
      this.#kind === STREAM && !this.isForeign && source?.feed?.readsOnce?.() === false && source.feed.lift();
    if (part && this.type && !source.mirror && !source.isWatched)
      return { feed: source.feed, part: part.typed(this.#mime) };
  }
  /** What Bun prints as the size of a stream. */
  get sizeHint() {
    return (this.#inflow ?? this.#source?.feed)?.sizeHint ?? 0;
  }
  /** If there is one yet. */
  get stream() {
    return this.#kind === STREAM ? this.#stream : undefined;
  }
  /** Whether it is the stream of a download that has failed by itself. */
  get isBroken() {
    return !!this.#source?.isBroken;
  }
  /** Whether it is a stream that the engine has. */
  get isForeign() {
    return this.#kind === STREAM && !this.#inflow && (!this.#source || this.#source.hasMoved);
  }
  /** Whether such a stream may read straight from a connection or a file. */
  get mayBeNative() {
    const source = this.#source ?? require("./readable").movedSourceOf(this.#stream);
    return (!!source && !!classOfOrigin(source)) || $prelude.engine("mayHaveNativeSource", this.#stream);
  }
  /** Whether it has been fetched, and nothing has asked for its stream. If that is empty, its JSON is null in Bun. */
  get isDownload() {
    return !!this.#source && !!(this.#facts & NATIVE_STREAM) && !this.#stream;
  }
  get isDisturbed() {
    if (this.#kind !== STREAM) return this.#kind === USED;
    if (this.#hasConsumer || this.#inflow) return this.#hasConsumer;
    return this.isForeign
      ? readInEngine("ReadableStream", Symbol.for("nodejs.stream.disturbed"), this.#stream)
      : this.#source.isDisturbed;
  }
  get isLocked() {
    return this.isForeign ? readInEngine("ReadableStream", "locked", this.#stream) : !!this.#source?.isLocked;
  }
  get isUsable() {
    return this.#kind === STREAM ? !this.isDisturbed && !this.isLocked : this.#kind !== USED;
  }
  checkUsable() {
    if (!this.isUsable) throw alreadyUsed("Body is disturbed or locked");
  }

  /** Replaces an unread stream with what it would give, if all of that is at hand. */
  lift(evenFiles = true) {
    if (this.#kind !== STREAM || this.#hasConsumer || this.isForeign) return;
    const source = this.#source;
    if (source && (source.isDisturbed || source.isLocked)) return;
    const feed = this.#inflow ?? source.feed;
    if (!evenFiles && feed?.readsOnce) return;
    const whole = feed ? feed.lift?.() : source.state === require("./readable").CLOSED && new Part(NO_BYTES);
    if (!whole) return;
    if (source) (source.finish(), source.markConsumed());
    const mime = this.#mime;
    if (!(whole instanceof Part) && !mime.header) return this.#become(BYTES, whole);
    const part = whole instanceof Part ? whole : partOfBytes(whole);
    part.facts = this.#facts;
    this.#become(BLOB, mime.header && mime.header !== part.type ? part.typed(mime) : part);
  }
  /** Returns the content of what is no stream, and leaves the body used. */
  take() {
    const { content } = this;
    if (this.#kind !== NULL) this.#become(USED);
    return content;
  }
  /** Of what will not be sent. */
  discard(reason) {
    if (this.kind !== STREAM) return void this.take();
    if (!this.isUsable) return;
    const source = this.source();
    (require("./readable").quietly(source.cancel(reason)), source.markConsumed());
  }
  #takePart() {
    const [kind, facts, content] = [this.#kind, this.facts, this.take()];
    if (kind === BLOB) return content;
    const part = partOfBytes(kind === TEXT ? encodeText(content) : (content ?? NO_BYTES));
    return ((part.facts = facts), part);
  }
  /** The state of its stream, which is made if need be. That locks a stream of the engine. */
  source() {
    // The getter lets go of an inflow that has failed.
    const { kind, mime } = this;
    const inflow = this.#inflow;
    if (this.isForeign) return require("./readable").sourceOf(this.#stream);
    if (this.#source) return (this.#isFetched && this.#source.origin?.noteUse?.(), this.#source);
    if (kind === NULL) return endedSource();
    if (kind === USED || this.#hasConsumer) {
      const source = inflow?.isDone === false ? require("./readable").lazySource() : endedSource();
      return (source.markConsumed(), source);
    }
    const source = inflow
      ? (inflow.source = require("./readable").lazySource(inflow, NATIVE_STREAM))
      : kind === FAILED
        ? endedSource(this.content, true)
        : sourceOfPart(this.#takePart());
    if (kind === BYTES && source.feed) source.feed.ownsBytes = true;
    this.#become(STREAM);
    [this.#source, this.#mime, this.#facts] = [source, mime, source.facts];
    return source;
  }
  asStream() {
    return this.#kind === NULL ? null : (this.#stream ??= require("./readable").streamOf(this.source()));
  }
  /** As that, when the program asks for it. */
  shownStream() {
    if (!this.#stream) this.#source?.feed?.noteStream?.();
    return this.asStream();
  }
  textStream() {
    const { lazySource, streamOf } = require("./readable");
    const { kind } = this;
    if (kind === STREAM || kind === FAILED || (kind === BLOB && this.content.range)) {
      const source = this.source();
      const text = kind === FAILED ? source : require("./consumers").decodedSource(source);
      if (source.origin) (decodedOrigins ??= new WeakMap()).set(text, source.origin.constructor);
      return (this.take(), streamOf(text));
    }
    const [source, text] = [lazySource(), $prelude.stateOfPromise(this.read("text"))[1]];
    if (text) source.enqueue(text);
    return (source.close(), streamOf(source));
  }

  /** A rejected promise if it cannot be read. */
  refusal() {
    const { kind } = this;
    if (kind < STREAM) return;
    if (this.isDisturbed) return Promise.reject(alreadyUsed("Body already used"));
    if (kind === FAILED) return Promise.reject(this.take());
    if (this.isLocked) return Promise.reject(invalidState("ReadableStream is locked"));
  }
  /** "how" is the name of the method. A Blob gets the type unless it has one. */
  read(how, mime, mayBeNull) {
    const kind = this.#kind;
    if (kind === STREAM) return this.#readStream(how, mime, mayBeNull);
    if (how === "blob") return withUsualType(this.#takePart(), mime, true).read(how);
    const content = this.take();
    if (mayBeNull && (kind === BLOB ? content.bytes : content)?.length === 0) return Promise.resolve(null);
    if (kind === BLOB) return content.read(how);
    try {
      if (kind !== TEXT) return Promise.resolve(valueOfBytes(content ?? NO_BYTES, how, true));
      if (how === "text") return Promise.resolve(plainText(content));
      return Promise.resolve(
        how === "json" ? jsonOf(plainText(content), !content) : valueOfBytes(encodeText(content), how, true),
      );
    } catch (error) {
      return Promise.reject(error);
    }
  }
  /** For a stream that the engine has only seen, so that its chunks need not cross. */
  #takeBack() {
    if (this.isForeign) this.#source = $readableStateOf?.(this.#stream, true) ?? this.#source;
  }
  #readStream(how, mime, mayBeNull) {
    this.#takeBack();
    const [source, facts] = [this.#source, this.#facts];
    this.#hasConsumer = true;
    if (this.#inflow) return this.#gather(how, mime);
    if (this.isForeign) {
      const headers = mime?.header ? [["content-type", mime.header]] : [];
      return callInEngine("Response", how, newInEngine("Response", this.#stream, { __proto__: null, headers }), []);
    }
    const { consume, converted } = require("./consumers");
    const promise = mayBeNull
      ? converted(consume(source, "text"), text => (text ? jsonOf(text) : null))
      : consume(source, how);
    source.markConsumed();
    if (how !== "blob") return promise;
    return converted(promise, blob => {
      const part = require("./blobs").partOf(blob);
      if (part) withUsualType(part, newType(mime.given, mime.given, true), facts & NATIVE_STREAM).facts = facts;
      return blob;
    });
  }
  #gather(how, mime) {
    const { promise, resolve, reject } = Promise.withResolvers();
    this.#inflow.gather({
      reject,
      resolve(bytes) {
        try {
          if (how !== "blob") resolve(valueOfBytes(bytes, how, true));
          else resolve(require("./blobs").blobOf(withUsualType(partOfBytes(bytes), mime, true)));
        } catch (error) {
          reject(error);
        }
      },
    });
    return promise;
  }

  /** Of a download, which would otherwise only fail once it is read. */
  showFailure() {
    this.#source?.feed?.showFailure?.();
  }
  noteMoveOfFetched(wasUntouched) {
    const mirror = this.#source?.mirror;
    if (!mirror) return;
    mirror.isOfFetch = true;
    if (wasUntouched) this.#source.origin.awaitUseInEngine();
  }
  /** Whether it has come before the end of an upload, and nothing has asked for it. */
  get isUntouched() {
    return !!this.#source?.origin?.isUntouched;
  }
  clone() {
    (this.#source?.feed?.stopDelayingEnd?.(), this.showFailure());
    const feed = this.#source?.feed;
    if (this.kind === STREAM && feed?.readsRepeatably?.() !== false) this.lift();
    const kind = this.#kind;
    if (kind === NULL) return this;
    if (kind === USED) return new Body(EMPTY);
    if (kind !== STREAM) this.#stream = undefined;
    if (kind === BYTES) this.#become(BLOB, this.#takePart());
    // Bun encodes it now.
    if (kind === TEXT) this.content = this.content.toWellFormed();
    if (kind === STREAM || (kind === BLOB && this.content.range?.store.yieldsOnce())) return this.#tee();
    return new Body(this.#kind, this.#kind === BLOB ? this.content.copy() : this.content);
  }
  #tee() {
    if (this.isDisturbed || (this.#facts & NATIVE_STREAM && this.isLocked)) return new Body(USED);
    this.#takeBack();
    const source = !this.isForeign && this.source();
    const [ours, theirs] = source
      ? require("./readable").tee(source, source.facts, true)
      : clonesInEngine(this.#stream);
    [this.#source, this.#stream] = [$readableStateOf?.(ours), ours];
    const copy = Body.ofSource($readableStateOf?.(theirs), theirs);
    return ((copy.#mime = this.#mime), copy);
  }
}
/** Nothing changes it. */
const NO_BODY = new Body(NULL);

let decodedOrigins;
/** The class of the first feed of a stream, or of the stream whose text it has. */
const classOfOrigin = source => source.origin?.constructor ?? decodedOrigins?.get(source);
/** Whether only the engine can make a body of it. This has no effects. */
function isBodyForEngine(x) {
  if (!$isObject(x)) return false;
  if (ArrayBuffer.isView(x)) return !!$hugeBytes(x);
  if (bytesIn(x)) return false;
  if (Array.isArray(x) && !$prelude.partsOfProxy(x))
    return Object.values(Object.getOwnPropertyDescriptors(x)).some(({ value }) => $prelude.isHost(value));
  if (!$prelude.isHost(x) && (!$prelude.canCross(x) || $hasBlobBrand?.(x) || $formEntriesOf?.(x))) return false;
  return (
    !$inheritsReadableStream(x) &&
    !(x instanceof URLSearchParams) &&
    !(x instanceof URL) &&
    !(Symbol.asyncIterator in x)
  );
}
function bodyOfStream(stream) {
  const body = Body.ofSource($readableStateOf?.(stream), stream);
  if (body.isUsable) return body;
  throw new TypeError("Body object should not be disturbed or locked");
}
/** Of anything else. */
function bodyFrom(x) {
  if (typeof x === "string") return x ? new Body(TEXT, x) : new Body(EMPTY);
  if (x == null) return NO_BODY;
  const bytes = bytesIn(x) ?? $hugeBytes(x);
  if (bytes) return bytes.length ? new Body(BYTES, copyOf(bytes)) : new Body(EMPTY);
  if (isString(x)) return bodyFrom(`${x}`);
  if ($hasBlobBrand?.(x)) return new Body(BLOB, require("./blobs").partOf(x).copy());
  if ($inheritsReadableStream(x)) return bodyOfStream(x);
  if ($formEntriesOf?.(x)) return new Body(BLOB, require("./forms").partOfForm(x));
  if (x instanceof URLSearchParams)
    return new Body(BLOB, new Part(encodeText(URLSearchParams.prototype.toString.call(x))).typed(FORM_TYPE));
  const isGenerator = typeof x === "function" && x[Symbol.toStringTag] === "AsyncGeneratorFunction";
  const iterate = isGenerator ? x : $isObject(x) && $asyncIteratorForCaller(x);
  if (typeof iterate === "function")
    return bodyOfStream(require("./direct").streamOfIterable(iterate, isGenerator ? undefined : x));
  if (!Array.isArray(x)) {
    const text = `${x}`;
    const part = partOfBytes(encodeText(text));
    part.isAscii = !!text && part.bytes.length === text.length;
    return new Body(BLOB, part);
  }
  const { Blob, partOf } = require("./blobs");
  const blob = new Blob(x);
  return partOf(blob) ? new Body(BLOB, partOf(blob)) : bodyOfStream(blob.stream());
}

module.exports = {
  NULL,
  EMPTY,
  TEXT,
  BYTES,
  BLOB,
  STREAM,
  USED,
  FAILED,
  NO_BODY,
  Body,
  alreadyUsed,
  bodyFrom,
  isBodyForEngine,
  classOfOrigin,
};
