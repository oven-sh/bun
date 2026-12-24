// The Worker of the web for a script of the image, as Worker.rs, worker_mailbox.rs and worker_options.rs of src/jsc/webcore.
// It has two pipes to its thread: one for messages, and one for all else. inWorker.js is at their other ends.

const { asInterface, codedError, constructInEngine, newInEngine } = require("./interfaces");
const { CloseEvent, ErrorEvent, defineHandler } = require("./events");
const { post, postNextTurn } = require("./mail");
const { Delivery, Closed, MESSAGES_PER_TURN, takeNotices, listenToThreads } = require("./mailbox");
const { setReceiver, closeHandle, sendDraft, fireIn, staysStatic } = require("./mailbox");
const { readSequence, listForWorker, pack, unpack, unpackEvent } = require("./parcels");

/** As Pipe::Ending of StaticMailboxes.h. */
const Ending = { EXITED: 0, STOPPED: 1, FAILED_TO_START: 2, OUT_OF_MEMORY: 3 };
const Report = { ONLINE: 0, ERROR: 1, ANSWER: 2 };

/** One end of the pipe for messages. The function gives their target, if there is one. */
class Inbox {
  context = $sys.context();

  constructor(handle, targetOf) {
    [this.handle, this.targetOf] = [handle, targetOf];
  }

  listen() {
    (setReceiver(this.handle, this), $sys.listenToPort(this.handle, Delivery.IDLE), takeNotices());
  }

  /** Returns whether there are more. */
  drain(most) {
    while (most--) {
      const count = $sys.openMessage(this.handle, true);
      if (count < 0) return false;
      const target = this.targetOf();
      if (target) (fireIn(this.context, target, unpackEvent(count)), $prelude.runJobs());
      else ($sys.closeMessage(), takeNotices());
    }
    return $sys.hasMessage(this.handle, true);
  }

  hearOfMessages() {
    if (this.drain(MESSAGES_PER_TURN)) postNextTurn(() => this.hearOfMessages());
  }

  hearOfClose() {}
}

/** Of node:worker_threads, once that has been loaded. */
const shared = { environmentData: undefined };

const entriesOf = env => Object.keys(env).map(name => [name, `${env[name]}`]);

function readArguments(given, name) {
  if (given && !Array.isArray(given)) throw $ERR_INVALID_ARG_TYPE(name, ["Array"], given);
  return given ? Array.from(given, item => String(item)) : undefined;
}

function readOptions(options) {
  const { name } = options;
  const isHeld = !("ref" in options) || !!options.ref;
  const data = "workerData" in options ? options.workerData : options.data;
  const { transferList } = options;
  const list = transferList == null ? undefined : readSequence(transferList);
  const env = options.env ?? $firstEnv;
  if (!$isObject(env))
    throw $ERR_INVALID_ARG_TYPE("options.env", ["object", "undefined", "null", "worker_threads.SHARE_ENV"], env);
  const setup = {
    name: typeof name === "string" ? name : "",
    env: entriesOf(env),
    argv: readArguments(options.argv, "options.argv") ?? [],
    execArgv: readArguments(options.execArgv, "options.execArgv"),
  };
  return { isHeld, data, list, setup };
}

const ROOT = "/$bunfs/root";
const isEmpty = x => !x || (Array.isArray(x) && !x.length);

/** One of those of threads.js. Undefined if only the engine can run it. */
function scriptOf(filename, options) {
  if (typeof filename !== "string" && !(filename instanceof URL)) return;
  if ($isObject(options)) {
    const { eval: isCode, preload, execArgv, shareEnv, env } = options;
    if (isCode || !isEmpty(preload) || !isEmpty(execArgv) || shareEnv || typeof env === "symbol") return;
  }
  const text = typeof filename === "string" ? filename : filename.href;
  const { scripts } = require("./threads");
  try {
    const path = require("node:path").resolve(ROOT, text.startsWith("file://") ? Bun.fileURLToPath(text) : text);
    return scripts.get(path) ?? scripts.get(path.replace(/(\.([cm]?[jt]s|[jt]sx))?$/, ".js"));
  } catch {}
}

const notRunning = () => codedError(Error, "ERR_WORKER_NOT_RUNNING", "Worker instance not running");

class Worker extends EventTarget {
  #id;
  #isOfNode;
  #inbox;
  /** 0 once the thread is gone. */
  #control = 0;
  #handlers = new Map();
  #isRunning = true;
  #isReleased = false;
  #wasTerminated = false;
  #isHeld = false;
  /** Their resolvers, in the order of the answers. */
  #questions = [];

  constructor(filename, options = undefined, ...rest) {
    const script = scriptOf(filename, options);
    if (script === undefined) return constructInEngine(Worker, new.target, [...arguments]);
    const { isHeld, data, list, setup } = readOptions($isObject(options) ? options : { __proto__: null });
    super();
    pack([data, shared.environmentData], list);
    const [near, far] = $sys.newPorts();
    sendDraft(near);
    this.#inbox = new Inbox(near, () => (this.#dispatchesEvents ? this : undefined));
    this.#inbox.listen();
    [this.#id, this.#isOfNode] = [$sys.newThreadId(), rest.length === 1];
    staysStatic(this, () => newInEngine("EventTarget"));
    (this.#hold(isHeld), $prelude.expectEvents(1));

    if (listenToThreads()) {
      pack({ ...setup, script, id: this.#id, isOfNode: this.#isOfNode, zone: $firstEnv.TZ }, undefined, far);
      this.#control = $sys.startWorker();
      setReceiver(this.#control, { hearOfMessages: () => this.#takeReport(), hearOfClose: () => this.#hearOfEnd() });
      ($sys.listenToPort(this.#control, Delivery.EACH), takeNotices());
    } else (closeHandle(far), post(() => this.#end(Ending.FAILED_TO_START)));

    const announced = this.#isOfNode ? rest[0] : this;
    process.nextTick(() => process.emit("worker", announced));
  }

  get #dispatchesEvents() {
    return !this.#wasTerminated && !this.#isReleased;
  }

  #hold(isHeld) {
    if (isHeld !== this.#isHeld) $prelude.hold((this.#isHeld = isHeld) ? 1 : -1);
  }

  #dispatch(event) {
    if (this.#dispatchesEvents) fireIn(this.#inbox.context, this, event);
  }

  /** The error comes in an array, or else not at all. */
  #fail(message, thrown) {
    const event = new ErrorEvent("error", thrown && this.#isOfNode ? { error: thrown[0] } : { message });
    if (thrown && thrown[0] === undefined) Object.defineProperty(event, "error", { __proto__: null, value: undefined });
    this.#dispatch(event);
  }

  /** Returns whether there was one. */
  #takeReport() {
    const count = $sys.openMessage(this.#control, false);
    if (count < 0) return false;
    const [kind, first, thrown, code] = unpack(count);
    if (kind === Report.ONLINE) this.#dispatch(new Event("open"));
    else if (kind === Report.ANSWER) this.#questions.shift().resolve(first);
    else {
      if (code !== undefined) require("./cloning").define(thrown[0], "code", code, true);
      this.#fail(first, thrown);
    }
    return true;
  }

  #hearOfEnd() {
    if (!this.#control || $sys.howOtherIsClosed(this.#control) === Closed.NO) return;
    while (this.#takeReport()) $prelude.runJobs();
    const [ending, code] = $sys.endingOfWorker(this.#control);
    (closeHandle(this.#control), (this.#control = 0));
    this.#end(ending, code);
  }

  #end(ending, code) {
    if (ending === Ending.STOPPED) code = this.#isOfNode ? 1 : 0;
    else if (ending !== Ending.EXITED) {
      const error =
        ending === Ending.FAILED_TO_START
          ? new TypeError("Failed to spawn worker thread")
          : this.#isOfNode
            ? codedError(
                Error,
                "ERR_WORKER_OUT_OF_MEMORY",
                "Worker terminated due to reaching memory limit: JS heap out of memory",
              )
            : new RangeError("Out of memory");
      (this.#fail(`${error}`, [error]), $prelude.runJobs(), (code = 1));
    }
    this.#isRunning = false;
    for (const { reject } of this.#questions.splice(0)) reject(notRunning());
    const inbox = this.#inbox;
    inbox.drain(Infinity);
    const reason = code ? "Worker exited abnormally" : "Worker terminated normally";
    fireIn(inbox.context, this, new CloseEvent("close", { wasClean: !code, code, reason }));
    (closeHandle(inbox.handle), (inbox.handle = 0));
    ((this.#isReleased = true), this.#hold(false), $prelude.expectEvents(-1));
  }

  /** See ANSWERS of inWorker.js. */
  #ask(question) {
    if (!this.#isRunning) return Promise.reject(notRunning());
    const resolvers = Promise.withResolvers();
    (pack(question), sendDraft(this.#control), this.#questions.push(resolvers));
    return resolvers.promise;
  }

  // These hold the places of the handlers.
  get onerror() {}
  get onmessage() {}
  get onmessageerror() {}

  postMessage(message, options = undefined) {
    (pack(message, listForWorker(options)), sendDraft(this.#inbox.handle));
  }

  ref() {
    if (this.#dispatchesEvents) this.#hold(true);
  }

  terminate() {
    ((this.#wasTerminated = true), $sys.stopWorker(this.#control));
  }

  get threadId() {
    return this.#isRunning ? this.#id : -1;
  }

  unref() {
    if (this.#dispatchesEvents) this.#hold(false);
  }

  getHeapSnapshot() {
    return this.#ask("snapshot");
  }

  getHeapStatistics() {
    return this.#ask("statistics");
  }

  startCpuProfileInternal() {
    return this.#ask("nothing");
  }

  stopCpuProfileInternal() {
    return Promise.resolve('{"nodes":[],"startTime":0,"endTime":0,"samples":[],"timeDeltas":[]}');
  }

  cpuUsageInternal() {
    return this.#ask("usage");
  }

  static {
    const isOurs = o => $isObject(o) && #id in o;
    for (const type of ["error", "message", "messageerror"]) defineHandler(this, type, o => isOurs(o) && o.#handlers);
    asInterface(this, isOurs);
  }
}

module.exports = { Worker, Inbox, Report, shared, scriptOf };
