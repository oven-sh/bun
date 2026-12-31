import type { Config } from "./config.ts";

/**
 * macOS: src/jsc/bindings/MimallocOverrideDarwin.cpp defines the C allocation
 * functions and operator new/delete on top of src/malloc. ASAN has to see the
 * real ones.
 */
export const overridesDarwinAllocator = (cfg: Pick<Config, "darwin" | "asan">): boolean => cfg.darwin && !cfg.asan;

/**
 * The C allocation functions that file defines. They stay local to the
 * executable, which therefore imports none of them. Spelled as in C.
 */
export const replacedLibcAllocationSymbols: readonly string[] = [
  "malloc",
  "calloc",
  "realloc",
  "reallocf",
  "free",
  "valloc",
  "aligned_alloc",
  "posix_memalign",
  "strdup",
  "strndup",
];

/**
 * Every replaceable form of operator new and operator delete, as the Itanium
 * ABI mangles it. The macOS executable exports them: libc++.1.dylib allocates
 * and releases std::string buffers that inlined code in bun also allocates and
 * releases, and dyld binds an image to the executable's operators only if they
 * are exported.
 */
export const replacedOperatorNewSymbols: readonly string[] = ["w", "a"].flatMap(form => [
  `_Zn${form}m`,
  `_Zn${form}mRKSt9nothrow_t`,
  `_Zn${form}mSt11align_val_t`,
  `_Zn${form}mSt11align_val_tRKSt9nothrow_t`,
  ...[`_Zd${form === "w" ? "l" : "a"}Pv`].flatMap(del => [
    del,
    `${del}m`,
    `${del}RKSt9nothrow_t`,
    `${del}St11align_val_t`,
    `${del}mSt11align_val_t`,
    `${del}St11align_val_tRKSt9nothrow_t`,
  ]),
]);
