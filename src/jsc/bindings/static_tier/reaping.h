// clang-format off
// For --with reaping, which trades a little time for less memory in a program at a terminal.
//
// A full collection waits for cells to get old, and a move for the heap to grow. That misses two kinds of waste:
// - A long buffer that lasts has mostly replaced another, as when a screen has grown. That one is old, and would stay until this is old too.
// - Cells that die between lasting ones leave holes. New cells fill those, but that only makes the rounds longer.

NO_ROOT class Reaper {
  // The least room between the marked cells since the last move, and the most that their pages have taken.
  i64 least_holes, most_used;
  // The size of the buffers for which a full collection is due, and how many of those in a row have not been worth it.
  i64 expected, misses;
  // So many new buffers pass until the next try.
  i64 delay;

public:
  B wants_move;
  // After each collection. Takes by how many bytes the young buffers have grown, and how many marked bytes have died. Returns whether the next collection is to be full.
  [[gnu::noinline]] B review(Marker& m, Usage usage, i64 buffers, i64 freed) {
    // Nobody has asked for these pauses, so they must not be long ones. A move takes three times as long.
    if (full_work > 4 * LONG_PAUSE) return expected = wants_move = false;
    if (m.is_young()) {
      if (!expected && buffers > (512 << 10) + usage.live / 64 && delay-- <= 0) expected = buffers;
      return expected && is_full_paid;
    }
    if (i64 bytes = std::exchange(expected, 0)) misses = 2 * freed < bytes ? i64_min(misses + 1, 6) : 0, delay = (1 << misses) - 2;
    i64 holes = usage.used - usage.live;
    least_holes = m.reason & MOVING ? holes : std::min(least_holes, holes), most_used = std::max<i64>(most_used, usage.used);
    wants_move = holes > least_holes + (2 << 20) + usage.live / 32 && usage.used > most_used - (1 << 20);
    return false;
  }
} reaper;
