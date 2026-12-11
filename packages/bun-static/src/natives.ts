// Functions of static_tier/layout.h or primitives.ts that the prelude calls as `$c_name(...)`.

import * as T from "./types";

const DOUBLE = T.make(T.DOUBLE);
const STRING = T.make(T.STR);
const VOID = T.make(T.UNDEF);
const POSITION = T.int(-1, T.MAX_LENGTH);

/** One letter per parameter: integer, double or (borrowed) pointer. A string result is owned. */
const native = (params: string, result: T.Type) => ({ params, result });
const LIBM = "sqrt cbrt sin cos tan asin acos atan sinh cosh tanh exp expm1 log log2 log10 log1p".split(" ");

export const NATIVES: Record<string, { params: string; result: T.Type }> = {
  ...Object.fromEntries(LIBM.map(name => [name, native("d", DOUBLE)])),
  atan2: native("dd", DOUBLE),
  hypot: native("dd", DOUBLE),
  num_fround: native("d", DOUBLE),
  num_imul: native("ii", T.INT32),
  num_clz: native("i", T.int(0, 32)),
  num_clamp: native("d", T.int(-T.MAX_LENGTH, T.MAX_LENGTH)),
  num_fixed: native("di", STRING),
  num_exponential: native("di", STRING),
  bytes_adopt: native("ppi", VOID),
  bytes_view: native("ppiii", T.make(T.BOOL)),
  bytes_offset: native("pp", T.LENGTH),
  bytes_copy: native("pipi", VOID),
  bytes_get: native("piii", T.int(0, 2 ** 32 - 1)),
  bytes_set: native("piiii", VOID),
  bytes_get_float: native("piii", DOUBLE),
  bytes_set_float: native("piiid", VOID),
  sys_environment: native("i", T.make(T.STR | T.UNDEF)),
  has_one_owner: native("p", T.make(T.BOOL)),
  str_code: native("pi", T.int(0, 65535)),
  str_unit: native("i", STRING),
  str_slice: native("pii", STRING),
  key_slice: native("pii", STRING),
  str_plain_end: native("pi", T.LENGTH),
  str_find: native("ppi", POSITION),
  str_matches: native("ppi", T.make(T.BOOL)),
  str_case: native("pi", T.make(T.STR | T.UNDEF)),
  str_float: native("p", DOUBLE),
  text_quote: native("ip", T.LENGTH),
  text_begin: native("", T.LENGTH),
  text_reset: native("i", VOID),
  text_add: native("ip", T.LENGTH),
  text_end: native("ii", STRING),
  re_search: native("ppii", POSITION),
  re_capture: native("i", POSITION),
  re_set: native("ii", VOID),
  host_number: native("d", VOID),
  host_text: native("p", VOID),
  host_bytes: native("p", VOID),
  host_switch: native("", VOID),
  host_take_number: native("", DOUBLE),
  host_take_text: native("", STRING),
  // Or a symbol.
  symbol_new: native("p", T.NEVER),
  symbol_at: native("pi", T.make(T.NULLISH)),
  str_join: native("pp", STRING),
  array_find: native("pp", T.int(-1, T.MAX_LENGTH)),
  bytes_text: native("piii", STRING),
  bytes_move: native("pipii", T.LENGTH),
  bytes_write: native("pip", T.LENGTH),
  str_utf8: native("p", STRING),
  sys_is_terminal: native("i", T.make(T.BOOL)),
  sys_directory: native("", T.make(T.STR | T.UNDEF)),
  sys_zone_offset: native("d", DOUBLE),
  bytes_hash: native("piip", VOID),
  bytes_fill: native("piii", VOID),
  bytes_compare: native("pp", T.int(-1, 1)),
  sys_argc: native("", T.LENGTH),
  sys_arg: native("i", STRING),
  sys_write: native("ip", VOID),
  sys_read: native("p", T.make(T.STR | T.UNDEF)),
  sys_read_error: native("", STRING),
  sys_clock: native("i", DOUBLE),
  sys_random: native("", DOUBLE),
  sys_exit: native("i", T.NEVER),
  sys_broken: native("p", T.NEVER),
  sys_trap: native("p", T.NEVER),
};
