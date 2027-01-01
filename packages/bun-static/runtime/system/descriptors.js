// Descriptors that are closed when their owners are collected: those of streams, sinks, children and databases, in either heap.
// An owner takes too little memory to bring on a collection. So this does, once they have a share of all that the process may have.

/** So few are not worth a collection. */
const FEW = 8;
/** Enough for a call that starts a few children. */
const FOR_ENGINE = 16;
/** The first full collection of a larger heap waits a millisecond for so many bytes, over a hundred times as long as it takes. */
const [SMALL_HEAP, BYTES_PER_MILLISECOND] = [2 ** 24, 10000];

/** How many have static owners, and how to close those of owners that have been collected. */
let count = 0;
const abandoned = [];
const closeOne = () => abandoned.length && (count--, abandoned.pop()());
/** How many the program has left to the collector so far. */
let dropped = 0;
/** How many it has closed since the last check. */
let closed = 0;
const abandoner = close => () => (dropped++, abandoned.push(close), $prelude.soon(closeOne));
/** Returns a token for the owner to keep. "close" must not refer to the owner. */
function guard(close) {
  noteOpened();
  const token = $prelude.whenUnused(abandoner(close));
  // Its release takes care of the turn itself.
  return ((token.onlyFrees = true), token);
}
/** Returns whether the descriptor was still guarded. It stays open. */
const unguard = token => !!token.release && ((token.release = undefined), count--, closed++, true);

/** Closes those of finalizers.js. */
let finalize;
function noteOpened(finalizeAll) {
  finalize ??= finalizeAll;
  hasHadRoom = false;
  // There may be neither a turn nor time for a look.
  if (32 * abandoned.length > limit) (closeFound(), (nextCount = FEW));
  grownAt = $prelude.clock(1);
  if (count + 1 >= nextCount && grownAt >= LOOKS.nextAt) (look(grownAt), ($prelude.hooks.untilSearch = untilSearch));
  if (count >= nextCheck && dropped >= FEW && $prelude.engineLeads()) keepRoomForEngine();
  count++;
}
const noteClosed = () => void (count--, closed++);

/**
 * A peer decides how many owners there are, and when they are dropped. So whatever makes a search seem worthwhile below,
 * each kind has a share of the time that nothing resets. Only the descriptors that it finds add to that.
 */
class Share {
  /** When there is time for another. */
  nextAt = 0;
  #paidBy = 0;
  #parts;
  /** It is one of so many parts. */
  constructor(parts) {
    this.#parts = parts;
  }
  charge(start, end) {
    const before = Math.max(this.#paidBy, end);
    // However long they take, two may follow each other.
    this.nextAt = before - this.#parts * ADVANCE;
    this.#paidBy = before + this.#parts * (end - start);
  }
  /** Takes how many milliseconds the descriptors that have been found are worth. */
  credit(worth) {
    this.#paidBy -= this.#parts * worth;
    this.nextAt = Math.min(this.nextAt, this.#paidBy - this.#parts * ADVANCE);
  }
}
/** So many milliseconds of a share may be spent ahead of time. */
const ADVANCE = 50;
/** With many descriptors, a look takes hundreds of system calls. */
const LOOKS = new Share(200);
/** If one takes more milliseconds, the thread has waited for a processor. */
const LONGEST_LOOK = 1;

// A program may be at its limit for good. The descriptors that are found pay for some of the collecting.
// The rest is paid for by waiting so many times as long, and much longer each time. The first milliseconds of that are left out.
// However long one search in vain has taken, the program gets another, since the failure may have made it drop some.
const [CREDIT, FIRST_FACTOR] = [2000, 64];
/** The time that there is for the searches with one kind of reason. */
class Allowance {
  /** How many calls the program has seen fail since a search has found enough. */
  failuresSeen = 0;
  paidBy = 0;
  factor = FIRST_FACTOR;
  constructor(parts) {
    this.young = new Share(parts);
    this.full = new Share(parts);
  }
  credit(worth) {
    (this.young.credit(worth), this.full.credit(worth));
  }
}
const AS_PRECAUTION = new Allowance(100);
/** For files, connections and children. */
const FOR_COMMON_CALLS = new Allowance(32);
/** For listeners, watchers, databases, lookups and trees. One that keeps failing does not take the searches of the common calls. */
const FOR_RARE_CALLS = new Allowance(32);
/** Those of the engine get no second try, so they count as failed when little is left for them. */
const FOR_ENGINE_CALLS = new Allowance(32);
const FOR_CALLS = [FOR_COMMON_CALLS, FOR_RARE_CALLS, FOR_ENGINE_CALLS];

/** When the last search has ended, how long it took, and how many in a row have been in vain. */
let [searchedAt, cost, failures] = [0, 0, 0];
/** How many of those were for a lack of descriptors. */
let failuresAtLimit = 0;
/** When the last one with a full collection began, and how long it took without waiting for threads. */
let [thoroughAt, costOfFull] = [0, 0];
/** How many descriptors the process may have. */
let limit = Infinity;
/** The milliseconds that so many are worth to a call that has failed. However large the heap, a quarter of all pays for a full collection. */
const worthOf = found => found * Math.max(1, (4 * costOfFull) / limit);
/** When one has last helped a call that had failed. */
let relievedAt = -Infinity;
/** The fewest that have been open since the last search. */
let survivors = 0;
const countOfBoth = () => Math.max(count, $prelude.engineLeads() ? $sys.descriptorUse(true, count)[2] : 0);
function closeFound() {
  finalize?.();
  while (abandoned.length) closeOne();
}
/** The engine would leave it to its threads to close their files, and those may be busy. */
function collectInEngine() {
  $sys.closeAtOnce(true);
  try {
    $prelude.engine("collect");
  } finally {
    $sys.closeAtOnce(false);
  }
}
const noteRelief = () => ($prelude.hooks.reliefs = ($prelude.hooks.reliefs ?? 0) + 1);
/** Takes about how many are open, and returns about how many it has closed. */
function search(held, isThorough, isOut, allowance) {
  const hasFailed = allowance !== AS_PRECAUTION;
  const [start, ownBefore] = [$prelude.clock(1), count];
  if (count && finalize) $prelude.collectYoung();
  if (count) ($prelude.releaseUnused(false), closeFound());
  const [foundYoung, endOfYoung] = [ownBefore - count, $prelude.clock(1)];
  let found = foundYoung;
  // The next failure can look for the old ones.
  if ((isThorough &&= 4 * found < held && !(hasFailed && found >= FEW))) {
    [thoroughAt, held] = [start, countOfBoth() + found];
    // An owner that has crossed is in a cycle through both heaps.
    if ($prelude.engineLeads()) collectInEngine();
    if (count) ($prelude.releaseUnused(true), closeFound());
    [found, costOfFull] = [ownBefore - count, $prelude.clock(1) - start];
    // A call that can go on does not wait for a count of those of the engine.
    if (held >= ownBefore + FEW && !(hasFailed && found)) {
      found = Math.max(found, held - countOfBoth());
      // Its threads may still be closing those that one of its own collections has found.
      for (let time = 1; hasFailed && time <= 4 && found < FEW; time *= 2)
        ($prelude.sleep(time), (found = Math.max(found, held - countOfBoth())));
    }
  }
  survivors = Math.max(held - found, count);
  searchedAt = $prelude.clock(1);
  cost = searchedAt - start;
  const { young, full } = allowance;
  young.charge(start, endOfYoung);
  if (isThorough) full.charge(endOfYoung, searchedAt);
  // One search may come too early for the owners that another finds, so all that helps a failed call pays for every kind.
  if (hasFailed) for (const other of FOR_CALLS) other.credit(worthOf(found));
  else (young.credit(foundYoung / 200), full.credit((found - foundYoung) / 20));
  failures = found < FEW ? failures + 1 : 0;
  failuresAtLimit = failures && failuresAtLimit + +isOut;
  if (!found) allowance.failuresSeen++;
  if (!failures) {
    dropped += found;
    for (const other of FOR_CALLS) other.failuresSeen = 0;
  }
  if (found && hasFailed) relievedAt = searchedAt;
  if (found) noteRelief();
  return found;
}

// The engine, a resolver or SQLite does not try again when it finds no descriptor, and the server only waits for one.
// So there are searches between turns too, where Bun has the timer of its collector. Time has to pay for them.

/** The next look comes at that time, or with so many descriptors. */
let [nextLook, nextCount] = [0, FEW];
/** When a search will have been paid for, or 0 if there is no need of one. */
let due = 0;
/** The same for the full collection that the last search has left out. */
let owedAt = 0;
/** Comes between two turns. Returns the milliseconds until it has to come again: a program that falls idle takes one more turn for this. */
function untilSearch() {
  const now = $prelude.clock(1);
  const time = now >= nextLook && look(now) >= 0 ? owedAt : due && Math.max(due, nextLook);
  return time ? time - now : Infinity;
}
/** Since when there have been many, how many files had no static owner at the last look, and when the latest were opened. */
let [manySince, others, grownAt] = [0, 0, 0];
/** Bun's timer has that period. */
const TICK = 1000;
/** After so many milliseconds without a new one, the program has stopped opening more. */
const SETTLING = 20;
/** Returns -1 if it has not searched. */
function look(now, allowance = AS_PRECAUTION) {
  const hasFailed = allowance !== AS_PRECAUTION;
  const { 0: most, 1: free, 2: files } = $sys.descriptorUse($prelude.engineLeads(), count);
  limit = most;
  const end = $prelude.clock(1);
  LOOKS.charge(now, Math.min(end, now + LONGEST_LOOK));
  nextLook = now + Math.max(20, 400 * Math.min(end - now, LONGEST_LOOK));
  // A program that only awaits promises takes no turn in which these would be closed.
  if (32 * abandoned.length > limit || 2 * abandoned.length > free) return (closeFound(), look(now));
  const held = Math.max(count, files);
  nextCount = count + Math.max(Math.min(free >> 2, limit >> 5), 4);
  nextCheck = Math.min(nextCheck, count + Math.max(free >> 1, 4));
  if (files - count >= others + FEW) grownAt = now;
  [survivors, others] = [Math.min(survivors, held), Math.max(files - count, 0)];
  const reserve = $prelude.engineLeads() ? FOR_ENGINE : 1;
  const isOut = hasFailed || (held >= FEW && free < reserve && $sys.countFreeDescriptors(reserve, 1024) < reserve);
  if (held < FEW || (32 * held < limit && !isOut)) return ((due = manySince = 0), -1);
  manySince ||= now;
  const added = held - survivors;
  const pause = doublings => Math.max(30, 16 * cost) * (isOut ? 1 : 8) * 2 ** Math.min(doublings, 5);
  due = isOut
    ? failuresAtLimit && searchedAt + pause(failuresAtLimit)
    : searchedAt && searchedAt + pause(32 * added >= limit ? 0 : failures);
  // A program that is still opening more has hardly dropped the first.
  if (!isOut) due = Math.max(due, Math.min(manySince + TICK, grownAt + SETTLING));
  // New ones have taken most of what was left, or half if they are cheap to find.
  const isCheap = !failures && searchedAt && 100 * cost < added;
  const areMany = added >= Math.max(isCheap ? free : 3 * free, FEW);
  const sizePaidAt = Math.max(manySince, thoroughAt) + (sizeOfHeaps() - SMALL_HEAP) / BYTES_PER_MILLISECOND;
  // Unless a full collection may follow, a young one would only hide the owners from later ones.
  const mayBeFull = now >= sizePaidAt || dropped >= FEW || $prelude.engineLeads();
  const isUrgent = areMany && mayBeFull && (!failures || now > searchedAt + 200 * cost);
  if (now < due && !isUrgent) return -1;
  // While the failures of its own calls bring on searches, more would only make the owners old sooner.
  if (!hasFailed && now < relievedAt + TICK && now < grownAt + SETTLING) return ((due = grownAt + SETTLING), -1);
  const { young, full } = allowance;
  if (now < young.nextAt) return ((due = young.nextAt), -1);
  // While there is room, the pause would cost a server more descriptors than it could find. The count passes for a search in vain.
  if (!isOut && !mayFindEnough()) {
    searchedAt = $prelude.clock(1);
    [survivors, cost, failures] = [held, searchedAt - end, failures + 1];
    return (young.charge(end, searchedAt), (due = owedAt = 0), -1);
  }
  const paidAt = Math.max(full.nextAt, isOut || isUrgent ? 0 : sizePaidAt);
  const isThorough = now >= paidAt;
  const found = search(held, isThorough, isOut, allowance);
  owedAt = isThorough ? 0 : paidAt;
  [due, nextCount] = [searchedAt + pause(failures), count + 4];
  return found;
}
/** Only a FinalizationRegistry gives an owner to the files of uncollected.rs. */
const mayFindEnough = () =>
  count >= FEW ||
  $prelude.hooks.hasRegistrations?.() ||
  $sys.hasCollectibleDescriptors(FEW, limit) ||
  $sys.engineHasRegistrations();
const sizeOfHeaps = () => $prelude.heapSize() - $prelude.sizeOfBuffers() + $sys.sizeOfEngine();

/** A collection that takes fewer milliseconds only waits for its share. */
const UNNOTICED = 5;
let nextSurvey = 0;
function areThereMany(now) {
  if (count >= FEW || !$prelude.engineLeads() || now < nextSurvey) return count >= FEW;
  return countOfBoth() >= FEW || ((nextSurvey = now + 200 * ($prelude.clock(1) - now)), false);
}
/** There are no descriptors left. Returns whether it has closed any. */
const closeAbandoned = isRareCall => closeWithin(isRareCall ? FOR_RARE_CALLS : FOR_COMMON_CALLS);
function closeWithin(allowance) {
  if (abandoned.length) return (closeFound(), noteRelief(), true);
  const start = $prelude.clock(1);
  const { young, full, failuresSeen, paidBy, factor } = allowance;
  if (failuresSeen > 1 && paidBy > start + CREDIT && costOfFull > UNNOTICED)
    return start >= nextLook && look(start, allowance) > 0;
  if (start < young.nextAt || !areThereMany(start)) return false;
  const found = search(Math.max(count, FEW), start >= full.nextAt, true, allowance);
  const debt = (thoroughAt >= start ? costOfFull : cost) - worthOf(found);
  allowance.paidBy = debt < 0 ? 0 : Math.max(paidBy, start) + factor * debt;
  allowance.factor = debt < 0 ? FIRST_FACTOR : 8 * factor;
  return found > 0;
}

// A program that keeps dropping owners uses up the time for precautions, and so does a busy machine.

const CHECKS = new Share(200);
/** The next check comes with so many descriptors. So many dropped ones have paid for checks. */
let [nextCheck, credited] = [FEW, 0];
/** It grows while the program drops more than about a fifth of its owners. A few hundred of them make a habit. */
let neglect = 0;
const HABIT = 1024;
function keepRoomForEngine() {
  CHECKS.credit((dropped - credited) / 20);
  // A search may yet find all that are open, and those count twice.
  neglect = Math.max(Math.min(neglect + 4 * (dropped - credited) - closed, HABIT + 4 * limit), -8 * count);
  [credited, closed] = [dropped, 0];
  // A search should only come a little before that of a failed call. If clients have the descriptors, there would be many more.
  if (neglect < HABIT || count < Math.min(2 * FOR_ENGINE, limit >> 2)) return;
  const start = $prelude.clock(1);
  if (start < CHECKS.nextAt) return;
  // The estimate may be twice too high.
  const free = $sys.descriptorUse(false, count)[1];
  const isOut = free < 4 * FOR_ENGINE && $sys.countFreeDescriptors(FOR_ENGINE, Math.min(count, 1024)) < FOR_ENGINE;
  CHECKS.charge(start, Math.min($prelude.clock(1), start + LONGEST_LOOK));
  const before = count;
  if (isOut && closeWithin(FOR_ENGINE_CALLS)) nextCount = FEW;
  nextCheck = count + Math.max(free >> 2, (7 * (before - count)) >> 3, 4);
}

// The starts of names. A pattern would change RegExp.$1 of the program.
const OPENS_ONE = "open readFile readPart readdir writeFile writeBlob appendFile appendBlob realpath glob".split(" ");
/** A lookup gets no second try. A copy of a tree takes one for each level, and two for a file. */
const NEEDS = { __proto__: null, cp: 8, lookUp: 2 };
/** Since the last one was opened. */
let hasHadRoom = false;
$prelude.hooks.makeRoomFor = name => {
  if (NEEDS[name] ? count < FEW && !$prelude.engineLeads() : count < FEW || hasHadRoom) return;
  const wanted = NEEDS[name] ?? (name.startsWith("copy") ? 2 : +OPENS_ONE.some(start => name.startsWith(start)));
  if (wanted && !(hasHadRoom = $sys.hasFreeDescriptors(Math.max(wanted, 2)))) makesRoom(wanted, name === "lookUp");
};
/** Whether there were not so many left, and it has closed some. */
function makesRoom(wanted, isRareCall = true) {
  const taken = [];
  let fd = 0;
  while (taken.length < wanted && (fd = $sys.fileDuplicate(2)) >= 0) taken.push(fd);
  for (const fd of taken) $sys.closeDescriptor(fd);
  return $prelude.mayOpenAgain(fd, isRareCall);
}

module.exports = { guard, unguard, noteOpened, noteClosed, closeAbandoned, makesRoom, untilSearch };
