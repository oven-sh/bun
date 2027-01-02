#pragma once

#include "root.h"

// Whether this thread runs a program of the static tier, whose frames are only in the text of a stack.
extern "C" bool Bun__StaticTier__hasFrames();

// Puts those in the place of the bridge's. The text has `count` frames.
extern "C" void Bun__StaticTier__addFrames(JSC::JSObject* error, WTF::String* stack, unsigned count);
