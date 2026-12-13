#pragma once

// Include before <hwy/foreach_target.h>, in a file whose kernels use nothing newer than AVX3_DL. It is then not
// compiled again for Zen 4, Sapphire Rapids and AVX10.2, which run the AVX3_DL code.

// hwy::ChosenTarget::GetIndex() depends on the list of targets. Without optimizations it is not inlined and the linker
// keeps one copy for all files, so the list has to stay the default.
#ifdef __OPTIMIZE__
#undef HWY_DISABLED_TARGETS
// The default of scripts/build/deps/highway.ts, and every bit below AVX3_DL: a newer target has a lower bit.
#define HWY_DISABLED_TARGETS ((HWY_ALL_SVE - HWY_SVE2_128) | (HWY_AVX3_DL - 1))
#endif
