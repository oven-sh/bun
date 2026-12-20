// clang-format off
// Tail calls of code in parts, once the stack is deep. See src/parts/tails.ts.

// Whether the call that returns there is all that its function has left to do.
static B is_tail_call(u64 pc) {
  // The objects of a sealed program may be in the frames of their owners.
  if (is_sealed || !is_in_part(pc)) return false;
  static struct { u32 pc; B is_tail; } recent[64];
  auto& known = recent[key_hash(pc) % std::size(recent)];
  if (known.pc == pc) return known.is_tail;
  u32 actions = 0;
  each_frame(pc, [&](const Frame& f) { actions |= 1 << f.action; });
  return (known = { pc, actions == 1 << DOES_TAIL_CALL }).is_tail;
}
// The frame of that call of loop_tail_call.
static u64 innermost_loop;
// "fp" is the frame of the runtime that a call has led to.
static B may_loop(u64* fp, V f, V self, u32 count, const V* args) {
  // A closure may be in a frame that would be left. Nothing in the heap refers to one.
  auto is_lent = [](V v) { return v >= STACK_BOTTOM && v < innermost_loop; };
  for (u32 n = 0; n < count; n++) if (is_lent(UNTYPED(V, args + n))) return false;
  return !is_lent(f) && !is_lent(self) && (*fp == innermost_loop || is_tail_call(return_address(fp)));
}
OUTLINE V loop_tail_call(u64* fp, V f, V self, V list) {
  static struct { V f, self, list; } waiting;
  while ((u64)fp < innermost_loop && is_tail_call(return_address(fp))) fp = (u64*)*fp;
  // The frames in between only return, so nothing collects until the loop has these.
  if (*fp == innermost_loop) return waiting = { f, self, list }, 0;
  u64 outer = std::exchange(innermost_loop, (u64)OWN_FRAME);
  for (;; self = waiting.self, list = waiting.list) {
    V result = call_on_list(f, self, list, 0);
    keep(list);
    if (!(f = std::exchange(waiting.f, 0))) return innermost_loop = outer, result;
  }
}
COUNTED(tail_call, SIX) { return loop_tail_call(OWN_FRAME, f, self, part_rest0(0, 0, a, b, c, d)); }
OUTLINE V call_deeply(SIX) {
  if (is_stack_low()) TAIL counted<overflow_in_call>(f, self, a, b, c, d);
  // Going back to the loop takes longer than several calls. That can wait, since this leaves no frame in the way.
  if (innermost_loop - (u64)OWN_FRAME < 8 << 10) TAIL DIRECT(f)(f, self, a, b, c, d);
  if (V few[] = { a, b, c, d }; may_loop(OWN_FRAME, f, self, state.call, state.call > 4 ? state.arguments : few)) TAIL counted<tail_call_counted>(f, self, a, b, c, d);
  TAIL DIRECT(f)(f, self, a, b, c, d);
}
// "a" is the list of "apply", or null or undefined.
COUNTED(tail_apply, SIX) {
  u32 count = V_is_ref(a) ? LEN(a) : 0;
  V list = new_list(count);
  for (u32 n = 0; n < count; n++) part_push(list, element_or_undefined(a, n));
  return loop_tail_call(OWN_FRAME, f, self, list);
}
