// clang-format off
// A thread reads a large file right into a cell that the loop has lent it. See askForRoom in StaticLoop.cpp.

struct LentRoom {
  P cell;
  // Expires if the thread has had no use for it after all.
  std::weak_ptr<u8> user;
};
NO_ROOT WTF::Vector<LentRoom>* lent_rooms;
static B unmark(Address);
// The collector frees them.
static void drop_unused_rooms(void) {
  lent_rooms->removeAllMatching([](LentRoom& room) { return room.user.expired(); });
  std::atomic_thread_fence(std::memory_order_acquire), has_lent_rooms = !lent_rooms->isEmpty();
}
// It may collect. Until it is taken, the cell is only bytes.
static std::shared_ptr<u8> lend_room(size_t size, bool is_for_text) {
  InHeap in_heap;
  lent_rooms = lent_rooms ?: new WTF::Vector<LentRoom>;
  if (FENCING || size >= TOO_LONG || cannot_get_pages_for(4 * size)) return nullptr;
  // A server that is short of memory counts on having one file at a time in its heap.
  if (has_little_memory && Natives::Loop::hasServer()) return nullptr;
  P cell = (is_for_text ? 0 : try_outside(size, false)) ?: alloc_long_text(size + 32 * is_for_text, false);
  std::shared_ptr<u8> user((u8*)cell + 16 * is_for_text, [](u8*) {});
  return lent_rooms->append({ cell, user }), has_lent_rooms = true, user;
}
INLINE const Natives::Block* room_in(const Natives::Value& value) {
  auto* block = std::get_if<Natives::Block>(&value.held);
  return block && block->kind ? block : nullptr;
}
// Of a large cell of bytes, which has the characters behind room for the start of a string.
static P as_text(P cell, u64 length, u32 wide = 0) { return set_sequence(cell, STRING_TAG, length, P_R(cell + 16), wide), PAGE_OF(cell)->is_string = true, PAGE_OF(cell)->is_bytes = false, cell; }
// Its life begins now. Otherwise it would take a full collection to free it.
static void make_young(P cell) {
  if (!is_outside(cell) && unmark(P_R(cell)) && IS_BULK(*PAGE_OF(cell))) marked_bulk -= size_of_cell(P_R(cell)), young_bulk += size_of_cell(P_R(cell));
}
// Such as the one that a text has been decoded from.
static void free_unused_rooms(void) {
  lent_rooms->removeAllMatching([](LentRoom& room) {
    if (!room.user.expired() || is_outside(room.cell)) return false;
    return std::atomic_thread_fence(std::memory_order_acquire), make_young(room.cell), dealloc(room.cell), true;
  });
}
// The storage of a typed array, or a string.
OUTLINE P take_room(const Natives::Block& block) {
  B is_text = block.kind != Natives::Block::Room;
  P cell = (P)block.start.get() - 16 * is_text;
  if (u32 wide = block.kind == Natives::Block::UTF16 ? WIDE : 0; is_text) note_length(block.size >> wide), as_text(cell, block.size >> wide, wide);
  RELEASE_ASSERT(lent_rooms->removeFirstMatching([&](LentRoom& room) { return room.cell == cell; }));
  if (is_text) free_unused_rooms();
  has_lent_rooms = !lent_rooms->isEmpty();
  return make_young(cell), cell;
}
