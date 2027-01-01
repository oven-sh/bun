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
// A pointer, or 0 undefined, 1 null, 2 false, 3 true, 4 hole. R is the same in storage. See references.h.
typedef char* P;
typedef u64 Address;
// An integer, or the minimum plus one of the codes above, 5 for NaN or 6 for -0. N32 is the same in storage.
typedef i64 N;
typedef i32 N32;
// Anything: a P, or the bits of a double plus 2^36.
typedef u64 V;

#define INLINE static inline __attribute__((always_inline))
#define OUTLINE static __attribute__((noinline))
// The sanitizer would add a report of the missing "return", whose argument may be loaded in front of the assembly.
#define NAKED static __attribute__((naked, noinline, no_sanitize("return")))
#define PURE static __attribute__((pure))
#define RARE static __attribute__((noinline, cold))
#define LIKELY(x) __builtin_expect(!!(x), 1)
#define UNLIKELY(x) __builtin_expect(!!(x), 0)
template<typename T> struct __attribute__((packed, may_alias)) Untyped { T v; };
#define UNTYPED(type, p) (((Untyped<type>*)(p))->v)
#define SAFE 9007199254740991

// A stored reference takes 32 bits, and in the low 4 GB it is the address. Bun itself is below IMAGE.
constexpr u64 IMAGE = ASAN_ENABLED ? 0x50000000 : 0x30000000, CODE = IMAGE + (128 << 20), STATE = CODE + ((ASAN_ENABLED ? 128 : 472) << 20);
constexpr u64 STACK_BOTTOM = STATE + ((ASAN_ENABLED ? 24 : 64) << 20), HEAP = STACK_BOTTOM + (64 << 20);
// From here on, tail calls go through a loop. See tails.h, and frames.h for other code.
constexpr u64 DEEP = STACK_BOTTOM + (56 << 20);
// The pages of the system may be up to this large.
constexpr u64 MAX_SYSTEM_PAGE = 1 << 16;
// The program's own functions overflow this much sooner than the library, which then has room to finish what they have asked for.
constexpr u64 LIBRARY_STACK = 1 << 20;
// Behind the heap come a page that can be used and one that cannot. The sanitizer's shadow memory begins at 2 GB.
constexpr u64 LOWER_END = ASAN_ENABLED ? 0x7ff00000 : (1ul << 32) - 2 * MAX_SYSTEM_PAGE;
// Shared shapes are above the length of any string, which is where an object has its shape. An image may take half of their room.
constexpr u64 SHAPES = ASAN_ENABLED ? 0x7f800000 : 0xfe000000, MAX_IMAGE_SHAPES = (LOWER_END - SHAPES) / 2, HEAP_END = SHAPES - (1 << 16);
// A heap that outgrows that goes on above 4 GB, where ASan has its shadow. See upper.h and references.h.
constexpr u64 UPPER = 1ul << 32, UPPER_END = ASAN_ENABLED ? HEAP_END : 24ul << 30, UPPER_BIAS = 8 * HEAP + 16 - UPPER;
static_assert((UPPER_END + UPPER_BIAS) / 8 < HEAP_END || ASAN_ENABLED);
constexpr u32 ADDRESS_BITS = 36, LEAST_DATA = 1 << 21, DATA_BITS = 14, TARGET_SHIFT = 64 - ADDRESS_BITS;
// See sites.h.
constexpr u64 SITE_NOTE = 1 << 30;
// An empty array of owned.h has room for so many elements.
constexpr u64 OWNED_ROOM = 12;
// A page of zeros, which is where the number 0 points. A check of a tag or a shape need not rule that out first.
constexpr u64 BLANK = ASAN_ENABLED ? 0 : 1ul << ADDRESS_BITS;
constexpr u64 SHADOW = !ASAN_ENABLED ? 0 : JSC::isX86_64() ? 0x7fff8000 : 1ul << 36;
// See stress.h. It works without the sanitizer too, whose frames pin more than those of a release.
#ifndef STATIC_TIER_STRESS
#define STATIC_TIER_STRESS ASAN_ENABLED
#endif
constexpr B CAN_STRESS = STATIC_TIER_STRESS;
// Where the stack protector reads it from, if this is compiled with one. It is volatile so that no copy is kept.
#if defined(__SSP__) || defined(__SSP_STRONG__) || defined(__SSP_ALL__)
#if CPU(X86_64)
#define STACK_CANARY (*(volatile __seg_fs u64*)0x28)
#else
extern "C" uintptr_t __stack_chk_guard;
#define STACK_CANARY (*(volatile uintptr_t*)&__stack_chk_guard)
#endif
#endif
constexpr u64 PAGE_BITS = 13, PAGE = 1 << PAGE_BITS, FIRST_PAGE = HEAP >> PAGE_BITS, PAGE_LIMIT = UPPER_END >> PAGE_BITS, LOWER_PAGES = HEAP_END >> PAGE_BITS;
constexpr u64 STACK_GUARD = 8 << 20, MAX_SMALL = 8192, MAX_TABULATED = 1024, FIRST_STORAGE = 256 << 10, BINS = 48, RE_REGISTERS = 4096, COLD_BLOCK = 32 << 10;
// Each size has pages for text and numbers, for objects, for storage with any words, for storage with values, and for numbers alone.
constexpr u64 ALL_BINS = 5 * BINS;
// The collector takes a string in a cell of any other size to hold no reference.
constexpr u64 VIEW_SIZE = 20;
constexpr u64 MAX_ARGUMENTS = 1 << 20;
// No index up to the first, and no length up to the second, makes an array sparse.
constexpr u64 MIN_FAR = 1 << 10, FREELY_PADDED = 1 << 17, MAX_PADDED = 1 << 27;
// From this length on, deleting nearly all of its elements does.
constexpr u64 MIN_THINNED = 1 << 19;
// An array that loses so many elements to a new length may give up its room.
constexpr u64 MIN_TRIMMED = 64;
// The size of a jump to the runtime, and the numbers of reads, of runs and of hashes that a profile can tell apart.
constexpr u32 VENEER = 16, FACT_ROWS = 1 << 20, SHAPE_BITS = 11, INHERITS_ROOM = 256, HIDES_THIS = 512, LANES = 128, MARKS = 1 << 19;
// The position of a key that a shape lacks, and the number of entries in a column. See "part_get_column".
constexpr u32 ABSENT = 255, COLUMN = 2048, COLUMN_ABSENT = 127;
// Where the header of a packed object has the number of its struct, and whether it has no Body of its own. See declared.h.
// The bias is added to that number. Anything less is the marks of a promise. See promises.h.
constexpr u32 STRUCT_SHIFT = 17, STRUCT_BIAS = 256, MAX_DECLARED = (1 << 14) - STRUCT_BIAS, PACKED_BITS = MAX_DECLARED << STRUCT_SHIFT, IS_BODILESS = 1 << 16;
// See sleep.h. A program with so many structs that they need this bit has no sleepers.
constexpr u32 IS_ASLEEP = 1 << 30;
// In the header of a typed array: whether it owns its bytes. A detached one keeps the allocation that it points into, whoever owns that by now.
constexpr i32 OWNS_BYTES = 1 << 17, KEEPS_BYTES = 1 << 18;
// What a claim says besides the position of a key. See structs.h.
constexpr u32 CLAIMS_WRITES = 1, CLAIMS_INSIDE = 2, CLAIMS_METHOD = 4, CLAIMS_GETTER = 8, CLAIMS_NOTHING_ABOVE = 12, CLAIMS_ABOVE = 12, CLAIMS_ORIGIN = 16, CLAIMS_ANSWER = 32;
// An image is a segment that has a Program at HEADER_OFFSET, then segments of data, then the code, then the notes of parts.h.
constexpr u64 SEGMENT = 1 << 16, HEADER_OFFSET = 4096;
// See source.h. Larger ones compress better, but the first error from each place would take longer.
constexpr u64 SOURCE_BLOCK = 4096;
// The strings of one wide character are made on demand, but behave as those of the image.
constexpr u64 WIDE_UNITS = CODE - 21 * SEGMENT;

#include "references.h"

#define PROGRAM_FIELDS(X) \
  X(interface) X(data_size) X(code_size) X(checking) X(atoms) \
  X(atom_mask) X(inspects) X(results) X(results_size) X(descriptions) X(objects) X(pieces) X(piece_count) X(sees_deaths) X(run) X(set_globals) \
  X(outlines) X(tags) X(regions_hold) X(moves) X(compresses) X(compresses_at_work) X(compresses_tomes) X(refreezes) X(reaps) X(reads_drafts) X(has_berths) X(has_bales) X(trims) X(stows) X(tidies) X(appraises) X(splits) X(ebbs) X(dikes) X(sleep_rules) X(hibernates) X(tours) X(squeezes) X(finds_dangling) X(max_position) X(too_long) X(shapes) X(shapes_size) X(built_shapes_size) X(sites) X(site_count) X(realm) X(jobs) X(parts) X(notes_size) X(frames) X(quotes) X(source) X(source_length) X(live_words) X(word_kinds) X(has_system) X(max_bytes) X(acts_large) X(has_ropes) X(prebuilt) X(prebuilt_size) X(heap_offset) X(heap_size) X(recorded_patterns) X(coverage) X(reads) X(maps_by_page) X(unmaps) X(inlines_files) X(decodes_aside) X(rare_atoms) X(rare_atom_mask) X(atom_filter) X(atom_filter_size) X(lower_room) X(upper_trial)

// What separately compiled code calls. See parts.h.
#define WITH_COUNTS(Y, X, name) Y(X, name##0) Y(X, name##1) Y(X, name##2) Y(X, name##3) Y(X, name##4) Y(X, name)
#define FROM_FIVE(Y, X, name) Y(X, name##5) Y(X, name##6) Y(X, name##7) Y(X, name##8) Y(X, name##9) Y(X, name##10)
#define OWNED_RESULTS(Y, X) \
  Y(X, owned_add) Y(X, owned_concat) Y(X, owned_concat2) Y(X, owned_concat3) Y(X, owned_concat4) Y(X, owned_sum) Y(X, owned_sum3) Y(X, owned_sum4) Y(X, owned_clone) Y(X, owned_iterate) \
  Y(X, owned_slice) Y(X, owned_substring) Y(X, owned_trim) Y(X, owned_lower_case) Y(X, owned_upper_case) Y(X, owned_array_new) Y(X, owned_filled) Y(X, owned_take_rest) \
  Y(X, owned_stringify) Y(X, owned_array_splice) Y(X, owned_array_flat) Y(X, owned_array_concat) Y(X, owned_array_slice) Y(X, owned_array_join) Y(X, owned_array_from) Y(X, owned_array_entries) Y(X, owned_map) Y(X, owned_filter) \
  Y(X, owned_flat_map) Y(X, owned_sealed_map1) Y(X, owned_sealed_filter1) Y(X, owned_sealed_flat_map1) Y(X, owned_to_object) Y(X, owned_keys) Y(X, owned_values) Y(X, owned_from_entries) \
  Y(X, owned_map_keys) Y(X, owned_map_values) Y(X, owned_map_entries) Y(X, owned_generator_next) Y(X, owned_cursor_next) Y(X, owned_set_cursor_next) Y(X, owned_path_join) Y(X, owned_path_resolve) \
  Y(X, owned_path_normalize) Y(X, owned_path_basename) Y(X, owned_path_dirname) Y(X, owned_entries) Y(X, all_owned_entries) Y(X, owned_split) Y(X, all_owned_split) Y(X, owned_exec) \
  Y(X, all_owned_exec) Y(X, owned_match) Y(X, all_owned_match) Y(X, owned_path_parse) Y(X, all_owned_path_parse)
// As SEALED_METHODS.
#define OWNED_METHODS(Z, Y, X) \
  Z(Y, X, owned, slice, 1, A_TEXT) Z(Y, X, owned, slice, 2, A_TEXT) Z(Y, X, owned, substring, 1, A_TEXT) Z(Y, X, owned, substring, 2, A_TEXT) \
  Z(Y, X, owned, trim, 0, A_TEXT) Z(Y, X, owned, lower_case, 0, A_TEXT) Z(Y, X, owned, upper_case, 0, A_TEXT) Z(Y, X, owned, split, 1, A_TEXT) \
  Z(Y, X, all_owned, split, 1, A_TEXT) Z(Y, X, owned, match, 1, A_TEXT) Z(Y, X, all_owned, match, 1, A_TEXT) Z(Y, X, owned, array_slice, 0, A_LIST) \
  Z(Y, X, owned, array_slice, 1, A_LIST) Z(Y, X, owned, array_slice, 2, A_LIST) Z(Y, X, owned, array_join, 1, A_LIST) Z(Y, X, owned, map_keys, 0, A_MAP) \
  Z(Y, X, owned, map_values, 0, A_MAP) Z(Y, X, owned, map_entries, 0, A_MAP) Z(Y, X, owned, exec, 1, A_PATTERN) Z(Y, X, all_owned, exec, 1, A_PATTERN)
#define OWNED_METHOD(Y, X, how, name, count, receiver) Y(X, how##_sealed_##name##count)
#define OWNED_FUNCTIONS(Y, X) OWNED_RESULTS(Y, X) OWNED_METHODS(OWNED_METHOD, Y, X) \
  WITH_COUNTS(Y, X, framed_object) WITH_COUNTS(Y, X, framed_array) WITH_COUNTS(Y, X, framed_closure) \
  WITH_COUNTS(Y, X, owned_object) WITH_COUNTS(Y, X, owned_array) WITH_COUNTS(Y, X, owned_closure) \
  Y(X, owned_list) Y(X, owned_cell) Y(X, owned_record) Y(X, owned_rest) Y(X, owned_rest0) Y(X, owned_instance) Y(X, drop_framed) Y(X, drop_region) Y(X, lend_frame) Y(X, in_use) Y(X, catch_up) Y(X, owned_map_new) Y(X, owned_set_new)
#define PART_FUNCTIONS(Y, X) \
  Y(X, enter) Y(X, call_counted) Y(X, call0) Y(X, call1) Y(X, call2) Y(X, call3) Y(X, call4) Y(X, call) Y(X, apply) \
  Y(X, invoke0) Y(X, invoke1) Y(X, invoke2) Y(X, invoke3) Y(X, invoke4) Y(X, new0) Y(X, new1) Y(X, new2) Y(X, new3) Y(X, new4) Y(X, new) \
  Y(X, make1) Y(X, make2) Y(X, make3) Y(X, make4) Y(X, make5) Y(X, make6) Y(X, make) \
  Y(X, owned_make1) Y(X, owned_make2) Y(X, owned_make3) Y(X, owned_make4) Y(X, owned_make5) Y(X, owned_make6) Y(X, owned_make) Y(X, add_row) Y(X, row) Y(X, need_class) Y(X, stamp_record) Y(X, check_record) \
  Y(X, rest) Y(X, rest0) Y(X, many) Y(X, many0) Y(X, listed) Y(X, argument_at) Y(X, spread_alone) Y(X, walk1) Y(X, walk2) Y(X, lend_to_walk1) Y(X, lend_to_walk2) \
  Y(X, object0) Y(X, object1) Y(X, object2) Y(X, object3) Y(X, object4) Y(X, object) Y(X, array0) Y(X, array1) Y(X, array2) Y(X, array3) Y(X, array4) Y(X, array) \
  Y(X, closure0) Y(X, closure1) Y(X, closure2) Y(X, closure3) Y(X, closure4) Y(X, closure) Y(X, cell) Y(X, record) Y(X, arguments) Y(X, store) Y(X, push) OWNED_FUNCTIONS(Y, X) \
  FROM_FIVE(Y, X, object) FROM_FIVE(Y, X, closure) Y(X, array5) Y(X, roomy_object) \
  Y(X, get) Y(X, get_at) Y(X, length) Y(X, get_computed) Y(X, set) Y(X, set_at) Y(X, set_computed) Y(X, offer) Y(X, offer_at) Y(X, offer_computed) Y(X, offer_last_index) Y(X, noting_offer_computed) Y(X, define) Y(X, define_at) Y(X, define_computed) \
  Y(X, copy_elements) Y(X, has) Y(X, delete) Y(X, instanceof) Y(X, create) Y(X, instance) Y(X, prototype) Y(X, member) Y(X, get_for) Y(X, spread) Y(X, append) \
  Y(X, truthy) Y(X, kind) Y(X, typeof) Y(X, seq) Y(X, leq) Y(X, lt) Y(X, le) Y(X, gt) Y(X, ge) Y(X, add) Y(X, sub) Y(X, mul) Y(X, div) Y(X, mod) Y(X, pow) \
  Y(X, and) Y(X, or) Y(X, xor) Y(X, shl) Y(X, sar) Y(X, shr) Y(X, increment) Y(X, decrement) Y(X, negate) Y(X, invert) Y(X, tonumber) Y(X, tonumeric) Y(X, tostring) \
  Y(X, addend) Y(X, sum) Y(X, sum3) Y(X, sum4) Y(X, extend_text) Y(X, extend_tightly) Y(X, wide_letter) Y(X, numeral) Y(X, extend_by) Y(X, extend_by2) Y(X, extend_by3) Y(X, extend_by4) Y(X, test_literal) Y(X, misses) Y(X, append_keys) Y(X, append_values) Y(X, append_entries) Y(X, append_distinct) Y(X, sealed_append) Y(X, sealed_iterate) Y(X, owned_sealed_iterate) \
  Y(X, concat2) Y(X, concat3) Y(X, concat4) Y(X, concat) Y(X, iterate) Y(X, next) Y(X, next_pair) Y(X, close) Y(X, abandon) Y(X, take) Y(X, taken) Y(X, await) Y(X, await_step) Y(X, awaited) Y(X, go_on) Y(X, take_turn) Y(X, go_on_to_yield) Y(X, forget) \
  Y(X, throw) Y(X, catch) Y(X, catch_unless_stopped) Y(X, nonnull) Y(X, uninitialized) Y(X, overflow) Y(X, removed) Y(X, check_stack) Y(X, check_own_stack) Y(X, module) Y(X, module_wrapper) Y(X, pattern) Y(X, get_field) Y(X, get_accessor) Y(X, get_accessor_at) Y(X, last_index) Y(X, set_last_index) \
  Y(X, shared_pattern) Y(X, noting_set_computed) Y(X, native_with) Y(X, get_builtin) \
  Y(X, cast) Y(X, doubt_struct) Y(X, doubt_origins) Y(X, doubt_same) Y(X, final) Y(X, packed) Y(X, packed_instance) Y(X, owned_packed) Y(X, owned_packed_instance) Y(X, get_rare) Y(X, put_rare) Y(X, get_declared) Y(X, set_declared) Y(X, offer_declared) Y(X, observed_init) Y(X, observed_this) Y(X, in_own_method) \
  Y(X, get_method) Y(X, get_at_unlisted) Y(X, get_accessor_at_unlisted) Y(X, set_at_unlisted) Y(X, offer_at_unlisted) Y(X, get_unlisted) Y(X, set_unlisted) Y(X, offer_unlisted) Y(X, invoke_unlisted0) Y(X, invoke_unlisted1) Y(X, invoke_unlisted2) Y(X, invoke_unlisted3) Y(X, invoke_unlisted4) \
  Y(X, reads_quietly) Y(X, indexes_quietly) Y(X, getter_at) Y(X, adds_at) Y(X, lacks_at) Y(X, descends) \
  Y(X, get_slot) Y(X, get_absent) Y(X, get_column) Y(X, get_column_at) Y(X, set_slot) Y(X, extend) Y(X, define_all) Y(X, clone) Y(X, noting_length) Y(X, noting_set) Y(X, noting_offer) Y(X, noting_define) \
  Y(X, between_steps) Y(X, count_block) Y(X, count_call) Y(X, initialized) Y(X, noting_reveal) Y(X, noting_value) Y(X, noting_callee) Y(X, noting_made) Y(X, noting_instance_made) Y(X, pack) Y(X, noting_has) Y(X, noting_fields) Y(X, instanceof_builtin) Y(X, has_column) Y(X, walk_item) Y(X, range_length) Y(X, sealed_reduce2) Y(X, flatten) Y(X, escaped) Y(X, list) Y(X, lend_keys) \
  Y(X, native) Y(X, calling_back) Y(X, context) Y(X, set_context) Y(X, copy_of_bytes) Y(X, copy_as_buffer) Y(X, take_input) Y(X, join_bytes) Y(X, discard_bytes) Y(X, free_bytes) Y(X, encode_piece) Y(X, quick_hash) Y(X, file_status) Y(X, file_link) Y(X, file_content) Y(X, file_real_path) Y(X, file_read) Y(X, file_write) Y(X, unwrapper) Y(X, stepped) \
  Y(X, fields_of_lines) Y(X, object_of_fields) Y(X, read_document) Y(X, calling_from_sql) Y(X, count_native) Y(X, sqlite_values) Y(X, sqlite_rows) Y(X, sqlite_bind) Y(X, sqlite_bind_all) \
  Y(X, pending_promise) Y(X, try_fulfill) Y(X, try_react) Y(X, are_usual_bytes) Y(X, put_chunk) Y(X, put_range) Y(X, move_range) Y(X, room_for) Y(X, join_spent) Y(X, join_ascii) Y(X, plain_pairs) Y(X, plain_head) Y(X, texts_of_record) Y(X, is_field_value) \
  Y(X, frame) Y(X, box) Y(X, drop_boxes) Y(X, drop_frame) Y(X, offer_frame) Y(X, sink) Y(X, deliver) Y(X, deliver_error) Y(X, own_generator) Y(X, relay_step) Y(X, inherits_steps) Y(X, inherits_return) Y(X, blank_frame) Y(X, iterate_own) \
  \
  Y(X, guard) Y(X, census) Y(X, holds) Y(X, doubt) Y(X, doubt_function) Y(X, doubt_key) Y(X, doubt_site) Y(X, doubt_made) Y(X, doubt_calls) Y(X, doubt_entry) Y(X, doubt_frame) Y(X, doubt_exit) \
  Y(X, expect) Y(X, step) Y(X, end_step) Y(X, reveal) Y(X, variable) Y(X, checked_variable) Y(X, declare) Y(X, at_run_time) Y(X, use_function) Y(X, note_store) \
  Y(X, bound) Y(X, stoppable_bound) Y(X, resolver) Y(X, in_context) Y(X, tick) Y(X, wasm_export) Y(X, noting_get) Y(X, noting_get_computed) \
  Y(X, get_by_symbol) Y(X, set_by_symbol) Y(X, offer_by_symbol)
#define PART_FUNCTION(X, name, ...) X(part_##name, writes)
#define DATE_SHORTCUTS(Y, X, name, field) \
  Y(X, get_##name, "Date#get" field) Y(X, get_utc_##name, "Date#getUTC" field) Y(X, set_##name, "Date#set" field) Y(X, set_utc_##name, "Date#setUTC" field)
#define DATA_SHORTCUTS(Y, X, T, name) Y(X, get_##T, "DataView#get" name) Y(X, set_##T, "DataView#set" name)
#define BUFFER_SHORTCUTS(Y, X, T, name) Y(X, read_##T, "Buffer#read" name) Y(X, write_##T, "Buffer#write" name)
#define WIDE_SHORTCUTS(Y, X, T, of_data, name) DATA_SHORTCUTS(Y, X, T, of_data) BUFFER_SHORTCUTS(Y, X, T, name "LE") BUFFER_SHORTCUTS(Y, X, big_##T, name "BE")
// Those of numbers.h and views.h.
#define NUMBER_SHORTCUTS(Y, X) \
  DATA_SHORTCUTS(Y, X, i8, "Int8") DATA_SHORTCUTS(Y, X, u8, "Uint8") BUFFER_SHORTCUTS(Y, X, i8, "Int8") BUFFER_SHORTCUTS(Y, X, u8, "UInt8") \
  WIDE_SHORTCUTS(Y, X, i16, "Int16", "Int16") WIDE_SHORTCUTS(Y, X, u16, "Uint16", "UInt16") WIDE_SHORTCUTS(Y, X, i32, "Int32", "Int32") \
  WIDE_SHORTCUTS(Y, X, u32, "Uint32", "UInt32") WIDE_SHORTCUTS(Y, X, i64, "BigInt64", "BigInt64") WIDE_SHORTCUTS(Y, X, u64, "BigUint64", "BigUInt64") \
  WIDE_SHORTCUTS(Y, X, f32, "Float32", "Float") WIDE_SHORTCUTS(Y, X, f64, "Float64", "Double") \
  Y(X, to_bigint, "BigInt") Y(X, as_signed, "BigInt.asIntN") Y(X, as_unsigned, "BigInt.asUintN") \
  Y(X, i8_new, "Int8Array") Y(X, u8_new, "Uint8Array") Y(X, clamped_new, "Uint8ClampedArray") Y(X, i16_new, "Int16Array") Y(X, u16_new, "Uint16Array") \
  Y(X, i32_new, "Int32Array") Y(X, u32_new, "Uint32Array") Y(X, f32_new, "Float32Array") Y(X, f64_new, "Float64Array") Y(X, data_view_new, "DataView") \
  Y(X, typed_from, "TypedArray.from") Y(X, buffer_alloc, "Buffer.alloc Buffer.allocUnsafe") Y(X, is_view, "ArrayBuffer.isView") \
  Y(X, typed_bytes, "TypedArray#__lookupGetter__('byteLength')") Y(X, typed_offset, "TypedArray#__lookupGetter__('byteOffset')") \
  Y(X, typed_buffer, "TypedArray#__lookupGetter__('buffer')") Y(X, typed_subarray, "TypedArray#subarray") Y(X, typed_slice, "TypedArray#slice") \
  Y(X, typed_put, "TypedArray#set") Y(X, buffer_copy, "Buffer#copy") Y(X, buffer_equals, "Buffer#equals") Y(X, typed_each, "TypedArray#forEach") Y(X, typed_some, "TypedArray#some") \
  Y(X, typed_every, "TypedArray#every") Y(X, typed_first, "TypedArray#find") Y(X, typed_find_index, "TypedArray#findIndex") \
  Y(X, typed_map, "TypedArray#map") Y(X, typed_reduce, "TypedArray#reduce")
// The functions of the prelude that have direct code in builtins.h. "#" stands for ".prototype.".
#define SHORTCUTS(Y, X) \
  Y(X, function_call, "Function.prototype.call") Y(X, function_apply, "Function.prototype.apply") Y(X, reflect_apply, "Reflect.apply") \
  Y(X, bind, "Function.prototype.bind") Y(X, to_object, "Object") Y(X, to_text, "String") Y(X, to_boolean, "Boolean") Y(X, date_now, "Date.now") Y(X, max, "Math.max") \
  Y(X, same_value, "Object.is") Y(X, round, "Math.round") Y(X, ceil, "Math.ceil") Y(X, abs, "Math.abs") Y(X, is_integer, "Number.isInteger") Y(X, is_nan, "Number.isNaN") Y(X, is_no_number, "isNaN") \
  Y(X, buffer_from, "Buffer.from") Y(X, byte_length, "Buffer.byteLength") Y(X, reduce, "Array#reduce") Y(X, min, "Math.min") Y(X, floor, "Math.floor") Y(X, imul, "Math.imul") Y(X, is_array, "Array.isArray") Y(X, array_from, "Array.from") \
  Y(X, array_new, "Array") Y(X, array_push, "Array#push") Y(X, array_pop, "Array#pop") Y(X, array_at, "Array#at") Y(X, array_slice, "Array#slice") Y(X, array_includes, "Array#includes") \
  Y(X, array_index_of, "Array#indexOf") Y(X, array_join, "Array#join") Y(X, for_each, "Array#forEach") Y(X, some, "Array#some") Y(X, every, "Array#every") \
  Y(X, find, "Array#find") Y(X, find_index, "Array#findIndex") Y(X, find_last, "Array#findLast") Y(X, find_last_index, "Array#findLastIndex") Y(X, map, "Array#map") \
  Y(X, filter, "Array#filter") Y(X, flat_map, "Array#flatMap") Y(X, own_symbols, "Object.getOwnPropertySymbols") Y(X, own_keys, "Reflect.ownKeys") Y(X, keys, "Object.keys") Y(X, values, "Object.values") Y(X, entries, "Object.entries") \
  Y(X, has_own, "Object.hasOwn") Y(X, has_own_property, "Object#hasOwnProperty") Y(X, get_prototype, "Object.getPrototypeOf") Y(X, freeze, "Object.freeze") \
  Y(X, seal, "Object.seal") Y(X, prevent_extensions, "Object.preventExtensions") Y(X, is_frozen, "Object.isFrozen") Y(X, is_extensible, "Object.isExtensible") \
  Y(X, own_prototype, "Object#__lookupGetter__('__proto__')") Y(X, is_prototype_of, "Object#isPrototypeOf") Y(X, set_prototype, "Object.setPrototypeOf") \
  Y(X, own_names, "Object.getOwnPropertyNames") Y(X, count_keys, "countKeys") Y(X, first_names, "firstNames") Y(X, is_enumerable, "Object#propertyIsEnumerable") \
  Y(X, describe, "Object.getOwnPropertyDescriptor") Y(X, describe_all, "Object.getOwnPropertyDescriptors") Y(X, symbol_for, "Symbol.for") Y(X, proxy_new, "Proxy") \
  Y(X, get_reflected, "Reflect.get") Y(X, has_reflected, "Reflect.has") Y(X, set_reflected, "Reflect.set") Y(X, delete_reflected, "Reflect.deleteProperty") \
  Y(X, reflect_describe, "Reflect.getOwnPropertyDescriptor") Y(X, reflect_define, "Reflect.defineProperty") Y(X, reflect_prototype, "Reflect.getPrototypeOf") \
  Y(X, reflect_construct, "Reflect.construct") Y(X, delete_quietly, "deleteQuietly") Y(X, to_key, "toKey") Y(X, copy_except, "copyExcept") \
  Y(X, array_fill, "Array#fill") Y(X, array_keys, "Array#keys") Y(X, reduce_right, "Array#reduceRight") Y(X, to_sorted, "Array#toSorted") \
  Y(X, set_union, "Set#union") Y(X, set_intersection, "Set#intersection") Y(X, set_difference, "Set#difference") Y(X, symmetric_difference, "Set#symmetricDifference") \
  Y(X, is_subset, "Set#isSubsetOf") Y(X, is_superset, "Set#isSupersetOf") Y(X, is_disjoint, "Set#isDisjointFrom") \
  Y(X, assign, "Object.assign") Y(X, define_property, "Object.defineProperty") Y(X, code_at, "String#charCodeAt String#codePointAt") Y(X, char_at, "String#charAt") \
  Y(X, includes, "String#includes") Y(X, index_of, "String#indexOf") Y(X, starts_with, "String#startsWith") Y(X, ends_with, "String#endsWith") \
  Y(X, last_index_of, "String#lastIndexOf") Y(X, slice, "String#slice") Y(X, substring, "String#substring") Y(X, trim, "String#trim") \
  Y(X, lower_case, "String#toLowerCase") Y(X, upper_case, "String#toUpperCase") Y(X, is_well_formed, "String#isWellFormed") Y(X, split, "String#split") \
  Y(X, match, "String#match") Y(X, replace, "String#replace") Y(X, replace_all, "String#replaceAll") Y(X, bind_context, "bindToContext") Y(X, typed_fill, "TypedArray#fill") \
  Y(X, clock, "performance.now") Y(X, array_shift, "Array#shift") Y(X, array_sort, "Array#sort") \
  Y(X, array_unshift, "Array#unshift") Y(X, array_reverse, "Array#reverse") Y(X, take_nothing, "takeNothing") Y(X, throw_about, "throwAbout") \
  Y(X, array_concat, "Array#concat") Y(X, map_each, "Map#forEach") Y(X, set_each, "Set#forEach") Y(X, is_still_listed, "isStillListed") Y(X, is_finite, "Number.isFinite") \
  Y(X, path_join, "PATH.join") Y(X, path_resolve, "PATH.resolve") Y(X, path_normalize, "PATH.normalize") Y(X, path_relative, "PATH.relative") Y(X, path_parse, "PATH.parse") \
  Y(X, path_basename, "PATH.basename") Y(X, path_dirname, "PATH.dirname") Y(X, path_is_absolute, "PATH.isAbsolute") Y(X, from_entries, "Object.fromEntries") \
  Y(X, own_iterator, "Iterator.prototype[Symbol.iterator]") Y(X, array_entries, "Array#entries") Y(X, array_splice, "Array#splice") Y(X, array_flat, "Array#flat") \
  Y(X, array_values, "Array#values") Y(X, index_next, "IndexSteps#next") Y(X, tagged_text, "Object#toString") \
  Y(X, names_of, "namesOf") Y(X, normalize, "String#normalize") Y(X, from_code, "String.fromCharCode") Y(X, has_private, "hasPrivateField") \
  Y(X, substr, "String#substr") Y(X, text_at, "String#at") Y(X, pad_start, "String#padStart") Y(X, pad_end, "String#padEnd") Y(X, repeat, "String#repeat") \
  Y(X, parse_integer, "parseInt") Y(X, number_text, "Number#toString") Y(X, to_fixed, "Number#toFixed") \
  Y(X, regexp_new, "RegExp") Y(X, trim_start, "String#trimStart") Y(X, trim_end, "String#trimEnd") Y(X, same_text, "String#toString String#valueOf") \
  Y(X, to_well_formed, "String#toWellFormed") Y(X, test, "RegExp#test") Y(X, exec, "RegExp#exec") \
  Y(X, stringify, "JSON.stringify") Y(X, parse, "JSON.parse") Y(X, map_new, "Map") Y(X, map_has, "Map#has") Y(X, map_put, "Map#set") Y(X, map_delete, "Map#delete") \
  Y(X, set_new, "Set") Y(X, set_has, "Set#has") Y(X, set_put, "Set#add") Y(X, set_delete, "Set#delete") Y(X, weak_map_new, "WeakMap") \
  Y(X, weak_map_has, "WeakMap#has") Y(X, weak_map_put, "WeakMap#set") Y(X, weak_map_delete, "WeakMap#delete") Y(X, weak_set_new, "WeakSet") \
  Y(X, weak_set_has, "WeakSet#has") Y(X, weak_set_put, "WeakSet#add") Y(X, weak_set_delete, "WeakSet#delete") Y(X, map_get, "Map#get") \
  Y(X, weak_map_get, "WeakMap#get") Y(X, map_size, "Map#__lookupGetter__('size')") Y(X, set_size, "Set#__lookupGetter__('size')") Y(X, map_keys, "Map#keys") \
  Y(X, map_values, "Map#values") Y(X, map_entries, "Map#entries") Y(X, map_clear, "Map#clear") Y(X, set_clear, "Set#clear") Y(X, new_generator, "newGenerator") \
  Y(X, generator_next, "Generator#next") Y(X, delegate_step, "delegateStep") Y(X, cursor_next, "EntrySteps#next") Y(X, set_cursor_next, "SetSteps#next") Y(X, same_object, "iteratorResult") \
  Y(X, prepare_private, "preparePrivate") \
  Y(X, group_in_map, "Map.groupBy") Y(X, group_in_object, "Object.groupBy") \
  Y(X, get_store, "getStore") Y(X, new_promise, "newPromise") Y(X, resolve_promise, "resolvePromise") Y(X, promise_of, "Promise.resolve") Y(X, promise, "Promise") \
  Y(X, reject_promise, "rejectPromise") Y(X, rejection, "Promise.reject") Y(X, with_resolvers, "Promise.withResolvers") Y(X, promise_finally, "Promise#finally") \
  Y(X, promise_all, "Promise.all") Y(X, promise_race, "Promise.race") Y(X, promise_all_settled, "Promise.allSettled") Y(X, promise_any, "Promise.any") \
  Y(X, queue_microtask, "queueMicrotask") Y(X, lifted_next, "LiftedSteps#next") Y(X, steps_directly, "stepsDirectly") \
  Y(X, generator_return, "Generator#return") Y(X, generator_throw, "Generator#throw") \
  Y(X, promise_catch, "Promise#catch") Y(X, async_new, "newAsyncGenerator") Y(X, async_adopt, "METHODS.adopt") Y(X, async_finish, "METHODS.finish") Y(X, async_iterate, "iterateAsync") \
  Y(X, then, "Promise#then") Y(X, async_next, "AsyncGenerator#next") Y(X, async_yield, "METHODS.yield") \
  Y(X, async_mode, "METHODS.mode") Y(X, async_given, "METHODS.given") Y(X, filled, "filled") Y(X, take_rest, "takeRest") \
  Y(X, lookup_getter, "Object#__lookupGetter__") Y(X, has_instance, "Function.prototype[Symbol.hasInstance]") \
  Y(X, emit, "EventEmitter#emit") Y(X, add_listener, "EventEmitter#addListener") Y(X, remove_listener, "EventEmitter#removeListener") \
  Y(X, listener_count, "EventEmitter#listenerCount") Y(X, next_tick, "queueTick") \
  Y(X, sqrt, "Math.sqrt") Y(X, trunc, "Math.trunc") Y(X, sin, "Math.sin") Y(X, cos, "Math.cos") Y(X, exp, "Math.exp") Y(X, log, "Math.log") Y(X, raise, "Math.pow") \
  DATE_SHORTCUTS(Y, X, year, "FullYear") DATE_SHORTCUTS(Y, X, month, "Month") DATE_SHORTCUTS(Y, X, day, "Date") DATE_SHORTCUTS(Y, X, hours, "Hours") \
  DATE_SHORTCUTS(Y, X, minutes, "Minutes") DATE_SHORTCUTS(Y, X, seconds, "Seconds") DATE_SHORTCUTS(Y, X, milliseconds, "Milliseconds") \
  Y(X, get_weekday, "Date#getDay") Y(X, get_utc_weekday, "Date#getUTCDay") Y(X, get_time, "Date#getTime Date#valueOf") Y(X, set_time, "Date#setTime") \
  Y(X, get_zone_offset, "Date#getTimezoneOffset") Y(X, date_new, "Date") Y(X, date_utc, "Date.UTC") Y(X, parse_date, "Date.parse") \
  Y(X, utc_text, "Date#toUTCString") Y(X, local_text, "Date#toString") Y(X, day_text, "Date#toDateString") Y(X, clock_text, "Date#toTimeString") \
  Y(X, date_in_locale, "Date#toLocaleString") Y(X, day_in_locale, "Date#toLocaleDateString") Y(X, clock_in_locale, "Date#toLocaleTimeString") \
  Y(X, number_in_locale, "Number#toLocaleString") Y(X, old_escape, "escape") Y(X, old_unescape, "unescape") \
  Y(X, iso_text, "Date#toISOString") Y(X, date_json, "Date#toJSON") \
  Y(X, tan, "Math.tan") Y(X, asin, "Math.asin") Y(X, acos, "Math.acos") Y(X, atan, "Math.atan") Y(X, atan2, "Math.atan2") Y(X, log2, "Math.log2") Y(X, log10, "Math.log10") \
  Y(X, hypot, "Math.hypot") Y(X, sign, "Math.sign") Y(X, random, "Math.random") Y(X, to_number, "Number") Y(X, parse_float, "parseFloat") Y(X, is_safe, "Number.isSafeInteger") \
  Y(X, from_point, "String.fromCodePoint") Y(X, collate, "String#localeCompare") Y(X, search, "String#search") Y(X, match_all, "String#matchAll") Y(X, object_create, "Object.create") Y(X, buffer_text, "Buffer#toString") \
  NUMBER_SHORTCUTS(Y, X) \
  Y(X, buffer_index_of, "Buffer#indexOf") Y(X, buffer_last_index_of, "Buffer#lastIndexOf") Y(X, buffer_includes, "Buffer#includes") \
  Y(X, buffer_view, "Buffer#subarray Buffer#slice") Y(X, parse_bytes, "parseBytes") Y(X, clz32, "Math.clz32")
// The methods that a sealed program calls without looking them up: a shortcut, the number of arguments and the receiver.
#define SEALED_METHODS(Y, X) \
  Y(X, includes, 1, A_TEXT) Y(X, index_of, 1, A_TEXT) Y(X, index_of, 2, A_TEXT) Y(X, starts_with, 1, A_TEXT) Y(X, starts_with, 2, A_TEXT) \
  Y(X, ends_with, 1, A_TEXT) Y(X, last_index_of, 1, A_TEXT) Y(X, last_index_of, 2, A_TEXT) Y(X, slice, 1, A_TEXT) Y(X, slice, 2, A_TEXT) \
  Y(X, substring, 1, A_TEXT) Y(X, substring, 2, A_TEXT) Y(X, trim, 0, A_TEXT) Y(X, lower_case, 0, A_TEXT) Y(X, upper_case, 0, A_TEXT) \
  Y(X, split, 1, A_TEXT) Y(X, replace, 2, A_TEXT) Y(X, replace_all, 2, A_TEXT) Y(X, match, 1, A_TEXT) Y(X, char_at, 1, A_TEXT) \
  Y(X, code_at, 1, A_TEXT) Y(X, array_push, 1, A_LIST) Y(X, array_pop, 0, A_LIST) Y(X, array_shift, 0, A_LIST) Y(X, array_at, 1, A_LIST) \
  Y(X, array_slice, 0, A_LIST) Y(X, array_slice, 1, A_LIST) Y(X, array_slice, 2, A_LIST) Y(X, array_includes, 1, A_LIST) Y(X, array_index_of, 1, A_LIST) \
  Y(X, array_join, 1, A_LIST) Y(X, array_sort, 0, A_LIST) Y(X, map_get, 1, A_MAP) Y(X, map_has, 1, A_MAP) Y(X, map_put, 2, A_MAP) \
  Y(X, map_delete, 1, A_MAP) Y(X, map_keys, 0, A_MAP) Y(X, map_values, 0, A_MAP) Y(X, map_entries, 0, A_MAP) Y(X, map_clear, 0, A_MAP) \
  Y(X, set_has, 1, A_SET) Y(X, set_put, 1, A_SET) Y(X, set_delete, 1, A_SET) Y(X, set_clear, 0, A_SET) Y(X, weak_map_get, 1, A_WEAK_MAP) \
  Y(X, weak_map_has, 1, A_WEAK_MAP) Y(X, weak_map_put, 2, A_WEAK_MAP) Y(X, weak_set_has, 1, A_WEAK_SET) Y(X, weak_set_put, 1, A_WEAK_SET) Y(X, test, 1, A_PATTERN) \
  Y(X, exec, 1, A_PATTERN)
#define SEALED_METHOD(X, name, count, ...) X(part_sealed_##name##count, writes)
// Those that take a callback on the stack.
#define WALKS(Y, X) Y(X, for_each) Y(X, some) Y(X, every) Y(X, find) Y(X, find_index) Y(X, find_last) Y(X, find_last_index) Y(X, map) Y(X, filter) Y(X, flat_map)
#define SEALED_WALK(X, name) X(part_sealed_##name##1, writes)
// What those need of the image, by the names of src/parts/link.ts. The first four are by TableKind.
#define PART_LINKS(X) \
  X(map_prototype, "pMap.prototype") X(set_prototype, "pSet.prototype") X(weak_map_prototype, "pWeakMap.prototype") X(weak_set_prototype, "pWeakSet.prototype") \
  X(string_prototype, "pString.prototype") X(regexp_prototype, "pRegExp.prototype") X(cursor_prototype, "pEntrySteps.prototype") \
  X(generator_prototype, "pGenerator.prototype") X(promise_prototype, "pPromise.prototype") X(promise_constructor, "pPromise") X(array_constructor, "pArray") \
  X(set_add, "pSet#add") X(set_iterator, "pSet#values") X(map_iterator, "pMap#entries") X(own_iterator, "pIterator.prototype[Symbol.iterator]") \
  X(cursor_next, "pEntrySteps#next") X(set_cursor_next, "pSetSteps#next") X(set_cursor_prototype, "pSetSteps.prototype") X(steps_prototype, "pSteps.prototype") X(close_key, "sreturn") \
  X(values_text, "svalues") X(twin_key, "h$$twinIn") X(tag_symbol, "pSymbol.toStringTag") \
  X(object_text, "s[object Object]") X(array_text, "s[object Array]") X(string_text, "s[object String]") X(number_text, "s[object Number]") \
  X(undefined_tag, "s[object Undefined]") X(null_tag, "s[object Null]") X(boolean_tag, "s[object Boolean]") X(function_tag, "s[object Function]") \
  X(arguments_tag, "s[object Arguments]") X(error_tag, "s[object Error]") X(pattern_tag, "s[object RegExp]") X(date_tag, "s[object Date]") X(tag_prefix, "s[object ") \
  X(error_key, "h$$error") X(pattern_key, "h$$pattern") X(time_key, "h$$time") X(target_key, "h$$target") X(handler_key, "h$$handler") X(has_key, "shas") \
  X(describe_key, "sgetOwnPropertyDescriptor") X(define_key, "sdefineProperty") X(proto_key, "s__proto__") X(check_trap, "pcheckTrap") X(object_keys, "pKEYS") \
  X(data_descriptor, "kvalue writable enumerable configurable") X(accessor_descriptor, "kget set enumerable configurable") \
  X(descriptor_fields, "pDESCRIPTOR_FIELDS") X(registered_symbols, "pREGISTERED_SYMBOLS") X(long_wrapper, "pLONG_WRAPPER") \
  X(size_key, "ssize") X(keys_key, "skeys") X(set_has, "pSet#has") X(set_size, "pSet#__lookupGetter__('size')") \
  X(generator_next, "pGenerator#next") X(regexp_match, "pRegExp.prototype[Symbol.match]") \
  X(regexp_replace, "pRegExp.prototype[Symbol.replace]") X(resolve_promise, "presolvePromise") X(bad_receiver, "pbadReceiver") X(flattened, "pflattened") X(jobs, "pjobs") X(ticks, "pticks") \
  X(emitter_prototype, "pEventEmitter.prototype") X(events_key, "s_events") X(events_count_key, "s_eventsCount") X(shape_mode_key, "pSHAPE_MODE") \
  X(error_event, "serror") X(addition_event, "snewListener") X(removal_event, "sremoveListener") X(tick, "qtick 7 0") \
  X(listener_key, "slistener") X(max_listeners_key, "s_maxListeners") X(listener_limit, "plistenerLimit") \
  X(refusals, "pREFUSALS") X(rejections, "prejections") X(rejection_contexts, "prejectionContexts") X(immediates, "pimmediates") X(tasks, "ptasks") \
  X(iterator_symbol, "pSymbol.iterator") X(match_symbol, "pSymbol.match") X(replace_symbol, "pSymbol.replace") X(utf8_text, "sutf8") X(bound_text, "sbound ") X(length_key, "slength") \
  X(name_key, "sname") X(last_index_key, "slastIndex") X(get_key, "sget") X(set_key, "sset") X(value_key, "svalue") X(writable_key, "swritable") \
  X(enumerable_key, "senumerable") X(configurable_key, "sconfigurable") X(add_key, "sadd") X(next_key, "snext") X(then_key, "sthen") X(to_json_key, "stoJSON") \
  X(primitive_key, "h$$primitive") X(real_key, "h$$real") X(make_real_key, "h$$makeReal") X(stores_key, "h$$stores") X(export_rules_key, "h$$exportRules") X(as_held_text, "sas it is held") \
  X(map_keys, "k$$values") X(set_keys, "k$$keys") X(weak_map_keys, "k$$weakMap") X(weak_set_keys, "k$$weakSet") X(cursor_keys, "k$$map $$table $$cursor") \
  X(generator_keys, "k$$frame $$ended $$running") X(promise_keys, "k$$value") \
  X(async_generator_keys, "k$$frame $$requests $$phase $$promise $$mode $$given") X(regexp_keys, "k$$pattern $$lastIndex $$program $$traits") \
  X(match_keys, "kindex input groups") X(result_shape, "kvalue done") X(weak_table_shape, "w") X(bound_infos, "b") \
  X(index_keys, "k$$list $$kind $$index") X(index_next, "pIndexSteps#next") X(data_view_keys, "k$$view") X(view_keys, "k$$buffer") X(array_buffer_keys, "k$$bytes") X(bound_name, "sbound") \
  X(map_set, "pMap#set") X(text_iterator, "pString.prototype[Symbol.iterator]") X(text_steps_prototype, "pTextSteps.prototype") X(text_next, "pTextSteps#next") X(text_steps_keys, "k$$subject $$to $$from") \
  X(index_prototype, "pIndexSteps.prototype") X(entries_text, "sentries") X(path_shape, "kroot dir base ext name") X(split_symbol, "pSymbol.split") X(spreadable_symbol, "pSymbol.isConcatSpreadable") X(regexp_split, "pRegExp.prototype[Symbol.split]") \
  X(protocol_keys, "k$$iterator $$next $$last") X(protocol_prototype, "pProtocolSteps.prototype") X(done_key, "sdone") X(view_values, "pTypedArray#values") \
  X(taker_keys, "k$$steps $$more") X(taker_prototype, "pTaker.prototype") \
  X(date_prototype, "pDate.prototype") X(date_keys, "k$$time") X(date_to_primitive, "pDate.prototype[Symbol.toPrimitive]") X(date_value_of, "pDate#valueOf") \
  X(iso_text, "pDate#toISOString") X(date_json, "pDate#toJSON") X(to_primitive_symbol, "pSymbol.toPrimitive") X(value_of_key, "svalueOf") X(iso_text_key, "stoISOString") \
  X(search_symbol, "pSymbol.search") X(regexp_search, "pRegExp.prototype[Symbol.search]") X(utf_8_text, "sutf-8") X(latin1_text, "slatin1") X(hex_text, "shex") X(hex_digits, "s0123456789abcdef") \
  X(matches_prototype, "pMatchSteps.prototype") X(matches_next, "pMatchSteps#next") X(matches_keys, "k$$searched $$subject $$from $$regexp") \
  X(environment_handler, "pENVIRONMENT_HANDLER") X(shape_places, "T") \
  X(status_shape, "kdev ino mode nlink uid gid rdev size blksize blocks atimeMs mtimeMs ctimeMs birthtimeMs") \
  X(exact_status_shape, "kdev ino mode nlink uid gid rdev size blksize blocks atimeMs mtimeMs ctimeMs birthtimeMs atimeNs mtimeNs ctimeNs birthtimeNs") \
  X(promise_then, "pPromise#then") X(promise_of, "pPromise.resolve") X(resolve_key, "sresolve") X(async_next, "pAsyncGenerator#next") \
  X(resolvers_shape, "kpromise resolve reject") X(fulfilled_shape, "kstatus value") X(rejected_shape, "kstatus reason") X(fulfilled_text, "sfulfilled") X(rejected_text, "srejected") \
  X(stage_keys, "k$$upstream $$advance $$reader $$hasBegun $$running $$done $$rule $$visitor $$count $$inner $$last") X(stage_prototype, "pHelperSteps.prototype") \
  X(new_stage, "pnewStage") X(advance_stage, "padvanceStage") X(read_stage, "preadStage") \
  X(code_key, "scode") X(lifted_keys, "k$$lifted $$next") X(lifted_prototype, "pLiftedSteps.prototype") X(lifted_next, "pLiftedSteps#next") X(unwrapper, "qunwrapper 5 0") \
  X(generator_return, "pGenerator#return") X(async_function_prototype, "pFUNCTION_PROTOTYPES[1]") \
  X(generator_function_prototype, "pFUNCTION_PROTOTYPES[2]") X(async_generator_function_prototype, "pFUNCTION_PROTOTYPES[3]") \
  /* In the order of their tags. */ \
  X(i8_prototype, "pInt8Array.prototype") X(bytes_prototype, "pUint8Array.prototype") X(clamped_prototype, "pUint8ClampedArray.prototype") \
  X(i16_prototype, "pInt16Array.prototype") X(u16_prototype, "pUint16Array.prototype") X(i32_prototype, "pInt32Array.prototype") \
  X(u32_prototype, "pUint32Array.prototype") X(f32_prototype, "pFloat32Array.prototype") X(f64_prototype, "pFloat64Array.prototype") \
  X(data_view_prototype, "pDataView.prototype") X(async_iterator_symbol, "pSymbol.asyncIterator") X(own_async_iterator, "pAsyncGenerator.prototype[Symbol.asyncIterator]") \
  X(wasm_export, "qwasm_export 5 0") X(detached_key, "h$$detached") X(interface_key, "h$$interface") X(epoch_key, "h$$epoch") X(array_buffer_prototype, "pArrayBuffer.prototype") X(storage_prototype, "pBytes.prototype") \
  X(buffer_prototype, "pBuffer.prototype") X(exec_key, "sexec") X(regexp_exec, "pRegExp#exec") X(in_context, "qin_context 2 0") X(resolver, "qresolver 1 0")

#define RUNTIME_FUNCTIONS(X) \
  SEALED_METHODS(SEALED_METHOD, X) WALKS(SEALED_WALK, X) \
  PART_FUNCTIONS(PART_FUNCTION, X) SHORTCUTS(PART_FUNCTION, X) X(dyn_table, writes) X(dyn_matched, writes) X(dyn_latest_match, writes) X(dyn_save_match, writes) X(dyn_restore_match, writes) X(dyn_sets_zone, writes) X(dyn_names_zone, writes) X(dyn_number_form, writes) X(dyn_number_in_form, writes) X(dyn_disabled_storage, writes) \
  X(dyn_context, writes) X(dyn_enter, writes) X(dyn_run_jobs, writes) X(dyn_stage, writes) X(dyn_advance_stage, writes) X(dyn_pull, writes) X(dyn_stop_jobs, writes) X(dyn_distrust_species, writes) X(dyn_clone_plainly, writes) X(dyn_known_copy, writes) X(dyn_note_copy, writes) X(dyn_count_original, writes) X(dyn_end_clone, writes) X(dyn_promise_for, writes) X(forget_everything, writes) \
  X(sys_start_wasm, writes) X(wasm_is_engine_due, writes) X(wasm_new_memory, writes) X(wasm_pages, writes) X(wasm_grow_memory, writes) X(wasm_init_memory, writes) X(wasm_open_window, writes) X(wasm_leave_window, writes) X(wasm_show_memory, writes) \
  X(wasm_new_table, writes) X(wasm_grow_table, writes) X(wasm_element, writes) X(wasm_function_index, writes) X(wasm_set_element, writes) X(wasm_share_table, writes) X(wasm_next_change, writes) X(wasm_new_global, writes) \
  X(wasm_global, writes) X(wasm_set_global, writes) X(wasm_share_global, writes) X(wasm_new_instance, writes) X(wasm_link, writes) X(wasm_copy_global, writes) X(wasm_link_function, writes) \
  X(wasm_new_function, writes) X(wasm_read_text, writes) X(wasm_find_module, writes) X(wasm_read_source, writes) X(wasm_leave_source, writes) X(wasm_new_type, writes) X(wasm_signature, writes) \
  X(word_error, writes) X(quoted_text, writes) X(json_problem, writes) X(dyn_is_bare, reads) X(dyn_distrust_patterns, writes) X(dyn_changes_builtin, writes) X(dyn_note_module, writes) \
  X(settle, writes) X(dyn_start, reads) X(dyn_frames, writes) X(dyn_awaits, writes) X(dyn_leads, writes) X(dyn_frames_text, writes) X(dyn_sites, writes) X(frames_capture, writes) X(frames_text, writes) X(re_is_valid, reads) X(re_recorded, reads) X(re_note_new, writes) X(re_compile, writes) X(re_problem, writes) \
  X(dyn_find_key, writes) X(dyn_entry_steps, writes) X(dyn_next_entry, writes) \
  X(dyn_make_promise, writes) X(dyn_settle, writes) X(dyn_subscribe, writes) X(dyn_follow, writes) X(dyn_follow_later, writes) X(dyn_follow_fulfilled, writes) X(dyn_then, writes) X(dyn_gathering, writes) X(dyn_gather, writes) \
  X(dyn_count_items, writes) X(dyn_end_gathering, writes) X(dyn_frames_above, writes) X(dyn_pass_reaction, writes) X(dyn_react, writes) X(dyn_watch_leads, writes) \
  X(dyn_append_view, writes) X(dyn_is_record, writes) X(dyn_first_key, writes) X(dyn_count_keys, writes) X(reflect_count, writes) X(reflect_trim, writes) X(expect_length, writes) X(dyn_expected_array, writes) X(expects_one_element, writes) X(dyn_blank_handle, writes) X(expects_short_list, writes) X(tail_loop, writes) X(dyn_tail_loop, writes) \
  X(math_cbrt, none) X(math_sin, none) X(math_cos, none) X(math_tan, none) X(math_asin, none) X(math_acos, none) X(math_atan, none) \
  X(math_sinh, none) X(math_cosh, none) X(math_tanh, none) X(math_exp, none) X(math_expm1, none) X(math_log, none) X(math_log2, none) \
  X(math_log10, none) X(math_log1p, none) X(math_atan2, none) X(math_hypot, none) X(f64_mod, none) X(f64_pow, none) X(f64_min, none) \
  X(f64_max, none) X(f64_N, none) X(round_half_up, none) X(wrap_int32, none) X(num_clamp, none) X(clamp_byte, none) X(str_flatten, writes) X(str_rope_code, writes) X(str_matches, reads) \
  X(str_compare, reads) X(str_find, reads) X(array_find, reads) X(stray_at, reads) X(str_join, writes) X(spells_number, writes) X(far_set, writes) X(far_resize, writes) X(far_thin, writes) X(stray_get, writes) X(stray_set, writes) X(inherited_get, writes) \
  X(at_boundary, reads) X(step_back, reads) X(match_point, reads) X(has_one_owner, reads) X(str_offset, reads) X(bytes_offset, reads) X(bytes_get, reads) \
  X(bytes_get_float, reads) X(round_counter, writes) X(check_alive, writes) X(refill, writes) X(begin_turns, writes) X(end_turn, writes) X(scrub_stack, writes) X(spoil, writes) \
  X(begin_setup, writes) X(end_setup, writes) X(weak_note_tables, writes) X(weak_note_handles, writes) X(weak_watch, writes) X(weak_is_dead, reads) X(re_share, writes) X(re_shares, writes) X(weak_next_dead, writes) X(weak_link, writes) \
  X(collect_all, writes) X(settle_all, writes) X(sys_pause, writes) X(sys_end_turn, writes) X(sys_wipe, writes) X(sys_lull, writes) X(sys_busy_turn, writes) X(sys_hurry, writes) X(sys_note_keys, writes) X(sys_note_letter, writes) X(has_room, writes) X(has_room_for_bytes, writes) X(is_nearly_full, writes) X(sys_before_input, writes) X(should_leave_heap, writes) X(count_copy, writes) X(str_fits, writes) X(str_can_be_flat, writes) X(str_can_be_read, writes) X(str_utf8_fits, writes) X(bytes_text_fits, writes) \
  X(arena_refill, writes) X(arena_own, writes) X(lists_fill_heap, writes) X(note_overflow, writes) X(arena_enter, writes) X(arena_leave, writes) X(array_free, writes) X(bytes_free, writes) X(bytes_lengthen, writes) \
  X(inferred_grow, writes) X(inferred_grows, writes) X(far_stores, writes) X(array_trim, writes) X(array_fit, writes) X(inferred_zeroed, writes) X(bytes_adopt, writes) X(bytes_hand_over, writes) X(bytes_give_way, writes) X(bytes_view, writes) X(bytes_copy, writes) X(bytes_set, writes) \
  X(bytes_set_float, writes) X(str_wide_unit, writes) X(str_slice, writes) X(str_excerpt, writes) X(str_concat, writes) X(str_add, writes) \
  X(array_rotate, writes) X(array_sink, writes) X(typed_move, writes) X(typed_repeat, writes) X(str_repeat, writes) X(str_find_last, reads) X(str_digits, reads) \
  X(num_precision, writes) X(num_digits, writes) X(str_escape_uri, writes) X(bytes_digits, writes) X(str_undigits, writes) X(host_byte, writes) X(date_field, none) X(date_parse, writes) \
  X(math_asinh, none) X(math_acosh, none) X(math_atanh, none) X(math_hypot3, none) X(str_concat_onto, writes) X(str_piece, writes) X(str_count, reads) X(str_split, writes) X(re_skip, reads) X(re_seek, reads) X(re_adopt, writes) \
  X(re_expand, writes) X(text_replace, writes) X(str_splice, writes) X(str_add_up, writes) X(json_leaf, writes) X(json_key, writes) X(json_take, writes) X(text_number, writes) X(text_unit, writes) X(text_key, writes) \
  X(str_map_case, writes) X(str_is_well_formed, writes) X(str_well_formed, writes) X(str_utf8_size, writes) X(str_is_plain, writes) X(str_unescape_uri, writes) X(str_unescape, writes) X(str_decode_form, writes) X(text_escape, writes) X(path_tidied, writes) X(path_between, writes) X(symbol_hide, writes) \
  X(str_append, writes) X(str_extend, writes) X(str_extend_all, writes) X(str_rehash, writes) X(str_case, writes) X(str_integer, writes) X(str_float, writes) \
  X(num_fixed, writes) X(num_exponential, writes) X(text_begin, writes) X(text_reset, writes) X(text_copy, writes) X(text_end, writes) \
  X(text_quote, writes) X(vector_grow, writes) X(match_again, writes) X(re_search, writes) X(re_require, writes) X(re_hand_over, writes) X(array_pad, writes) X(other_to_number, writes) X(to_string, writes) \
  X(add_slow, writes) X(loose_equals, writes) X(hash_value, writes) X(relink_chains, writes) X(str_secret_hash, writes) X(num_secret_hash, reads) X(key_slice, writes) X(name_index, writes) X(table_get_slow, writes) \
  X(table_put, writes) X(table_delete, writes) X(reflect_get, writes) X(reflect_get_at, writes) X(reflect_has_at, writes) X(reflect_set_at, writes) \
  X(reflect_has, writes) X(reflect_set, writes) X(reflect_delete, writes) X(reflect_copy, writes) X(reflect_keys, writes) \
  X(refuses_change, writes) X(get_attributes, writes) X(set_attributes, writes) X(close_object, writes) X(assume_unset, writes) X(sys_argc, writes) \
  X(sys_arg, writes) X(sys_environment, writes) X(sys_write, writes) X(sys_read, writes) X(sys_read_error, writes) X(sys_clock, writes) \
  X(sys_random, writes) \
  X(bytes_fill, writes) X(bytes_compare, reads) X(bytes_hash, writes) X(bytes_text, writes) X(bytes_move, writes) X(bytes_write, writes) X(str_utf8, writes) X(sys_is_terminal, writes) X(sys_hostname, writes) X(sys_directory, writes) X(sys_zone_offset, writes) \
  X(dyn_construct, writes) X(dyn_apply, writes) X(dyn_evaluate, writes) X(dyn_may_evaluate, reads) X(dyn_is_atom, reads) X(dyn_is_sloppy_text, reads) X(dyn_source, writes) X(dyn_source_end, reads) X(dyn_object, writes) X(dyn_empty_object, writes) X(dyn_create, writes) X(dyn_function, writes) \
  X(dyn_array, writes) X(dyn_list, writes) X(dyn_flags, writes) X(dyn_own, writes) \
  X(dyn_put, writes) X(dyn_put_accessor, writes) X(dyn_remove, writes) X(dyn_close, writes) X(dyn_prototype, writes) X(dyn_set_prototype, writes) \
  X(dyn_exotic, writes) X(dyn_keys, writes) X(dyn_added_keys, writes) X(dyn_sealed, writes) X(dyn_watch, writes) X(host_has_graphs, writes) X(host_is_stopping, writes) X(host_has_finding, writes) X(host_has_changed_texts, writes) X(host_change_text, writes) X(host_has_realms, writes) X(host_sync_time, writes) X(host_stops_loop, writes) X(host_allow_timeouts, writes) X(host_allow_detaching, writes) X(host_cancel_stop, writes) X(dyn_has_slots, reads) X(dyn_get_at, writes) X(dyn_get_for, writes) X(dyn_get_above, writes) X(dyn_has, writes) \
  X(dyn_instanceof, writes) X(dyn_instanceof_at, writes) X(typed_get, reads) X(array_append, writes) X(array_find_integer, reads) X(re_back, reads) \
  X(bytes_move_within, writes) X(wasm_fill, writes) X(dyn_instance, writes) X(dyn_set_at, writes) X(dyn_offer, writes) X(dyn_drop_unheld, writes) X(dyn_used_pages, reads) X(dyn_buffer_pages, reads) X(dyn_private_fields, writes) X(dyn_offer_at, writes) X(dyn_define_at, writes) X(dyn_set, writes) X(dyn_delete, writes) \
  X(dyn_member, writes) X(dyn_spread, writes) X(dyn_assign, writes) X(dyn_entries, writes) X(dyn_define_plainly, writes) X(dyn_operate, writes) X(dyn_add, writes) X(dyn_is_constructor, reads) X(dyn_state, reads) \
  X(dyn_inherits_keys, reads) X(dyn_inherits, reads) X(dyn_same_text, reads) X(dyn_compare_data, writes) X(dyn_detach, writes) X(dyn_transfer, writes) X(dyn_spend_bytes, writes) X(dyn_view_epoch, reads) X(bytes_detach, writes) X(bytes_epoch, reads) \
  X(array_expect, writes) X(far_gather, writes) X(dyn_length, writes) X(dyn_skip_holes, writes) \
  X(dyn_get, writes) X(dyn_note_accessor, writes) X(dyn_index_slot, writes) X(dyn_define_all, writes) X(dyn_has_at, writes) X(dyn_internal_at, writes) \
  X(host_end_message, writes) X(host_drop_message, writes) X(host_note_instance, writes) X(host_note_timer, writes) X(host_skip_to_handle, writes) X(host_number, writes) X(host_reference, writes) X(host_text, writes) X(host_bytes, writes) X(host_switch, writes) X(host_take_number, writes) \
  X(weak_knows_tables, writes) X(weak_take_dead_key, writes) X(weak_take_dead_handles, writes) X(host_collected, writes) X(host_tidy, writes) X(host_release, writes) X(host_microtasks, writes) X(host_expect_preloads, writes) X(host_warn_of_preloads, writes) X(host_may_pause, writes) X(host_is_quiet, writes) X(host_pass_checkpoint, writes) X(host_has_ticks, writes) X(host_runs_ticks, writes) X(host_context, writes) X(host_masks, writes) X(host_enter, writes) \
  X(host_wake, writes) X(host_leave_turn, writes) X(host_has_other_zone, writes) X(host_prints_plainly, writes) X(host_has_server, writes) X(host_is_serving, writes) \
  X(host_is_promise, writes) X(host_share_promise, writes) X(host_note_reaction, writes) X(host_has_detached, writes) X(host_view_size, writes) X(host_view_copy, writes) X(host_view_write, writes) X(host_view_move, writes) X(host_view_lend, writes) X(host_expect_returns, writes) X(str_utf8_into, writes) X(text_is_much, writes) X(big_operate, writes) X(big_compare, reads) X(big_truncate, writes) \
  X(big_of_number, writes) X(big_number, reads) X(big_text, writes) X(big_parse, writes) X(sys_file, writes) X(sys_transfer, writes) X(sys_open_cached, writes) X(sys_read_cached, writes) \
  X(sys_cached_status, writes) X(sys_cached_text, writes) X(sys_blank_text, writes) X(sys_filled_text, writes) X(native_call_on_text, writes) X(native_take_status, writes) X(native_has_room, writes) X(native_take_room, writes) X(native_take_content, writes) \
  X(sys_status, writes) X(sys_status_field, writes) X(sys_entries, writes) X(sys_link, writes) X(sys_file_text, writes) X(sys_real_path, writes) X(sys_fact, writes) X(sys_sleep, writes) X(sys_until_rest, writes) X(sys_rest, writes) \
  X(bytes_hash_key, writes) X(bytes_hash_text, writes) X(sys_uuid, writes) X(date_text, writes) X(re_skip_wide, reads) X(re_seek_wide, reads) \
  X(bytes_random, writes) X(num_radix, writes) X(bytes_find, reads) X(str_utf16, writes) X(bytes_utf16, writes) X(str_normalize, writes) X(str_collate, writes) \
  X(native_number, writes) X(native_text, writes) X(native_bytes, writes) X(native_call, writes) X(native_take_number, writes) X(native_take_text, writes) X(native_take_read_text, writes) \
  X(native_take_bytes, writes) X(native_take_read_bytes, writes) X(bytes_encode, writes) X(bytes_encode_key, writes) X(num_half, none) X(num_fused, none) X(sys_zone_offset_anywhen, writes) \
  X(host_read_element, writes) X(host_read_member, writes) X(host_write_element, writes) X(host_lacks_global, writes) X(host_runs_code, writes) X(host_end_of_elements, writes) X(host_keep_result, writes) X(host_poll_stream, writes) X(host_move_word, writes) \
  X(host_can_copy, writes) X(host_copy, writes) X(host_is_record, writes) X(host_record, writes) \
  X(host_length, writes) X(host_method, writes) X(host_walker, writes) X(host_is_walkable, writes) X(host_access, writes) X(host_access_as, writes) \
  X(dyn_plan_copy, writes) X(dyn_offer_plan, writes) X(dyn_show_tables, writes) X(dyn_send_view, writes) X(dyn_note_buffer, writes) X(host_serializes, writes) X(host_is_leaf, writes) \
  X(dyn_note_instance_test, writes) X(dyn_note_replaced, writes) X(dyn_is_for_library, writes) X(dyn_note_absent_global, writes) X(dyn_forget_absent_globals, writes) X(dyn_copy_pattern, writes) X(typed_copy_pair, writes) X(typed_atomically, writes) X(host_atomically, writes) \
  X(host_kind, writes) X(host_origin, writes) X(native_call_on, writes) X(host_byte_count, writes) X(host_take_bytes, writes) X(host_take_more, writes) X(host_read_result, writes) X(host_watch, writes) X(host_takes_copy, writes) X(host_is_stream_step, writes) X(host_is_usual_iterator, writes) X(host_is_form_step, writes) X(host_step_in_form, writes) X(sys_write_bytes, writes) X(sys_write_text, writes) \
  X(str_graphemes, writes) X(str_grapheme_start, writes) X(sys_zone_name, writes) X(sys_has_usual_locale, writes) X(url_parse, writes) X(url_part, writes) \
  X(typed_sort, writes) X(typed_find, reads) X(typed_convert, writes) X(typed_reverse, writes) X(text_order, writes) X(sort_by_difference, writes) X(exceeds_limit, writes) X(str_pad, writes) X(str_of_units, writes) X(dyn_view_like, writes) \
  X(dyn_copy_numbers, writes) X(dyn_append, writes) X(dyn_push_far, writes) X(dyn_reverse, writes) X(dyn_fill, writes) X(dyn_move, writes) X(dyn_find, reads) X(dyn_direction, reads) \
  X(host_take_text, writes) X(symbol_new, writes) X(str_apart, writes) X(symbol_at, reads) X(symbol_behind, writes) X(symbol_weaken, writes) X(symbol_pair, writes) X(symbol_with_id, writes) X(host_symbol, writes) X(dead_code, exits) X(out_of_bounds, exits) X(sys_exit, exits) X(sys_trap, exits) X(sys_broken, exits) \
  X(part_target_news, writes) X(part_registry_news, writes) X(part_show_target, writes) X(part_end_showings, writes) X(part_review_targets, writes) X(part_has_looked, writes) \
  X(part_refer_weakly, writes) X(part_peek_at_target, writes) X(part_register_target, writes) X(part_registered_target, writes) X(part_unregister_target, writes) \
  X(part_gone_targets, writes) X(part_gone_label, writes) X(part_take_gone_target, writes) \
  X(dyn_target_news, writes) X(dyn_review_targets, writes) X(dyn_clear_targets, writes) X(dyn_refer_weakly, writes) X(dyn_show_target, writes) \
  X(dyn_register_target, writes) X(dyn_registered_target, writes) X(dyn_unregister_target, writes) X(dyn_hand_over_turn, writes) X(dyn_gone_targets, writes) X(dyn_take_gone_target, writes)

// See "memos" in dynamic.h.
constexpr u32 MEMOS = 16384, READS_MASK = 16 * 4095, STORES_MASK = 16 * 2047;

#define SHARED_CONSTANTS(X) \
  X(INTERFACE) X(SHADOW) X(STACK_BOTTOM) X(LARGE_TABLES) X(COVERAGE) X(COVERAGE_SIZE) X(IMAGE) X(CODE) X(STATE) X(HEAP) X(HEAP_END) X(SHAPES) X(MAX_IMAGE_SHAPES) X(MAX_SYSTEM_PAGE) X(LOWER_END) X(UPPER_END) X(UPPER_BIAS) X(ADDRESS_BITS) X(LEAST_DATA) X(DATA_BITS) X(TARGET_SHIFT) X(SITE_NOTE) X(FORM_SHIFT) X(PAGE_BITS) X(MAX_SMALL) X(BINS) X(RE_REGISTERS) X(SEGMENT) X(HEADER_OFFSET) X(SOURCE_BLOCK) \
  X(sizeof(Page)) X(&state.functions) X(&state.stack_top) X(&state.upper_size) X(&state.free) X(&state.runs) X(&state.molds) X(&state.allocated) X(WIDE_UNITS) X(&state.used_pages) X(&state.arena.next) \
  X(&state.arena.end) X(&state.re_stack) X(&state.re_stack.capacity) X(&state.re_registers) \
  X(STRUCT_SHIFT) X(STRUCT_BIAS) X(PACKED_BITS) X(MAX_DECLARED) X(IS_BODILESS) X(IS_ASLEEP) X(OWNS_BYTES) X(SHAPE_BITS) X(HIDES_THIS) X(INHERITS_ROOM) \
  X(MIN_FAR) X(FREELY_PADDED) X(MAX_PADDED) X(MIN_THINNED) X(MIN_TRIMMED) X(MAX_ARGUMENTS) X(LIBRARY_STACK) X(OWNED_ROOM) X(&state.region) X(&state.is_overdue) X(CARD) X(CARDS)  X(&state.heap_end) X(&state.sure_elements) X(&state.shapes_end) X(&state.list_flags) X(&state.data_view_shape) X(&state.site_misses) X(&state.memos) X(MEMOS) X(READS_MASK) X(STORES_MASK) X(&state.stack_limit) X(&state.own_stack_limit) X(&state.waiter) X(&state.plain_layout) X(&state.is_in_message) X(&state.table_hints) X(&state.pages) X(&state.call) X(&state.arguments) X(VENEER) X(BLANK) X(ABSENT) X(COLUMN) X(COLUMN_ABSENT) X(CLAIMS_WRITES) X(CLAIMS_INSIDE) X(CLAIMS_METHOD) X(CLAIMS_GETTER) X(CLAIMS_NOTHING_ABOVE) X(CLAIMS_ABOVE) X(CLAIMS_ORIGIN) X(CLAIMS_ANSWER) X(FACT_ROWS) X(MARKS)

// As "prebuilt". See prebuilt.h.
enum { PREBUILDS = 1, RESTORES, VERIFIES };
struct Program {
#define X(name) u32 name;
  PROGRAM_FIELDS(X)
#undef X
};
template<typename T> struct VectorOf { T* items; u64 length, capacity; };
typedef VectorOf<u32> Vector;
typedef struct Page {
  // In a large cell 0, but its head may have OF_VALUES, or OF_WORDS if it has rows. No small cell has one of those.
  u8 bin;
  // In a string of at least HUGE_TEXT characters.
  B starts_view : 1;
  // In the head of a large cell. What a cell holds says nothing, since the numbers of a program can spell any header.
  B is_string : 1, is_bytes : 1, has_only_numbers : 1;
  // Likewise, how many sums have moved from this buffer of text to a larger one. See "concat". For elements, whether "array_advance" has been here since "array_move".
  u8 outgrown : 2;
  // Its cells may leave during this collection. See moving.h.
  B is_loose : 1;
  // Some of its marked cells are not old yet.
  B has_young : 1;
  // Of a cell. 0 in a large allocation, which has "head" and "count" instead.
  u16 size;
  u16 free;
  // Marked cells.
  i16 used;
  union { u32 carved, head; };
  // For "tag", see "note_rows".
  union { u32 next, count, tag; };
} Page;
// A byte for each so many. A store of a reference sets the bit for its 16 bytes, or all eight. See tracing.h.
constexpr u64 CARD = 128, CARDED = std::bit_ceil(std::max(UPPER, UPPER_END)), CARDS = STATE - CARDED / CARD;
// Only a build with --record-coverage has it. See src/parts/coverage.ts.
constexpr u64 COVERAGE_SIZE = 16 << 20, COVERAGE = CARDS - COVERAGE_SIZE;
// It allocates from up to 64 neighboring cells, with a bit for each one that is free.
struct Run { u64 free; Address first; u64 size; };

// Where the runtime puts text for a while. That may be a stranger's, so its address differs from run to run. See chance.h.
struct Desk {
  char re_text[64], window[2 * 256 + 32], matched[256 + 32], paths[2][1024 + 32];
  // These are not on the stack, where their bytes could look like references.
  char path[PATH_MAX], link_target[PATH_MAX];
  // These start early in a page, since a store across two is slow.
  alignas(4096) char offset[384];
  // See "Portion", "JSONWriter", "roomForInput" and "write_draft".
  char portion[4 << 10], sheets[2][32 << 10], escaped[13 << 10];
  // See cold.h.
  struct { alignas(64) char text[2 * COLD_BLOCK + 2048], bytes[sizeof text]; } cold;
  // See "text_grow". Long strings start a page, and a copy is the slower the nearer its two offsets in a page are.
  alignas(4096) char offset_of_text[2240];
  char text[8 * FIRST_STORAGE];
};
struct State {
  Program header;
  // Cells that have been dropped since the last collection.
  alignas(8) R free[ALL_BINS];
  alignas(64) Run runs[ALL_BINS];
  u8 bins[MAX_TABULATED / 4 + 4];
  // Sixteen bytes of ones, then as many of zeros.
  alignas(32) u8 mask[32];
  Page* current[ALL_BINS];
  u64 used_pages;
  // See outside.h.
  u64 outside_bytes, outside_dice;
  // See "wants_answer".
  u8 site_misses;
  // What a program that records does to a counter. "cause" is the module, the step or the lazy variable that a build will evaluate.
  struct { u32 step, bit, cause; } counting;
  // Flags that count for every dynamic array, besides those of its shape.
  u64 list_flags;
  // The shape and the prototype of an array that needs no care, unless there are such flags.
  u64 plain_layout;
  // The shape of a DataView. Its slot has the bytes.
  u64 data_view_shape;
  // See "lend_pair".
  u64 pair[6];
  // From an awaited call to the first instruction of its callee. See "part_offer_frame".
  u64 waiter;
  // For the parts of a program that uses node:vm. Another thread makes it negative when a script has to stop.
  uintptr_t stack_limit;
  // That of the program's own functions. See recursion.h.
  u64 own_stack_limit;
  // While the program writes or reads a message, all of the prelude may use the reserve of the stack.
  u64 is_in_message;
  // The number of arguments, plus new.target << TARGET_SHIFT. If there are more than four, all of them are in memory.
  // It outlasts the call, so it is no root. A callee reads new.target before it allocates.
  u64 call;
  // See region.h.
  u64 region, is_overdue;
  const V* arguments;
  // In bytes, less what has been dropped. Not kept up in a program in parts.
  i64 allocated;
  struct { P next, end; } arena;
  // Triples: where to go on (or ~register), position (or old value), and the lowest position to retry with.
  Vector re_stack;
  // Of the block of cold.h that is on the desk.
  u64 cold_key;
  // HEAP_END, unless the process is lean. See growth.h.
  u64 heap_end;
  // A shorter list need not ask for room. See "note_room".
  u64 sure_elements;
  // Of what is mapped from SHAPES on. The last segment is only there to be read.
  u64 shapes_end;
  // See "Mold" in structs.h.
  alignas(64) u32 molds[512][4];
  i32 re_registers[RE_REGISTERS];
  // Where each field was last found.
  u32 table_hints[4096];
  alignas(64) Page pages[PAGE_LIMIT];
  // For six of the runtime's own vectors, which then seldom need `malloc`.
  char first_storage[6][FIRST_STORAGE];
  // A copy for generated code.
  u64 upper_size;
  // For a run in which nothing moves.
  Desk fixed_desk;
  // The rest is read-only once the program runs.
#define X(name, effects) +1
  alignas(SEGMENT) void* functions[RUNTIME_FUNCTIONS(X)];
#undef X
  // See chance.h.
  u64 stack_top, gap, head_start, secrets[2];
  Desk* desk;
  const void* memos;
};
static_assert(STATE + sizeof(State) + STACK_GUARD < STACK_BOTTOM);
#define state (*(State*)STATE)
#define program state.header
#define DESK (*state.desk)
// From SHAPES on come those of the image, those of the build, and then those of this process.
INLINE u64 end_of_mapped_shapes(void) { return SHAPES + program.shapes_size + program.built_shapes_size; }

// Room for the runtime's largest variables. In .bss, they would take as much of the file of every executable that Bun compiles.
struct LargeTables {
  typedef char ByPage[(PAGE_LIMIT + SEGMENT) & -SEGMENT];
  // These go from the build to each run, as KEPT_VARIABLES do, but are no roots.
  ByPage page_state, page_contents, has_views;
  char dependents[4 << 16], yarr_entries[24 << 16];
  // Each process has its own.
  ByPage card_ages;
  char view_epochs[4 * sizeof(ByPage)], dangling_visits[2 << 18], live_rows[5 << 16];
  char shunned_pages[(PAGE_LIMIT / 8 + SEGMENT) & -SEGMENT];
  char splinters[3 << 16];
  char signal_stack[8 << 16];
};
constexpr u64 LARGE_TABLES = IMAGE - SEGMENT - sizeof(LargeTables);
static_assert(LARGE_TABLES % SEGMENT == 0 && SEGMENT % MAX_SYSTEM_PAGE == 0);
#define LARGE_TABLE(Item, name, count) \
  static_assert(sizeof(Item[count]) <= sizeof(LargeTables::name)); \
  static Item (&name)[count] = *(Item (*)[count])(LARGE_TABLES + offsetof(LargeTables, name))

// Tells an image from one for a build with other functions or fields.
constexpr u32 INTERFACE = [] {
  u32 hash = offsetof(State, pages) + STATE;
#define X(name, ...) #name
  for (char c : PROGRAM_FIELDS(X) RUNTIME_FUNCTIONS(X)) hash = hash * 31 + c;
#undef X
  return hash;
}();
