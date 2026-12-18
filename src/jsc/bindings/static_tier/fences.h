// clang-format off
// What BUN_STATIC_FENCES adds to stress.h. See "Fences" in DEVELOPING.md.
//
// Room that the runtime has asked for starts out full of a character that matters to parsers and encoders, and so do the bytes behind it.
// Nothing may change those, even where the cell or the buffer would have had them to spare.

struct Fence { u16 unit, length; u32 asked; };
static std::map<u64, Fence>* fences;
static u64 fences_checked;

static void check_fence(u64 at, Fence fence) {
  for (u64 n = 0; n < fence.length; n++)
    if (*(u8*)(at + n) != (u8)(fence.unit >> (at + n) % 2 * 8))
      fprintf(stderr, "byte %lu behind the %u at %p\n", n, fence.asked, (P)at - fence.asked), die("a write behind the room that was asked for");
  fences_checked++;
}
static void lift_fences(P start, u64 size) {
  for (auto it = fences->lower_bound((u64)start); it != fences->end() && it->first - (u64)start < size; it = fences->erase(it)) check_fence(it->first, it->second);
}
// The first "used" bytes stay as they are.
static void set_fence(P start, u64 used, u64 asked, u64 size) {
  static constexpr u16 units[] = { '"', '\\', '7', 'a', '\n', ' ', '/', 0x2222, 0x5c5c, 0x3737, 0x6161, 0x4141, 0x0a0a, 0x2020, 0x2f2f, 0x2e2e, 0x7d7d, 0xa9a9, 0xd83d, 0xde00 };
  u16 unit = units[stress.below(std::size(units))], length = std::min(size - asked, FENCE);
  lift_fences(start, size);
  for (u64 at = (u64)start + used; at < (u64)start + asked + length; at++) *(u8*)at = unit >> at % 2 * 8;
  if (length) (*fences)[(u64)start + asked] = { unit, length, asked };
}
static P fence_cell(P cell, u64 used, u64 asked) {
  if (!is_collecting) set_fence(cell, used, asked, size_of_cell(P_R(cell)));
  return cell;
}
static u32 move_fence(P cell) {
  u32 size = PAGE_OF(cell)->size;
  auto it = fences->lower_bound((u64)cell);
  if (it == fences->end() || it->first - (u64)cell >= size) return size;
  u32 used = it->second.asked, room = std::max(used, size - 16);
  return set_fence(cell, used, room, size), room;
}
// Most cells are only written when they are new, so a fence need not stay for long.
static void review_fences(Marker& m) {
  std::erase_if(*fences, [&](auto& entry) {
    check_fence(entry.first, entry.second);
    return entry.first - HEAP < HEAP_END - HEAP && (m.reason & MOVING || m.is_dead(start_of_cell(entry.first)) || !stress.below(4));
  });
}
// The stack of text.h has little more room than was reserved, and starts anew whenever it is empty.
constexpr u64 FENCED_TEXT = 2 * MAX_LENGTH + FENCE;
static void fence_text(u64 length) {
  u64 used = std::min(text_capacity, length);
  text_capacity = i64_min(length + stress.below(1 << stress.below(11)), MAX_LENGTH - 1);
  set_fence(text, 2 * used, 2 * text_capacity, FENCED_TEXT);
}

static void start_fences(void) {
  fences = new std::map<u64, Fence>, stress.has_fences = true;
  text = (P)mmap(nullptr, FENCED_TEXT, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0), fence_text(0);
  auto guard = [](auto& scratch, u64 spare) { set_fence(scratch, sizeof scratch - spare, sizeof scratch - spare, sizeof scratch); };
  guard(DESK.window, 16), guard(DESK.escaped, FENCE), guard(DESK.cold.text, FENCE), guard(DESK.cold.bytes, FENCE);
}
static void end_fences(void) {
  lift_fences(nullptr, -1);
  if (getenv("BUN_STATIC_STATS"))
    fprintf(stderr, "fences: %lu fences, %d read in a rope, %d read a draft, %d read a compressed string\n", fences_checked, !!*DESK.window, !!*DESK.escaped, !!*DESK.cold.text);
}
