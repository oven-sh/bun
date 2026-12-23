// What foreign.h needs of StaticForeign.cpp.
#pragma once

#include "Natives.h"

#ifdef HAS_STATIC_TIER

namespace Bun::StaticTier::Natives::Foreign {

// The places of the arguments of a call in one array. A callback has its frame pointer and its return address before those on the stack.
struct Words {
    static constexpr uint32_t integers = JSC::isX86_64() ? 6 : 8, firstFloat = 8, endOfFloats = 16, firstOnStack = 18;
};

// The addresses that native code can call back are part of Bun, so that no code has to be made. Each passes its index to this function.
constexpr uint32_t entryCount = 1024;
extern uint64_t (*enter)(uint32_t index, const uint64_t* words);

// Does what a library could tell of Bun's own start.
void prepareProcess();
// Around the start of the engine, which would replace the handlers that a library has set.
void saveSignalHandlers();
void restoreSignalHandlers();

}

#endif
