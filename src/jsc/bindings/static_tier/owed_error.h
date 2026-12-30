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

static u64 bytes_of_blocks(void) { return BRIDGE.held.heap->objectSpace().blocks().set().size() * JSC::MarkedBlock::blockSize; }
// 0 unless the error is due.
NO_ROOT u64 bytes_when_due;
// Up to the last request that found the error owed.
NO_ROOT u64 allocated_while_owed;
RARE void watch_last_reserve(void) {
  JSC::MarkedBlockCage::setLastReserveHandler([](JSC::VM& vm) {
    // As in ZigGlobalObject.cpp.
    if (&vm.heap != BRIDGE.held.heap) return WebWorker__endForExhaustedHeap(Bun__getVM());
    // It is also called if many collections in a row have freed next to nothing. The program may well get past that.
    if (has_reserve(vm.heap.cage())) return;
    bytes_when_due = bytes_of_blocks();
  });
}

RARE void throw_unless_garbage(JSC::VM& vm) {
  auto scope = DECLARE_THROW_SCOPE(vm);
  vm.heap.collectForExhaustedCage();
  JSC::DeferGCForAWhile defers(vm);
  // The reserve is also taken where the engine may not collect.
  if (bytes_of_blocks() + (2 << 20) > std::exchange(bytes_when_due, 0)) JSC::throwOutOfMemoryError(BRIDGE.realm, scope, vm.heap.cage().describeExhaustedLimit().impl());
  JSC::didThrowOwedOutOfMemoryError(vm);
}
// Those are the program's own, and may throw anyway. The library counts on the others not to, for instance while it moves an object to the engine.
static B is_interpreted(JSObject* f) { return f->type() == JSC::JSFunctionType && !uncheckedDowncast<JSC::JSFunction>(f)->isHostOrBuiltinFunction(); }
static B calls_interpreted(Word word, JSC::MarkedArgumentBuffer& values) {
  JSObject* o = values.at(1).getObject();
  if (word == Word::Call) return o && is_interpreted(o);
  auto* name = (word == Word::Get || word == Word::Set) && values.at(2).isString() ? JSC::asString(values.at(2))->tryGetValueImpl() : nullptr;
  if (!name || !name->isAtom()) return false;
  for (; o; o = o->getPrototypeDirect().getObject())
    if (JSValue x = o->getDirect(o->vm(), (UniquedStringImpl*)name)) {
      auto* accessors = dynamicDowncast<JSC::GetterSetter>(x);
      return accessors && is_interpreted(word == Word::Get ? accessors->getter() : accessors->setter());
    }
  return false;
}
INLINE B is_error_owed(void) {
  auto& vm = BRIDGE.realm->vm();
  if (UNLIKELY(vm.traps().needsOutOfMemoryError())) return true;
  return bytes_when_due = 0, false;
}
static B can_engine_collect(void);
// After a request.
RARE void settle_owed_error(Word word, JSC::MarkedArgumentBuffer& values, B may_throw) {
  auto& vm = BRIDGE.realm->vm();
  // Not for a mere read, which may be in the handler of another error.
  B has_allocated = std::exchange(allocated_while_owed, vm.heap.totalBytesAllocated()) != vm.heap.totalBytesAllocated();
  if (!may_throw || !has_allocated || !lacks_only_cells(vm.heap.cage()) || BRIDGE.gift || !can_engine_collect() || !calls_interpreted(word, values)) return;
  if (bytes_when_due) throw_unless_garbage(vm);
}
