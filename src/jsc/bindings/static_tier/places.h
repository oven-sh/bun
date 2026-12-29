// clang-format off
// The places that a move has to mend. They come on top of the heap when that is at its largest, so each takes two bytes at most.
//
// New ones wait in a short list. From there, they go to a block of their area of the address space. Its first entry is the number of the area.
// Each of the others has that of a word in it, and below that a bit for each of the next two words.
class Places {
  static constexpr u32 AREA = 1 << 16, BLOCK = 64, BATCH = 1024;
  // In entries.
  u64 room, used = 0;
  u32 *batch = room ? (u32*)Scratch::malloc((BATCH + 3 * BLOCK) * sizeof(u32)) : 0, *end = batch, *limit = room ? batch + BATCH : 0;
  // Of each area: where its next entry goes.
  u64 areas = room ? page_top * PAGE / AREA + 1 : 0;
  u32* ends = room ? (u32*)Scratch::blank(areas * sizeof(u32)) : 0;
  u16* entries = room ? (u16*)Scratch::malloc(room * sizeof(u16)) : 0;

  // Returns whether there is room for more.
  [[gnu::noinline]] B pack(void) {
    while (end > batch) {
      u32 *first = end - 1, followers = 0;
      for (u32 step; first > batch && (step = *first - first[-1]) - 1 < 8 && end[-1] - first[-1] <= 8; first--) followers = step == 4 ? 2 * followers + 1 : 2;
      u32& at = ends[*first / AREA];
      if (at % BLOCK == 0) {
        if (used + BLOCK > room) break;
        at = std::exchange(used, used + BLOCK), entries[at++] = *first / AREA;
      }
      entries[at++] = *first % AREA | followers, end = first;
    }
    return end < limit;
  }

public:
  // Takes how many bytes they may have.
  Places(u64 bytes) : room(bytes / sizeof(u16)) {}
  B has_room_for(u32 place) { return place % 4 == 0 && place / AREA < areas && (LIKELY(end < limit) || pack()); }
  void add_if(B is_needed, u32 place) { *end = place, end += is_needed; }
  // Hands them over, many at a time.
  void take_all(auto visit) {
    for (u64 block = 0; block < used; block += BLOCK) {
      if (end >= limit) visit(batch, std::exchange(end, batch));
      u32 area = entries[block], *out = end;
      for (u32 entry : std::span(entries + block + 1, entries + std::min<u64>(block + BLOCK, ends[area]))) {
        u32 place = area * AREA + (entry & -4);
        *out++ = place, *out = place + 4, out += entry & 1, *out = place + 8, out += entry >> 1 & 1;
      }
      end = out;
    }
    visit(batch, end);
  }
};

// Finds the strings that may be equal to another, in about five bytes for each. It only misses some if many have the same hash, or if there are more than it was made for.
// An entry has the distance from the start of the heap, and above that as much of the hash as fits.
class Namesakes {
  static constexpr u64 MAX_STEPS = 64, MAX_COMPARISONS = 4;
  u64 count;
  u32* entries = (u32*)Scratch::calloc((count + MAX_STEPS) * sizeof(u32));
  u32 start = first_own() - 4, distances = std::bit_ceil((page_top * PAGE - start) / 4) - 1;

public:
  static u64 bytes_for(u64 strings) { return (strings * 4 / 3 + std::min(strings, 4096ul)) * sizeof(u32); }
  Namesakes(u64 strings) : count(bytes_for(strings) / sizeof(u32)) {}
  ~Namesakes() { Scratch::free(entries); }
  // Returns one that the function takes for equal. If there is none, this one is added.
  u32 find_or_add(u32 string, u64 hash, auto is_equal) {
    hash *= 0x9e3779b97f4a7c15;
    u32 *at = entries + ((hash >> 32) * count >> 32), tag = hash & ~distances, comparisons = 0;
#pragma nounroll
    for (u32* last = at + MAX_STEPS; *at; at++) {
      if (u32 distance = *at ^ tag; distance <= distances && (comparisons++, is_equal(start + 4 * distance))) return start + 4 * distance;
      if (at == last || comparisons == MAX_COMPARISONS) break;
    }
    return *at = tag | (string - start) / 4, 0;
  }
};
