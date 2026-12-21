// clang-format off
// Reads what "BitWriter" of src/bits.ts has written. The low bits of a byte come first.
struct BitReader {
  const u8* all;
  u32 at = 0;

  // At least 57 bits.
  u64 peek(void) const { return UNTYPED(u64, all + at / 8) >> at % 8; }
  u32 bits(u32 count) {
    u64 word = peek();
    return at += count, word & ((1ul << count) - 1);
  }
  u32 number(u32 order) {
    u32 more = __builtin_ctzl(peek());
    return at += more + 1, bits(order + more) + (((1u << more) - 1) << order);
  }
  i32 step(u32 order) {
    u32 n = number(order);
    return n & 1 ? n / 2 + 1 : -(n / 2);
  }
};
