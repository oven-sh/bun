// clang-format off
// Tail calls of code in parts, once the stack is deep. See src/parts/tails.ts.

// Whether the call that returns there is all that its function has left to do.
static B is_tail_call(u64 pc) {
  if (!is_in_part(pc)) return false;
  static struct { u32 pc; B is_tail; } recent[64];
  auto& known = recent[key_hash(pc) % std::size(recent)];
  if (known.pc == pc) return known.is_tail;
  u32 actions = 0;
  each_frame(pc, [&](const Frame& f) { actions |= 1 << f.action; });
  return (known = { pc, actions == 1 << DOES_TAIL_CALL }).is_tail;
}
// An argument of a sealed program may point into a record, as only a word of the stack may. So those of a plain call get no list.
static struct TailCall { V f, self, list; u64 count; V *many, few[8]; B keeps_frames; } waiting_call;
// The frame of that call of loop_tail_call.
static u64 innermost_loop;
// "fp" is the frame of the runtime that a call has led to.
static B may_loop(u64* fp, V f, V self, u32 count, const V* args) {
  // An object may be in a frame that would be left. A call that may find one inside of another is no tail call.
  // The address of a record without a header has one more bit.
  u64 nearest = innermost_loop;
  auto note = [&](V v) { if ((v &= ~(1ul << ADDRESS_BITS)) >= STACK_BOTTOM && v < nearest) nearest = v; };
  for (u32 n = 0; n < count; n++) note(UNTYPED(V, args + n));
  note(f), note(self);
  // One that has been passed on for long gets a loop below its frame.
  if ((waiting_call.keeps_frames = nearest < innermost_loop) && nearest < (u64)fp + (64 << 10)) return false;
  return *fp == innermost_loop || is_tail_call(return_address(fp));
}
// Without a list, the arguments are those of "waiting_call".
OUTLINE V loop_tail_call(u64* fp, V f, V self, V list) {
  waiting_call.f = f, waiting_call.self = self, waiting_call.list = list;
  // The owners of the arguments may be about to return.
  release_region();
  while ((u64)fp < innermost_loop && is_tail_call(return_address(fp))) fp = (u64*)*fp;
  // The frames in between only return, so nothing but a detour collects until the loop has these. See "collect_in_detour".
  if (*fp == innermost_loop && !waiting_call.keeps_frames) return 0;
  u64 outer = std::exchange(innermost_loop, (u64)OWN_FRAME);
  for (;;) {
    u64 count = (list = waiting_call.list) ? 0 : waiting_call.count;
    V args[count + 1];
    std::copy_n(waiting_call.many ?: waiting_call.few, count, args);
    if (waiting_call.many) free(std::exchange(waiting_call.many, nullptr));
    f = std::exchange(waiting_call.f, 0), self = waiting_call.self;
    // The frame of "call_on_many" would be in the way back.
    V result = !list ? call_on(f, self, count, args, 0) : LEN(list) < 1024 ? call_on_list(f, self, list, 0) : call_with_many(f, self, list, 0);
    keep(list), keep((V)args);
    if (!waiting_call.f) return innermost_loop = outer, waiting_call = {}, result;
  }
}
COUNTED(tail_call, SIX) {
  u32 count = waiting_call.count = state.call;
  if (count > std::size(waiting_call.few) && !(waiting_call.many = (V*)malloc(8 * count))) die("out of memory");
  V first[] = { a, b, c, d };
  memcpy(waiting_call.many ?: waiting_call.few, count > 4 ? state.arguments : first, 8 * count);
  return loop_tail_call(OWN_FRAME, f, self, 0);
}
OUTLINE V call_or_loop(SIX) {
  if (V few[] = { a, b, c, d }; may_loop(OWN_FRAME, f, self, state.call, state.call > 4 ? state.arguments : few)) TAIL counted<tail_call_counted>(f, self, a, b, c, d);
  TAIL DIRECT(f)(f, self, a, b, c, d);
}
OUTLINE V call_deeply(SIX) {
  if (is_own_stack_low() && (is_stack_low() || is_call_refused(return_address(OWN_FRAME)))) TAIL counted<overflow_in_call>(f, self, a, b, c, d);
  // Going back to the loop takes longer than several calls. That can wait, since this leaves no frame in the way.
  if (innermost_loop - (u64)OWN_FRAME < 8 << 10 && state.stack_top > DEEP) TAIL DIRECT(f)(f, self, a, b, c, d);
  TAIL call_or_loop(f, self, a, b, c, d);
}
// "a" is the list of "apply", or null or undefined.
COUNTED(tail_apply, SIX) {
  u32 count = V_is_ref(a) ? LEN(a) : 0;
  V list = new_list(count);
  for (u32 n = 0; n < count; n++) part_push(list, element_or_undefined(a, n));
  return loop_tail_call(OWN_FRAME, f, self, list);
}
