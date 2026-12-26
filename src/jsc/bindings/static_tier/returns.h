// clang-format off
// An operation that is half done cannot collect, and the code around it may allocate nothing else, however long it runs.
// So an operation that finds a collection overdue changes its own return address, and collects on its way back to the generated code.

// The address that has been replaced. At most one frame has such a detour. An exception just drops it.
NO_ROOT u64 detoured_address;
NO_ROOT u32 detour_reason;
NO_ROOT u64 collections_at_detour;
static void collect_in_detour(void) { if (detoured_address = 0; collections == collections_at_detour) collect(detour_reason); }
// Its frame looks as the operation's did, and has the result.
static __attribute__((naked, noinline)) void detour(void) {
#if CPU(X86_64)
  asm("pushq %c0(%%rip); push %%rbp; mov %%rsp, %%rbp; push %%rax; movq %%xmm0, %%rax; push %%rax;"
      "call %c1; pop %%rax; movq %%rax, %%xmm0; pop %%rax; pop %%rbp; ret"
    : : "Ws"(&detoured_address), "Ws"(collect_in_detour));
#else
  asm("adrp x30, %0\n ldr x30, [x30, :lo12:%0]\n stp x29, x30, [sp, -16]!\n mov x29, sp\n fmov x1, d0\n stp x0, x1, [sp, -16]!\n"
      "bl %1\n ldp x0, x1, [sp], 16\n fmov d0, x1\n ldp x29, x30, [sp], 16\n ret"
    : : "S"(&detoured_address), "S"(collect_in_detour));
#endif
}
INLINE u64 past_detour(u64 pc) { return UNLIKELY(pc == (u64)detour) ? detoured_address : pc; }
// Nothing may read a return address in any other way.
#define OWN_RETURN_ADDRESS past_detour((u64)__builtin_return_address(0))
// Without the signature that ARM64 may have put in the upper bits.
INLINE u64 return_address(const u64* fp) { return past_detour(fp[1] << 16 >> 16); }

RARE UNSANITIZED void collect_on_return(u32 reason) {
  // A return address that is signed cannot be changed.
#ifndef __ARM_FEATURE_PAC_DEFAULT
  u64* innermost = 0;
  for (u64* fp = (u64*)__builtin_frame_address(0); has_own_caller(fp) && (!innermost || detoured_address); fp = (u64*)*fp) {
    if (fp[1] == (u64)detour) fp[1] = std::exchange(detoured_address, 0);
    if (!innermost && fp[1] - CODE <= program.code_size) innermost = fp;
  }
  if (innermost) detoured_address = std::exchange(innermost[1], (u64)detour), detour_reason = reason, collections_at_detour = collections;
#endif
}
