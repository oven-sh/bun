// clang-format off
// A compiled pattern takes kilobytes, most of which are zeros, and most patterns are seldom used. So those that have not been used for a while are
// "stowed" as a few hundred bytes each. One that is needed again is put together from those, which is many times as fast as compiling it.

namespace Stowage {
using namespace JSC::Yarr;
// These structures move as bytes. What a member owns goes along if it is listed here, and otherwise stays where it is.
// So a member that points into one of them, or into a listed vector, has to be known. Nothing is stowed until any new ones have been looked at.
constexpr B KNOWS_MEMBERS = sizeof(BytecodePattern) == 208 && sizeof(FlatProgram) == 1120 && sizeof(RequiredText) == 176;
static void each_member(BytecodePattern& form, auto& visit) {
  visit(form.m_flatProgram), visit(form.m_flatProgramThatCountsTurns), visit(form.m_frameDroppingProgram), visit(form.m_requiredTexts);
}
static void each_member(RequiredText& required, auto& visit) { visit(required.text), visit(required.caseMask); }
static void each_member(FlatProgram& flat, auto& visit) {
  if (flat.wideRanges.size() < MIN_SHARED_RANGES) visit(flat.wideRanges);
  visit(flat.ops), visit(flat.characterSets), visit(flat.firstSets), visit(flat.dispatchClasses), visit(flat.dispatchEntries), visit(flat.text), visit(flat.wideText);
  visit(flat.requiredTexts), visit(flat.dirtyCaptureRanges), visit(flat.referencedGroups), visit(flat.turnsThatMayTakeNothing), visit(flat.loopsThatCountTurns), visit(flat.aroundMemoRow);
  visit(flat.programThatFindsEndsOfRuns), visit(flat.programThatStepsBackwardByCharacter);
  // The room for a missing value has whatever was there before.
  auto wipe = [](auto& missing) { memset((void*)&missing, 0, sizeof missing), std::construct_at(&missing); };
  flat.textOfEveryMatch ? each_member(*flat.textOfEveryMatch, visit) : wipe(flat.textOfEveryMatch);
  if (!flat.wholeTexts) return wipe(flat.wholeTexts);
  auto& [units, texts, places, _] = *flat.wholeTexts;
  // The slots point at the units, and are stowed with offsets.
  auto move_slots = [&](i64 sign) {
    for (auto& slot : flat.wholeTextSlots) if (slot.length) slot.units = (char16_t*)((i64)slot.units + sign * (i64)units.begin());
  };
  move_slots(-1), visit(units), visit(texts), visit(places), visit(flat.wholeTextSlots), move_slots(1);
  flat.firstWholeTextSlot = flat.wholeTextSlots.span().data();
}

// Four words share a byte with two flags for each. A word is like the one that is "distance" bytes in front of it, or else like 0.
// If it differs from that, a byte says in which of its own, and those follow.
enum { IS_LIKE_EARLIER = 1, DIFFERS = 2 };
template<typename Item> constexpr u64 DISTANCE = sizeof(Item) > 64 ? 8 : std::lcm(sizeof(Item), 8);
// The highest bit of each that is not 0.
INLINE u64 used_bytes(u64 word) {
  constexpr u64 low = 0x7f7f7f7f7f7f7f7f;
  return (((word & low) + low) | word) & ~low;
}
INLINE u64 most_bytes_for(u64 size) { return size + size / 4 + 16; }
OUTLINE u8* squeeze(u8* out, const u8* from, u64 size, u64 distance) {
  u8* flags = nullptr;
  for (u64 at = 0; at < size; at += 8) {
    if (at % 32 == 0) *(flags = out++) = 0;
    u64 word = 0, earlier = at < distance ? 0 : UNTYPED(u64, from + at - distance);
    LIKELY(at + 8 <= size) ? memcpy(&word, from + at, 8) : memcpy(&word, from + at, size - at);
    B is_like = std::popcount(used_bytes(word ^ earlier)) < std::popcount(used_bytes(word));
    word ^= is_like ? earlier : 0;
    *flags |= (is_like * IS_LIKE_EARLIER + !!word * DIFFERS) << at % 32 / 4;
    u64 used = used_bytes(word);
    for (*out = used * 0x2040810204081 >> 56, out += !!word; used; used &= used - 1) *out++ = word >> (std::countr_zero(used) - 7);
  }
  return out;
}
OUTLINE const u8* spread(const u8* in, u8* to, u64 size, u64 distance) {
  for (u64 at = 0, flags = 0; at < size; at += 8, flags >>= 2) {
    if (at % 32 == 0) flags = *in++;
    u64 word = at < distance ? 0 : UNTYPED(u64, to + at - distance) & -(flags & IS_LIKE_EARLIER);
    for (u32 used = flags & DIFFERS ? *in++ : 0; used; used &= used - 1) word ^= (u64)*in++ << 8 * std::countr_zero(used);
    LIKELY(at + 8 <= size) ? memcpy(to + at, &word, 8) : memcpy(to + at, &word, size - at);
  }
  return in;
}

// It frees each member that it is given, and leaves the number of its items in place of its pointer. A vector then looks empty.
// The items follow the bytes of its owner.
struct Writer {
  u8* end;

  [[gnu::noinline]] void insert(u8* position, const void* items, u64 size, u64 distance) {
    u8* aside = end + most_bytes_for(size);
    u64 count = squeeze(aside, (const u8*)items, size, distance) - aside;
    memmove(position + count, position, end - position), memcpy(position, aside, count), end += count;
  }
  template<typename Item> void take(std::span<Item> items) {
    u8* position = end;
    if constexpr (!std::is_trivially_copyable_v<Item>) for (Item& item : items) each_member(item, *this);
    if (items.size()) insert(position, items.data(), items.size_bytes(), DISTANCE<Item>);
  }
  static void leave_count(auto& member, u64 count) { std::destroy_at(&member), memset((void*)&member, 0, sizeof member), UNTYPED(u64, &member) = count; }
  template<typename Item, size_t room> void operator()(WTF::Vector<Item, room>& member) {
    take(member.mutableSpan());
    // Their destructors must not see those numbers.
    if constexpr (!std::is_trivially_copyable_v<Item>) std::uninitialized_default_construct(member.begin(), member.end());
    leave_count(member, member.size());
  }
  template<typename Item> [[gnu::noinline]] void take_all_of(Item* item) { take(std::span(item, 1)), Item::operator delete(item); }
  template<typename Item> void operator()(std::unique_ptr<Item>& member) {
    if (member) take_all_of(member.release()), leave_count(member, 1);
  }
};
struct Reader {
  const u8* next;

  template<typename Item> void fill(std::span<Item> items) {
    next = spread(next, (u8*)items.data(), items.size_bytes(), DISTANCE<Item>);
    if constexpr (!std::is_trivially_copyable_v<Item>) for (Item& item : items) each_member(item, *this);
  }
  template<typename Item, size_t room> void operator()(WTF::Vector<Item, room>& member) {
    size_t count = UNTYPED(u64, &member);
    if constexpr (std::is_same_v<Item, CharacterRange>) std::construct_at(&member, count, [](size_t) { return Item(0, 0); });
    else std::construct_at(&member, count);
    if (count) fill(member.mutableSpan());
  }
  template<typename Item> [[gnu::noinline]] Item* make(void) {
    Item* item = (Item*)Item::operator new(sizeof(Item));
    return fill(std::span(item, 1)), item;
  }
  template<typename Item> void operator()(std::unique_ptr<Item>& member) {
    if (UNTYPED(u64, &member)) std::construct_at(&member, make<Item>());
  }
};
}

// The others are rare, and have too many parts.
INLINE B suits_stowing(JSC::Yarr::BytecodePattern& form) { return form.m_flatProgram && !form.m_body; }
// All of them lie in one mapping, each behind a label.
NO_ROOT struct Hold {
  struct __attribute__((packed, may_alias)) Label { u16 entry; u32 size : 30, forms : 2; };
  u8* bytes;
  // The last are the bytes of those that have come back.
  u64 size, room, unused;
  // Roughly, the bytes of the forms that could be stowed, and of all that have ever been.
  u64 loose, ever;
  // In milliseconds of the thread. The time up to the first has been spent on stowing.
  f64 paid_until, reviewed_at;

  Label& label_at(u64 offset) { return *(Label*)(bytes + offset); }
  B resize(u64 wanted) {
    wanted = (wanted + SEGMENT) & -SEGMENT;
    void* moved = wanted == room ? bytes : bytes ? mremap(bytes, room, wanted, MREMAP_MAYMOVE) : mmap(nullptr, wanted, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (moved == MAP_FAILED) return false;
    if (!bytes) madvise(moved, wanted, MADV_NOHUGEPAGE);
    return bytes = (u8*)moved, room = wanted, true;
  }
  void close_gaps(void) {
    if (unused <= size / 8) return;
    for (u64 at = unused = 0, end = std::exchange(size, 0), count; at < end; at += count) {
      count = label_at(at).size;
      if (YarrEntry& entry = yarr_entries[label_at(at).entry]; entry.is_stowed() && entry.offset == at) memmove(bytes + size, bytes + at, count), entry.offset = size, size += count;
    }
  }
  void fit(void) {
    u64 end = (size + getpagesize() - 1) & -(u64)getpagesize();
    if (bytes && resize(size)) madvise(bytes + end, room - end, MADV_DONTNEED);
  }
} hold_of_patterns;
static_assert(sizeof yarr_entries <= sizeof(YarrEntry) << 16);

// A few milliseconds' worth.
constexpr u64 MOST_STOWED_AT_ONCE = 4 << 20;
// Only the engine has a use for that member, so it keeps what the form counts for. It is 0 if the form cannot be stowed, and odd once it has come back.
constexpr u64 HAS_COME_BACK = 1;
static JSC::Yarr::BytecodePattern* count_form(JSC::Yarr::BytecodePattern* form) {
  if (!form || !suits_stowing(*form) || !Stowage::KNOWS_MEMBERS || !program.stows || is_prebuilding) return form;
  auto& flat = *form->m_flatProgram;
  u64 size = sizeof *form + flat.estimatedSizeInBytes() - flat.wideRanges.capacity() * sizeof flat.wideRanges[0];
  if (size <= MOST_STOWED_AT_ONCE) hold_of_patterns.loose += form->m_extraMemorySize = size & ~HAS_COME_BACK;
  return form;
}
// Unless its forms count for more than is allowed. They must not be in use.
OUTLINE void stow(YarrEntry& entry, u64 allowed) {
  Hold& hold = hold_of_patterns;
  u64 most = 0;
  if (entry.is_stowed()) return;
  for (auto* form : entry.forms) if (form && (!form->m_extraMemorySize || __builtin_sub_overflow(allowed, form->m_extraMemorySize, &allowed))) return;
  // That is enough for "insert" too.
  for (auto* form : entry.forms) if (form) most += 4 * form->estimatedSizeInBytes() + 4096;
  if (!most || (hold.size + most > hold.room && !hold.resize(hold.size + most))) return;
  Hold::Label& label = hold.label_at(hold.size) = { (u16)(&entry - yarr_entries), 0, 0 };
  Stowage::Writer writer { (u8*)(&label + 1) };
  for (u32 n = 0; n < 2; n++)
    if (auto* form = entry.forms[n]) {
      // Its program has the source too.
      hold.loose -= form->m_extraMemorySize, form->m_source = {}, label.forms |= 1 << n;
      writer.take_all_of(form);
    }
  label.size = writer.end - (u8*)&label;
  entry.serial |= YarrEntry::STOWED, entry.offset = hold.size, hold.size += label.size;
}
OUTLINE void unstow(YarrEntry& entry, const String& source) {
  Hold& hold = hold_of_patterns;
  Hold::Label& label = hold.label_at(entry.offset);
  Stowage::Reader reader { (u8*)(&label + 1) };
  entry = { entry.serial ^ YarrEntry::STOWED, {} }, hold.unused += label.size;
  for (u32 n = 0; n < 2; n++)
    if (label.forms >> n & 1) {
      auto* form = entry.forms[n] = reader.make<JSC::Yarr::BytecodePattern>();
      hold.loose += form->m_extraMemorySize |= HAS_COME_BACK, form->m_source = source;
    }
}

INLINE std::span<YarrEntry> entries_in_use(void) { return { yarr_entries, std::min<u64>(yarr_room, yarr_serials + 1) }; }
// The patterns that answer a key are never stowed, or the first key after a pause would be late.
// They are those that were used during each of the last two stretches of keys. One alone may have started some other work.
NO_ROOT struct {
  // Entries may share a bit.
  std::bitset<1024> stretches[2];
  u32 keys;

  auto bit_of(u32 stretch, YarrEntry& entry) { return stretches[stretch][(&entry - yarr_entries) % stretches->size()]; }
  B needs(YarrEntry& entry) { return bit_of(0, entry) && bit_of(1, entry); }
} typing;
static void note_key_for_patterns(void) {
  if (!hold_of_patterns.loose || ++typing.keys < yarr_room / 256) return;
  typing.keys = 0, typing.stretches[1] = std::exchange(typing.stretches[0], {});
  for (YarrEntry& entry : entries_in_use())
    if (entry.is_loose() && !(entry.serial & YarrEntry::UNUSED_SINCE_KEYS)) typing.bit_of(0, entry) = true, entry.serial |= YarrEntry::UNUSED_SINCE_KEYS;
}

// Fewer are not worth the pages of this code.
constexpr u64 LEAST_STOWED = 128 << 10;
// A rest leaves such a pattern alone, or each event after one might have to wait for it.
INLINE B has_come_back(YarrEntry& entry) { return std::ranges::any_of(entry.forms, [](auto* form) { return form && form->m_extraMemorySize & HAS_COME_BACK; }); }
// No form may be in use. Returns the bytes that it has stowed.
OUTLINE u64 review_patterns(u64 most, B is_at_work) {
  Hold& hold = hold_of_patterns;
  u64 before = hold.loose, size = hold.size;
  hold.close_gaps();
  for (YarrEntry& entry : entries_in_use()) {
    if (!entry.is_loose() || typing.needs(entry) || (!is_at_work && has_come_back(entry))) continue;
    B was_used = !(std::exchange(entry.serial, entry.serial | YarrEntry::UNUSED_SINCE_REVIEW) & YarrEntry::UNUSED_SINCE_REVIEW);
    if (!(was_used && is_at_work)) stow(entry, most - (before - hold.loose));
  }
  if (hold.size != size || hold.loose != before) hold.fit();
  return hold.ever += before - hold.loose, before - hold.loose;
}
INLINE void rest_patterns(void) {
  if (hold_of_patterns.loose >= (STRESSING ? 1 : LEAST_STOWED)) review_patterns(4 * MOST_STOWED_AT_ONCE, false);
}
// Even if all that are stowed come back, that takes 0.1% of the time. The first ones are mostly needed no more, and need not wait as long.
static void stow_patterns_if_paid(void) {
  Hold& hold = hold_of_patterns;
  if (LIKELY(hold.loose < LEAST_STOWED)) return;
  if (STRESSING) return (void)review_patterns(MOST_STOWED_AT_ONCE, true);
  // The first is for a pattern's next search after a review.
  constexpr f64 milliseconds_per_entry = 1e-4, milliseconds_per_byte = 2e-6;
  f64 now = thread_time(), price = milliseconds_per_byte * (hold.ever < MOST_STOWED_AT_ONCE ? 200 : 1000);
  if (now < hold.reviewed_at + yarr_room * milliseconds_per_entry * 1000) return;
  hold.reviewed_at = now, hold.paid_until = std::clamp(hold.paid_until, now - MOST_STOWED_AT_ONCE * price, now);
  hold.paid_until += review_patterns((now - hold.paid_until) / price, true) * price;
}
// Before a form is compiled or comes back, so that it gets the memory of others.
static void make_room_for_form(void) {
  NO_ROOT u64 seen;
  if (Hold& hold = hold_of_patterns; hold.unused > hold.size / 2 + LEAST_STOWED / 16) hold.close_gaps(), hold.fit();
  if (u64 steps = hold_of_patterns.loose / LEAST_STOWED; std::exchange(seen, steps) < steps) stow_patterns_if_paid();
}
// Under stress, before a search.
INLINE void stow_by_turns(YarrEntry& entry) {
  NO_ROOT u32 count;
  if (count++; count % (count < 1 << 14 ? 3 : 1021) == 0) hold_of_patterns.close_gaps(), stow(entry, ~0ul);
}
