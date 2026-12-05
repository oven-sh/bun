#pragma once

#include <JavaScriptCore/AOTImageText.h>
#include <JavaScriptCore/AOTWire.h>
#include <cstddef>
#include <cstdint>

namespace JSC {
class JSGlobalObject;
namespace AOT {
struct ExternalFunctionBodies;
struct HostThreadPool;
}
}

struct BunAOTBytes {
    const uint8_t* ptr;
    size_t len;
};

struct BunAOTImageFile {
    intptr_t descriptor; // A HANDLE on Windows.
    int64_t offset;
};

struct BunAOTTarget {
    size_t imageAlignment;
    const char* platform;
    const char* architecture;
};

struct BunAOTResult;

// Rust names these functions in `extern "C"` blocks of its own, and no compiler compares the two. src/aot/engine.rs, src/aot/engine/shared.rs,
// src/aot/standalone/engine_stubs.rs and src/jsc/compiled_program.rs list the same parameters in the same order.

#if ENABLE(AOT)
// BunAOTCompile.cpp
extern "C" void Bun__AOT__initializeOptions(JSC::AOT::Wire::CompileOptions*, BunAOTBytes targetRuntime);
extern "C" size_t Bun__AOT__applyOptionWord(JSC::AOT::Wire::CompileOptions*, BunAOTBytes word, uint8_t* message, size_t capacity);
extern "C" BunAOTResult* Bun__AOT__compile(
    BunAOTBytes program,
    const JSC::AOT::ExternalFunctionBodies*,
    void (*releaseProgram)(void* owner),
    void (*releaseBytesOfProgram)(void* owner),
    void* programOwner,
    const JSC::AOT::Wire::CompileOptions*,
    const JSC::AOT::HostThreadPool*, // Its function is still called after this has returned, and what it is handed runs then: the pool lives as long as the process.
    size_t (*functionSourceSize)(void* owner, uint32_t module),
    void (*copyFunctionSource)(void* owner, uint32_t module, uint8_t* destination),
    const uint8_t* (*viewFunctionSource)(void* owner, uint32_t module),
    void (*releaseFunctionSources)(void* owner),
    BunAOTBytes orderFile,
    BunAOTBytes targetRuntime);
extern "C" BunAOTBytes Bun__AOT__resultSection(const BunAOTResult*, JSC::AOT::Wire::ResultSection);
extern "C" void Bun__AOT__freeResult(BunAOTResult*);
extern "C" BunAOTTarget Bun__AOT__readTarget(const uint8_t* description, size_t size);
extern "C" void Bun__AOT__relocateImage(uint8_t* image, size_t size, uint64_t address);
#endif
extern "C" size_t Bun__AOT__describeDifferenceOfRuntime(const uint8_t* description, size_t size, uint8_t* message, size_t capacity);
extern "C" size_t Bun__AOT__describeRegExpSyntaxError(const uint8_t* pattern, size_t patternSize, const uint8_t* flags, size_t flagsSize, uint8_t* message, size_t capacity);
extern "C" uint32_t Bun__AOT__classifyRegExpLiteral(const uint8_t* pattern, size_t patternSize, const uint8_t* flags, size_t flagsSize);
extern "C" size_t Bun__AOT__describeRegExpConstructionError(const uint8_t* pattern, size_t patternSize, const uint8_t* flags, size_t flagsSize, uint8_t* message, size_t capacity);
extern "C" size_t Bun__AOT__peakResidentMegabytesOfProcess();
extern "C" size_t Bun__AOT__describeWhereThisThreadStopped(uint8_t* buffer, size_t capacity);
extern "C" size_t Bun__AOT__describeWhatThreadsAreCompiling(uint8_t* buffer, size_t capacity);

// BunCompilers.cpp
extern "C" bool Bun__AOT__hasCompiler();
extern "C" uint32_t Bun__AOT__readStoredStrings(const uint8_t* file, size_t size, uint8_t form, void* stored, void (*take)(void* stored, const uint8_t* strings, size_t sizeOfStrings, const uint8_t* report, size_t sizeOfReport));

// BunAOTHostBindings.cpp, generated
extern "C" void Bun__AOT__registerHostBindings();

// BunAOTRuntime.cpp
#if ENABLE(AOT)
extern "C" JSC::AOT::Wire::ImageVerdict Bun__AOT__useImage(BunAOTBytes image, const BunAOTImageFile* fileOrNull, const uint8_t identity[16]);
extern "C" bool Bun__AOT__admittedCode(BunAOTBytes image, JSC::AOT::Wire::AdmittedCode* admitted);
#endif
extern "C" BunAOTBytes Bun__AOT__imageCode();
extern "C" void Bun__AOT__setVerbose(bool isVerbose);
extern "C" BunAOTBytes Bun__AOT__startOrderRecording(const char* path);
extern "C" void Bun__AOT__finishOrderRecording();
extern "C" bool Bun__AOT__recordsOrder();
extern "C" bool Bun__AOT__isRecordingOrder();
extern "C" int64_t Bun__AOT__offsetInCode(const void* address);
extern "C" size_t Bun__AOT__addressOfOffsetInCode(size_t offset);
extern "C" int64_t Bun__AOT__frameAtReturnAddress(const void* returnAddress);
extern "C" size_t Bun__AOT__describeAddresses(const size_t* addresses, size_t count, uint8_t* buffer, size_t capacity);
