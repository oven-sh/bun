// clang-format off
// What has to be over when a collection or a slice begins. This is checked with --check, under stress and under inspection.
//
// A single call of "collect" may collect several times. These follow the one that was asked for, mostly because memory is short:
// 1. A full one, for what dead pieces have kept, or to sift after one that has suspected the build. See mortal.h and suspicion.h.
// 2. A joint one. See "collect_engine_too".
// 3. A full one with ON_SUSPICION, which may be followed by the first two. See "suspects_build".
// Anything that allocates or calls malloc can make memory short, and that includes the end of a collection.
// So whatever a collection leaves for later has to be done before those, or else keep them from starting. Add such state here.

RARE void check_nothing_pending(u32 reason) {
  auto need = [](B holds, const char* what) { if (!holds) die(what); };
  B is_joint_asked_for = the_bridge && BRIDGE.joint;
  need(!remains.length, "a collection begins before the remains of another are left");
  need(collection_stage != AMID_COLLECTION && !is_collecting && !is_joint && hidden_lists.empty() && !scratch_used && !scratch_overflow, "a collection begins before another has ended");
  need(!is_touring || live_bits != tour.tables->marks, "a collection begins within a slice");
  need(!is_flattening, "a collection begins while a rope is flattened");
  // Their callers go by the marks of a single collection, and they mark some cells after the engine would have had its turn.
  if (question || symbol_search) need(collection_stage == NO_COLLECTION && !is_joint_asked_for && !is_in_malloc, "a collection begins while the marks of another are awaited");
  if (symbol_search) need(symbol_search->entries.isEmpty(), "a collection begins while the entries of symbols are searched");
  if (is_in_malloc) need(!is_joint_asked_for, "a joint collection begins in malloc");
  // Whether cells can move is decided once for all collections of a pause.
  if (reason & (MOVING | TOURED | IN_SLICE)) need(!is_joint_asked_for && !is_in_malloc && collection_stage == NO_COLLECTION, "a collection for a pause begins elsewhere");
  if (reason & (TOURED | IN_SLICE)) need(is_touring, "a collection counts on a tour that has ended");
  if (reason & SHELVING) need(!upper_size, "strings are shelved in the upper heap");
  if (reason & MOVING && !upper_size) for (Shelved item : shelf.all()) need(!shelved_cell(item.rope), "cells move while some are shelved");
}
