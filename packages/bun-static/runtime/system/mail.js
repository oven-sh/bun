// The tasks of MessagePort and BroadcastChannel, in the three queues of src/jsc/event_loop.rs.
// While the engine leads, each has a task in the engine's queue of the same kind.

/** As in StaticLoop.cpp. */
const [OWN, SENT, YIELDED] = [0, 1, 2];
const [own, sent, yielded] = [[], [], []];
const queues = [own, sent, yielded];

/** The engine begins with its tasks, though timers come next if it has started among the immediates. */
let awaitsTimers = false;
const passImmediates = () => $prelude.holdRejections((awaitsTimers = false));

let isNoted = false;
const note = isThere => isThere === isNoted || $prelude.noteMail((isNoted = isThere));
function post(kind, f) {
  if (awaitsTimers) ((kind = YIELDED), $prelude.holdRejections(true));
  queues[kind].push(f);
  if (!$prelude.engineLeads() || !$sys.postToEngine(kind)) note(true);
}
function move(from, to) {
  while (from.length) to.push(from.shift());
}
function admit(queue) {
  move(queue, own);
  return (note(own.length + sent.length + yielded.length > 0), own.length > 0);
}
$prelude.hooks.mail = {
  /** Returns whether there is anything to run. */
  refill: () => admit(sent),
  endYield: () => admit(yielded),
  next: () => own.shift(),
  hasOwn: () => own.length > 0,
  passImmediates,
  take: kind => queues[kind].shift(),
  handOver(isAmongImmediates) {
    note(false);
    if ((awaitsTimers = isAmongImmediates)) {
      (own.unshift(passImmediates), move(yielded, own), move(sent, own));
      (move(own, yielded), $prelude.holdRejections(yielded.length > 1));
    }
    queues.forEach((queue, kind) => queue.forEach(() => $sys.postToEngine(kind)));
  },
};

module.exports = {
  /** In the present batch of tasks, or first in the next. */
  postOwn: f => post(OWN, f),
  /** In the next batch, as if another thread had sent it. */
  post: f => post(SENT, f),
  /** After input and the timers have had their turn. */
  postNextTurn: f => post(YIELDED, f),
};
