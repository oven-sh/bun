// clang-format off
// What passes between the heaps of static threads: messages as bytes, and the pages of shared buffers. Only for parts.
// runtime/system/parcels.js takes apart and puts together whatever is not plain data.

namespace Parcels {

namespace Threads = Natives::Threads;

// The first four are those values. Kept comes before a value that Again refers to later, by its number among those.
enum Step : u8 { Undefined, Null, False, True, Integer, Fraction, Text, LongText, RecentText, Kept, Again, List, Record, LikeRecord, Elements, Leaf, Container };
// A text that is not long is looked for among the recent ones. Longer bytes than that follow all steps, and are only copied once.
constexpr u32 MIN_LONG_TEXT = 128, RECENT_TEXTS = 64, MAX_INLINE_BYTES = 2048, MAX_DEPTH = 39990;
// As in parcels.js.
constexpr u32 FIRST_LEAF = 8;

// Unlike is_plain_list, it does not ask what has become of the prototypes.
INLINE B is_bare_list(V v) { return is_tagged(v, ARRAY_TAG, ARRAY_TAG) && LAYOUT(v + 16) == list_layout; }
INLINE std::span<const u8> bytes_to_send(V x) { return is_text(x) ? std::span((const u8*)CHARS(V_P(x)), (u64)LEN(x) << IS_WIDE(x)) : std::span((const u8*)BYTES_OF(x), (u64)LEN(x) * (SHORT_TAG(x) == BYTES_TAG ? 1 : element_size(x))); }

// It runs no getter, so it can start again once it knows what is mentioned twice.
// But parcels.js calls built-ins, which the program may have replaced. So any object may change during "parts_of" and "build".
struct Writer {
  V parts_of, large = 0;
  u32 most_depth;
  // These get their numbers in the second round.
  HashMap<V, u32>& repeated;
  B is_second_round = !repeated.isEmpty();
  Messages::Addresses seen {};
  HashMap<Address, u32> shapes_seen {};
  struct { Address shape; u32 number; } recent_shapes[8] {};
  Address recent_texts[RECENT_TEXTS] {};
  u32 kept = 0;
  u64 large_bytes = 0;
  // What has been made on the way. Its addresses must not come up again.
  V made = 0;
  WTF::Vector<u8, 512> steps = WTF::Vector<u8, 512>(512);
  P at = (P)steps.begin();

  B is_too_large = false;
  // Without room, the rest of the steps go over the first ones.
  NEVER_INLINE void grow(u64 more) {
    u64 used = at - (P)steps.begin();
    if (is_too_large || !steps.tryGrow(used + used / 2 + more)) is_too_large = true, used = 0;
    if (more > steps.size()) die("out of memory: a message");
    at = (P)steps.begin() + used;
  }
  ALWAYS_INLINE void reserve(u64 more) { if (UNLIKELY(at + more > (P)steps.end())) grow(more); }
  template<typename... T> ALWAYS_INLINE B put(T... x) { return reserve((sizeof x + ...)), ((memcpy(at, &x, sizeof x), at += sizeof x), ...), true; }
  static void add_to(V& list, V x) { part_push(list = list ?: new_list(4), x); }
  B contents(V x) {
    auto bytes = bytes_to_send(x);
    if (bytes.size() > MAX_INLINE_BYTES) return add_to(large, x), large_bytes += bytes.size(), true;
    return reserve(bytes.size()), memcpy(at, bytes.data(), bytes.size()), at += bytes.size(), true;
  }
  // Returns whether that is all there is to say.
  ALWAYS_INLINE B is_repeated(V x) {
    if (LIKELY(!is_second_round)) return !seen.add(x) && (repeated.add(x, 0), true);
    auto found = repeated.find(x);
    if (found == repeated.end()) return false;
    return found->value ? put(Again, found->value - 1) : (found->value = ++kept, !put(Kept));
  }
  B text(V s) {
    u8 place = (P_R(V_P(s)) * 0x9e3779b1u >> 16) % RECENT_TEXTS;
    if (LEN(s) >= MIN_LONG_TEXT) return is_repeated(s) || (flatten(s), put(LongText, (u32)LEN(s), (u8)IS_WIDE(s)), contents(s));
    if (std::exchange(recent_texts[place], P_R(V_P(s))) == P_R(V_P(s))) return put(RecentText, place);
    return flatten(s), put(Text, place, (u8)(LEN(s) << 1 | IS_WIDE(s))), contents(s);
  }
  B items(V list, u32 from, u32 depth) {
    u32 count = LEN(list);
    put(count - from);
    for (u32 n = from; n < count; n++) if (LEN(list) != count || !value(ELEMENT(list, n), depth)) return false;
    return true;
  }
  static B is_sent(Property p) { return p.key & 1 ? !(p.flags & UNLISTED) : is_listed(p); }
  // For each Record. A shape may change, and after a collection another may be in its place.
  WTF::Vector<u32, 8> name_counts {};
  u64 shapes_seen_at = collections;
  B names(Shape* s, u32& number) {
    if (UNLIKELY(std::exchange(shapes_seen_at, collections) != collections)) shapes_seen.clear(), zeroBytes(recent_shapes), zeroBytes(recent_texts);
    Address shape = P_R((P)s);
    auto& recent = recent_shapes[shape / sizeof(Shape) % std::size(recent_shapes)];
    if (recent.shape == shape) return put(LikeRecord, number = recent.number);
    if (recent.shape) shapes_seen.add(recent.shape, recent.number + 1);
    if (u32 found = shapes_seen.get(shape)) return recent = { shape, found - 1 }, put(LikeRecord, number = recent.number);
    recent = { shape, number = name_counts.size() };
    name_counts.append(std::ranges::count_if(std::span(PROPERTIES(s), s->count), is_sent)), put(Record, name_counts.last());
    for (u32 n = 0; n < s->count; n++)
      if (Property p = PROPERTIES(s)[n]; p.flags & LAZY) return false;
      else if (is_sent(p) && !(p.key & 1 ? put(Integer, (i32)p.key.word >> 1) : text(p.key))) return false;
    return true;
  }
  B record(V o, u32 depth) {
    Shape* s = SHAPE(BODY(o));
    u32 count = s->count, number, sent = 0;
    if (!names(s, number)) return false;
    for (u32 n = 0; n < count; n++) if (SHAPE(BODY(o)) != s || s->count != count || (is_sent(PROPERTIES(s)[n]) && (sent++, !value(FIELD(o, n), depth)))) return false;
    return sent == name_counts[number];
  }
  // Whether it is a literal, or of a class that does not say that it is something else.
  R plain_prototype = REALM->object;
  B has_plain_class(V o) {
    R first = body_of(V_P(o))->proto;
    if (LIKELY(first == REALM->object || first == plain_prototype)) return true;
    for (R above = first; above && above != REALM->object; above = body_of(R_P(above))->proto)
      if (!is_record(P_V(R_P(above))) || has_key(P_V(R_P(above)), tag_key)) return false;
    return plain_prototype = first, true;
  }
  // The copy lists them first, too.
  static B is_plain_with_indices(V o) {
    return is_record(o) && std::ranges::all_of(std::span(PROPERTIES(SHAPE(BODY(o))), SHAPE(BODY(o))->count), [](Property p) { return !p.flags && p.key != gap_key() && is_sent(p); });
  }
  Key tag_key = 0;
  B object(V o, u32 depth) {
    if (is_repeated(o)) return true;
    if (depth++ > most_depth || is_stack_low()) return false;
    if (is_bare_list(o) && std::none_of((Stored*)DATA(o), (Stored*)DATA(o) + LEN(o), [](V x) { return x == HOLE; })) return put(List), items(o, 0, depth);
    if (is_tagged(o, OBJECT_TAG, OBJECT_TAG) && has_plain_class(o))
      if (V plain = unpacked(o); is_in_order(plain, +ACCESSOR | +WITH_SLOT) || is_plain_with_indices(plain)) return record(plain, depth);
    // Nothing else can have the bytes of a view that has no buffer yet.
    if (is_tagged(o, BYTES_TAG, BYTES_TAG) || (is_plain_view(o) && ((Body*)(o + 16))->shape == REALM->empty_shape))
      return put(Elements, (u8)(SHORT_TAG(o) == BYTES_TAG ? U8_TAG : SHORT_TAG(o)), (u32)LEN(o)), contents(o);
    V parts = call<1>(parts_of, 0, o);
    if (*throwing || !is_tagged(parts, ARRAY_TAG, ARRAY_TAG) || !LEN(parts)) return false;
    u8 kind = V_i64(ELEMENT(parts, 0));
    return add_to(made, parts), put(kind < FIRST_LEAF ? Container : Leaf, kind), items(parts, 1, depth);
  }
  ALWAYS_INLINE B value(V x, u32 depth) {
    if (V_is_ref(x)) return is_text(x) ? text(x) : object(x, depth);
    if (!V_is_number(x)) return x <= True && put((Step)x);
    i32 n = V_i64(x);
    return i64_V(n) == x ? put(Integer, n) : put(Fraction, V_f64(x));
  }
  V finish(u32 attachments) {
    if (is_too_large) return 0;
    u64 size = at - (P)steps.begin(), sum = 0;
    for (u32 n = 0; large && n < LEN(large); n++) sum += bytes_to_send(ELEMENT(large, n)).size();
    if (sum != large_bytes) return boolean(false);
    if (UNLIKELY((fresh_bytes += size + large_bytes) > FIRST_CHECK)) expect_memory(size + large_bytes);
    u8* to = Threads::newDraft(sizeof size + size + large_bytes, attachments);
    if (!to) return 0;
    to = (u8*)mempcpy(mempcpy(to, &size, sizeof size), steps.begin(), size);
    for (u32 n = 0; large && n < LEN(large); n++) {
      auto bytes = bytes_to_send(ELEMENT(large, n));
      to = (u8*)mempcpy(to, bytes.data(), bytes.size());
    }
    return keep(made), boolean(true);
  }
};

struct Reader {
  V build;
  const u8 *at, *large = 0;
  u64 closed_before = Threads::closedMessages;
  B has_failed = false;
  // The latter has two items for each Record: its names, and an object with just those once there is one.
  V kept = 0, records = 0;
  // Those that these objects had then.
  WTF::Vector<R, 8> shapes;
  V recent_texts[RECENT_TEXTS];

  template<typename T> ALWAYS_INLINE T get(void) {
    T x;
    return memcpy(&x, std::exchange(at, at + sizeof x), sizeof x), x;
  }
  V fail(void) { return has_failed = true, 0; }
  ALWAYS_INLINE void contents(P to, u64 size) {
    auto& from = size > MAX_INLINE_BYTES ? large : at;
    memcpy(to, from, size), from += size;
  }
  V text(u64 length, u32 wide) {
    if (!length) return P_V(EMPTY);
    if (!str_fits(length, wide)) return fail();
    P s = str_new(length, wide);
    return contents(DATA(s), length << wide), P_V(s);
  }
  // "place" is one more than its number among those that are kept, or 0.
  V note(u32 place, V x) { return UNLIKELY(place) ? ELEMENT(kept, place - 1) = x : x; }
  V items(u32 place) {
    u32 count = get<u32>();
    if (!has_room(8ul * count)) return fail();
    V list = note(place, new_list(count));
    while (count-- && !has_failed) {
      V item = value();
      if (place && !is_bare_list(list)) return fail();
      part_push(list, item);
    }
    return list;
  }
  V record(u32 number, u32 place) {
    V names = ELEMENT(records, 2 * number), model = ELEMENT(records, 2 * number + 1);
    u32 count = LEN(names);
    // One that is kept can be reached before it is complete.
    if (model && !place && BODY(model)->shape == shapes[number] && SHAPE(BODY(model))->count == count && !SHAPE(BODY(model))->flags) {
      V o = new_object(BODY(model)->shape, count ?: 4, [=](P slots) { memset(slots, 0, 8 * count); });
      for (u32 n = 0; n < count && !has_failed; n++) {
        V member = value();
        FIELD(o, n) = member;
      }
      return o;
    }
    V o = note(place, new_object(REALM->empty_shape, room_for_record(count) ?: 4, with()));
    for (u32 n = 0; n < count && !has_failed; n++) {
      V member = value();
      Key key = key_at(names, n);
      if (!place || shape_find(SHAPE(BODY(o)), key) < 0) put_member(o, ELEMENT(names, n), member);
    }
    if (Shape* s = SHAPE(BODY(o)); !place && !s->flags && s->count == count && count <= MAX_LATE_KEYS) ELEMENT(records, 2 * number + 1) = o, shapes[number] = BODY(o)->shape;
    return o;
  }
  V new_record(u32 place) {
    V names = items(0);
    if (has_failed) return 0;
    Writer::add_to(records, names), Writer::add_to(records, 0), shapes.append(0);
    return record(LEN(records) / 2 - 1, place);
  }
  V elements(void) {
    u32 tag = get<u8>(), count = get<u32>(), size = format_size(tag - I8_TAG);
    if (is_too_long(count, size) || !has_room_for_bytes((u64)count * size)) return fail();
    P view = empty_view(tag, prototype_of_views(tag));
    if (count) array_typed(view, count, size, false), contents(BYTES_OF(view), (u64)count * size);
    return P_V(view);
  }
  V built(u32 kind, V parts, V o) {
    V result = has_failed ? 0 : call<3>(build, 0, i64_V(kind), parts, o);
    return *throwing || Threads::closedMessages != closed_before ? fail() : result;
  }
  NEVER_INLINE V other(Step step, u32 place) {
    if (is_stack_low()) return fail();
    switch (step) {
    case LongText: {
      u32 length = get<u32>();
      return note(place, text(length, get<u8>()));
    }
    case Kept: return Writer::add_to(kept, 0), other(get<Step>(), LEN(kept));
    case Again: return ELEMENT(kept, get<u32>());
    case List: return items(place);
    case Record: return new_record(place);
    case LikeRecord: return record(get<u32>(), place);
    case Elements: return note(place, elements());
    default:
      u32 kind = get<u8>();
      V o = step == Container ? note(place, built(kind, 0, 0)) : 0;
      V parts = has_failed ? 0 : items(0);
      return note(place, built(kind, parts, o));
    }
  }
  ALWAYS_INLINE V value(void) {
    switch (Step step = get<Step>()) {
    case Undefined: case Null: case False: case True: return step;
    case Integer: return i64_V(get<i32>());
    case Fraction: {
      // Every NaN arrives with the same bits.
      f64 x = get<f64>();
      return f64_V(x == x ? x : NAN);
    }
    case RecentText: return recent_texts[get<u8>()];
    case Text: {
      u32 place = get<u8>(), header = get<u8>();
      return recent_texts[place] = text(header >> 1, header & 1);
    }
    default: return other(step, 0);
    }
  }
};

// Each is a cell of bytes with a block of the arena in its place.
struct Window { Address cell; u32 handle; };
NO_ROOT WTF::Vector<Window>* windows;

RARE void review_windows(Marker& m) {
  windows->removeAllMatching([&](Window window) {
    if (!m.is_dead(window.cell)) return m.pin(window.cell), false;
    return WebAssembly::end_alias(R_P(window.cell), size_of_cell(window.cell)), Threads::closeSharedBlock(window.handle), true;
  });
}

}

static void review_shared_buffers(Marker& m) { if (UNLIKELY(Parcels::windows)) Parcels::review_windows(m); }

// Makes the draft, with room for the attachments that "parts_of" lists meanwhile. False if that gives up or throws, and undefined if it is too large.
static V parcel_write(V x, P parts_of, P attachments, V tag_key, V is_copy) {
  if (!HAS_PARTS) return boolean(false);
  for (HashMap<V, u32> repeated;;) {
    Parcels::Writer writer { .parts_of = P_V(parts_of), .most_depth = is_true(is_copy) ? UINT32_MAX : Parcels::MAX_DEPTH, .repeated = repeated, .tag_key = (Key)tag_key };
    if (!writer.value(x, 0)) return boolean(false);
    if (writer.is_second_round || repeated.isEmpty()) return keep(x), writer.finish(LEN(attachments));
  }
}

// Of the message that is open. The result is "build" itself if there is no room for it.
static V parcel_read(P build) {
  Parcels::Reader reader;
  if (reader.build = P_V(build), reader.at = Natives::Threads::openedMessage().data(); !reader.at) return P_V(build);
  u64 size = reader.get<u64>();
  reader.large = reader.at + size;
  V x = reader.value();
  return Natives::Threads::finishReading(), *throwing ? 0 : reader.has_failed ? P_V(build) : x;
}

// Gives the empty array the pages of that block. If it succeeds, the handle is closed when the array has been collected.
static B parcel_open_window(P window, u32 handle) {
  static_assert(Natives::Threads::unitSize % PAGE == 0);
  auto block = Natives::Threads::sharedBlock(handle);
  if (block.empty() || block.size() > MAX_BYTES || (lacks_pages_for(block.size()) && !makes_room(block.size()))) return false;
  u64 count = block.size() / PAGE, start = find_pages(count);
  claim_pages(start, start, start + count, false), state.pages[start].is_bytes = true;
  for (u64 n = start; n < std::min(start + count, LOWER_PAGES); n++) blank_pages[n] = true;
  if (!WebAssembly::alias((P)block.data(), PAGE_START(start), block.size())) return WebAssembly::end_alias(PAGE_START(start), block.size()), false;
  (Parcels::windows = Parcels::windows ?: new WTF::Vector<Parcels::Window>)->append({ start * PAGE, handle });
  return set_bytes(window, block.size(), PAGE_START(start), OWNS_BYTES), true;
}

static void parcel_view_window(P bytes, V window, u64 offset, u64 length) { bytes_view(bytes, V_P(window), offset, length, 1); }
