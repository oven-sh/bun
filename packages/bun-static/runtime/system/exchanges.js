// One request to Bun.serve, from the call of its handler to the end of its response. RequestContext.rs is the model.

const { answerOf, receivedRequest } = require("./bodies");
const { Inflow } = require("./inflow");
const { withFewRepetitions } = require("./repetitions");
const { receivers, call } = require("./serving");
const { discard, isSendable, send, sendError, sendNothing, reportError } = require("./answers");

const TOO_LARGE = "Request body exceeded maxRequestBodySize";
const CLOSED = "The connection was closed.";
const abortError = message => new (require("./signals").DOMException)(message, "AbortError");
const [FULFILLED, REJECTED] = [1, 2];
const [NEEDS_UNSENT, GOES_ON] = [-1, 0];

/** The signal of a request, which few handlers ask for. It goes on to the WebSocket. */
class Closing {
  #controller;
  #reason;
  get signal() {
    this.#controller ??= new AbortController();
    if (this.#reason) this.#controller.abort(abortError(this.#reason));
    return this.#controller.signal;
  }
  get isAborted() {
    return this.#reason !== undefined;
  }
  abort(reason = CLOSED) {
    this.#reason = reason;
    // As for_native_caller in AbortSignal.rs.
    if (this.#controller)
      $prelude.outlastTimeout(isLate =>
        $prelude.abortDespiteTimeout(this.#controller, abortError(this.#reason), isLate),
      );
  }
}

/** It is also the "arrival" of its Request. */
class Exchange {
  #url;
  /** Unless it is the end of the URL. Bun shows the target as it has arrived, and the URL once the handler has waited. */
  #shownTarget;
  /** Each name and each value ends in a line feed. */
  #lines;
  /** As long as more of the body is to come. */
  #inflow;
  #closing;
  /** The CookieMap of the request, once the program has asked for it. */
  cookies;
  /** The text or the bytes of the response while they wait for the socket, or its Outflow. */
  unsent;
  /** Whether nothing else has those bytes. */
  ownsBytes = false;
  outflow;
  isOver = false;
  isUpgraded = false;
  hasCalledErrorHandler = false;
  constructor(id, listener, method, url, lines, mayUpgrade, oddTarget) {
    this.id = id;
    this.listener = listener;
    this.method = method;
    this.mayUpgrade = mayUpgrade;
    this.#url = url;
    this.#shownTarget = oddTarget;
    this.#lines = withFewRepetitions(lines);
    receivers.set(id, this);
  }

  // The request

  newRequest(hasBody, C) {
    if (hasBody) this.#inflow = new Inflow(this.id);
    return receivedRequest(this, this.method, this.#inflow, C);
  }
  url() {
    return this.#url;
  }
  get shownTarget() {
    return this.#shownTarget || this.#url.replace(/^https?:\/\/[^/]*/, "");
  }
  headerLines() {
    const lines = this.#lines.split("\n");
    return (lines.pop(), lines);
  }
  headerValue(key) {
    const at = $sys.serverField(this.#lines, key, false);
    return at >= 0 ? this.#lineAt(at) : at === -1 ? undefined : null;
  }
  /** As it has arrived, whatever the program has done to the headers. The key has to be in NEED_FIRST_VALUE of repetitions.js. */
  firstField(key) {
    const at = $sys.serverField(this.#lines, key, true);
    if (at >= 0) return this.#lineAt(at);
  }
  #lineAt(at) {
    return this.#lines.slice(at, this.#lines.indexOf("\n", at));
  }
  get closing() {
    return (this.#closing ??= new Closing());
  }
  signal() {
    return this.closing.signal;
  }
  afterCrossing(real, request) {
    for (const key of ["params", "cookies"])
      if (key in request && !(key in real))
        Object.defineProperty(real, key, { __proto__: null, get: () => request[key], configurable: true });
  }

  // Events

  onData(bytes, isLast) {
    const inflow = this.#inflow;
    if (isLast) this.#inflow = undefined;
    inflow?.push(bytes, isLast);
  }
  onWritable(offset) {
    if (this.outflow) this.outflow.onWritable();
    else this.advance($sys.exchangeGoOn, [this.id, this.unsent, offset]);
  }
  onReadable() {
    this.advance($sys.exchangeSendFile, [this.id]);
  }
  /** For a native that returns the "outcome" of exchange.rs. */
  advance(native, args) {
    const outcome = call(native, args);
    if (this.ownsBytes && outcome !== NEEDS_UNSENT) $sys.freeBytes(this.unsent);
    if (outcome === GOES_ON) this.unsent = void (this.unsent && $prelude.countCopy(this.unsent.length));
    else if (outcome !== NEEDS_UNSENT) this.onEnd();
    // Slow clients must not fill the heap. Very many bytes are outside of it.
    else if (
      !(typeof this.unsent === "object" && this.unsent.length > 2 ** 29) &&
      $prelude.shouldLeaveHeap(this.unsent.length)
    )
      this.advance($sys.exchangeKeep, [this.id, this.unsent]);
  }
  onEnd() {
    if (this.isOver) return;
    this.outflow?.onWritable();
    this.#leave();
    this.endBody();
  }
  onAbort(isTooLarge) {
    const [{ outflow }, reason] = [this, isTooLarge ? TOO_LARGE : CLOSED];
    this.#leave();
    if (isTooLarge) this.endBody(new Error(TOO_LARGE));
    this.closing.abort(reason);
    outflow?.abort(abortError(reason));
    this.endBody();
  }
  /** Its number is that of the peer from now on. */
  onUpgrade() {
    this.#leave();
    this.isUpgraded = true;
  }
  #leave() {
    receivers.delete(this.id);
    this.isOver = true;
    this.unsent = this.outflow = undefined;
  }
  endBody(error) {
    const inflow = this.#inflow;
    this.#inflow = undefined;
    inflow?.fail(error ?? abortError(CLOSED));
  }

  // The handlers

  handle(handler, request, runsJobs) {
    const { server } = this.listener;
    let result;
    let hasThrown = false;
    try {
      result = Reflect.apply(handler, server, [request, server]);
    } catch (error) {
      ((result = error), (hasThrown = true));
    }
    if (runsJobs) $prelude.runJobs();
    if (hasThrown || Error.isError(result)) return this.fail(result);
    const promise = $prelude.asPromise(result);
    if (!promise) return this.#answer(result);
    const state = $prelude.stateOfPromise(promise);
    if (state[0] === FULFILLED) return this.#answer(state[1]);
    // A rejection stays unhandled then.
    if (this.isOver && (this.isUpgraded || (state[0] === REJECTED && !this.#closing?.isAborted))) return;
    if (state[0] === REJECTED) return ($prelude.whenSettled(promise), this.fail(state[1]));
    this.#await(promise);
  }
  #await(promise) {
    this.#shownTarget = this.#url;
    $prelude.whenSettled(
      promise,
      result => this.#answer(result),
      error => this.fail(error),
    );
  }
  #answer(result) {
    const answer = answerOf(result);
    if (this.isOver) return discard(answer);
    if (!answer) return this.#refuse(result);
    if (isSendable(answer)) return send(this, answer);
    const rule = "HTTP status codes must be between 100 and 999 (Response.error() returns status 0).";
    this.fail(new Error(`Cannot send a Response with status ${answer.status}. ${rule}`));
  }
  #refuse(result) {
    try {
      const text = $isObject(result)
        ? Bun.inspect(result)
        : typeof result === "string"
          ? $prelude.stringify(result)
          : String(result);
      $prelude.printError(`error: Expected a Response object, but received '${text}'\n`);
    } catch (error) {
      $prelude.printError("error: Expected a Response object\n");
      return this.fail(error);
    }
    sendNothing(this);
  }
  /** Gives the "error" handler its one chance. */
  fail(error, status = 500) {
    if (this.isOver && !this.isUpgraded) return;
    const { server, onError } = this.listener;
    if (!onError || this.hasCalledErrorHandler) return this.#giveUp(error, status);
    this.hasCalledErrorHandler = true;
    const outer = $sys.context();
    let result;
    try {
      $sys.setContext(onError.context);
      result = Reflect.apply(onError.callback, server, [error]);
    } catch (second) {
      return this.#giveUp(second, 500);
    } finally {
      $sys.setContext(outer);
    }
    const recover = value => {
      const answer = answerOf(value);
      if (this.isOver) discard(answer);
      else if (answer && isSendable(answer)) send(this, answer);
      else this.#giveUp(error, status);
    };
    const promise = $prelude.asPromise(result);
    if (Error.isError(result)) this.#giveUp(result, 500);
    else if (!promise) recover(result);
    else if (!this.isOver) $prelude.whenSettled(promise, recover, second => this.#giveUp(second, 500));
  }
  #giveUp(error, status) {
    if (this.isUpgraded) reportError(error);
    else if (!this.isOver) sendError(this, error, status);
  }
}

module.exports = { Exchange };
