// clang-format off
// An operation that is half done cannot collect, and the code around it may allocate nothing else, however long it runs.
// So an operation that finds a collection overdue changes its own return address, and collects on its way back to the generated code.
//
// What returns a new object or string does the same for any collection. No frame of the runtime is left by then, whose holes and saved registers
// would have to be guessed at. See stale.h.

// The address that has been replaced. At most one frame has such a detour. An exception just drops it.
NO_ROOT u64 detoured_address;
NO_ROOT u32 detour_reason;
NO_ROOT u64 collections_at_detour;
// Those that a call preserves, as "LiveWords" numbers them.
#if CPU(X86_64)
constexpr u8 KEPT_REGISTERS[] = { 3, 12, 13, 14, 15 };
#else
constexpr u8 KEPT_REGISTERS[] = { 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 40, 41, 42, 43, 44, 45, 46, 47 };
#endif
// It takes the place of the operation's. A result that is a double lies below it.
NO_ROOT struct DetourFrame { u64 result, registers[std::size(KEPT_REGISTERS)], link; }* detour_frame;
OUTLINE void collect_in_detour(DetourFrame*);
NAKED void detour(void) {
#if CPU(X86_64)
  asm("pushq %c0(%%rip); push %%rbp; mov %%rsp, %%rbp; push %%r15; push %%r14; push %%r13; push %%r12; push %%rbx; push %%rax;"
      "mov %%rsp, %%rdi; sub $16, %%rsp; movq %%xmm0, (%%rsp);"
      "xor %%ebx, %%ebx; xor %%r12d, %%r12d; xor %%r13d, %%r13d; xor %%r14d, %%r14d; xor %%r15d, %%r15d; call %c1;"
      "movq (%%rsp), %%xmm0; add $16, %%rsp; pop %%rax; pop %%rbx; pop %%r12; pop %%r13; pop %%r14; pop %%r15; pop %%rbp; ret"
    : : "Ws"(&detoured_address), "Ws"(collect_in_detour));
#else
#define X(op) op " x0, x19, [sp, 8]\n" op " x20, x21, [sp, 24]\n" op " x22, x23, [sp, 40]\n" op " x24, x25, [sp, 56]\n" op " x26, x27, [sp, 72]\n" \
    op " d8, d9, [sp, 96]\n" op " d10, d11, [sp, 112]\n" op " d12, d13, [sp, 128]\n" op " d14, d15, [sp, 144]\n"
  asm("adrp x30, %0\n ldr x30, [x30, :lo12:%0]\n stp x29, x30, [sp, -16]!\n mov x29, sp\n str d0, [sp, -160]!\n str x28, [sp, 88]\n" X("stp")
      ".irp n, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28\n mov x\\n, xzr\n .endr\n .irp n, 8, 9, 10, 11, 12, 13, 14, 15\n movi d\\n, 0\n .endr\n"
      "add x0, sp, 8\n bl %1\n" X("ldp") "ldr x28, [sp, 88]\n ldr d0, [sp], 160\n ldp x29, x30, [sp], 16\n ret"
    : : "S"(&detoured_address), "S"(collect_in_detour));
#undef X
#endif
}
INLINE u64 past_detour(u64 pc) { return UNLIKELY(pc == (u64)detour) ? detoured_address : pc; }
// Nothing may read a return address in any other way.
#define OWN_RETURN_ADDRESS past_detour((u64)__builtin_return_address(0))
// Without the signature that ARM64 may have put in the upper bits.
INLINE u64 return_address(const u64* fp) { return past_detour(fp[1] << 16 >> 16); }

// Returns whether it will.
RARE UNSANITIZED B collect_on_return(u32 reason) {
  u64* innermost = 0;
  // A return address that is signed cannot be changed.
#ifndef __ARM_FEATURE_PAC_DEFAULT
  for (u64* fp = (u64*)__builtin_frame_address(0); has_own_caller(fp) && (!innermost || detoured_address); fp = (u64*)*fp) {
    if (fp[1] == (u64)detour) fp[1] = std::exchange(detoured_address, 0);
    if (!innermost && fp[1] - CODE <= program.code_size) innermost = fp;
  }
  if (innermost) detoured_address = std::exchange(innermost[1], (u64)detour), detour_reason = reason, collections_at_detour = collections;
#endif
  return innermost;
}

// A rope has been flattened although memory is short. The next collection is a full one, wherever it starts. Even a PURE function may set this.
NO_ROOT volatile B is_collection_owed;
RARE void owe_collection(void) {
  if (!is_collecting) is_collection_owed = true, collect_on_return(AMID_OBJECT | FULLY);
}
[[clang::preserve_most]] RARE void collect_as_owed(void) { collect(AMID_OBJECT); }
OUTLINE B is_place_provoked(void);
// For a loop of the runtime that may read any number of ropes. The way back would be too late for all that follow. Its detour then has nothing left to do.
// "call" does this for each loop that calls back. BUN_STATIC_READS finds the others. See stress.h.
INLINE void collect_between_items(void) { if (UNLIKELY(is_collection_owed) || (STRESSING && is_place_provoked())) collect_as_owed(); }
