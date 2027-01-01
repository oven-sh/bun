// clang-format off
// Compresses bytes so that they can be expanded over themselves, with no other memory and no call that a signal handler must not make. See bales.h.
//
// Each step has some new bytes, and then repeats some earlier ones. It starts with a byte that has four bits of both counts,
// which go on in bytes of seven bits if those are all set. The distance and the new bytes follow.
class BaleCodec {
  static constexpr u64 LEAST_REPEATED = 8, LONG_KEY = 24, HASH_BITS = 12, FEW = 32;
  // Where the same bytes have last been seen. The rows of a table have so much in common that only a long key finds a good match.
  u16 long_keys[1 << HASH_BITS], short_keys[1 << HASH_BITS];

  INLINE u64 word_at(const u8* at) { return WTF::unalignedLoad<u64>(at); }
  INLINE u64 mixed(u64 word) { return (word ^ word >> 29) * 0x9e3779b97f4a7c15; }
  INLINE u64 count_repeated(const u8* at, const u8* end, u64 distance) {
    const u8* next = at;
    for (; next + 8 <= end; next += 8) if (u64 odd = word_at(next) ^ word_at(next - distance)) return next - at + __builtin_ctzl(odd) / 8;
    return next - at;
  }
  INLINE void put_count(u8*& to, u64 count) {
    if (count < 15) return;
    for (count -= 15; count >= 128; count >>= 7) *to++ = count | 128;
    *to++ = count;
  }
  INLINE u64 take_count(const u8*& from, u64 count) {
    if (count == 15) for (u32 shift = 0; count += (*from & 127) << shift, *from++ & 128;) shift += 7;
    return count;
  }

public:
  static constexpr u64 MOST_BYTES = 128 << 10;
  // Each step is shorter than what it stands for, so those that are left stay ahead of what the others have written.
  u8 steps[MOST_BYTES];
  // So many bytes of "steps" stand for so many at the start.
  struct Result { u64 size = 0, covered = 0; };

  [[gnu::noinline]] Result compress(const u8* start, const u8* end) {
    std::ranges::fill(long_keys, 0), std::ranges::fill(short_keys, 0);
    u8* to = steps;
    const u8* fresh = start;
    for (const u8* at = start + 1; at + LONG_KEY <= end;) {
      u64 repeated = 0, distance = 0, short_hash = mixed(word_at(at)), long_hash = mixed(mixed(short_hash + word_at(at + 8)) + word_at(at + 16));
      for (u16* seen : { &long_keys[long_hash >> (64 - HASH_BITS)], &short_keys[short_hash >> (64 - HASH_BITS)] })
        if (u16 other = at - start - std::exchange(*seen, at - start); other && repeated < LONG_KEY)
          if (u64 count = count_repeated(at, end, other); count > repeated) repeated = count, distance = other;
      if (repeated < LEAST_REPEATED) {
        at += 1 + (at - fresh) / 64;
        continue;
      }
      for (; at > fresh && at - distance > start && at[-1] == (at - distance)[-1]; at--) repeated++;
      *to++ = std::min<u64>(at - fresh, 15) << 4 | std::min<u64>(repeated - LEAST_REPEATED, 15);
      put_count(to, at - fresh), put_count(to, repeated - LEAST_REPEATED), WTF::unalignedStore<u16>(to, distance);
      to = std::copy(fresh, at, to + 2), fresh = at += repeated;
    }
    return { (u64)(to - steps), (u64)(fresh - start) };
  }
  // The steps end where the bytes will.
  static void expand(u8* to, const u8* from, const u8* end) {
    while (from < end) {
      u8 counts = *from++;
      u64 fresh = take_count(from, counts >> 4), repeated = take_count(from, counts & 15) + LEAST_REPEATED, distance = WTF::unalignedLoad<u16>(from);
      from += 2;
      B has_room = to + 2 * FEW <= from && from + FEW <= end;
      LIKELY(has_room && fresh <= FEW / 2) ? __builtin_memmove(to, from, FEW / 2) : memmove(to, from, fresh);
      to += fresh, from += fresh;
      if (LIKELY(has_room && repeated <= std::min(distance, FEW))) __builtin_memmove(to, to - distance, FEW);
      else for (u64 done = 0; done < repeated; done += distance + done) memcpy(to + done, to - distance, std::min(distance + done, repeated - done));
      to += repeated;
    }
  }
};
