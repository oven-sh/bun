// clang-format off
// Values from the trees of Bun's parsers, for runtime/system/formats.js. As in Bun, nothing but the text, its tree and the result is in memory.

class DocumentReader {
  using Document = Natives::Utilities::Document;
  using Node = Document::Node;
  Document& document;
  // Each open collection with its latest key, or a hole. And all of them, for aliases.
  V open = new_list(16), collections = new_list(0);
  struct Level { u32 left : 31, is_waiting : 1; };
  WTF::Vector<Level> levels;
  i64 until_look = 1 << 20;

  B fits(u64 bytes) {
    if (LIKELY((until_look -= 64 + bytes) > 0)) return true;
    return until_look = 1 << 20, !is_nearly_full() && has_room(bytes);
  }
  template<typename Unit> static V string(const Unit* units, u64 length) {
    return shared_text(units, length, [&] {
      P s = sizeof(Unit) == 1 ? str_latin1((P)units, length) : str_narrowed(units, length);
      return length <= 24 ? interned(s) : s;
    });
  }
  [[gnu::noinline]] static V decoded(const u8* bytes, u64 size) {
    char16_t units[256];
    return size > std::size(units) ? P_V(decode_exactly(bytes, size)) : string((u16*)units, simdutf::convert_valid_utf8_to_utf16((P)bytes, size, units));
  }
  // A collection is still empty. A hole if there is no room.
  V value(Node node) {
    auto [kind, size, bytes] = node;
    if (kind == Node::Null) return 1;
    if (kind == Node::Boolean) return boolean(size);
    if (kind == Node::Number) return f64_V(purify(from_bits(size)));
    if (kind == Node::Alias) return ELEMENT(collections, size);
    if (kind == Node::Sequence) return size <= MAX_LENGTH && fits(8 * size) ? new_list(size) : HOLE;
    if (kind == Node::Mapping) return fits(8 * size) ? new_object(REALM->empty_shape, room_for_record(size / 2 ?: 2), with()) : HOLE;
    u64 length = kind == Node::UTF8 && UNLIKELY(size > HUGE_TEXT) ? simdutf::utf16_length_from_utf8((P)bytes, size) : size, wide = kind != Node::Latin1;
    if (!fits(length << wide) || !str_fits(length, wide)) return HOLE;
    return kind == Node::Latin1 ? string(bytes, size) : kind == Node::UTF8 ? decoded(bytes, size) : string((const u16*)bytes, size);
  }
  // To the innermost collection. To convert a key that is a collection runs code, so that property and those behind it wait in the list.
  B add(V v, V waiting) {
    V to = ELEMENT(open, LEN(open) - 2), key = ELEMENT(open, LEN(open) - 1);
    Level& level = levels.last();
    if (SHORT_TAG(to) == ARRAY_TAG) return part_push(to, v), true;
    if (key == HOLE) return ELEMENT(open, LEN(open) - 1) = v, level.is_waiting |= is_object(v), true;
    ELEMENT(open, LEN(open) - 1) = HOLE;
    if (UNLIKELY(level.is_waiting)) return pushes(waiting, to) && pushes(waiting, key) && pushes(waiting, v);
    // Its slots, its keys and their index may all double.
    if (UNLIKELY(level.left % 16384 == 16383) && !fits(64ul * SHAPE(BODY(to))->count)) return false;
    return put_member(to, key, v), true;
  }

public:
  DocumentReader(Document& document) : document(document) {}
  V whole(void) {
    for (V result = new_list(1);;) {
      Node node = document.next();
      if (UNLIKELY(node.kind <= Node::Error)) return node.kind == Node::Error ? P_V(node.size ? str_decode(node.text, node.size) : EMPTY) : 0;
      V v = value(node);
      if (v == HOLE) return HOLE;
      if (node.kind >= Node::Sequence) {
        if (document.hasAliases && !pushes(collections, v)) return HOLE;
        if (node.size) {
          part_push(open, v), part_push(open, HOLE), levels.append({ (u32)node.size, false });
          continue;
        }
      }
      for (;; levels.removeLast(), LEN(open) -= 2) {
        if (levels.isEmpty()) return discard_list(collections), pushes(result, v) ? result : HOLE;
        if (!add(v, result)) return HOLE;
        if (--levels.last().left) break;
        v = ELEMENT(open, LEN(open) - 2);
      }
    }
  }
};
// Takes a string or a typed array. It gives a list of the object, the key and the value of each property that has yet to be defined, and then the root.
// Or the message of a syntax error, or undefined for what is left to the engine.
ONLY_COUNTED(read_document, V format, V source) {
  if (UNLIKELY(is_prebuilding)) leave_step("read_document", 0);
  Natives::Argument given;
  if (is_text(source)) given.text = view_of(V_P(source));
  else if (is_tagged(source, I8_TAG, BUFFER_TAG)) given.bytes = bytes_in(source);
  else return 0;
  Natives::Utilities::Document document(V_i64(format), given);
  V result = DocumentReader(document).whole();
  return keep(source), keep((V)given.text.rawCharacters()), result == HOLE ? too_long() : result;
}
