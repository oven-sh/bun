// clang-format off
// For --with bales. While the program waits, the bytes of its long typed arrays are compressed where they are.
//
// A bale is a range of whole pages of one cell. Its compressed bytes lie at its end, the pages in front of them have been given back, and none can be accessed.
// Any use is then a fault that opens the bale, so compiled code need not know. But the system would fail with EFAULT, and another thread could come at any time:
// - What makes a system call with the bytes of a typed array calls "open_bales" first. So does what gives their pages back.
// - A native may keep the address, or pass it to a thread. So a cell that one has got never has bales again. See "lend_bytes".
// - Once the engine is needed, there are none at all.
// Nor are there any near the limit of memory, where garbage would take the room that they need to be opened. See "check_memory".

struct Bale {
  // From "raw" on, the bytes are as they were.
  u32 from, steps, raw, to;
  u64 saved(void) const { return (steps & -getpagesize()) - from; }
};
// In the order of their addresses. Each takes up to two of the mappings that the system allows a process.
NO_ROOT Bale bales[512];
// Their pages never become huge again, which would slow down the use of a larger table for good.
constexpr u64 MOST_BALED = 16 << 20, LONGEST_BALED_CELL = 8 << 20;
static u64 baled_bytes(void) {
  u64 bytes = 0;
  for (Bale& bale : std::span(bales, bale_count)) bytes += bale.to - bale.from;
  return bytes;
}
NO_ROOT struct Baling {
  pthread_t thread;
  // Where the current round goes on, or 0. Then how often it has failed to compress that cell.
  u64 next, misses;
  // In milliseconds: when the next round or slice is due, or 0, and when all rounds will have been paid for. Then how long to wait once a bale has been opened.
  f64 due, paid_at, patience;
  // The time of the thread that this round has taken, and that it may have reached when the next slice is due, if the program still waits.
  f64 spent, most_work;
  f64 last_key;
  B has_opened, has_rested;
  // In bytes, for the statistics.
  u64 opened, dense;
} baling;

// The first one that ends behind that.
static Bale* bale_from(u64 address) { return std::ranges::upper_bound(bales, bales + bale_count, address, {}, [](Bale& bale) -> u64 { return bale.to; }); }

// Opens those that have any of these bytes, and returns whether there were any.
RARE B open_bales_in(u64 from, u64 to, B are_freed) {
  Bale *first = bale_from(from), *last = first, *end = bales + bale_count;
  while (last < end && last->from < to) last++;
  if (first == last) return false;
  SetForScope keeps(errno, +errno);
  auto allows_access = [](u64 from, u64 to) { return !mprotect((P)from, to - from, PROT_READ | PROT_WRITE); };
  auto opens_all = [&] {
    for (Bale *bale = first, *run; (run = bale) < last; bale++) {
      while (bale + 1 < last && bale->to == bale[1].from) bale++;
      if (!allows_access(run->from, bale->to)) return false;
    }
    return true;
  };
  // A process that has no mappings left can still change whole ones.
  if (!opens_all()) {
    while (first > bales && first[-1].to == first->from) first--;
    while (last < end && last[-1].to == last->from) last++;
    if (!opens_all()) die("out of memory");
  }
  for (Bale& bale : std::span(first, last)) {
    if (are_freed && bale.from >= from && bale.to <= to) continue;
    madvise(R_P(bale.from), bale.saved(), POPULATE_WRITE);
    BaleCodec::expand((u8*)R_P(bale.from), (u8*)R_P(bale.steps), (u8*)R_P(bale.raw));
    baling.opened += bale.to - bale.from, baling.has_opened = true;
  }
  return bale_count = std::copy(last, end, first) - bales, true;
}
static bool open_bale_at_fault(void*& address, void*) {
  return bale_count && pthread_equal(baling.thread, pthread_self()) && open_bales_in((u64)address, (u64)address + 1);
}

// Of the cell that has this page.
static B may_have_bales(u64 n) {
  Page& page = state.pages[n];
  if (page_state[n] != USED || page.size || page.head < first_own() / PAGE) return false;
  Page* head = state.pages + page.head;
  return head->is_bytes && head->count > 1 && head->count <= LONGEST_BALED_CELL / PAGE && head[1].tag == NEVER_LENT;
}
OUTLINE void lend_cell_with(u64 address) {
  if (address < HEAP || address / PAGE >= std::min(page_top, LOWER_PAGES) || !may_have_bales(address / PAGE)) return;
  u64 cell = start_of_cell(address);
  PAGE_OF(cell)[1].tag = 0, open_bales((P)cell, size_of_cell(cell));
}
INLINE std::span<u8> lend_bytes(std::span<u8> bytes) {
  if (UNLIKELY(program.has_bales) && !bytes.empty()) lend_cell_with((u64)bytes.data());
  return bytes;
}

// A limit on its mappings would not count bales, and might then keep one from being opened. The others read all of the heap.
static B can_make_bales(void) {
  return program.has_bales && !the_bridge && !is_prebuilding && !has_finished && !has_little_memory && !lean.is_on && !program.inspects && !FENCING && !FINDS_DANGLING && !census;
}
static B make_bale(BaleCodec& codec, u64 from, u64 to) {
  auto [size, covered] = codec.compress((u8*)from, (u8*)to);
  Bale bale { (u32)from, (u32)(from + covered - size), (u32)(from + covered), (u32)to };
  if (STRESSING && stress.seed & 2 ? !covered : 2 * bale.saved() < to - from) return baling.dense += to - from, false;
  memcpy(R_P(bale.steps), codec.steps, size);
  // MADV_COLD splits a huge page. Otherwise the system would only take its parts back once it is short of memory.
  constexpr int DEACTIVATE = 20;
  for (u64 at : { from, std::max(from, (from + bale.saved() - 1) & -HUGE_PAGE) }) madvise((P)at, getpagesize(), DEACTIVATE);
  if (mprotect((P)from, to - from, PROT_NONE)) {
    // It may have failed halfway.
    if (mprotect((P)from, to - from, PROT_READ | PROT_WRITE)) die("out of memory");
    return BaleCodec::expand((u8*)from, (u8*)R_P(bale.steps), (u8*)R_P(bale.raw)), false;
  }
  madvise((P)from, bale.saved(), MADV_DONTNEED);
  Bale* place = bale_from(from);
  std::copy_backward(place, bales + bale_count, bales + bale_count + 1);
  return *place = bale, bale_count++, true;
}
// Goes on for up to one bale. That has no absent pages, which would take memory once it is opened.
static void make_next_bale(BaleCodec& codec, int pagemap) {
  u64 &at = baling.next, step = getpagesize();
  if (!may_have_bales(at / PAGE)) return (void)(at = roundUpToMultipleOf(std::max(step, PAGE), at + 1));
  u64 cell = start_of_cell(at), end = std::min(cell + size_of_cell(cell), LOWER_PAGES * PAGE) & -step;
  if (at < cell + step) baling.misses = 0;
  if (Bale* next = bale_from(at); next < bales + bale_count) {
    if (next->from <= at) return (void)(at = next->to);
    end = std::min<u64>(end, next->from);
  }
  u64 start = at, last = std::min(end, at + BaleCodec::MOST_BYTES);
  // Only in tests is that less than the step.
  u64 unit = WTF::pageSize(), entries[BaleCodec::MOST_BYTES / 4096];
  if (i64 size = (last - at) / unit * 8; last <= at || pread(pagemap, entries, size, at / unit * 8) != size) return (void)(at = std::max(end, at + step));
  // The others are not read. They may be the page of zeros that all share, or be in swap.
  constexpr u64 IS_EXCLUSIVE = 1ul << 56;
  auto takes_memory = [&] { return entries[(at - start) / unit] & IS_EXCLUSIVE && !(STRESSING && stress.seed & 4 && !stress.below(8)); };
  B are_resident = takes_memory();
  do at += step;
  while (at < last && takes_memory() == are_resident);
  if (!are_resident || at - start < 2 * step) return;
  if (make_bale(codec, start, at)) baling.misses = 0;
  else if (at - start == BaleCodec::MOST_BYTES) at = std::min(end, at + baling.misses++ * BaleCodec::MOST_BYTES);
}

static f64 sys_clock(B monotonic);
RARE void print_bales(const char* occasion) {
  u64 all = 0, eligible = 0, baled = 0, saved = 0;
  for (u64 n = first_own() / PAGE; n < std::min(page_top, LOWER_PAGES); n++)
    all += page_state[n] == USED && !state.pages[n].size && state.pages[state.pages[n].head].is_bytes, eligible += may_have_bales(n);
  for (Bale& bale : std::span(bales, bale_count)) baled += bale.to - bale.from, saved += bale.saved();
  fprintf(stderr, "bales at %s, %.0f ms: %lu KiB in long buffers, %lu eligible, %lu too dense, %lu in %u bales, %lu saved, %lu opened so far, last round %.1f ms\n",
    occasion, sys_clock(1), all * PAGE >> 10, eligible * PAGE >> 10, baling.dense >> 10, baled >> 10, bale_count, saved >> 10, baling.opened >> 10, baling.spent);
}
static void begin_baling(void) {
  // The process may have inherited a mask that has it.
  if (sigset_t blocked; pthread_sigmask(SIG_BLOCK, nullptr, &blocked) || sigismember(&blocked, SIGSEGV)) return;
  // A small heap has not looked for its limit yet.
  if (!STRESSING && Natives::Memory::measure(FIRST_CHECK).left < LITTLE_MEMORY) return;
  // That of webassembly.h takes its place, and calls it.
  if (!std::exchange(baling.thread, pthread_self()) && !HAS_WASM) Bun::handleAccessFaultsFirstWith(open_bale_at_fault);
  baling.next = roundUpToMultipleOf((u64)getpagesize(), (u64)first_own()), baling.spent = baling.dense = 0;
}
RARE void make_bales_until(MonotonicTime deadline) {
  SetForScope keeps(errno, +errno);
  // No copy of the bytes is left behind.
  auto* codec = (BaleCodec*)mmap(0, sizeof(BaleCodec), PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  if (codec == MAP_FAILED) return (void)(baling.next = 0);
  int pagemap = open("/proc/self/pagemap", O_RDONLY | O_CLOEXEC);
  for (u64 baled = baled_bytes(), counted = bale_count; baling.next;) {
    if (std::exchange(counted, bale_count) != bale_count) baled = baled_bytes();
    if (pagemap < 0 || baled >= MOST_BALED || baling.next / PAGE >= std::min(page_top, LOWER_PAGES) || bale_count == std::size(bales)) baling.next = 0;
    else if (B takes_time = may_have_bales(baling.next / PAGE); make_next_bale(*codec, pagemap), takes_time && MonotonicTime::now() > deadline) break;
  }
  if (munmap(codec, sizeof *codec); pagemap >= 0) close(pagemap);
}
RARE void provoke_bales(void) { if (can_make_bales()) begin_baling(), make_bales_until(MonotonicTime::infinity()); }

// A round follows each rest, in slices that no key has to wait for. Another follows once bales have been opened and the program waits again.
// If only its timers do that, the wait doubles each time. Returns the milliseconds until the loop should ask again.
RARE f64 until_baling(f64 now) {
  constexpr f64 never = 1 << 30, least_patience = 5000, longest_round = 100;
  Baling& b = baling;
  if (!(b.due || b.has_opened || b.has_rested) || !can_make_bales()) return never;
  auto wait = [&](f64 delay) { return delay = std::max(delay, b.next ? 0 : b.paid_at - now), b.due = now + delay, b.most_work = thread_time() + delay / 50 + 2, delay; };
  f64 key = typed_at.secondsSinceEpoch().value();
  B has_had_key = std::exchange(b.last_key, key) != key;
  if (std::exchange(b.has_rested, false)) return b.next = 0, b.patience = least_patience, wait(1);
  if (has_had_key) return b.next = 0, wait(b.patience = least_patience);
  if (!b.due) return wait(std::exchange(b.patience, 2 * b.patience));
  if (now < b.due) return b.due - now;
  f64 work = thread_time();
  if (work > b.most_work + (now - b.due) / 50) return b.next = 0, wait(least_patience);
  if (!b.next) b.has_opened = false, begin_baling();
  make_bales_until(MonotonicTime::now() + 500_us), b.spent += thread_time() - work;
  if (b.next && b.spent < longest_round) return wait(2);
  // Opening them takes about as long again. Together, that is 0.1% of the time.
  b.next = b.due = 0, b.paid_at = now + 2000 * b.spent;
  if (const char* wanted = getenv(names.statistics); wanted && !strcmp(wanted, "bales")) print_bales("a round");
  return 1;
}
