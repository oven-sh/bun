// clang-format off
// What the runtime and the generated code share. `bun --static-tier --describe` prints it for the compiler.

typedef int8_t i8;
typedef uint8_t u8;
typedef int16_t i16;
typedef uint16_t u16;
typedef int32_t i32;
typedef uint32_t u32;
typedef int64_t i64;
typedef uint64_t u64;
typedef float f32;
typedef double f64;
typedef bool B;
// A pointer, or 0 undefined, 1 null, 2 false, 3 true, 4 hole. R is the same in storage.
typedef char* P;
typedef u32 R;
// An integer, or the minimum plus one of the codes above, 5 for NaN or 6 for -0. N32 is the same in storage.
typedef i64 N;
typedef i32 N32;
// Anything: a P, or the bits of a double plus 2^32.
typedef u64 V;

#define INLINE static inline __attribute__((always_inline))
#define OUTLINE static __attribute__((noinline))
#define PURE static __attribute__((pure))
#define RARE static __attribute__((noinline, cold))
#define LIKELY(x) __builtin_expect(!!(x), 1)
#define UNLIKELY(x) __builtin_expect(!!(x), 0)
template<typename T> struct __attribute__((packed, may_alias)) Untyped { T v; };
#define UNTYPED(type, p) (((Untyped<type>*)(p))->v)
#define SAFE 9007199254740991

// Every object is in the low 4 GB, so a stored reference takes 32 bits. Bun itself is below IMAGE.
constexpr u64 IMAGE = 0x50000000, CODE = 0x58000000, STATE = 0x5b000000, STACK_BOTTOM = 0x5c000000, HEAP = 0x60000000;
// The sanitizer's shadow memory begins at 2 GB.
constexpr u64 HEAP_END = ASAN_ENABLED ? 0x7ff00000 : 0xffff0000;
constexpr u64 PAGE_BITS = 15, PAGE = 1 << PAGE_BITS, FIRST_PAGE = HEAP >> PAGE_BITS, PAGE_LIMIT = HEAP_END >> PAGE_BITS;
constexpr u64 STACK_GUARD = 8 << 20, MAX_SMALL = 8192, BINS = 48, RE_REGISTERS = 256;
// An image is a segment that has a Program at HEADER_OFFSET, then segments of data, then the code.
constexpr u64 SEGMENT = 1 << 16, HEADER_OFFSET = 4096;

#define PROGRAM_FIELDS(X) \
  X(interface) X(data_size) X(code_size) X(checking) X(tag_mask) X(one) X(has_cycles) X(claims_acyclic) X(atoms) \
  X(atom_mask) X(weak_rule) X(descriptions) X(objects) X(run) X(release_globals) X(free_any) X(clear_any) \
  X(visit_children) X(match)

#define RUNTIME_FUNCTIONS(X) \
  X(math_cbrt, none) X(math_sin, none) X(math_cos, none) X(math_tan, none) X(math_asin, none) X(math_acos, none) X(math_atan, none) \
  X(math_sinh, none) X(math_cosh, none) X(math_tanh, none) X(math_exp, none) X(math_expm1, none) X(math_log, none) X(math_log2, none) \
  X(math_log10, none) X(math_log1p, none) X(math_atan2, none) X(math_hypot, none) X(f64_mod, none) X(f64_pow, none) X(f64_min, none) \
  X(f64_max, none) X(f64_N, none) X(round_half_up, none) X(wrap_int32, none) X(num_clamp, none) X(clamp_byte, none) X(str_matches, reads) \
  X(str_compare, reads) X(str_find, reads) X(str_plain_end, reads) X(array_find, reads) X(stray_at, reads) X(str_join, writes) X(spells_number, writes) X(far_set, writes) X(far_resize, writes) X(stray_get, writes) X(stray_set, writes) X(inherited_get, writes) X(in_wide_set, reads) \
  X(at_boundary, reads) X(step_back, reads) X(match_point, reads) X(has_one_owner, reads) X(bytes_offset, reads) X(bytes_get, reads) \
  X(bytes_get_float, reads) X(round_counter, writes) X(check_alive, writes) X(refill, writes) X(page_changed, writes) X(free_cell, writes) \
  X(collect_cycles, writes) X(defer_free, writes) X(free_deferred, writes) X(retire, writes) X(weak_release, writes) \
  X(weak_replace, writes) X(arena_refill, writes) X(arena_own, writes) X(arena_enter, writes) X(arena_leave, writes) X(array_free, writes) \
  X(array_grow, writes) X(array_zeroed, writes) X(bytes_adopt, writes) X(bytes_view, writes) X(bytes_copy, writes) X(bytes_set, writes) \
  X(bytes_set_float, writes) X(str_free, writes) X(str_wide_unit, writes) X(str_slice, writes) X(str_concat, writes) X(str_add, writes) \
  X(str_append, writes) X(str_replace, writes) X(str_rehash, writes) X(str_case, writes) X(str_integer, writes) X(str_float, writes) \
  X(num_fixed, writes) X(num_exponential, writes) X(text_begin, writes) X(text_reset, writes) X(text_copy, writes) X(text_end, writes) \
  X(text_quote, writes) X(vector_grow, writes) X(match_again, writes) X(re_search, writes) X(other_to_number, writes) X(to_string, writes) \
  X(add_slow, writes) X(loose_equals, writes) X(hash_value, writes) X(key_slice, writes) X(name_index, writes) X(table_get_slow, writes) \
  X(table_set, writes) X(table_delete, writes) X(table_destroy, writes) X(table_visit, writes) X(reflect_get, writes) \
  X(reflect_has, writes) X(reflect_set, writes) X(reflect_delete, writes) X(reflect_copy, writes) X(reflect_keys, writes) \
  X(refuses_change, writes) X(get_attributes, writes) X(set_attributes, writes) X(close_object, writes) X(assume_unset, writes) X(sys_argc, writes) \
  X(sys_arg, writes) X(sys_environment, writes) X(sys_write, writes) X(sys_read, writes) X(sys_read_error, writes) X(sys_clock, writes) \
  X(sys_random, writes) \
  X(bytes_fill, writes) X(bytes_compare, reads) X(bytes_hash, writes) X(bytes_text, writes) X(bytes_move, writes) X(bytes_write, writes) X(str_utf8, writes) X(sys_is_terminal, writes) X(sys_directory, writes) X(sys_zone_offset, writes) \
  X(host_number, writes) X(host_text, writes) X(host_bytes, writes) X(host_switch, writes) X(host_take_number, writes) \
  X(host_take_text, writes) X(symbol_new, writes) X(symbol_at, reads) X(dead_code, exits) X(out_of_bounds, exits) X(sys_exit, exits) X(sys_trap, exits) X(sys_broken, exits)

#define SHARED_CONSTANTS(X) \
  X(INTERFACE) X(STACK_BOTTOM) X(IMAGE) X(CODE) X(STATE) X(HEAP) X(PAGE_BITS) X(MAX_SMALL) X(BINS) X(RE_REGISTERS) X(SEGMENT) X(HEADER_OFFSET) \
  X(sizeof(Page)) X(&state.functions) X(&state.current) X(&state.used_pages) X(&state.next_collection) X(&state.arena.next) \
  X(&state.arena.end) X(&state.deferred.length) X(&state.re_stack) X(&state.re_stack.capacity) X(&state.re_registers) \
  X(&state.table_hints) X(&state.pages)

struct Program {
#define X(name) u32 name;
  PROGRAM_FIELDS(X)
#undef X
};
typedef struct Vector { u32* items; u64 length, capacity; } Vector;
typedef struct Page {
  R free;
  // Live cells, plus FULL while the page is on no list.
  i32 used;
  // Of a cell. 0 in a large allocation, which has `head` and `count` instead.
  u32 size;
  u32 carved, bin;
  union { u32 previous, head; };
  union { u32 next, count; };
  u32 cyclic;
} Page;
struct State {
  Program header;
#define X(name, effects) +1
  void* functions[RUNTIME_FUNCTIONS(X)];
#undef X
  Page* current[2 * BINS];
  u64 used_pages, next_collection;
  struct { P next, end; } arena;
  Vector deferred;
  // Triples: where to go on (or ~register), position (or old value), and the lowest position to retry with.
  Vector re_stack;
  i32 re_registers[RE_REGISTERS];
  // Where each field was last found.
  u32 table_hints[4096];
  alignas(64) Page pages[PAGE_LIMIT];
};
static_assert(STATE + sizeof(State) + STACK_GUARD < STACK_BOTTOM);
#define state (*(State*)STATE)
#define program state.header

// Tells an image from one for a build with other functions or fields.
constexpr u32 INTERFACE = [] {
  u32 hash = offsetof(State, pages);
#define X(name, ...) #name
  for (char c : PROGRAM_FIELDS(X) RUNTIME_FUNCTIONS(X)) hash = hash * 31 + c;
#undef X
  return hash;
}();
