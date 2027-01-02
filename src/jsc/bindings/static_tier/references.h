// clang-format off
// How an address fits into a word of 32 bits. One below 4 GB is itself. See "The upper heap" in DESIGN.md.
// Only memory has the other forms: a V or a P is always the address. lowering.h and sites.h have them for generated code.

// How much of the heap lies above 4 GB. While it is 0, any word stands for itself.
static u64 upper_size;
INLINE B is_upper(u64 address) { return address - UPPER < upper_size; }

// A table of sites has the form above the address.
enum WordForm : u8 { CELL_WORD, SLOTS_WORD, DATA_WORD, KEY_WORD };
constexpr u32 FORM_SHIFT = 30;
#define SITE(instruction) "1: " instruction "\n.pushsection static_tier_sites,\"aR?\"\n.balign 4\n.long 1b + (%c[form] << 30)\n.popsection"
// Elsewhere, each access has a test. The stubs of sites.h do what the code with those tests does.
#if CPU(X86_64) && !defined(__PIC__) && !ASAN_ENABLED
#define RUNTIME_HAS_SITES 1
// The instruction does nothing, but names the register. Its offset is negative if that is to get the word.
template<B is_key, i32 sign> INLINE u64 site_for(u64 x) {
  asm inline(SITE("nopl %c1(%%rax,%0)") : "+r"(x) : "i"(sign * (1 + is_key)), [form] "i"(is_key ? KEY_WORD : CELL_WORD));
  return x;
}
// These are long enough for a jump. The word is so many bytes into its struct, whose start the stub may use too.
template<WordForm form, i32 offset> INLINE Address load_site(const u32& word) {
  Address address;
  asm inline(SITE("%{disp32%} movl %1, %k0") : "=r"(address) : "m"(word), "m"((&word)[-offset / 4]), [form] "i"(form));
  return address;
}
template<WordForm form, i32 offset> INLINE void store_site(u32& word, Address address) {
  asm inline(SITE("%{disp32%} movl %k2, %0") : "=m"(word), "+m"((&word)[-offset / 4]) : "r"(address), [form] "i"(form));
}
// A branch has to reach the stubs from all of the runtime, and a debug build is too large for that.
#elif CPU(ARM64) && !defined(__PIC__) && !ASAN_ENABLED && !ASSERT_ENABLED
#define RUNTIME_HAS_SITES 1
// These are usual instructions. Only the relocation keeps the linker from folding a function into one that has other sites, or none.
#define PLAIN_SITE(instruction) SITE(".reloc 1b, BFD_RELOC_NONE, %c[form]\n" instruction)
// The move has the width of its source.
template<B is_key, i32 sign> INLINE u64 site_for(u64 x) {
  if constexpr (sign < 0) asm inline(PLAIN_SITE("mov %0, %1") : "=r"(x) : "r"(x), [form] "i"(is_key ? KEY_WORD : CELL_WORD));
  else asm inline(PLAIN_SITE("mov %w0, %w1") : "=r"(x) : "r"((u32)x), [form] "i"(is_key ? KEY_WORD : CELL_WORD));
  return x;
}
// An operand in memory cannot have an offset here, but the start of the struct is mostly in a register.
template<WordForm form, i32 offset> INLINE Address load_site(const u32& word) {
  Address address;
  auto* start = (const char(*)[offset + 4])((P)&word - offset);
  asm inline(PLAIN_SITE("ldr %w0, [%1, %2]") : "=r"(address) : "r"(start), "i"(offset), "Q"(*start), [form] "i"(form));
  return address;
}
template<WordForm form, i32 offset> INLINE void store_site(u32& word, Address address) {
  auto* start = (char(*)[offset + 4])((P)&word - offset);
  asm inline(PLAIN_SITE("str %w1, [%2, %3]") : "+Q"(*start) : "r"(address), "r"(start), "i"(offset), [form] "i"(form));
}
#else
#define RUNTIME_HAS_SITES 0
#endif

// A cell of the upper heap is at a multiple of 16. Its word has bit 1 set, which no cell below has, and is not less than HEAP.
// Strings and storage are at multiples of 32, so their words are even. That leaves the odd ones for other uses.
INLINE Address upper_address(u64 word) { return 8 * (word + (word & 1)) - UPPER_BIAS; }
INLINE u32 upper_word(Address address) { return (u32)((address + UPPER_BIAS) / 8 - (address >> 4 & 1)); }
template<B is_even = false> INLINE u32 word_for(Address address) {
#if RUNTIME_HAS_SITES
  if (!__builtin_constant_p(address < UPPER)) return (u32)site_for<is_even, -1>(address);
#endif
  if (LIKELY(!(address >> 32)) || !is_upper(address)) return (u32)address;
  if (address % 16) __builtin_trap();
  // Any object may be looked up as a key. No key is in its page, then.
  if (is_even) address &= -32;
  return upper_word(address);
}
template<B is_even = false> INLINE Address address_for(u32 word) {
#if RUNTIME_HAS_SITES
  if (!__builtin_constant_p(word & 2)) {
    Address address = site_for<is_even, 1>(word);
    __builtin_assume(address < UPPER_END);
    return address;
  }
#endif
  return LIKELY(!(word & 2)) || (is_even && word & 1) || !is_upper(upper_address(word)) ? word : upper_address(word);
}
// It is used like the address. To compare, hash or copy one takes only the word.
template<B is_key> struct Word {
  u32 word;
  Word() = default;
  [[gnu::always_inline]] constexpr Word(Address address) { if consteval { word = (u32)address; } else { word = word_for<is_key>(address); } }
  [[gnu::always_inline]] Word(Word<!is_key> same) : word(same.word) {}
  template<typename Stored> requires std::same_as<decltype(Stored::value), V> [[gnu::always_inline]] Word(const Stored& stored) : Word(+stored) {}
  [[gnu::always_inline]] operator Address() const { return address_for<is_key>(word); }
  [[gnu::always_inline]] explicit operator B() const { return word; }
  template<B other> [[gnu::always_inline]] B operator==(Word<other> x) const { return word == x.word; }
  template<std::integral T> [[gnu::always_inline]] B operator==(T x) const { return sizeof x <= 4 ? word == (u32)x : +*this == (u64)x; }
  [[gnu::always_inline]] u32 operator&(std::integral auto bits) const requires is_key { return word & bits; }
  [[gnu::always_inline]] u32 operator+(std::integral auto n) const requires is_key { return word + n; }
  [[gnu::always_inline]] auto operator*(std::integral auto factor) const { return word * factor; }
};
// A P in storage.
typedef Word<false> R;
// For a word that has to be loaded anyway, which is then all that it takes.
template<i32 offset = 0> INLINE Address loaded(const R& place) {
#if RUNTIME_HAS_SITES
  return load_site<CELL_WORD, offset>(place.word);
#else
  return place;
#endif
}

// The slots of an object are storage, or lie in its own cell. Then the word is odd in the upper heap, and counts from its own place.
struct Slots {
  u32 word;
  Slots() = default;
  Slots(const Slots&) = delete;
  [[gnu::always_inline]] operator Address() const {
#if RUNTIME_HAS_SITES
    return load_site<SLOTS_WORD, 8>(word);
#else
    return LIKELY(!(word & 3)) ? word : tested();
#endif
  }
  [[gnu::always_inline]] Address tested(void) const { return word & 1 ? (Address)this + word - 1 : word & 2 ? upper_address(word) : word; }
  [[gnu::always_inline]] void operator=(Address address) {
#if RUNTIME_HAS_SITES
    if (!__builtin_constant_p(address < UPPER)) store_site<SLOTS_WORD, 8>(word, address);
    else
#endif
    if (LIKELY(!(address >> 32)) || address % 32 == 0) word = word_for(address);
    else if (address - (Address)this < MAX_SMALL) word = u32(address - (Address)this + 1);
    else __builtin_trap();
  }
};

// The data of a string or an array may start at any byte. Of an upper address, the word has the high bits, which make a number
// below all that is mapped, and the header has the rest. So a header is written before the data, and the two are only copied together.
constexpr u32 DATA_IN_HEADER = ((1 << DATA_BITS) - 1) << STRUCT_SHIFT;
static_assert(UPPER_END >> DATA_BITS < LEAST_DATA && STRUCT_SHIFT + DATA_BITS == 31);
INLINE Address upper_data(u32 header, u32 word) { return (u64)word << DATA_BITS | (header & DATA_IN_HEADER) >> STRUCT_SHIFT; }
