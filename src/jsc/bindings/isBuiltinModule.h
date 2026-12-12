#pragma once

namespace Bun {
// `Gate` in HardcodedModule.rs
enum class BuiltinGate : uint8_t {
    Bench,
    Dtls,
    Ffi,
    Quic,
    Sqlite,
    StreamIter,
    Vfs,
};
extern "C" bool Bun__isBuiltinGateOpen(BuiltinGate);

bool isBuiltinModule(const String& namePossiblyWithNodePrefix);
String isUnprefixedNodeBuiltin(const String& name);
} // namespace Bun
