// What other static threads have for this one. See static_tier/natives/StaticMailboxes.h, which has these enums too.

const { Watch, READABLE } = require("./loop");
const { post } = require("./mail");

const News = { MESSAGES: 0, OTHER_CLOSED: 1 };
const Delivery = { CLOSE_ONLY: 0, IDLE: 1, EACH: 3 };
const Closed = { NO: 0, COLLECTED: 1, BY_REQUEST: 2 };
const MESSAGES_PER_TURN = 1024;

/** By their handles. Each has "hearOfMessages" and "hearOfClose", and may also get a notice for an earlier owner of its handle. */
const receivers = [];
const notices = new Uint32Array(256);
const room = new Uint8Array(notices.buffer);

function pass(notice) {
  const receiver = receivers[notice >>> 1];
  if (receiver) post(() => ((notice & 1) === News.MESSAGES ? receiver.hearOfMessages() : receiver.hearOfClose()));
}

/** Without an argument, it follows whatever may have given this thread a notice from itself. */
function takeNotices(hasRung = false) {
  for (let count = notices.length; count === notices.length; hasRung = false) {
    count = $sys.takeNotices(room, hasRung);
    for (let n = 0; n < count; n++) pass(notices[n]);
  }
}

let watch;

/** Before there is another thread. Returns whether it could. */
function listenToThreads() {
  if (watch) return true;
  const fd = $sys.noticeDescriptor();
  const made = fd >= 0 && new Watch(fd, () => takeNotices(true)).inBackground();
  if (!made || made.want(READABLE)) return false;
  [made.context, made.takesStaleInput, watch] = [undefined, true, made];
  return true;
}

function setReceiver(handle, receiver) {
  while (receivers.length <= handle) receivers.push(undefined);
  receivers[handle] = receiver;
}

function closeHandle(handle, how = Closed.BY_REQUEST) {
  setReceiver(handle, undefined);
  const result = $sys.closeHandle(handle, how);
  return (takeNotices(), result);
}

const sendDraft = handle => void ($sys.sendDraft(handle) && takeNotices());

function fireIn(context, target, event) {
  const outer = $sys.context();
  ($sys.setContext(context), $prelude.fire(target, event), $sys.setContext(outer));
}

/** The engine only gets the function's result, whose members lead back to the target. */
function staysStatic(target, newReal) {
  $prelude.keepListeners(target);
  $prelude.crossesAs(target, () => {
    const real = newReal();
    for (let o = target; o && o !== Object.prototype; o = Object.getPrototypeOf(o))
      for (const key of Object.getOwnPropertyNames(o)) {
        const get = () => (typeof target[key] === "function" ? target[key].bind(target) : target[key]);
        const d = { __proto__: null, get, set: x => (target[key] = x), configurable: true };
        if (key !== "constructor") Reflect.defineProperty(real, key, d);
      }
    return real;
  });
}

// prettier-ignore
module.exports = { Delivery, Closed, MESSAGES_PER_TURN, takeNotices, listenToThreads, setReceiver, closeHandle, sendDraft, fireIn, staysStatic };
