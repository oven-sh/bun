// clang-format off
// WebAssembly without the engine. The code is what the engine's compiler has put into the executable. It gets blocks of memory that are laid out
// as JSC's instances and tables, and other operations. runtime/open/webassembly.js has the API, and src/webassembly chooses the modules.

namespace WebAssembly {
using JSInstance = JSC::JSWebAssemblyInstance;
using Pointers = JSC::Wasm::ImagePointerTable;
using Trap = JSC::Wasm::ExceptionType;
using Import = JSC::Wasm::WasmOrJSImportableFunctionCallLinkInfo;
using JSC::Wasm::FuncRefTable, JSC::Wasm::ModuleInImage;

// The code does not check addresses. Each is the sum of two numbers of 32 bits, so it is within what a memory has reserved.
constexpr u64 WASM_PAGE = JSC::PageCount::pageSize, RESERVATION = (2ul << 32) + WASM_PAGE, MAX_WASM_PAGES = 1 << 16;
// As in webassembly.js: what "serve" is asked for, and the first slots of each kind of record.
enum Request { TRAP, STOP, CONVERT, RESULTS, CATCH_UP, GROW_MEMORY, INIT_MEMORY, DROP_DATA, FUNCTION, GET, FILL, GROW_TABLE, COPY, INIT_TABLE, DROP_ELEMENTS };
enum { ADDRESS, BUFFER = 1, BYTES, VALUES = 1, IMPORTS = 1, TYPES };
#define OF_RECORD(record, n) SLOT(body_of(record), n)

// A call has a word for each register of either kind, and then those on the stack.
constexpr u32 REGISTERS = 8, INTEGER_REGISTERS = isX86_64() ? 6 : 8, FIRST_ON_STACK = 2 * REGISTERS;
static_assert(JSC::GPRInfo::numberOfArgumentRegisters == INTEGER_REGISTERS && JSC::FPRInfo::numberOfArgumentRegisters == REGISTERS);
// There is one for each signature, since the code compares their addresses. The kinds are letters, as in src/webassembly.
struct Type {
  struct Value { char kind; u16 word; };
  WTF::Vector<Value> parameters, results;
  u32 on_stack;
  B has_vectors;
};
struct Instance;
// Of a table, or an import. The code only hands the first member to the callee, so it can be the number of the function.
struct Row { u64 index; P block; const void* code; const Type* type; };
static_assert(sizeof(Row) == sizeof(FuncRefTable::Function) && offsetof(Row, index) == Import::offsetOfBoxedCallee() && offsetof(Row, type) == Import::offsetOfRTT()
  && offsetof(Row, block) == Import::offsetOfTargetInstance() && offsetof(Row, code) == Import::offsetOfEntrypoint());

static P zeroed(u64 size) { return (P)fastZeroedMalloc(size); }
// It lives as long as its record in webassembly.js, which does not move.
struct Thing {
  P record;
  // The most bytes that it can take, for the pace of collections.
  i64 weight { 0 };
  // The instances that have it, and its number there.
  WTF::Vector<std::pair<Instance*, u32>> users;
  virtual ~Thing() = default;
  virtual void show(Instance&, u32) {}
  void show_to_users(void) { for (auto [user, index] : users) show(*user, index); }
};
struct Instance final : Thing {
  static constexpr u64 GLOBALS = roundUpToMultipleOf<alignof(JSC::Wasm::Global::Value)>(JSInstance::offsetOfCachedMemoryBaseSizePair(1));
  const ModuleInImage* module;
  P block;
  Import* imports;
  P* tables;
  u32 import_count;
  // The code does not use this member.
  static Instance*& of(P block) { return *(Instance**)(block + JSInstance::offsetOfJSModule()); }
  u64& global(u32 n) { return *(u64*)(block + GLOBALS + n * sizeof(JSC::Wasm::Global::Value)); }
  Row& import(u32 n) { return *(Row*)(imports + n); }
  ~Instance();
};
struct Memory;
// The engine's version of a memory has the same addresses, and may live longer.
struct Reservation {
  P base;
  Memory* memory;
  ~Reservation() { munmap(base, RESERVATION); }
};
// This is what that version and its buffers hold.
struct Loan { Ref<JSC::BufferMemoryHandle> handle; Box<Reservation> reservation; };
struct Memory final : Thing {
  Box<Reservation> reservation;
  P base;
  u64 size { 0 };
  std::optional<u64> maximum;
  // The engine's version of the buffer, and one with the same bytes that is never detached.
  RefPtr<JSC::ArrayBuffer> shared, lasting;
  // See count_wasm_bytes.
  u64 counted { 0 };
  void show(Instance& user, u32) {
    UNTYPED(P, user.block + JSInstance::offsetOfCachedMemoryBaseSizePair(0)) = base;
    UNTYPED(u64, user.block + JSInstance::offsetOfCachedMemoryBaseSizePair(0) + 8) = UNTYPED(u64, user.block + JSInstance::offsetOfCachedMemory0Size()) = size;
  }
  ~Memory() { reservation->memory = nullptr; }
};
// The list in its record has each external reference, which the code reads there, or else the record of each function's instance.
struct Table final : Thing {
  P block;
  B has_functions, is_shared { false };
  u64 capacity { 0 };
  // The engine's version. The engine may be the first to find that both are garbage, and the id of the handle is then reused.
  JSC::Weak<JSObject> real;
  // Its elements, to find what has changed there. Once a cell has died, another can get its address.
  WTF::Vector<JSValue> seen;
  WTF::Vector<JSC::Weak<JSC::JSCell>> seen_cells;
  // It changes with each collection of the engine.
  JSC::HeapVersion seen_in {};
  // Of the members of JSC's base class, the code only reads the length.
  static constexpr u64 AFTER_LENGTH = roundUpToMultipleOf<8>(FuncRefTable::offsetOfLength() + sizeof(u32));
  static_assert(AFTER_LENGTH + 8 <= sizeof(JSC::Wasm::Table));
  static Table*& of(P block) { return *(Table**)(block + AFTER_LENGTH); }
  P values(void) { return V_P(OF_RECORD(record, VALUES)); }
  u32& length(void) { return *(u32*)(block + FuncRefTable::offsetOfLength()); }
  Row*& rows(void) { return *(Row**)(block + FuncRefTable::offsetOfFunctions()); }
  Row* first_rows(void) { return (Row*)(block + FuncRefTable::offsetOfFunctionsForFixedSizedTable()); }
  // These stay empty, so that the code asks for each function.
  P& wrappers(void) { return *(P*)(block + FuncRefTable::offsetOfWrappers()); }
  void follow_values(void) { UNTYPED(P, block + JSC::Wasm::ExternOrAnyRefTable::offsetOfJSValues()) = DATA(values()); }
  void free_rows(void) { if (fastFree(wrappers()); rows() != first_rows()) fastFree(rows()); }
  void show(Instance& user, u32 index) {
    if (user.tables[index] = block; index || !has_functions) return;
    UNTYPED(Row*, user.block + JSInstance::offsetOfCachedTable0Buffer()) = rows(), UNTYPED(u32, user.block + JSInstance::offsetOfCachedTable0Length()) = length();
  }
  ~Table() { has_functions ? free_rows() : (void)0, fastFree(block); }
};
struct Global final : Thing {
  u64 own { 0 }, *bits { &own };
  void show(Instance& user, u32 index) { user.global(index) = (u64)bits; }
};
struct Module { const ModuleInImage* in_image; std::span<const u8> source; };
// From JavaScript.
struct Call { void* frame; Call* outer; };

// No more than this has ever become resident, since a memory has no huge pages. It is 0 on a system that does not count.
static i64 faulted_bytes(void) {
  rusage usage {};
  return getrusage(RUSAGE_SELF, &usage), usage.ru_minflt * getpagesize();
}
// When the things that may have died are worth a collection. The collector does not count their bytes.
struct Pace {
  // The weight that has survived the last one, and the faulted bytes at that time.
  i64 lasting, faulted;
  B is_due(i64 weight, i64 least = 4 << 20) {
    i64 added = weight - lasting, most = least + lasting / 16 + marked_bytes / 2;
    if (added <= most) return false;
    // Most of a memory is never touched.
    i64 now = faulted_bytes();
    return (!now || now - faulted + added / 32 > most) && (faulted = now, true);
  }
};
// How much there may be of something scarce. The engine takes over beyond that.
struct Quota {
  u64 used;
  // Since the last collection for its sake.
  u64 wanted;
  B allows(u64 more, u64 most) {
    if ((wanted += more) > most / 8 && used + more > most)
      if (wanted = 0, collect(AMID_OBJECT); used + more > most / 2) collect(AMID_OBJECT | FULLY);
    return used + more <= most;
  }
};

struct World {
  V serve;
  // The executable's file, and the parts of it that are about WebAssembly.
  std::span<const u8> file, code;
  const u8* directory;
  // What the code stores there is not needed.
  P vm;
  Call* call;
  u64 turns;
  // Of all things, and of the memories that only the engine still has.
  i64 weight, left_weight;
  // Of any collections, of full ones, and of those together with the engine's.
  Pace pace, full_pace, joint_pace;
  Quota reservations, window_bytes;
  WTF::Vector<Module> modules;
  WTF::Vector<std::unique_ptr<Type>> types;
  // Of all instances.
  HashSet<void*> blocks;
  JSC::TinyBloomFilter<u64> block_bits;
  WTF::Vector<std::unique_ptr<Thing>> things;
  WTF::Vector<Memory*> memories;
  WTF::Vector<Table*> lists, shared_tables;
  // The cells that have the pages of a memory too.
  WTF::Vector<R> windows;
  WTF::Vector<Loan> loans;
  // An address that the engine knows as one of a memory.
  void* known_address;
  pthread_t thread;
};

inline Instance::~Instance() { world->blocks.remove(block), fastFree(block); }
template<typename T> INLINE T& thing_of(P record) { return *(T*)(Thing*)V_i64(OF_RECORD(record, ADDRESS)); }
template<typename T> static T& new_thing(P record) {
  T* thing = new T;
  world->things.append(std::unique_ptr<Thing>(thing));
  return thing->record = record, OF_RECORD(record, ADDRESS) = i64_V((i64)(Thing*)thing), *thing;
}
INLINE void weigh(Thing& thing, i64 bytes) { thing.weight += bytes, world->weight += bytes; }
// What the engine may be keeping alive.
INLINE i64 joint_weight(void) { return world->full_pace.lasting + world->left_weight; }
// Before something new is made.
static void collect_if_heavy(void) {
  if (world->pace.is_due(world->weight)) collect(AMID_OBJECT);
  if (world->full_pace.is_due(world->pace.lasting)) collect(AMID_OBJECT | FULLY);
}

// The ways into the code and out of it

#if CPU(X86_64)
static_assert(JSC::GPRInfo::wasmContextInstancePointer == JSC::X86Registers::ebx && JSC::GPRInfo::wasmBaseMemoryPointer == JSC::X86Registers::r14
  && JSC::GPRInfo::wasmBoundsCheckingSizeRegister == JSC::X86Registers::r15);
#define EACH_WORD(X) X(rdi, 0) X(rsi, 8) X(rdx, 16) X(rcx, 24) X(r8, 32) X(r9, 40) X(xmm0, 64) X(xmm1, 72) X(xmm2, 80) X(xmm3, 88) X(xmm4, 96) X(xmm5, 104) X(xmm6, 112) X(xmm7, 120)
#define LOAD_WORD(name, at) "movq " #at "(%%rax), %%" #name ";"
#define STORE_WORD(name, at) "movq %%" #name ", " #at "(%%rax);"
#define LOAD_MEMORY "mov %c0(%%rbx), %%r14; mov %c0+8(%%rbx), %%r15;"
#define LEAVE_FRAME "lea -40(%%rbp), %%rsp; pop %%r15; pop %%r14; pop %%r13; pop %%r12; pop %%rbx; pop %%rbp; ret"
#else
static_assert(JSC::GPRInfo::wasmContextInstancePointer == JSC::ARM64Registers::x19 && JSC::GPRInfo::wasmBaseMemoryPointer == JSC::ARM64Registers::x22
  && JSC::GPRInfo::wasmBoundsCheckingSizeRegister == JSC::ARM64Registers::x23);
#define EACH_WORD(op) op " x0, x1, [x9]\n" op " x2, x3, [x9, 16]\n" op " x4, x5, [x9, 32]\n" op " x6, x7, [x9, 48]\n" \
  op " d0, d1, [x9, 64]\n" op " d2, d3, [x9, 80]\n" op " d4, d5, [x9, 96]\n" op " d6, d7, [x9, 112]\n"
#define LOAD_WORD "ldp"
#define STORE_WORD "stp"
#define LOAD_MEMORY "ldr x22, [x19, %0]\n ldr x23, [x19, %0+8]\n"
#define LEAVE_FRAME "sub sp, x29, 80\n" SAVED_REGISTERS("ldp") "add sp, sp, 176\n ret"
#endif
#define ASSEMBLY(text) asm(text : : "i"(JSInstance::offsetOfCachedMemoryBaseSizePair(0)))
// A frame has these in front of the arguments, after the caller's frame and the return address: the instance, the callee, and two more words.
static_assert((int)JSC::CallFrameSlot::codeBlock == 2 && (int)JSC::CallFrameSlot::callee == 3 && (int)JSC::CallFrameSlot::firstArgument == 6);
// Or a Trap.
enum Outcome : i32 { HAS_RETURNED = -1, HAS_THROWN = -2 };

// The results replace the arguments. A tail call may have moved the stack pointer, and them with it.
NAKED Outcome run_code(u64* words, u64 on_stack, const Row* row, void** frame) {
#if CPU(X86_64)
  ASSEMBLY("push %%rbp; mov %%rsp, %%rbp; push %%rbx; push %%r12; push %%r13; push %%r14; push %%r15; push %%rdi; push %%rsi; push %%rsi; mov %%rbp, (%%rcx);"
    "test %%rsi, %%rsi; jz 2f; 1: push 120(%%rdi, %%rsi, 8); dec %%rsi; jnz 1b;"
    "2: push $0; push $0; push (%%rdx); push $0; mov 8(%%rdx), %%rbx; mov 16(%%rdx), %%r10; mov %%rdi, %%rax;" LOAD_MEMORY EACH_WORD(LOAD_WORD)
    "call *%%r10; mov -48(%%rbp), %%rax;" EACH_WORD(STORE_WORD)
    "mov -56(%%rbp), %%rsi; test %%rsi, %%rsi; jz 4f; 3: mov 24(%%rsp, %%rsi, 8), %%rdx; mov %%rdx, 120(%%rax, %%rsi, 8); dec %%rsi; jnz 3b;"
    "4: mov $-1, %%eax;" LEAVE_FRAME);
#else
  ASSEMBLY("sub sp, sp, 176\n" SAVED_REGISTERS("stp") "add x29, sp, 80\n stp x0, x1, [x29, 80]\n str x29, [x3]\n"
    "cbz x1, 2f\n 1: add x9, x0, x1, lsl 3\n ldp x10, x11, [x9, 112]\n stp x10, x11, [sp, -16]!\n subs x1, x1, 2\n b.ne 1b\n"
    "2: ldp x10, x19, [x2]\n stp xzr, x10, [sp, -32]!\n ldr x10, [x2, 16]\n mov x9, x0\n" LOAD_MEMORY EACH_WORD(LOAD_WORD)
    "blr x10\n ldp x9, x10, [x29, 80]\n" EACH_WORD(STORE_WORD)
    "cbz x10, 4f\n add x0, sp, 24\n add x9, x9, 120\n 3: ldr x1, [x0, x10, lsl 3]\n str x1, [x9, x10, lsl 3]\n subs x10, x10, 1\n b.ne 3b\n"
    "4: mov w0, -1\n" LEAVE_FRAME);
#endif
}
// Returns from the function above.
[[noreturn]] NAKED void leave_code(void* frame, i32 outcome) {
#if CPU(X86_64)
  ASSEMBLY("mov %%rdi, %%rbp; mov %%esi, %%eax;" LEAVE_FRAME);
#else
  ASSEMBLY("mov x29, x0\n mov w0, w1\n" LEAVE_FRAME);
#endif
}
// The code of each function of JavaScript. It finds "call_import" in a member of the instance that the code does not use.
NAKED void imported_code(void) {
#if CPU(X86_64)
  asm("push %%rbp; mov %%rsp, %%rbp; sub $128, %%rsp; mov %%rsp, %%rax;" EACH_WORD(STORE_WORD)
    "mov %%rbx, %%rdi; mov 24(%%rbp), %%rsi; mov %%rsp, %%rdx; lea 48(%%rbp), %%rcx; call *%c0(%%rbx); mov %%rsp, %%rax;" EACH_WORD(LOAD_WORD) "leave; ret"
#else
  asm("hint 38\n stp x29, x30, [sp, -16]!\n mov x29, sp\n sub sp, sp, 128\n mov x9, sp\n" EACH_WORD(STORE_WORD)
    "mov x0, x19\n ldr x1, [x29, 24]\n mov x2, sp\n add x3, x29, 48\n ldr x9, [x19, %0]\n blr x9\n mov x9, sp\n" EACH_WORD(LOAD_WORD) "mov sp, x29\n ldp x29, x30, [sp], 16\n ret"
#endif
    : : "i"(JSInstance::offsetOfModuleRecord()));
}
// As wasm_restore_frame_return. A tail call into another instance returns here.
NAKED void restore_frame(void) {
#if CPU(X86_64)
  ASSEMBLY("mov 16(%%rbp), %%rbx;" LOAD_MEMORY "mov 8(%%rbp), %%r10; mov (%%rbp), %%rbp; jmp *%%r10");
#else
  ASSEMBLY("ldr x19, [x29, 16]\n" LOAD_MEMORY "ldp x29, x30, [x29]\n ret");
#endif
}
// The frames that it skips must have nothing to destroy.
[[noreturn]] INLINE void leave(i32 outcome) { leave_code(world->call->frame, outcome); }

static bool handle_fault(void*& address, void* context) {
  if (open_bale_at_fault(address, context)) return true;
  auto& saved = ((ucontext_t*)context)->uc_mcontext;
#if CPU(X86_64)
  auto &pc = saved.gregs[REG_RIP], &base = saved.gregs[REG_R14], &frame = saved.gregs[REG_RDI], &outcome = saved.gregs[REG_RSI];
#else
  auto &pc = saved.pc, &base = saved.regs[22], &frame = saved.regs[0], &outcome = saved.regs[1];
#endif
  if (pc - (u64)world->code.data() < world->code.size() && (u64)address - base < RESERVATION)
    return pc = (u64)leave_code, frame = (u64)world->call->frame, outcome = (u64)Trap::OutOfBoundsMemoryAccess, true;
  // The engine only takes a fault of its code for a trap if it has reserved the address itself.
  auto has_address = [&](auto& loan) { return (u64)address - (u64)loan.reservation->base < RESERVATION; };
  if (pthread_equal(pthread_self(), world->thread) && world->loans.containsIf(has_address)) address = world->known_address;
  return false;
}

// Values

template<typename... Values> OUTLINE V ask(Request request, Values... values) {
  V args[] = { i64_V(request), (V)values... };
  return enter(V_P(world->serve), 0, std::size(args), args, 0);
}
// Between a value and an external reference, either way. The code has JSC's null, and takes 0 for a failure.
static_assert(JSValue::ValueNull == 2);
INLINE V swapped(V v) { return LIKELY(v > HOLE) ? v : (V[]) { HOLE, 2, 1, 3, 0 }[v]; }
INLINE V value_of(char kind, u64 word) {
  if (LIKELY(kind == 'i')) return i64_V((i32)word);
  if (kind == 'd' || kind == 'f') return f64_V(purify(kind == 'd' ? from_bits(word) : std::bit_cast<float>((u32)word)));
  return kind == 'j' ? new_bigint((i64)word) : swapped(word);
}
// It may throw.
INLINE u64 word_of(char kind, V v) {
  if (UNLIKELY(kind == 'e')) return swapped(v);
  if (UNLIKELY(kind == 'j' ? !is_tagged(v, BIGINT_TAG, ZERO_TAG) : kind == 'a' || !V_is_number(v)))
    if (v = v < HOLE && kind != 'j' && kind != 'a' ? f64_V(special_numbers[v]) : ask(CONVERT, i64_V(kind), v); *throwing) return 0;
  if (f64 x = V_f64(v); LIKELY(kind == 'i')) return (u32)(LIKELY(fabs(x) < 0x1p63) ? (i64)x : wrap_int32(x));
  if (kind == 'd' || kind == 'f') return kind == 'd' ? std::bit_cast<u64>(V_f64(v)) : std::bit_cast<u32>((float)V_f64(v));
  return kind == 'j' ? big_word(R_P(UNTYPED(R, v + 4)), 0) : swapped(v);
}
RARE V throw_trap(Trap trap) {
  auto message = JSC::Wasm::errorMessageForExceptionType(trap);
  P text = str_new(message.length(), 0);
  memcpy(DATA(text), message.characters(), message.length());
  return trap == Trap::StackOverflow ? overflow_counted(0) : ask(TRAP, text, boolean(JSC::Wasm::isTypeErrorExceptionType(trap)));
}

// Calls

RARE void catch_up_tables(void) {
  V records = new_list(world->shared_tables.size());
  for (Table* table : world->shared_tables) part_push(records, P_V(table->record));
  if (ask(CATCH_UP, records); !*throwing) world->turns = BRIDGE.turns;
}
// Before the code runs or goes on. The engine may have changed a table.
INLINE B may_go_on(void) {
  if (UNLIKELY(world->shared_tables.size()) && world->turns != BRIDGE.turns && !*throwing) catch_up_tables();
  return !*throwing;
}
static void call_import(P block, u64 index, u64* registers, u64* stack) {
  Instance& instance = *Instance::of(block);
  const Type& type = *instance.import(index).type;
  if (UNLIKELY(type.has_vectors || is_stack_low())) leave((i32)(type.has_vectors ? Trap::TypeErrorInvalidValueUse : Trap::StackOverflow));
  auto word = [&](Type::Value at) -> u64& { return at.word < FIRST_ON_STACK ? registers[at.word] : stack[at.word - FIRST_ON_STACK]; };
  V callee = ELEMENT(V_P(OF_RECORD(instance.record, IMPORTS)), index), count = 0;
  V* args = (V*)__builtin_alloca(8 * type.parameters.size());
  for (auto at : type.parameters) args[count++] = value_of(at.kind, word(at));
  V result = enter(V_P(callee), 0, count, args, 0);
  if (UNLIKELY(is_connected()) && !*throwing && host_is_stopping()) ask(STOP);
  B is_list = type.results.size() > 1;
  if (UNLIKELY(is_list) && !*throwing) result = ask(RESULTS, result, i64_V(type.results.size()));
  for (u32 n = 0; n < type.results.size() && !*throwing; n++) word(type.results[n]) = word_of(type.results[n].kind, is_list ? +ELEMENT(result, n) : result);
  if (keep(result); !may_go_on()) leave(HAS_THROWN);
}
// A function has the record of its instance, and then its row, with this bit in each word. So those pass for numbers.
constexpr u64 AS_NUMBER = 1ul << 62;
INLINE V call_export(SIX) {
  auto captured = [&](u32 n) { return CAPTURE(f, n) - AS_NUMBER; };
  Row row { captured(1), (P)captured(2), (P)captured(3), (Type*)captured(4) };
  const Type& type = *row.type;
  if (UNLIKELY(type.has_vectors || is_stack_low())) return throw_trap(type.has_vectors ? Trap::TypeErrorInvalidValueUse : Trap::StackOverflow);
  u64 few[FIRST_ON_STACK], *words = UNLIKELY(type.on_stack) ? (u64*)__builtin_alloca(8 * (FIRST_ON_STACK + type.on_stack)) : few;
  u32 count = argument_count();
  const V first[] = { a, b, c, d }, *args = count > 4 ? state.arguments : first;
  // A conversion may change the list that has the arguments.
  for (u32 n = 0; auto at : type.parameters) words[at.word] = n < count ? UNTYPED(V, args + n++) : 0;
  for (auto at : type.parameters) if (words[at.word] = word_of(at.kind, words[at.word]); UNLIKELY(*throwing)) return 0;
  if (!may_go_on()) return 0;

  Call call { nullptr, world->call };
  world->call = &call;
  Outcome outcome = run_code(words, type.on_stack, &row, &call.frame);
  world->call = call.outer;
  if (UNLIKELY(outcome != HAS_RETURNED)) return outcome == HAS_THROWN ? 0 : throw_trap((Trap)outcome);
  if (LIKELY(type.results.size() < 2)) return type.results.size() ? value_of(type.results[0].kind, words[type.results[0].word]) : 0;
  V results = new_list(type.results.size());
  for (auto at : type.results) part_push(results, value_of(at.kind, words[at.word]));
  return results;
}

template<typename T> INLINE const T* in_directory(u32 offset) { return (const T*)(world->directory + offset); }
// An import has to be a function of JavaScript.
static Row row_of(P record, u32 index, u32 type) {
  Instance& instance = thing_of<Instance>(record);
  if (index < instance.import_count) return { index, instance.block, (void*)imported_code, world->types[type].get() };
  auto* functions = in_directory<JSC::Wasm::FunctionInImage>(instance.module->functions[(u32)JSC::Wasm::ImageCodeFlavor::Trapping]);
  return { index, instance.block, world->code.data() + functions[index - instance.import_count].entry, world->types[type].get() };
}

// Memories. Their pages are shared, since a view needs them at an address of 32 bits, where the reservation has no room.

static B alias(P from, P to, u64 size) { return !size || (mremap(from, 0, size, MREMAP_MAYMOVE | MREMAP_FIXED, to) == to && !mprotect(to, size, PROT_READ | PROT_WRITE)); }
static void end_alias(P at, u64 size) {
  if (size && mmap(at, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE | MAP_FIXED, -1, 0) != at) die("out of memory");
}
// This may run on the engine's stack.
OUTLINE void note_size(Memory& memory, u64 size) {
  weigh(memory, size - memory.size), memory.size = size, memory.show_to_users();
  if (auto shared = std::exchange(memory.shared, nullptr)) shared->detach(BRIDGE.realm->vm()), memory.lasting = nullptr;
  P buffer = V_P(OF_RECORD(memory.record, BUFFER));
  if (!buffer) return;
  dyn_detach(V_P(OF_RECORD(memory.record, BYTES)), 0);
  OF_RECORD(memory.record, BUFFER) = OF_RECORD(memory.record, BYTES) = 0;
  dyn_put(buffer, parts.detached_key, boolean(true), 0);
}
// Returns how many pages it had, or -1.
static i64 grow(Memory& memory, u64 pages) {
  u64 before = memory.size / WASM_PAGE;
  if (pages > memory.maximum.value_or(MAX_WASM_PAGES) - before || mprotect(memory.base + memory.size, pages * WASM_PAGE, PROT_READ | PROT_WRITE)) return -1;
  return note_size(memory, memory.size + pages * WASM_PAGE), before;
}
// It is not RSS for longer than it is being read.
static void drop_pages(std::span<const u8> part) {
  u64 around = 64 << 10, from = std::max((u64)part.data() & -around, (u64)world->file.data());
  u64 to = std::min(roundUpToMultipleOf(around, (u64)part.data() + part.size()), (u64)world->file.data() + world->file.size());
  madvise((P)from, to - from, MADV_DONTNEED);
}
template<typename Read> static B read_source(std::span<const u8> source, Read read) {
  for (u64 at = 0, step = 512 << 10; at < source.size(); at += step) {
    auto part = source.subspan(at, std::min(step, source.size() - at));
    if (B goes_on = read(part, at); source.size() > 4096 ? drop_pages(part) : (void)0, !goes_on) return false;
  }
  return true;
}

// Operations. Most return 0 for a trap.

INLINE P bytes_at(P block, u64 at, u64 count) {
  u64 size = UNTYPED(u64, block + JSInstance::offsetOfCachedMemory0Size());
  return at <= size && count <= size - at ? UNTYPED(P, block + JSInstance::offsetOfCachedMemoryBaseSizePair(0)) + at : nullptr;
}
INLINE Table& table_in(P block, u32 n) { return *Table::of(Instance::of(block)->tables[n]); }
template<typename... Numbers> static V operate(Request request, P block, V value, Numbers... numbers) {
  V result = ask(request, Instance::of(block)->record, value, f64_V(numbers)...);
  if (!may_go_on()) leave(HAS_THROWN);
  return result;
}
template<typename... Values> INLINE u64 succeeds(Values... values) { return operate(values...) == boolean(true); }
static void set_pointers(const void** pointers) {
  std::fill_n(pointers, Pointers::numberOfSharedPointers, (void*)dead_code);
  pointers[Pointers::restoreFrameReturnAddress] = (void*)restore_frame;
#if GIGACAGE_ENABLED
  static const bool is_outside_cage = true;
  pointers[Pointers::primitiveGigacageDisableRequest] = &is_outside_cage;
#endif
#define OPERATION(name) pointers[Pointers::slotOf(JSC::Wasm::ImageCodeOperation::operation##name)] = (void*)+
  OPERATION(WasmToJSException) [](P, Trap trap) { leave((i32)trap); };
  OPERATION(WasmThrowFromPrologue) [](P, Trap trap) { leave((i32)trap); };
  OPERATION(Popcount32) [](u32 x) -> u64 { return std::popcount(x); };
  OPERATION(Popcount64) [](u64 x) -> u64 { return std::popcount(x); };
  OPERATION(MemoryMove) [](P to, P from, u64 count) { memmove(to, from, count); };
  OPERATION(MemoryFill8) [](P to, i32 byte, u64 count) { memset(to, byte, count); };
  OPERATION(WasmMemorySizeInPages) [](P block) { return UNTYPED(u64, block + JSInstance::offsetOfCachedMemory0Size()) / WASM_PAGE; };
  OPERATION(GrowMemory) [](P block, u64 pages) { return V_i64(operate(GROW_MEMORY, block, 0, pages)); };
  OPERATION(WasmMemoryFill) [](P block, u64 to, u32 byte, u64 count) -> u64 { return bytes_at(block, to, count) && memset(bytes_at(block, to, count), byte, count); };
  OPERATION(WasmMemoryCopy) [](P block, u64 to, u64 from, u64 count) -> u64 {
    P target = bytes_at(block, to, count), source = bytes_at(block, from, count);
    return target && source && memmove(target, source, count);
  };
  OPERATION(WasmMemoryInit) [](P block, u32 segment, u64 to, u32 from, u32 count) { return succeeds(INIT_MEMORY, block, 0, segment, to, from, count); };
  OPERATION(WasmDataDrop) [](P block, u32 segment) { operate(DROP_DATA, block, 0, segment); };
  // No memory is shared with another thread.
  OPERATION(MemoryAtomicWait32) []() -> u64 { return UINT32_MAX; };
  OPERATION(MemoryAtomicWait64) []() -> u64 { return UINT32_MAX; };
  OPERATION(MemoryAtomicNotify) [](P block, u64 base, u64 offset) -> u64 { return (base + offset) % 4 || !bytes_at(block, base + offset, 4) ? UINT32_MAX : 0; };
  OPERATION(WasmRefFunc) [](P block, u32 index) { return operate(FUNCTION, block, 0, index); };
  OPERATION(GetWasmTableElement) [](P block, u32 table, u64 at) -> V {
    Table& found = table_in(block, table);
    return at >= found.length() ? 0 : found.has_functions ? swapped(operate(GET, block, 0, table, at)) : +ELEMENT(found.values(), at);
  };
  OPERATION(SetWasmTableElement) [](P block, u32 table, u64 at, V value) -> u64 {
    Table& found = table_in(block, table);
    if (found.has_functions || world->shared_tables.size()) return succeeds(FILL, block, swapped(value), table, at, 1);
    return at < found.length() && (ELEMENT(found.values(), at) = value);
  };
  OPERATION(WasmTableFill) [](P block, u32 table, u64 at, V value, u64 count) { return succeeds(FILL, block, swapped(value), table, at, count); };
  OPERATION(WasmTableGrow) [](P block, u32 table, V value, u64 count) { return V_i64(operate(GROW_TABLE, block, swapped(value), table, count)); };
  OPERATION(WasmTableCopy) [](P block, u32 table, u32 other, u64 to, u64 from, u64 count) { return succeeds(COPY, block, i64_V(other), table, to, from, count); };
  OPERATION(WasmTableInit) [](P block, u32 segment, u32 table, u64 to, u32 from, u32 count) { return succeeds(INIT_TABLE, block, i64_V(segment), table, to, from, count); };
  OPERATION(WasmElemDrop) [](P block, u32 segment) { operate(DROP_ELEMENTS, block, 0, segment); };
#undef OPERATION
}

// The executable

static std::span<const u8> embedded_file(P path) {
  std::pair<const u8*, size_t> found {};
  Bun__StaticWasm__file((const u8*)BYTES_OF(path), LEN(path), &found);
  return { found.first, found.second };
}
// The engine would take a fault in its own mapping of the code for one of its instances.
static B map_code(World& made) {
  std::pair<const u8*, size_t> image {};
  Bun__StaticWasm__image(&image);
  auto* header = (const JSC::AOT::ImageHeader*)image.first;
  if (!header) return false;
  u64 header_at = offset_in_file(header), code_at = offset_in_file(image.first + header->codeOffset + header->code.webAssemblyCodeOffset);
  u64 skipped = code_at % getpagesize(), code_size = header->code.webAssemblyCodeSize;
  int fd = header_at && code_at ? open(names.self, O_RDONLY | O_CLOEXEC) : -1;
  if (fd < 0) return false;
  auto closing = makeScopeExit([fd] { close(fd); });
  // The link may lead to ld.so.
  if (JSC::AOT::ImageHeader read; pread(fd, &read, sizeof read, header_at) != sizeof read || memcmp(&read, header, offsetof(JSC::AOT::ImageHeader, unused))) return false;
  u64 size = lseek(fd, 0, SEEK_END);
  auto* file = (u8*)mmap(nullptr, size, PROT_READ, MAP_PRIVATE, fd, 0);
  if (file == MAP_FAILED) return false;
  // "marked_frame" reads on behind a return address.
  auto* code = (u8*)mmap(nullptr, skipped + code_size + 32, PROT_READ | PROT_EXEC, MAP_PRIVATE, fd, code_at - skipped);
  if (code == MAP_FAILED) return munmap(file, size), false;
  made.file = { file, size }, made.code = { code + skipped, code_size };
  if (code_size) made.directory = image.first + header->sections[(u32)JSC::AOT::ImageSection::WebAssemblyDirectory].offset;
  return true;
}
// An emulator or a filter of system calls may not allow it.
static B can_alias(void) {
  P pages = (P)mmap(nullptr, 2 * WASM_PAGE, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0);
  if (pages == MAP_FAILED) return false;
  B works = alias(pages, pages + WASM_PAGE, WASM_PAGE) && (*(volatile char*)pages = 1, *(volatile char*)(pages + WASM_PAGE));
  return munmap(pages, 2 * WASM_PAGE), works;
}

// The engine's objects. A trimmed executable may lack their code. All others keep these functions, so they must not lead to the collector.

#define OF_ENGINE(f) JSC::callRemovable<JSC::RemovableFeature::WebAssembly, JSC::RemovedFeatureStub::Abort, WebAssembly::f>
OUTLINE JSValue real_memory(JSC::JSGlobalObject* realm, Memory& memory) {
  using JSC::PageCount, JSC::BufferMemoryHandle;
  if (!world->known_address) world->known_address = JSC::BufferMemoryManager::singleton().tryAllocateGrowableBoundsCheckingMemory(WASM_PAGE).basePtr;
  if (!world->known_address) return JSC::jsUndefined();
  if (!Gigacage::isCaged(Gigacage::Primitive, memory.base)) Gigacage::disablePrimitiveGigacage();
  auto& vm = realm->vm();
  auto* object = JSC::JSWebAssemblyMemory::create(vm, realm->webAssemblyMemoryStructure());
  auto has_grown = [&vm, object, reservation = memory.reservation](JSC::Wasm::Memory::GrowSuccess, PageCount before, PageCount after) {
    object->growSuccessCallback(vm, before, after);
    // Every executable keeps this function, and would keep what it calls.
    if (reservation->memory) JSC::callRemovable<CHECKING ? Bun::Feature::StaticChecks : Bun::Feature::StaticTier, JSC::RemovedFeatureStub::Abort, note_size>(*reservation->memory, after.bytes());
  };
  // In this mode, it grows where it is.
  Ref handle = adoptRef(*new BufferMemoryHandle(memory.base, memory.size, BufferMemoryHandle::fastMappedBytes(), PageCount::fromBytes(memory.size),
    memory.maximum ? PageCount(*memory.maximum) : PageCount(), JSC::MemorySharingMode::Default, JSC::MemoryMode::Signaling));
  world->loans.append({ handle, memory.reservation });
  return object->adopt(JSC::Wasm::Memory::create(WTF::move(handle), JSC::Wasm::AddressType(), WTF::move(has_grown))), object;
}
// Before the handle goes, which must not free the addresses. The engine has only counted what it has grown by.
static void end_loan(Loan& loan) {
  P& address = *(P*)((P)loan.handle.ptr() + JSC::BufferMemoryHandle::offsetOfSize() - sizeof(P));
  RELEASE_ASSERT(address == loan.reservation->base);
  address = nullptr, JSC::BufferMemoryManager::singleton().freePhysicalBytes(loan.handle->size() - loan.handle->initial().bytes());
}
OUTLINE u64* real_bits(JSObject* o) { return &uncheckedDowncast<JSC::JSWebAssemblyGlobal>(o)->global()->valuePointer()->m_primitive; }
// Returns the first position from there that has changed since it was copied, or -1. The one in front has just been copied.
OUTLINE i64 next_change(Table& table, u64 from) {
  auto& real = *uncheckedDowncast<JSC::JSWebAssemblyTable>(table.real.get())->table();
  // Empty for a function that nothing has asked for yet.
  auto element = [&](u64 n) -> JSValue {
    if (!table.has_functions) return ((JSC::Wasm::ExternOrAnyRefTable&)real).get(n);
    return ((Row*)((FuncRefTable&)real).functions())[n].type ? UNTYPED(JSC::JSCell**, (P)&real + FuncRefTable::offsetOfWrappers())[n] : JSC::jsNull();
  };
  table.seen.grow(real.length()), table.seen_cells.grow(real.length());
  if (JSValue value = from ? element(from - 1) : JSValue()) table.seen[from - 1] = value, table.seen_cells[from - 1] = value.isCell() ? value.asCell() : nullptr;
  if (auto now = table.real->vm().heap.objectSpace().newlyAllocatedVersion(); std::exchange(table.seen_in, now) != now)
    for (u64 n = 0; n < table.seen.size(); n++) if (table.seen[n].isCell() && !table.seen_cells[n]) table.seen[n] = {};
  for (u64 n = from; n < table.seen.size(); n++)
    if (JSValue value = element(n); !value || value != table.seen[n]) return n;
  return -1;
}
// Empty unless it is a function of WebAssembly.
OUTLINE WTF::Vector<char> real_signature(JSObject* o) {
  auto* function = dynamicDowncast<JSC::WebAssemblyFunctionBase>(o);
  if (!function) return {};
  auto letter = [](JSC::Wasm::Type type) {
    return type.isI32() ? 'i' : type.isI64() ? 'j' : type.isF32() ? 'f' : type.isF64() ? 'd' : type.isV128() ? 'v'
      : !type.isNullable() ? '?' : JSC::Wasm::isExternref(type) ? 'e' : JSC::Wasm::isFuncref(type) ? 'a' : '?';
  };
  auto& type = *function->rtt();
  WTF::Vector<char> text(type.argumentCount() + 1 + type.returnCount());
  auto next = text.begin();
  for (u32 n = 0; n < type.argumentCount(); n++) *next++ = letter(type.argumentType(n));
  *next++ = ':';
  for (u32 n = 0; n < type.returnCount(); n++) *next++ = letter(type.returnType(n));
  return text;
}

// For the rest of the runtime

inline namespace Exported {
// Nothing else may hold an instance that is running, once it has left a table. Each frame of its code has its block.
RARE UNSANITIZED void mark_running_wasm(Marker& m) {
  if (!world->call) return;
  for (P at = (P)__builtin_frame_address(0); at < first_frame; at += 8)
    if (void* word = UNTYPED(void*, at); !world->block_bits.ruleOut((u64)word) && world->blocks.contains(word)) m.guess(P_R(Instance::of((P)word)->record));
}
// Once the marks are final. Returns the bytes of the live cells that are only windows.
RARE i64 review_wasm(Marker& m) {
  auto is_dead = [&](auto& thing) { return m.is_dead(P_V(thing->record)); };
  for (auto& thing : world->things) m.pin(P_V(thing->record)), thing->users.removeAllMatching([&](auto& user) { return is_dead(user.first); });
  world->memories.removeAllMatching(is_dead), world->lists.removeAllMatching(is_dead), world->shared_tables.removeAllMatching(is_dead);
  world->things.removeAllMatching([&](auto& thing) { return is_dead(thing) && (world->weight -= thing->weight, true); });
  world->loans.removeAllMatching([](auto& loan) { return loan.handle->hasOneRef() && (end_loan(loan), true); });
  world->reservations.used = world->memories.size(), world->left_weight = 0;
  for (auto& loan : world->loans) if (!loan.reservation->memory) world->reservations.used++, world->left_weight += loan.handle->size() + WASM_PAGE;
  world->pace = { world->weight, faulted_bytes() };
  if (m.is_young()) world->full_pace.lasting = i64_min(world->full_pace.lasting, world->weight);
  else world->full_pace = world->pace;
  world->joint_pace.lasting = i64_min(world->joint_pace.lasting, joint_weight());
  m.work += 16 * world->things.size();
  i64 live = 0;
  world->windows.removeAllMatching([&](R cell) {
    if (!m.is_dead(cell)) return live += size_of_cell(cell), false;
    return end_alias(R_P(cell), size_of_cell(cell)), state.used_pages += PAGE_OF(cell)->count, true;
  });
  world->window_bytes.used = live;
  // Each collection goes over their pages, so they count a little.
  return live - live / 32;
}
static u64 pages_of_windows(void) { return world->window_bytes.used / PAGE; }
RARE void follow_wasm_tables(void) { for (Table* table : world->lists) table->follow_values(); }
RARE void put_bits_of_wasm_records(u64* bits) {
  for (auto& thing : world->things) if (P record = marked_object_at(P_R(thing->record))) put_bit(bits, P_R(record), true);
}
RARE i64 weigh_wasm_records(const u64* bits) {
  i64 bytes = 0;
  for (auto& thing : world->things) if (has_bit(bits, P_R(thing->record))) bytes += thing->weight;
  return bytes;
}
// The engine must not transfer the buffer of a memory, and has to lose it when that grows.
RARE Ref<JSC::ArrayBuffer> share_wasm_bytes(P bytes, Ref<JSC::ArrayBuffer>&& buffer) {
  for (Memory* memory : world->memories) {
    if (OF_RECORD(memory->record, BYTES) != P_V(bytes)) continue;
    if (memory->shared) return *memory->shared;
    memory->lasting = buffer.copyRef(), memory->shared = JSC::ArrayBuffer::createFromBytes(buffer->span(), createSharedTask<void(void*)>([buffer](void*) {}));
    return memory->shared->makeWasmMemory(), *memory->shared;
  }
  return WTF::move(buffer);
}
// Of a buffer that gets a wrapper. Returns how many of its bytes do not count. Of a memory, only the growth does, a quarter or more at a time.
RARE u64 count_wasm_bytes(P bytes) {
  for (Memory* memory : world->memories)
    if (OF_RECORD(memory->record, BYTES) == P_V(bytes)) return LEN(bytes) > memory->counted * 5 / 4 ? std::exchange(memory->counted, +LEN(bytes)) : +LEN(bytes);
  return 0;
}
static JSValue lasting_wasm_buffer(JSC::ArrayBuffer* shared) {
  for (Memory* memory : world ? world->memories.span() : std::span<Memory*>())
    if (memory->shared == shared) return BRIDGE.realm->vm().m_typedArrayController->toJS(BRIDGE.realm, BRIDGE.realm, *memory->lasting);
  return {};
}
static JSValue real_wasm_memory(JSC::JSGlobalObject* realm, u64 address) { return OF_ENGINE(real_memory)(realm, *(Memory*)(Thing*)address); }
ONLY_COUNTED(wasm_export, SIX) { return call_export(f, self, a, b, c, d); }

// For webassembly.js, which has checked the arguments

// Returns whether the executable has such code, and can run it here.
static B sys_start_wasm(P serve) {
  static B has_tried;
  if (std::exchange(has_tried, true) || ENABLE_RETURN_ADDRESS_SIGNING) return world;
  // The engine needs its handler for our memories.
  if (getenv("BUN_JSC_useWasmFaultSignalHandler")) return false;
  auto made = std::unique_ptr<World>(new World {});
  if (!can_alias() || !map_code(*made)) return false;
  // A trap saves the registers below the frame that the VM names.
  made->vm = (P)mmap(nullptr, sizeof(JSC::VM) + 2 * PAGE, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  if (made->vm == MAP_FAILED) return false;
  UNTYPED(P, made->vm + JSC::VM::topEntryFrameOffset()) = made->vm + sizeof(JSC::VM) + PAGE;
  world = made.release(), world->serve = P_V(serve), world->thread = pthread_self();
  // The process may have inherited a mask that has it.
  sigset_t faults {};
  sigaddset(&faults, SIGSEGV), pthread_sigmask(SIG_UNBLOCK, &faults, nullptr);
  return Bun::handleAccessFaultsFirstWith(handle_fault), true;
}
static P wasm_read_text(P path) {
  auto file = embedded_file(path);
  P text = str_new(file.size(), 0);
  return std::ranges::copy(file, DATA(text)), text;
}
// Returns the number of the module, if the file has exactly these bytes and the executable has its code. Otherwise -1.
static i64 wasm_find_module(P bytes, u32 size, P path, P digest) {
  auto file = embedded_file(path);
  u64 offset = offset_in_file(file.data());
  if (!offset || file.size() != size) return -1;
  auto source = world->file.subspan(offset, file.size());
  if (!read_source(source, [&](auto part, u64 at) { return !memcmp(part.data(), BYTES_OF(bytes) + at, part.size()); })) return -1;
  if (auto known = world->modules.findIf([&](auto& module) { return module.source.data() == source.data(); }); known != notFound) return known;
  // It has no functions of its own.
  if (!LEN(digest)) return world->modules.append({ nullptr, source }), world->modules.size() - 1;
  if (!world->directory) return -1;
  using Directory = JSC::Wasm::DirectoryInImage;
  for (auto& module : std::span(in_directory<ModuleInImage>(sizeof(Directory)), in_directory<Directory>(0)->numberOfModules))
    if (module.sourceSize == source.size() && std::ranges::equal(module.digest, bytes_in(P_V(digest))) && !(module.usesVectors && isX86_64() && !JSC::isX86_64_AVX()))
      return world->modules.append({ &module, source }), world->modules.size() - 1;
  return -1;
}
static void copy_source(P to, u32 module, u64 from, u64 count) {
  auto source = world->modules[module].source;
  RELEASE_ASSERT(from + count <= source.size());
  read_source(source.subspan(from, count), [&](auto part, u64 at) { return !!memcpy(to + at, part.data(), part.size()); });
}
static void wasm_read_source(P bytes, u32 module) { copy_source(BYTES_OF(bytes), module, 0, LEN(bytes)); }
static void wasm_leave_source(u32 module) { drop_pages(world->modules[module].source); }
// From the kinds of the parameters, a colon, and those of the results. Returns its number.
static i64 wasm_new_type(P text) {
  Type* type = new Type {};
  std::string_view letters(CHARS(text), LEN(text));
  auto place = [&](auto& values, std::string_view kinds) {
    for (u32 integers = 0, floats = 0, on_stack = 0; char kind : kinds) {
      B is_float = kind == 'f' || kind == 'd', fits = is_float ? floats < REGISTERS : integers < INTEGER_REGISTERS;
      values.append({ kind, !fits ? FIRST_ON_STACK + on_stack++ : is_float ? REGISTERS + floats++ : integers++ });
      type->on_stack = std::max<u64>(type->on_stack, roundUpToMultipleOf<2>(on_stack));
    }
  };
  place(type->parameters, letters.substr(0, letters.find(':'))), place(type->results, letters.substr(letters.find(':') + 1));
  type->has_vectors = letters.contains('v');
  return world->types.append(std::unique_ptr<Type>(type)), world->types.size() - 1;
}

// Whether the engine should collect its heap along with this one. It does not know how much its objects keep alive here.
static B wasm_is_engine_due(void) {
  if (!is_connected() || !world->joint_pace.is_due(joint_weight(), (32 << 20) + BRIDGE.realm->vm().heap.objectSpace().capacity())) return false;
  return world->joint_pace.lasting = joint_weight(), true;
}
// The maximum is negative if there is none.
static B wasm_new_memory(P record, u32 pages, i32 maximum) {
  auto reserve = [&]() -> P {
    P base = (P)mmap(nullptr, RESERVATION, PROT_NONE, MAP_SHARED | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    return base == MAP_FAILED ? nullptr : mprotect(base, pages * WASM_PAGE, PROT_READ | PROT_WRITE) ? (munmap(base, RESERVATION), nullptr) : base;
  };
  // The rest of the process needs addresses and mappings too. The engine can do with fewer.
  rlimit limit { RLIM_INFINITY, RLIM_INFINITY };
  getrlimit(RLIMIT_AS, &limit);
  u64 most = std::min<u64>({ 4096, (u64)world->vm / RESERVATION / 2, limit.rlim_cur / RESERVATION / 4 });
  if (collect_if_heavy(); !most || !world->reservations.allows(1, most)) return false;
  P base = reserve();
  if (!base) return false;
  // A core dump would fill all of it.
  madvise(base, RESERVATION, MADV_DONTDUMP);
  madvise(base, RESERVATION, MADV_NOHUGEPAGE), world->reservations.used++;
  Memory& memory = new_thing<Memory>(record);
  if (maximum >= 0) memory.maximum = maximum;
  memory.reservation = Box<Reservation>::create(base, &memory), memory.base = base, memory.size = pages * WASM_PAGE;
  return weigh(memory, memory.size + WASM_PAGE), world->memories.append(&memory), true;
}
static i64 wasm_pages(P record) { return thing_of<Memory>(record).size / WASM_PAGE; }
static i64 wasm_grow_memory(P record, u32 pages) { return grow(thing_of<Memory>(record), pages); }
static B wasm_init_memory(P record, u32 to, u32 module, u32 from, u32 count) {
  Memory& memory = thing_of<Memory>(record);
  return (u64)to + count <= memory.size && (copy_source(memory.base + to, module, from, count), true);
}
// Gives the empty array a cell that has so many pages of the memory. It does not count as part of the heap.
static B wasm_open_window(P record, P window, u32 pages) {
  u64 size = pages * WASM_PAGE, count = size / PAGE, step = MAX_SYSTEM_PAGE / PAGE;
  // Enough for the largest memory, which has two windows while it grows. The other addresses are for objects.
  if (!world->window_bytes.allows(size, (HEAP_END - HEAP) * 5 / 12) || !makes_room(size + MAX_SYSTEM_PAGE)) return false;
  u64 start = roundUpToMultipleOf(step, find_pages(count + step - 1));
  state.used_pages -= count, pages_since_rest -= count, until_collection += size;
  claim_pages(start, start, start + count, true), state.pages[start].is_bytes = true;
  for (u64 n = start; n < std::min(start + count, LOWER_PAGES); n++) blank_pages[n] = true;
  world->windows.append(start * PAGE), world->window_bytes.used += size;
  note_splinters(start * PAGE, start * PAGE + size);
  if (!alias(thing_of<Memory>(record).base, PAGE_START(start), size)) return end_alias(PAGE_START(start), size), false;
  return set_bytes(window, 0, PAGE_START(start), OWNS_BYTES), true;
}
// Its pages would count twice. They stay mapped, since native code may still write there.
static void wasm_leave_window(P window) { madvise(BYTES_OF(window), size_of_cell(P_R(BYTES_OF(window))), MADV_DONTNEED); }
static void wasm_show_memory(P record, P window, P bytes) {
  u64 size = thing_of<Memory>(record).size;
  RELEASE_ASSERT(size <= size_of_cell(P_R(BYTES_OF(window))) && size <= MAX_BYTES);
  set_bytes(bytes, size, BYTES_OF(window), 0);
}

// It is empty, but has room for so many functions in its block. That is where the code expects those of a table that cannot grow.
static void wasm_new_table(P record, B has_functions, u32 room) {
  Table& table = (collect_if_heavy(), new_thing<Table>(record));
  table.block = zeroed(std::max<u64>(sizeof(JSC::Wasm::ExternOrAnyRefTable), FuncRefTable::offsetOfFunctionsForFixedSizedTable() + has_functions * room * sizeof(Row)));
  Table::of(table.block) = &table, table.has_functions = has_functions;
  if (!has_functions) return world->lists.append(&table);
  table.rows() = table.first_rows(), table.wrappers() = zeroed(8 * room), weigh(table, (table.capacity = room) * sizeof(Row));
}
// The new elements are null.
static void wasm_grow_table(P record, u32 length) {
  Table& table = thing_of<Table>(record);
  while (LEN(table.values()) < length) part_push(P_V(table.values()), JSValue::ValueNull);
  if (!table.has_functions) table.follow_values();
  else if (length > table.capacity) {
    u64 capacity = length + length / 4;
    auto* rows = (Row*)memcpy(zeroed(capacity * sizeof(Row)), table.rows(), table.length() * sizeof(Row));
    table.free_rows(), table.rows() = rows, table.wrappers() = zeroed(8 * capacity);
    weigh(table, (capacity - std::exchange(table.capacity, capacity)) * sizeof(Row));
  }
  table.length() = length, table.show_to_users(), keep(P_V(record));
}
// For a function, it is the record of its instance.
static V wasm_element(P record, u32 at) {
  Table& table = thing_of<Table>(record);
  RELEASE_ASSERT(at < table.length());
  return swapped(ELEMENT(table.values(), at));
}
static i64 wasm_function_index(P record, u32 at) { return thing_of<Table>(record).rows()[at].index; }
static void wasm_set_element(P record, u32 at, V value, u32 index, u32 type) {
  Table& table = thing_of<Table>(record);
  RELEASE_ASSERT(at < table.length());
  if (table.has_functions) table.rows()[at] = V_is_ref(value) ? row_of(V_P(value), index, type) : Row {};
  ELEMENT(table.values(), at) = swapped(value), keep(P_V(record));
}
// The engine's version has the elements from now on. Only an instance still needs them here.
static void wasm_share_table(P record, u32 id) {
  Table& table = thing_of<Table>(record);
  table.real = BRIDGE.hosts[id].get();
  if (table.users.size() && !std::exchange(table.is_shared, true)) world->shared_tables.append(&table), world->turns = -1;
}
static i64 wasm_next_change(P record, u32 from) { return thing_of<Table>(record).real ? OF_ENGINE(next_change)(thing_of<Table>(record), from) : -1; }

static void wasm_new_global(P record) { new_thing<Global>(record); }
static V wasm_global(P record, u32 kind) { return value_of(kind, *thing_of<Global>(record).bits); }
// The value has been converted.
static void wasm_set_global(P record, u32 kind, V value) { *thing_of<Global>(record).bits = word_of(kind, value); }
// The engine's version has the value from now on.
static void wasm_share_global(P record, u32 id) {
  Global& global = thing_of<Global>(record);
  u64* bits = OF_ENGINE(real_bits)(BRIDGE.hosts[id].get());
  *bits = *global.bits, global.bits = bits, global.show_to_users();
}

// The module is -1 for an instance that only has an import.
static void wasm_new_instance(P record, i32 module, u32 imports, u32 globals, u32 tables) {
  Instance& instance = (collect_if_heavy(), new_thing<Instance>(record));
  instance.module = module < 0 ? nullptr : world->modules[module].in_image, instance.import_count = imports;
  P types = V_P(OF_RECORD(record, TYPES));
  Pointers layout { instance.module ? instance.module->numberOfFunctions : 0, LEN(types), 0 };
  // As JSWebAssemblyInstance::allocationSize. After the tables come two words for each function, which stay empty.
  u64 imports_at = Instance::GLOBALS + globals * sizeof(JSC::Wasm::Global::Value), tables_at = imports_at + imports * sizeof(Import);
  u64 pointers_at = tables_at + 8 * (tables + imports + 2 * layout.numberOfFunctions), size = pointers_at + 8 * layout.size();
  P block = instance.block = zeroed(size);
  world->blocks.add(block), world->block_bits.add((u64)block);
  instance.imports = (Import*)(block + imports_at), instance.tables = (P*)(block + tables_at), weigh(instance, size);
  auto* pointers = (const void**)(block + pointers_at);
  set_pointers(pointers);
  for (u32 n = 0; n < LEN(types); n++) pointers[layout.rtt(JSC::Wasm::TypeSignatureIndex(n))] = world->types[V_i64(ELEMENT(types, n))].get();
  UNTYPED(void*, block + JSInstance::offsetOfImageCodePointers()) = pointers, UNTYPED(P, block + JSInstance::offsetOfVM()) = world->vm;
  UNTYPED(u64, block + JSInstance::offsetOfSoftStackLimit()) = STACK_BOTTOM + STACK_GUARD;
  UNTYPED(void*, block + JSInstance::offsetOfModuleRecord()) = (void*)call_import, Instance::of(block) = &instance;
}
// A memory, a table, or a global that others can change.
static void wasm_link(P record, u32 index, P used) {
  Thing& thing = thing_of<Thing>(used);
  thing.users.append({ &thing_of<Instance>(record), index }), thing.show(thing_of<Instance>(record), index);
}
static void wasm_copy_global(P record, u32 index, P global) { thing_of<Instance>(record).global(index) = *thing_of<Global>(global).bits; }
// The stub for a function of another instance serves for one of JavaScript too.
static void wasm_link_function(P record, u32 at, P owner, u32 index, u32 type) {
  Instance& instance = thing_of<Instance>(record);
  instance.import(at) = row_of(owner, index, type);
  if (instance.module) UNTYPED(const u8*, &instance.imports[at].importFunctionStub) = world->code.data() + in_directory<u32>(instance.module->importStubs)[at];
}
static P wasm_signature(u32 id) {
  auto letters = OF_ENGINE(real_signature)(BRIDGE.hosts[id].get());
  if (letters.isEmpty()) return nullptr;
  P text = str_new(letters.size(), 0);
  return std::ranges::copy(letters, DATA(text)), text;
}
static V wasm_new_function(P record, u32 index, u32 type) {
  Row row = row_of(record, index, type);
  return new_closure(parts.wasm_export, 5, with(P_V(record), row.index + AS_NUMBER, (V)row.block + AS_NUMBER, (V)row.code + AS_NUMBER, (V)row.type + AS_NUMBER));
}
}
}
