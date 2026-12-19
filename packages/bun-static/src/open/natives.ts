// Functions of static_tier/dynamic.h that the prelude and open/lower.ts call. Their operands escape.

import type { Instr } from "../ssa";
import * as T from "../types";
import type { OpenInference } from "./infer";

type Result = (inference: OpenInference, i: Instr) => T.Type;
const ANY: Result = ({ any }) => any;
const VOID = () => T.make(T.UNDEF);
const BOOLEAN = () => T.make(T.BOOL);
const OBJECT: Result = ({ dynamic }) => T.instanceOf(dynamic.object);

/** One letter per parameter: any value, a key, an integer, or an object, a function or an array, which generated code checks. */
const pure = (params: string, result: Result) => ({ params, result, runs: false });
/** It may run a function. */
const runs = (params: string, result: Result) => ({ params, result, runs: true });

export const DYNAMIC_NATIVES: Record<string, ReturnType<typeof pure>> = {
  dyn_create: pure("v", OBJECT),
  dyn_like: pure("oo", OBJECT),
  dyn_is_like: pure("vo", BOOLEAN),
  dyn_first_key: pure("o", () => T.make(T.STR | T.UNDEF)),
  dyn_append_view: pure("ao", BOOLEAN),
  dyn_is_record: pure("v", BOOLEAN),
  dyn_stamp: pure("oo", VOID),
  dyn_count_keys: pure("o", () => T.int(-1, T.MAX_LENGTH)),
  dyn_instance: runs("o", OBJECT),
  dyn_exotic: pure("oi", ({ dynamic }, { args: [o, isHost] }) => {
    const [proxy, handle] =
      o.type.cls[0].kind === "function" ? [dynamic.function, dynamic.hostFunction] : [dynamic.object, dynamic.host];
    return T.instanceOf(isHost.x ? handle : proxy);
  }),
  dyn_prototype: pure("v", ({ any }) => T.join(T.kindPart(any, "%object", true), T.make(T.NULL))),
  dyn_set_prototype: runs("ov", VOID),
  dyn_flags: pure("ok", () => T.int(-1, 15)),
  dyn_own: pure("ok", ANY),
  re_recorded: pure("vv", ANY),
  re_note_new: pure("vv", VOID),
  dyn_put: runs("okvi", VOID),
  dyn_put_accessor: runs("okvvi", VOID),
  dyn_member: runs("okfii", VOID),
  dyn_remove: runs("ok", BOOLEAN),
  dyn_view_like: pure("oi", (_, { args: [model] }) => model.type.cls.map(c => T.instanceOf(c)).reduce(T.join, T.NEVER)),
  dyn_copy_numbers: pure("oia", () => T.LENGTH),
  dyn_append: pure("ooiii", VOID),
  dyn_reverse: pure("a", VOID),
  dyn_fill: runs("avii", VOID),
  dyn_move: runs("aiii", VOID),
  dyn_find: pure("avii", () => T.int(-1, T.MAX_LENGTH)),
  dyn_detach: pure("o", VOID),
  dyn_length: pure("o", () => T.ARRAY_LENGTH),
  dyn_skip_holes: pure("oii", () => T.int(-1, 2 ** 32)),
  dyn_watch: pure("o", VOID),
  dyn_sealed: pure("", VOID),
  dyn_drop_unheld: runs("a", VOID),
  dyn_used_pages: pure("", () => T.LENGTH),
  dyn_private_fields: pure("o", ({ dynamic }) => T.instanceOf(dynamic.array)),
  dyn_close: runs("oi", VOID),
  dyn_has_slots: pure("o", () => T.make(T.BOOL)),
  dyn_added_keys: pure("o", ({ dynamic }) => T.instanceOf(dynamic.array)),
  dyn_keys: pure("oi", ({ dynamic }) => T.instanceOf(dynamic.array)),
  dyn_inherits_keys: pure("o", BOOLEAN),
  dyn_is_bare: pure("o", BOOLEAN),
  dyn_distrust_patterns: pure("", VOID),
  dyn_changes_builtin: pure("", VOID),
  dyn_note_module: pure("o", VOID),
  dyn_get_for: runs("vvv", ANY),
  dyn_get_above: runs("vvv", ANY),
  dyn_spread: runs("ov", BOOLEAN),
  dyn_assign: runs("ov", BOOLEAN),
  dyn_entries: pure("vi", ({ dynamic }) => T.join(T.instanceOf(dynamic.array), VOID())),
  dyn_define_all: runs("ova", BOOLEAN),
  dyn_define_plainly: runs("okva", BOOLEAN),
  dyn_is_constructor: pure("v", BOOLEAN),
  dyn_apply: runs("fvav", ANY),
  dyn_evaluate: runs("aavva", ANY),
  dyn_hold_owned: runs("a", VOID),
  dyn_may_evaluate: pure("", BOOLEAN),
  dyn_trace: pure("a", ({ dynamic }) => T.instanceOf(dynamic.array)),
  dyn_frames: pure("iviv", ({ dynamic }) => T.instanceOf(dynamic.array)),
  dyn_awaits: pure("vi", ({ any }) => any),
  dyn_frames_text: pure("ai", () => T.make(T.STR)),
  dyn_sites: pure("a", ({ dynamic }) => T.instanceOf(dynamic.array)),
  dyn_table: runs("iivvv", ANY),
  dyn_matched: pure("vi", VOID),
  dyn_latest_match: pure("", ({ dynamic }) => T.instanceOf(dynamic.array)),
  dyn_disabled_storage: pure("", VOID),
  dyn_context: pure("", ANY),
  dyn_enter: runs("v", VOID),
  dyn_pass_context: runs("v", VOID),
  dyn_run_jobs: runs("i", VOID),
  dyn_stop_jobs: runs("", VOID),
  dyn_distrust_species: runs("", VOID),
  dyn_gather: runs("vi", ANY),
  dyn_promise_for: runs("v", ANY),
  dyn_trust_promises: runs("", VOID),
  forget_everything: runs("", VOID),
  dyn_start: pure("i", ANY),
  dyn_source: pure("f", () => T.make(T.STR)),
};
