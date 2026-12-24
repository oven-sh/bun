// clang-format off
// The codec of dormant pages. It expands several times as fast as zstd. It is about as tight on objects, but not on text.
//
// A cell mostly echoes one of the few before it. Either it has the same words, or its addresses and counters have advanced by the same step again.
// So each piece of a page names its model, and only the bytes that differ from that are kept.
// The parts are: a bit for each word of 8 bytes that has any, the model of each piece, a bit for each byte of such a word, and the bytes.

class Echoes {
  typedef u32 Half __attribute__((vector_size(8), aligned(1), may_alias));
  typedef u32 Whole __attribute__((vector_size(16), aligned(1), may_alias));
  static constexpr u32 WORDS = PAGE / 8, PIECE = 64, PIECES = PAGE / PIECE, DISTANCES = 18;
  // By the bits of a word: how to put its bytes next to each other, and how to put them back.
  static constexpr auto SHUFFLES = [] {
    std::array<std::array<u64, 256>, 2> all {};
    for (u32 bits = 0; bits < 256; bits++)
      for (u64 at = 0, count = 0; at < 8; at++)
        if (bits >> at & 1) all[0][bits] |= at << 8 * count, all[1][bits] |= count++ << 8 * at;
        else all[1][bits] |= 0xfful << 8 * at;
    return all;
  }();
  typedef u64 Pair __attribute__((vector_size(16)));
  static u64 shuffled(u64 word, u64 order) { return ((Pair)look_up((Chunk)Pair { word }, (Chunk)Pair { order }))[0]; }
  static u32 nonzero_bytes(u64 word) {
    constexpr u64 LOW = 0x7f7f7f7f7f7f7f7f;
    return ((((word & LOW) + LOW) | word) & ~LOW) * 0x2040810204081 >> 56;
  }

  // The bytes that the farther models are apart.
  u32 stride;
  // A model is twice the number of its distance, plus 1 if it advances. 0 stands for zeros.
  u32 distance(u32 number) { return number <= 2 ? 8 * number : stride * (number - 2); }
  u32 best_model(P page, u32 at) {
    P p = page + at;
    Chunk zeros {};
    for (u32 n = 0; n < PIECE; n += 16) zeros -= CHUNK(p + n) == 0;
    u32 best = __builtin_reduce_add(zeros) << 8 | 255;
    for (u32 number = 1, d; number <= DISTANCES && (d = distance(number)) <= at && best >> 8 < PIECE; number++) {
      Chunk same {}, advanced {};
      P near = p - d, far = 2 * d <= at ? near - d : near;
      for (u32 n = 0; n < PIECE; n += 16)
        same -= CHUNK(p + n) == CHUNK(near + n), advanced -= CHUNK(p + n) == (Chunk)(2 * *(Whole*)(near + n) - *(Whole*)(far + n));
      // Of two that are as good, the first wins. So none advances from in front of the page.
      best = std::max({ best, __builtin_reduce_add(same) << 8 | (255 - 2 * number), __builtin_reduce_add(advanced) << 8 | (254 - 2 * number) });
    }
    return (u8)~best;
  }
  // Turns a piece into its difference from the model, or back.
  void flip(P piece, P place, u32 model) {
    if (!model) return;
    P near = place - distance(model / 2), far = near - model % 2 * distance(model / 2);
    for (u32 n = 0; n < PIECE; n += 8) *(Half*)(piece + n) ^= 2 * *(Half*)(near + n) - *(Half*)(far + n);
  }

public:
  // Expanding reads up to PADDING bytes too many.
  static constexpr u32 PADDING = 8, ROOM = PAGE * 3 / 2;
  // Takes the size of the cells, or 0 for a part of a large one.
  Echoes(u32 cell) : stride(cell % 4 || cell < 8 || cell > 1024 ? 12 : cell) {}

  // Returns the size.
  u32 compress(P page, P out) {
    u64 words[WORDS];
    u8 *models = (u8*)out + WORDS / 8, *bits = models + PIECES, *bytes = bits;
    memcpy(words, page, PAGE);
    for (u32 n = 0; n < PIECES; n++) flip((P)words + n * PIECE, page + n * PIECE, models[n] = best_model(page, n * PIECE));
    for (u32 first = 0; first < WORDS; first += 64) {
      u64 present = 0;
      for (u32 n = 0; n < 64; n++) present |= (u64)!!words[first + n] << n;
      UNTYPED(u64, out + first / 8) = present, bytes += std::popcount(present);
    }
    for (u32 first = 0; first < WORDS; first += 64)
      for (u64 present = UNTYPED(u64, out + first / 8); present; present &= present - 1) {
        u64 word = words[first + std::countr_zero(present)], which = *bits++ = nonzero_bytes(word);
        UNTYPED(u64, bytes) = shuffled(word, SHUFFLES[0][which]), bytes += std::popcount(which);
      }
    return (P)bytes - out;
  }
  void expand(P in, P page) {
    u8 *models = (u8*)in + WORDS / 8, *bits = models + PIECES, *bytes = bits;
    memset(page, 0, PAGE);
    for (u32 first = 0; first < WORDS; first += 64) bytes += std::popcount(UNTYPED(u64, in + first / 8));
    for (u32 first = 0; first < WORDS; first += 64)
      for (u64 present = UNTYPED(u64, in + first / 8); present; present &= present - 1) {
        u32 which = *bits++;
        UNTYPED(u64, page + 8 * (first + std::countr_zero(present))) = shuffled(UNTYPED(u64, bytes), SHUFFLES[1][which]), bytes += std::popcount(which);
      }
    for (u32 n = 0; n < PIECES; n++) flip(page + n * PIECE, page + n * PIECE, models[n]);
  }
};
