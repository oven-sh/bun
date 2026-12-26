// clang-format off
// How much of the heap is left, for what could also wait outside of it.

constexpr u64 WANTED_ROOM = (HEAP_END - HEAP) / 6;
static B has_free_kilobytes(u64 count) { return !is_short_of(count << 10) || could_extend_heap(count << 10); }
INLINE B lacks_room_beside_heap(u64 bytes);
// Whether output that waits had better be copied out. Others may share the original, and it stays until a collection. So the heap must be what would end first.
static B should_leave_heap(u64 bytes) {
  constexpr u64 room = HEAP_END - HEAP - (1 << 30);
  return state.used_pages * PAGE > 1 << 30 && !has_free_kilobytes(room >> 10) && !lacks_room_beside_heap(room + bytes) && has_memory_for(room + bytes);
}
// After such a copy. Many in a row allocate nothing here, so nothing else would free their originals. It may collect.
static void count_copy(u64 bytes) { if ((fresh_bytes += bytes) > FIRST_CHECK) expect_memory(0); }
