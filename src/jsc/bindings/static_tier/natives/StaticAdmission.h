// The part of StaticLoop.cpp that lets clients wait while memory is short. See "Little memory" in DESIGN.md.
// An event that is passed over comes again with the next wait. So no socket can be forgotten.
#pragma once

namespace Admission {

// How long a pause waits for memory to be freed. After that, the program gets another quarter of what is left.
constexpr Seconds patience = 400_ms;

// A pause begins when less than this is left. It is 0 if none would help.
static int64_t threshold;
// A load that has shown that it fits is not to wait again and again. So until memory has been plentiful for a minute, the threshold stays below this. Otherwise 0.
static int64_t ceiling;
static uint64_t ceilingEnds;
static MonotonicTime pausedAt, reliefIsDue;
static struct {
    // The least that a collection has left, and what the sockets had at first.
    int64_t deepest, queued;
    // Those that have been passed over, and the longest queue of a listener.
    int64_t clients, callers;
} lastPause;
// By descriptor, when its input was last passed over.
static Vector<MonotonicTime>* refusedAt;
// For a while after a pause, only one client at a time may send much. Many halves of uploads would never free anything.
static MonotonicTime narrowUntil;
// How many clients that pause has kept waiting.
static int64_t crowd;
static struct {
    int fd;
    MonotonicTime since, heardAt;
    // What it has sent without an answer.
    uint64_t bytes;
} leader;
static bool hasRefused, hasAdmitted;
// Frames that are held back have no event, so they would always come last. After every other pause, they get a turn for themselves.
static bool hasHeldFrames, framesGoFirst, wentFirst;
// Each event earns 1 KB, and each new high of this process's memory is paid for. While some is left, clients are not what fills it.
static int64_t credit, lowest;
static void charge(Memory::Level level)
{
    int64_t most = level.reserve / 4, left = level.left + level.others;
    credit = std::clamp<int64_t>(credit - std::max<int64_t>(lowest - left, 0), -(128 << 10), most);
    lowest = std::clamp(lowest, left - most, left);
}

// Of the memory or of the heap, whichever has less left.
static Memory::Level tightest()
{
    auto heap = Memory::runtime->levelOfHeap();
    return heap.left < Memory::level.left || !Memory::level.reserve ? heap : Memory::level;
}
// Collecting a large heap and closing many clients both take memory.
static int64_t lastResort(Memory::Level level) { return std::min<int64_t>(level.reserve / 8, 32 << 20); }

NEVER_INLINE static bool isExempt(int fd, bool isListener)
{
    int value = 0;
    // Where TCP tries again, a Unix socket with a full queue refuses.
    if (socklen_t size = sizeof value; isListener)
        return !pausedAt || getsockopt(fd, SOL_SOCKET, SO_DOMAIN, &value, &size) || value == AF_UNIX;
    // The end of a connection frees memory.
    if (ioctl(fd, FIONREAD, &value) || !value)
        return true;
    if (pausedAt || framesGoFirst)
        return false;
    auto now = MonotonicTime::now();
    if (now > narrowUntil)
        return narrowUntil = {}, true;
    if (value < 32 << 10)
        return true;
    // If a request of that size fits for each of them, they need not take turns.
    uint64_t bytes = Network::unansweredBytes(fd, value);
    if (std::cmp_less(bytes, threshold / 8 / crowd))
        return true;
    // The one that has got furthest is likely to end first, unless it is a stream. It may only have been slow for a moment.
    bool isAhead = bytes > leader.bytes && std::cmp_less(bytes, tightest().reserve);
    if (fd != leader.fd && (isAhead || now > leader.heardAt + 2_ms || now > leader.since + 100_ms))
        leader = { fd, now, now, bytes };
    return fd == leader.fd && (leader.heardAt = now, leader.bytes = bytes, true);
}
NEVER_INLINE static void noteRefusal(int fd, bool isListener)
{
    if (!refusedAt)
        refusedAt = new Vector<MonotonicTime>;
    while (std::cmp_less_equal(refusedAt->size(), fd))
        refusedAt->append(MonotonicTime());
    if (isListener)
        lastPause.callers = std::max<int64_t>(lastPause.callers, Network::queuedClients(fd));
    else
        lastPause.clients += std::exchange(refusedAt->at(fd), MonotonicTime::now()) < pausedAt;
    hasRefused = true;
}
// A timeout of that length is not the client's fault then.
static bool wasKeptWaiting(int fd, double milliseconds)
{
    return refusedAt && fd >= 0 && std::cmp_less(fd, refusedAt->size()) && refusedAt->at(fd) && (MonotonicTime::now() - refusedAt->at(fd)).milliseconds() < milliseconds;
}
extern "C" bool Bun__StaticTier__wasKeptWaiting(int fd, double milliseconds) { return isMainThread() && wasKeptWaiting(fd, milliseconds); }

// The second is since the last long turn.
static bool isServer, hasHadEvent;
// Its buffer must not be in a frame that collects: old words would show through it.
NEVER_INLINE static bool hasBeenLarge() { return Memory::Report("/proc/self/status").number("\nVmHWM:\t") << 10 > Memory::limit.bytes / 2; }
// One call of a parser may take most of the memory, and nothing is collected meanwhile. So what such a turn has left must be gone before the next.
// If timers have yet to run in this turn, it is too soon to try again.
static void reviewTurn(bool hasEnded)
{
    static uint64_t endedAt, relievedAt, retries, looks;
    // The first follows the memory down at once, but up only by a quarter with each burst: what was there before may have been its input.
    static int64_t goal, retryAbove;
    uint64_t now = us_internal_coarse_ms();
    auto& level = Memory::level;
    auto& rise = Memory::rise;
    // A huge cell may be filled before the level is stale. The next request would collect below the frames of the server, where any number may point into it.
    bool wasLong = now - std::exchange(endedAt, now) >= 24 || rise.tookHalf;
    if ((looks ? looks-- : wasLong && std::exchange(hasHadEvent, false) && Memory::isStale()) || rise.tookHalf)
        Memory::runtime->check();
    // Not the difference to the last turn. An ordinary collection may have freed the input already.
    int64_t kept = std::min(rise.bytes, level.own - goal);
    bool isBurst = wasLong && kept > Memory::limit.bytes / 16 && level.room() > 0 && (kept > level.room() / 3 || (level.left > 0 && hasBeenLarge()));
    // It may still be in use for the answer.
    if (isBurst || (retries && level.own >= goal && (level.own > retryAbove || (retries > 2 && hasEnded && now >= relievedAt + 8)))) [[unlikely]] {
        if (isBurst)
            goal += (level.own - goal) / 4;
        Memory::runtime->relieve();
        endedAt = relievedAt = us_internal_coarse_ms();
        // To fill a megabyte takes about a millisecond.
        bool wasCheap = static_cast<int64_t>(endedAt - now) < 64 + (kept >> 23);
        retries = isBurst ? (wasCheap ? 4 : 1) : retries - 1;
        retryAbove = level.own + Memory::limit.bytes / 128, looks = retries ? 1000 : 0;
    }
    if (level.own < goal)
        goal = level.own, retries = looks = 0;
    rise = { level.own };
}

ALWAYS_INLINE static bool isOrGetsPaused()
{
    if (pausedAt)
        return true;
    if (Memory::isStale())
        Memory::runtime->check();
    auto level = tightest();
    charge(level);
    threshold = std::min(level.reserve, std::max(threshold, level.left > 2 * lastResort(level) ? level.left / 2 : 0));
    if (ceiling) [[unlikely]] {
        if (uint64_t now = us_internal_coarse_ms(); now > ceilingEnds)
            ceiling = 0;
        else if (threshold = std::min(threshold, ceiling); level.left < level.reserve)
            ceilingEnds = now + 60000;
    }
    if (threshold && level.left < threshold) [[unlikely]]
        pausedAt = MonotonicTime::now(), reliefIsDue = {}, lastPause = { threshold, level.queued, 0, 0 };
    return !!pausedAt;
}
// Whether anybody may have to wait. This begins no pause.
static bool isShort()
{
    if (pausedAt || narrowUntil || framesGoFirst)
        return true;
    if (Memory::isStale())
        Memory::runtime->check();
    auto level = tightest();
    return level.left < level.reserve;
}
// Whether to read from a client now, or to accept one. It does not collect.
static bool admits(int fd, bool isListener)
{
    isServer = hasHadEvent = true;
    if (!isOrGetsPaused() && !narrowUntil && !framesGoFirst) [[likely]]
        return credit += 1024, true;
    return isExempt(fd, isListener) ? (credit += 1024 * !pausedAt, hasAdmitted = true) : (noteRefusal(fd, isListener), false);
}

// By descriptor, for HTTP/2.
struct Session {
    // If it is the tier's, the argument for admitsWindow.
    int share = 0;
    // If it is the engine's, since when its held frames have waited for their turn, and how many bytes that still lasts.
    MonotonicTime heldSince;
    int64_t owed = 0;
    // Whether the end of its input waits for them.
    bool hasEnded = false;
    // While requests are paced: how many streams it had at the last look, and how many places they have taken.
    int streams = 0, places = 0;
};
static Vector<Session>* sessions;
static bool hasSession(int fd) { return sessions && std::cmp_less(fd, sessions->size()); }
NEVER_INLINE static Session& sessionOf(int fd)
{
    if (!sessions)
        sessions = new Vector<Session>;
    while (!hasSession(fd))
        sessions->append(Session());
    return sessions->at(fd);
}
static void noteBehind(int fd, int share)
{
    if (fd >= 0 && (share || hasSession(fd)))
        sessionOf(fd).share = share;
}
// Beyond their shares, all reads of one pause may take an eighth of what is left.
static bool hasRoomToSpare()
{
    static MonotonicTime since;
    static int64_t least;
    if (Memory::isStale())
        Memory::runtime->check();
    int64_t left = tightest().left;
    if (std::exchange(since, pausedAt) != pausedAt)
        least = left - std::max<int64_t>(left / 8, 512 << 10);
    return left >= least;
}
// The output of HTTP/2 only goes on after input. So a client that has some waiting is read in a pause, and its session holds back all but the windows.
// The second is how much more input is little beside that output. It is 0 if none waits, and -1 if so much is held back that it is not to be read at all.
NEVER_INLINE static bool admitsWindow(int fd, int share)
{
    int unread = 0;
    return share > 0 && pausedAt && !ioctl(fd, FIONREAD, &unread) && (unread <= share || (unread < 16 << 10 && hasRoomToSpare())) && (hasAdmitted = true);
}
// As in sessions.js.
static int shareOf(int64_t output, int64_t held)
{
    if (held >= 64 << 10)
        return -1;
    return output ? std::max<int64_t>(std::min<int64_t>(output / 64, 64 << 10) - held, 1) : 0;
}

// Requests pile up in a long pause, and what they take may only show later. So they begin about as often as before, and twice as often after each step.
constexpr Seconds stepOfPace = 750_ms;
static MonotonicTime pacedFrom, nextRequestAt;
static Seconds firstGap;
static bool isPaced(MonotonicTime time) { return pacedFrom && time < pacedFrom + 8 * stepOfPace; }
// Returns those of this second or of the last, whichever has had more.
static unsigned countRequests(unsigned more)
{
    static uint64_t second;
    static unsigned current, last;
    if (uint64_t passed = (us_internal_coarse_ms() >> 10) - second)
        second += passed, last = std::exchange(current, 0) * (passed == 1);
    return std::max(current += more, last);
}
// A request that has been answered passes its place on, for as long as the requests have taken little memory. So they do not wait for the pace.
static struct {
    int64_t free, budget, lastLeft;
} places;
static void startPace(MonotonicTime now, int64_t left)
{
    pacedFrom = now, firstGap = 1_s / std::max(countRequests(0), 250u), places = { 0, 1 << 20, left };
    for (int fd = 0; hasSession(fd); fd++)
        sessionOf(fd).streams = sessionOf(fd).places = 0;
}
static bool passesPlaces() { return pacedFrom && places.budget > 0; }
static void noteStreams(int fd, int streams, bool hasOpened)
{
    if (!passesPlaces())
        return;
    auto& session = sessionOf(fd);
    int answered = std::clamp(std::exchange(session.streams, streams) + hasOpened - streams, 0, session.places += hasOpened);
    session.places -= answered, places.free += answered;
}
NEVER_INLINE static bool isTooEarly(bool hasOpened)
{
    auto now = MonotonicTime::now();
    if (!isPaced(now))
        return pacedFrom = {}, false;
    if (int64_t left = tightest().left; passesPlaces())
        places.budget += hasOpened * (64 << 10) - std::max<int64_t>(std::exchange(places.lastLeft, left) - left, 0);
    if (passesPlaces() && places.free)
        return !(places.free -= hasOpened) && now < nextRequestAt;
    double steps = (now - pacedFrom) / stepOfPace;
    if (int whole = steps; hasOpened)
        nextRequestAt = std::clamp(nextRequestAt, now - 1_ms, now) + firstGap / ((1 << whole) * (1 + steps - whole));
    return now < nextRequestAt;
}
// Takes whether a stream has been opened since the last call.
NEVER_INLINE static bool framesWait(bool hasOpened)
{
    if (hasOpened)
        countRequests(1);
    return isOrGetsPaused() || (pacedFrom && isTooEarly(hasOpened));
}

// The rest of a broken connection is read at once, but the program may only hear of the end after the batch. So each turn takes a few.
NEVER_INLINE static bool admitsRest(int fd, uint32_t turn)
{
    static uint32_t lastTurn;
    static int64_t taken;
    int unread = 0;
    if (Memory::isStale())
        Memory::runtime->check();
    if (Memory::level.left >= Memory::level.reserve || ioctl(fd, FIONREAD, &unread) || !unread)
        return true;
    if (std::exchange(lastTurn, turn) != turn)
        taken = 0;
    if (taken > std::max<int64_t>(std::abs(Memory::level.left) / 16, 64 << 10))
        return hasRefused = true, false;
    return taken += unread, hasAdmitted = true;
}

NEVER_INLINE static void reviewPause()
{
    auto start = MonotonicTime::now();
    if (start < reliefIsDue)
        return;
    bool isNew = !reliefIsDue;
    Memory::runtime->relieve();
    auto now = MonotonicTime::now();
    auto level = tightest();
    int64_t before = threshold;
    lastPause.deepest = std::min(lastPause.deepest, level.left);
    if (int64_t lower = level.left / 4 * 3; lower < std::min(threshold, level.reserve)) {
        bool areLight = (charge(level), credit > 0);
        // Where the buffers of sockets count, waiting may be what fills the memory.
        bool doesHarm = level.queued - lastPause.queued > std::max<int64_t>(level.left / 2, 1 << 20);
        if (!areLight && !doesHarm && (isNew || now < pausedAt + patience) && (level.left < lastResort(level) || !Loop::waitsInVain()))
            return void(reliefIsDue = std::min(now + std::max(2 * (now - start), 10_ms), pausedAt + patience));
        threshold = lower;
        if (int64_t veryLast = lastResort(level) / 4; level.left < (areLight ? veryLast : lastResort(level))) {
            // Far beyond the limit, that is evidently none.
            if (!areLight && !doesHarm && level.isFatal && level.left > -level.reserve && (Network::resetSomeClients(true) || (level.left < veryLast && Network::resetSomeClients(false))))
                return threshold = lastResort(level), pausedAt = now, void(reliefIsDue = now + 10_ms);
            threshold = level.left < veryLast ? 0 : std::min(lower, veryLast);
        }
    }
    // Garbage alone is no reason to take turns, but only to go on with that for large uploads.
    if (!isNew || (narrowUntil && leader.bytes > 1 << 20))
        narrowUntil = now + 1_s, leader.since = leader.heardAt = now;
    if (!isNew) {
        if (now > pausedAt + patience / 4)
            startPace(now, level.left);
        else if (isPaced(pausedAt))
            pacedFrom = std::min(now, pacedFrom + (now - pausedAt));
        crowd = std::max<int64_t>(lastPause.clients + lastPause.callers, 1);
        int64_t least = std::min(std::min<int64_t>(level.reserve / 4, 16 << 20) + (crowd << 20), std::max<int64_t>(level.reserve / 2, 64 << 20));
        ceiling = std::max({ before / 4 * 3, 2 * (before - lastPause.deepest), least }), ceilingEnds = us_internal_coarse_ms() + 60000;
    }
    framesGoFirst = wentFirst = std::exchange(hasHeldFrames, false) && !wentFirst;
    pausedAt = {};
}
// Between two batches of events. It may collect.
static void beforeWait()
{
    if (framesGoFirst = false; !hasRefused && !pausedAt) [[likely]]
        return;
    if (pausedAt)
        reviewPause();
    // The wait would return at once.
    if (bool wasBusy = std::exchange(hasAdmitted, false); std::exchange(hasRefused, false) && !wasBusy)
        usleep(pausedAt ? 500 : 100);
}

}
