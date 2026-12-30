// clang-format off
// A small cell of the engine cannot be refused. If none fits, the engine takes a reserve and owes an error. Only code that was compiled ahead of time throws that.
// Many requests run none. So if the error is still owed at the last reserve, an interpreted function throws it as it returns to the program.

extern "C" void* Bun__getVM(void);
extern "C" void WebWorker__endForExhaustedHeap(void*);

// Its other heaps and tables have no last reserve.
B lacks_only_cells(JSC::MarkedBlockCage&);
B has_reserve(JSC::MarkedBlockCage&);
template<auto exhausted, auto reserve> struct Exhaustion {
  friend B has_reserve(JSC::MarkedBlockCage& cage) { return !(cage.*reserve).isEmpty(); }
  friend B lacks_only_cells(JSC::MarkedBlockCage& cage) { return !(cage.*exhausted - JSC::MarkedBlockCage::ExhaustedHeap::Cells); }
};
template struct Exhaustion<&JSC::MarkedBlockCage::m_exhaustedHeaps, &JSC::MarkedBlockCage::m_reserve>;
// The engine resets both as it throws the error.
B has_yet_to_throw(JSC::MarkedBlockCage&);
template<auto exhausted, auto has_released> struct Debt {
  friend B has_yet_to_throw(JSC::MarkedBlockCage& cage) { return cage.*has_released || cage.*exhausted; }
};
template struct Debt<&JSC::MarkedBlockCage::m_exhaustedHeaps, &JSC::MarkedBlockCage::m_hasReleasedReserve>;

static u64 bytes_of_blocks(void) { return BRIDGE.held.heap->objectSpace().blocks().set().size() * JSC::MarkedBlock::blockSize; }
// 0 unless the error is due.
NO_ROOT u64 bytes_when_due;
// Up to the last request that found the error owed.
NO_ROOT u64 allocated_while_owed;
// Since the last task, such a function has allocated while the error was owed.
NO_ROOT B may_hold_error;
// The executable of that function. It may be dead, and is only compared.
NO_ROOT void* code_that_allocated;
// The engine's own code does not see it meanwhile.
NO_ROOT B is_error_held;
RARE void watch_last_reserve(void) {
  JSC::MarkedBlockCage::setLastReserveHandler([](JSC::VM& vm) {
    // As in ZigGlobalObject.cpp.
    if (&vm.heap != BRIDGE.held.heap) return WebWorker__endForExhaustedHeap(Bun__getVM());
    // It is also called if many collections in a row have freed next to nothing. The program may well get past that.
    if (has_reserve(vm.heap.cage())) return;
    bytes_when_due = bytes_of_blocks();
    if (std::exchange(is_error_held, false) && has_yet_to_throw(vm.heap.cage())) vm.traps().setNeedsOutOfMemoryError(true);
  });
}

RARE void throw_unless_garbage(JSC::VM& vm) {
  auto scope = DECLARE_THROW_SCOPE(vm);
  vm.heap.collectForExhaustedCage();
  JSC::DeferGCForAWhile defers(vm);
  // The reserve is also taken where the engine may not collect.
  if (bytes_of_blocks() + (2 << 20) > std::exchange(bytes_when_due, 0)) JSC::throwOutOfMemoryError(BRIDGE.realm, scope, vm.heap.cage().describeExhaustedLimit().impl());
  may_hold_error = is_error_held = false, JSC::didThrowOwedOutOfMemoryError(vm);
}
// Those are the program's own, and may throw anyway. The library counts on the others not to, for instance while it moves an object to the engine.
static void* interpreted_code(JSObject* o) {
  auto* f = o->type() == JSC::JSFunctionType ? uncheckedDowncast<JSC::JSFunction>(o) : nullptr;
  return f && !f->isHostOrBuiltinFunction() ? f->executable() : nullptr;
}
static void* interpreted_callee(Word word, JSC::MarkedArgumentBuffer& values) {
  JSObject* o = values.at(1).getObject();
  if (word == Word::Call) return o ? interpreted_code(o) : nullptr;
  auto* name = (word == Word::Get || word == Word::Set) && values.at(2).isString() ? JSC::asString(values.at(2))->tryGetValueImpl() : nullptr;
  if (!name || !name->isAtom()) return nullptr;
  for (; o; o = o->getPrototypeDirect().getObject())
    if (JSValue x = o->getDirect(o->vm(), (UniquedStringImpl*)name)) {
      auto* accessors = dynamicDowncast<JSC::GetterSetter>(x);
      return accessors ? interpreted_code(word == Word::Get ? accessors->getter() : accessors->setter()) : nullptr;
    }
  return nullptr;
}
INLINE B is_error_owed(void) {
  auto& vm = BRIDGE.realm->vm();
  if (UNLIKELY(vm.traps().needsOutOfMemoryError() || (is_error_held && has_yet_to_throw(vm.heap.cage())))) return true;
  return bytes_when_due = 0, may_hold_error = is_error_held = false;
}
static B can_engine_collect(void);
// After a request.
RARE void settle_owed_error(Word word, JSC::MarkedArgumentBuffer& values, B may_throw) {
  auto& vm = BRIDGE.realm->vm();
  // Not for a mere read, which may be in the handler of another error.
  B has_allocated = std::exchange(allocated_while_owed, vm.heap.totalBytesAllocated()) != vm.heap.totalBytesAllocated();
  if (!may_throw || !has_allocated || !lacks_only_cells(vm.heap.cage()) || BRIDGE.gift || !can_engine_collect()) return;
  void* code = interpreted_callee(word, values);
  if (!code) return;
  if (bytes_when_due) throw_unless_garbage(vm);
  else may_hold_error = true, code_that_allocated = code;
}

// engine.js would throw it as it starts the next task, where the program cannot catch it. The next such function throws it instead.
RARE void hold_owed_error(JSC::VM& vm) {
  auto& cage = vm.heap.cage();
  may_hold_error = false;
  if (!vm.traps().needsOutOfMemoryError() || bytes_when_due || !lacks_only_cells(cage) || !has_yet_to_throw(cage) || !can_engine_collect()) return;
  if (cage.tryTakeBackOutOfMemoryErrorAtPoll(vm) || !vm.traps().needsOutOfMemoryError()) return;
  bytes_when_due = bytes_of_blocks(), is_error_held = true, vm.traps().setNeedsOutOfMemoryError(false);
}
// Before a request. The same function would only use more of the reserve. Any other may free something, so it runs first.
RARE void throw_held_error(Word word, JSC::MarkedArgumentBuffer& values) {
  auto& vm = BRIDGE.realm->vm();
  if (is_error_owed() && lacks_only_cells(vm.heap.cage()) && !BRIDGE.gift && can_engine_collect() && interpreted_callee(word, values) == code_that_allocated) throw_unless_garbage(vm);
}
INLINE JSValue end_of_task(JSValue reply) {
  if (UNLIKELY(lean.is_on) && may_hold_error && reply && !BRIDGE.depth) hold_owed_error(BRIDGE.realm->vm());
  return reply;
}
