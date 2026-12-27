// clang-format off
// The iterator helpers of a program in parts. A stage is a HelperSteps of the prelude with a rule in place of its closures.

enum { STAGE_UPSTREAM, STAGE_ADVANCE, STAGE_READER, STAGE_HAS_BEGUN, STAGE_IS_RUNNING, STAGE_IS_DONE, STAGE_RULE, STAGE_CALLBACK, STAGE_COUNT, STAGE_INNER, STAGE_LAST };
// As in runtime/open/parts.js.
enum StageRule { STAGE_MAPS, STAGE_FILTERS, STAGE_FLATTENS, STAGE_TAKES, STAGE_DROPS };
static V dyn_stage(V upstream, u64 rule, V callback, V count) {
  return new_object(shapes.stage, STAGE_LAST + 1, with(upstream, (V)parts.advance_stage, (V)parts.read_stage, 2ul, 2ul, 2ul, f64_V(rule), callback, count, 0ul, 0ul), parts.stage_prototype);
}
// These give a hole at the end, or if they throw.
INLINE V pull(V steps) {
  if (V value = next_element(steps); value != HOLE) return value;
  V value = has_shape(steps, shapes.stage) ? step_stage(steps) : next_item(steps);
  return UNLIKELY(*throwing) ? HOLE : value;
}
OUTLINE V abandon_upstream(V stage) { return abandon_counted(FIELD(stage, STAGE_UPSTREAM), part_catch(), 0), HOLE; }
INLINE V count_on(V stage, f64 step) { return std::exchange(UNTYPED(V, &FIELD(stage, STAGE_COUNT)), f64_V(V_f64(FIELD(stage, STAGE_COUNT)) + step)); }
INLINE V call_back(V stage, V item) {
  V result = (release_region(), call<2>(FIELD(stage, STAGE_CALLBACK), 0, item, count_on(stage, 1)));
  return UNLIKELY(*throwing) ? abandon_upstream(stage) : result;
}
OUTLINE V flatten_further(V stage) {
  for (;;) {
    if (V inner = FIELD(stage, STAGE_INNER)) {
      if (V value = pull(inner); value != HOLE) return value;
      if (*throwing) return abandon_upstream(stage);
    }
    V item = pull(FIELD(stage, STAGE_UPSTREAM));
    if (item == HOLE || (item = call_back(stage, item)) == HOLE) return HOLE;
    V inner = is_plain_list(item) ? new_index_steps(item, parts.values_text) : helper(FLATTEN, item);
    if (*throwing) return abandon_upstream(stage);
    FIELD(stage, STAGE_INNER) = inner;
  }
}
INLINE V advance_stage(V stage) {
  V rule = FIELD(stage, STAGE_RULE), upstream = FIELD(stage, STAGE_UPSTREAM);
  if (rule == f64_V(STAGE_FLATTENS)) return flatten_further(stage);
  if (rule == f64_V(STAGE_TAKES) && V_f64(count_on(stage, -1)) <= 0) return close_counted(upstream, 0), HOLE;
  for (;;) {
    // Otherwise the difference that tests its kind would stay in the frame, and keep the cell before it.
    asm volatile("" : "+r"(upstream));
    // What is dropped is not read.
    if (rule == f64_V(STAGE_DROPS) && V_f64(count_on(stage, -1)) > 0) {
      if (next_element(upstream) == HOLE && (helper(SKIP, upstream) != boolean(true) || *throwing)) return HOLE;
      if (is_protocol_steps(upstream)) FIELD(upstream, STEPS_LAST) = 0;
      continue;
    }
    V item = pull(upstream);
    if (item == HOLE || !FIELD(stage, STAGE_CALLBACK)) return item;
    V result = call_back(stage, item);
    if (result == HOLE || rule == f64_V(STAGE_MAPS)) return result;
    if (is_true(result)) return item;
  }
}
OUTLINE V step_stage(V stage) {
  if (UNLIKELY(FIELD(stage, STAGE_IS_DONE) != boolean(false) || is_stack_low())) {
    V value = helper(NEXT, stage, parts.helpers[NEXT]);
    return value == parts.helpers[NEXT] ? HOLE : value;
  }
  for (u32 n : { STAGE_HAS_BEGUN, STAGE_IS_RUNNING, STAGE_IS_DONE }) FIELD(stage, n) = boolean(true);
  // A step of the prelude leaves its value there, which may lead to all later ones.
  UNTYPED(V, &FIELD(stage, STAGE_LAST)) = 0;
  V value = advance_stage(stage);
  FIELD(stage, STAGE_IS_RUNNING) = boolean(false);
  if (value != HOLE) FIELD(stage, STAGE_IS_DONE) = boolean(false);
  return value;
}
// For the prelude, which has no holes.
static V dyn_advance_stage(V stage, V end) {
  V value = advance_stage(stage);
  return value == HOLE ? end : value;
}
static V dyn_pull(V steps, V end) {
  V value = pull(steps);
  return value == HOLE ? end : value;
}
