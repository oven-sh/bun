/*
 * Copyright (C) 2025 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "WasmQueryHandler.h"

#if ENABLE(WEBASSEMBLY_DEBUGGER)

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#include "CallFrame.h"
#include "JSWebAssemblyInstance.h"
#include "JSWebAssemblyModule.h"
#include "NativeCallee.h"
#include "Options.h"
#include "StackVisitor.h"
#include "VM.h"
#include "VMManager.h"
#include "WasmCallee.h"
#include "WasmDebugServer.h"
#include "WasmDebugServerUtilities.h"
#include "WasmExecutionHandler.h"
#include "WasmIPIntGenerator.h"
#include "WasmIPIntSlowPaths.h"
#include "WasmMemoryHandler.h"
#include "WasmModuleInformation.h"
#include "WasmModuleManager.h"
#include "WasmVirtualAddress.h"
#include <cstring>
#include <wtf/DataLog.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/StringToIntegerConversion.h>
#include <wtf/text/WTFString.h>

namespace JSC::Wasm {

WTF_MAKE_TZONE_ALLOCATED_IMPL(QueryHandler);

void QueryHandler::handleGeneralQuery(StringView packet)
{
    dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] Handling query: ", packet);

    if (packet.startsWith("QStartNoAckMode"_s))
        handleStartNoAckMode();
    else if (packet.startsWith("qSupported"_s))
        handleSupported();
    else if (packet.startsWith("QListThreadsInStopReply"_s))
        handleListThreadsInStopReply();
    else if (packet.startsWith("QEnableErrorStrings"_s))
        handleEnableErrorStrings();
    else if (packet.startsWith("qThreadStopInfo"_s))
        handleThreadStopInfo(packet);
    else if (packet.startsWith("qHostInfo"_s))
        handleHostInfo();
    else if (packet.startsWith("qProcessInfo"_s))
        handleProcessInfo();
    else if (packet.startsWith("qRegisterInfo"_s))
        handleRegisterInfo(packet);
    else if (packet.startsWith("qXfer:libraries:read::"_s))
        handleLibrariesRead(packet);
    else if (packet.startsWith("qWasmCallStack:"_s))
        handleWasmCallStack(packet);
    else if (packet.startsWith("qWasmLocal:"_s))
        handleWasmLocal(packet);
    else if (packet.startsWith("qWasmGlobal:"_s))
        handleWasmGlobal(packet);
    else if (packet.startsWith("qWasmStackValue:"_s))
        handleWasmStackValue(packet);
    else if (packet.startsWith("qMemoryRegionInfo:"_s))
        m_debugServer.m_memoryHandler->handleMemoryRegionInfo(packet);
    else
        m_debugServer.sendReplyNotSupported(packet);
}

void QueryHandler::handleProcessInfo()
{
    // Format: qProcessInfo
    // LLDB: Query process information for debugging context
    // Reference: [8] in wasm/debugger/README.md

    // WebAssembly Context: Provide WASM process info with simulated PID and WASI target
    // This helps LLDB understand the WebAssembly execution environment
    String tripleHex = stringToHex("wasm32-webkit-wasi"_s);
    String processInfo = makeString(
        "pid:1;"_s, // Process ID (simulated for WASM debugging)
        "parent-pid:1;"_s, // Parent process ID (simulated)
        "vendor:webkit;"_s, // WebKit/JavaScriptCore (identifies JSC's WASM debugger)
        "ostype:wasi;"_s, // WASI (WebAssembly System Interface)
        "arch:wasm32;"_s, // WebAssembly 32-bit architecture
        "triple:"_s, tripleHex, ";"_s, // Target triple: wasm32-webkit-wasi (hex encoded)
        "endian:little;"_s, // Little-endian byte order
        "ptrsize:4;"_s // 32-bit pointers
    );
    m_debugServer.sendReply(processInfo);
}

void QueryHandler::handleHostInfo()
{
    // Format: qHostInfo
    // LLDB: Query host system information for debugging setup
    // Reference: [9] in wasm/debugger/README.md

    // WebAssembly Context: Provide host info for WASM execution environment
    // This tells LLDB about the WebAssembly runtime characteristics
    String tripleHex = stringToHex("wasm32-webkit-wasi"_s);
    String hostInfo = makeString(
        "vendor:webkit;"_s, // WebKit/JavaScriptCore (identifies JSC's WASM debugger)
        "ostype:wasi;"_s, // WASI (WebAssembly System Interface)
        "arch:wasm32;"_s, // WebAssembly 32-bit architecture
        "triple:"_s, tripleHex, ";"_s, // Target triple: wasm32-webkit-wasi-wasm (hex encoded)
        "endian:little;"_s, // Little-endian byte order
        "ptrsize:4;"_s // 32-bit pointers
    );
    m_debugServer.sendReply(hostInfo);
}

void QueryHandler::handleRegisterInfo(StringView packet)
{
    // Format: qRegisterInfo<hex-reg-id>
    // LLDB: Query register information for specific register ID
    // Reference: [10] in wasm/debugger/README.md

    // WebAssembly Context: WASM only exposes PC register for debugging
    // Other registers are internal to the WASM runtime and not accessible
    StringView regNumStr = packet.substring(strlen("qRegisterInfo"));
    auto parsedRegNum = parseHexStrict(regNumStr);
    if (!parsedRegNum) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidRegister);
        return;
    }
    int regNum = static_cast<int>(*parsedRegNum);

    if (!regNum) {
        // PC register definition for WebAssembly debugging
        String registerInfo = makeString(
            "name:pc;"_s, // Program Counter register name
            "alt-name:pc;"_s, // Alternative name (same as primary)
            "bitsize:64;"_s, // 64-bit register size
            "offset:0;"_s, // Located at byte offset 0 in register context
            "encoding:uint;"_s, // Interpret contents as unsigned integer
            "format:hex;"_s, // Display in hexadecimal format by default
            "set:General Purpose Registers;"_s, // Belongs to GP register group
            "gcc:16;"_s, // GCC compiler register number
            "dwarf:16;"_s, // DWARF debug info register number
            "generic:pc;"_s // Generic register type (program counter)
        );
        m_debugServer.sendReply(registerInfo);
    } else {
        // Only PC register is supported - return error for all others
        dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] Returning error for register ", regNum, " (only PC supported)");
        m_debugServer.sendErrorReply(ProtocolError::InvalidRegister);
    }
}

bool QueryHandler::parseLibrariesReadPacket(StringView packet, size_t& offset, size_t& maxSize)
{
    StringView offsetPart = packet.substring(strlen("qXfer:libraries:read::"));

    // Use splitWithDelimiters for consistent parsing
    auto parts = splitWithDelimiters(offsetPart, ","_s);
    if (parts.size() != 2)
        return false;

    // FIXME: Remove the suppression once the checker stops treating a copied StringView element as a loan on the Vector (rdar://193641147).
    SUPPRESS_UNBORROWED_ARG auto parsedOffset = parseHexStrict(parts[0]);
    // FIXME: Remove the suppression once the checker stops treating a copied StringView element as a loan on the Vector (rdar://193641147).
    SUPPRESS_UNBORROWED_ARG auto parsedMaxSize = parseHexStrict(parts[1]);
    if (!parsedOffset || !parsedMaxSize)
        return false;

    offset = *parsedOffset;
    maxSize = *parsedMaxSize;
    return true;
}

bool QueryHandler::handleChunkedLibrariesResponse(size_t offset, size_t maxSize, String& response)
{
    String xmlData = m_debugServer.m_moduleManager->generateLibrariesXML();

    // Handle chunked response according to GDB Remote Protocol
    // 'm' prefix = more data follows
    // 'l' prefix = last chunk
    if (offset >= xmlData.length()) {
        response = "l"_s;
        return true;
    }

    size_t availableData = xmlData.length() - offset;
    size_t chunkSize = std::min(maxSize, availableData);

    String chunk = xmlData.substring(offset, chunkSize);
    bool isLastChunk = (offset + chunkSize >= xmlData.length());

    StringBuilder result;
    result.append(isLastChunk ? 'l' : 'm');
    result.append(chunk);
    response = result.toString();
    dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] Chunked library response: ", (isLastChunk ? 'l' : 'm'), " offset=", offset, ", chunk_size=", chunkSize, ", total=", xmlData.length());
    return true;
}

void QueryHandler::handleStartNoAckMode()
{
    // Format: QStartNoAckMode
    // LLDB: Ask to disable ACK mode - acknowledge this
    // Reference: [6] in wasm/debugger/README.md

    // OK - WASM debugger supports no-ACK mode for better performance
    m_debugServer.sendReplyOK();
    m_debugServer.m_noAckMode = true;
}

void QueryHandler::handleSupported()
{
    // Format: qSupported[:feature[;feature]...]
    // LLDB: Query supported features and packet size
    // Reference: [7] in wasm/debugger/README.md

    // WebAssembly Context: We support qXfer:libraries:read+ to let LLDB discover WASM modules
    // This allows LLDB to see loaded WebAssembly modules as "libraries" for debugging
    String supportedFeatures = makeString(
        "qXfer:libraries:read+;"_s, // Support library list transfer for WASM modules
        "qWasmInstance+;"_s, // A Wasm query may name the module instance it is about (see [19])
        "PacketSize=1000;"_s // Maximum packet size for data transfer
    );
    m_debugServer.sendReply(supportedFeatures);
}

void QueryHandler::handleListThreadsInStopReply()
{
    // Format: QListThreadsInStopReply
    // LLDB: Ask to include thread list in stop replies for better debugging
    // Reference: [11] in wasm/debugger/README.md

    // WebAssembly Context: WASM typically runs in single thread, so this is simple to support
    // We can easily include our single main thread in stop replies
    m_debugServer.sendReplyOK();
}

void QueryHandler::handleEnableErrorStrings()
{
    // Format: QEnableErrorStrings
    // LLDB: Enable error strings in replies for better debugging experience
    // Reference: [12] in wasm/debugger/README.md

    // WebAssembly Context: Error strings help debug WASM execution issues
    // Useful for reporting WASM trap conditions and runtime errors
    m_debugServer.sendReplyOK();
}

void QueryHandler::handleThreadStopInfo(StringView packet)
{
    // Format: qThreadStopInfo<thread-id>
    // LLDB: Get stop info for specific thread (needed for frame variable)
    // Reference: [13] in wasm/debugger/README.md

    // WebAssembly Context: Provide stop reason for WASM thread
    // Handled by execution handler for proper thread state management
    dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] Handling qThreadStopInfo for frame variable support");
    m_debugServer.execution().handleThreadStopInfo(packet);
}

void QueryHandler::handleLibrariesRead(StringView packet)
{
    // Format: qXfer:libraries:read::<offset>,<length>
    // LLDB: Transfer library list XML for module discovery
    // Reference: [14] in wasm/debugger/README.md

    // WebAssembly Context: Provide WASM modules as "libraries" for LLDB
    // This allows LLDB to discover and debug loaded WebAssembly modules
    size_t offset, maxSize;
    if (!parseLibrariesReadPacket(packet, offset, maxSize)) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    String response;
    if (handleChunkedLibrariesResponse(offset, maxSize, response)) {
        dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] Sending library list chunk: offset=", offset, ", maxSize=", maxSize);
        m_debugServer.sendReply(response);
        // The list is only complete on the final chunk ('l' prefix); mark it sent there.
        if (response[0] == 'l') {
            m_debugServer.m_hasSentLibraryList.store(true, std::memory_order_release);
            m_debugServer.moduleManager().notifyLibraryRequeryComplete();
        }
    } else {
        dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] Failed to generate library list chunk");
        m_debugServer.sendErrorReply(ProtocolError::MemoryError);
    }
}

void QueryHandler::handleWasmCallStack(StringView packet)
{
    // Format: qWasmCallStack:<thread-id-in-hex>
    // LLDB: Get WebAssembly call stack information for disassembly display
    // Reference: [15] in wasm/debugger/README.md

    // WebAssembly Context: This packet is essential for LLDB to show proper WASM disassembly
    // with source lines, instruction details, and frame information
    auto strings = splitWithDelimiters(packet, ":"_s);
    if (strings.size() != 2) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    StringView threadIdStr = strings[1];
    auto requestedThreadId = parseHexStrict(threadIdStr);
    if (!requestedThreadId) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }
    dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] qWasmCallStack thread ID: ", *requestedThreadId);

    String response = m_debugServer.execution().callStackStringFor(*requestedThreadId);
    dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] qWasmCallStack response: ", response);

    if (response.isEmpty()) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    m_debugServer.sendReply(response);
}

static constexpr uint32_t typeKindToWidth(TypeKind kind)
{
    switch (kind) {
#define CREATE_CASE(name, id, b3type, inc, wasmName, width, ...) \
    case TypeKind::name:                                         \
        return width;
        FOR_EACH_WASM_TYPE(CREATE_CASE)
#undef CREATE_CASE
    }
    return 0;
}

void QueryHandler::handleWasmLocal(StringView packet)
{
    // Format: qWasmLocal:<frame-index>;<variable-index>
    // LLDB: Get value of WebAssembly local variable (function argument or local)
    // Reference: [16] in wasm/debugger/README.md

    // WebAssembly Context: Access function locals and parameters for debugging
    // Return local value or address based on variable type
    auto parts = splitWithDelimiters(packet, ":;"_s);
    if (parts.size() != 3) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    // Reject a non-numeric field rather than defaulting it to 0, which would answer for frame 0.
    // FIXME: Remove the suppression once the checker stops treating a copied StringView element as a loan on the Vector (rdar://193641147).
    SUPPRESS_UNBORROWED_ARG auto parsedFrameIndex = parseInteger<uint32_t>(parts[1]);
    // FIXME: Remove the suppression once the checker stops treating a copied StringView element as a loan on the Vector (rdar://193641147).
    SUPPRESS_UNBORROWED_ARG auto parsedLocalIndex = parseInteger<uint32_t>(parts[2]);
    if (!parsedFrameIndex || !parsedLocalIndex) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }
    uint32_t frameIndex = *parsedFrameIndex;
    uint32_t localIndex = *parsedLocalIndex;

    dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] qWasmLocal frame=", frameIndex, ", variable=", localIndex);

    auto* state = m_debugServer.execution().debuggeeStateForTest();
    if (state->isStoppedAtSystemCall() || state->isStoppedAtPrologue()) {
        m_debugServer.sendErrorReply(ProtocolError::UnknownCommand);
        return;
    }

    auto& stopData = *state->stopData;
    CallFrame* localCallFrame = nullptr;
    RefPtr<IPIntCallee> localCallee;
    JSWebAssemblyInstance* instance = nullptr;

    if (!frameIndex) {
        localCallFrame = stopData.callFrame;
        localCallee = stopData.callee;
        instance = stopData.instance;
    } else {
        auto frames = collectCallStack(stopData.address, stopData.callFrame, stopData.instance->vm());
        if (frameIndex >= frames.size() || !frames[frameIndex].isWasmFrame()) {
            m_debugServer.sendErrorReply(ProtocolError::UnknownCommand);
            return;
        }
        const auto& frameInfo = frames[frameIndex];
        localCallFrame = frameInfo.wasmCallFrame;
        localCallee = frameInfo.wasmCallee;
        instance = frameInfo.wasmCallFrame->wasmInstance();
    }

    auto functionIndex = localCallee->functionIndex();
    const auto& moduleInfo = instance->module().moduleInformation();
    const Vector<Type>& localTypes = moduleInfo.ensureFunctionDebugInfo(functionIndex).locals;

    if (localIndex >= localTypes.size()) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    IPInt::FrameAccess frame(localCallFrame, localCallee.get());
    IPInt::IPIntLocal& local = *frame.localSlot(localIndex);
    Type localType = localTypes[localIndex];
    logWasmLocalValue(localIndex, local, localType);

    String response;
    uint32_t width = typeKindToWidth(localType.kind());
    switch (width) {
    case 32: {
        response = toNativeEndianHex(local.i32);
        break;
    }
    case 64: {
        response = toNativeEndianHex(local.i64);
        break;
    }
    case 128: {
        RELEASE_ASSERT(localType.kind() == TypeKind::V128, "Expected V128 for 128-bit type");
        response = toNativeEndianHex(local.v128);
        break;
    }
    default:
        RELEASE_ASSERT(false, "Unsupported TypeKind bit size: ", width, " for TypeKind: ", localType.kind());
        break;
    }
    m_debugServer.sendReply(response);
}

JSWebAssemblyInstance* QueryHandler::instanceForFrame(uint32_t frameIndex)
{
    auto* state = m_debugServer.execution().debuggeeStateForTest();
    if (state->isStoppedAtSystemCall())
        return nullptr;

    auto& stopData = *state->stopData;
    if (!frameIndex)
        return stopData.instance;

    auto frames = collectCallStack(stopData.address, stopData.callFrame, stopData.instance->vm());
    if (frameIndex >= frames.size() || !frames[frameIndex].isWasmFrame())
        return nullptr;
    return frames[frameIndex].wasmCallFrame->wasmInstance();
}

void QueryHandler::handleWasmGlobal(StringView packet)
{
    // Format: qWasmGlobal:<global-index>;instance:<instance-id>;
    //     or: qWasmGlobal:<frame-index>;<global-index>
    // LLDB: Get value of a WebAssembly global variable
    // Reference: [18] and [19] in wasm/debugger/README.md

    // WebAssembly Context: A global index only names a global together with an instance to read
    // it from. The instance form names one directly, the frame form names the frame's instance.
    auto parts = splitWithDelimiters(packet, ":;"_s);
    if (parts.size() != 3) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    static constexpr auto instanceKey = "instance:"_s;
    bool namesInstance = parts[2].startsWith(instanceKey);

    StringView instanceOrFrameField = parts[1];
    if (namesInstance) {
        if (!parts[2].endsWith(';')) {
            m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
            return;
        }
        instanceOrFrameField = parts[2].left(parts[2].length() - 1).substring(instanceKey.length());
    }

    // FIXME: Remove the suppression once the checker stops treating a copied StringView element as a loan on the Vector (rdar://193641147).
    SUPPRESS_UNBORROWED_ARG auto globalIndex = parseInteger<uint32_t>(namesInstance ? parts[1] : parts[2]);
    auto instanceOrFrameIndex = parseInteger<uint32_t>(instanceOrFrameField);
    if (!globalIndex || !instanceOrFrameIndex) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] qWasmGlobal ", namesInstance ? "instance="_s : "frame="_s, *instanceOrFrameIndex, ", global=", *globalIndex);

    auto* instance = namesInstance ? m_debugServer.moduleManager().jsInstance(*instanceOrFrameIndex) : instanceForFrame(*instanceOrFrameIndex);
    if (!instance) {
        m_debugServer.sendErrorReply(ProtocolError::UnknownCommand);
        return;
    }

    const auto& moduleInfo = instance->module().moduleInformation();
    if (*globalIndex >= moduleInfo.globalCount()) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    Type globalType = moduleInfo.global(*globalIndex).type;
    uint32_t width = typeKindToWidth(globalType.kind());

    String response;
    switch (width) {
    case 32:
        response = toNativeEndianHex(static_cast<uint32_t>(instance->loadI32Global(*globalIndex)));
        break;
    case 64:
        response = toNativeEndianHex(static_cast<uint64_t>(instance->loadI64Global(*globalIndex)));
        break;
    case 128:
        response = toNativeEndianHex(instance->loadV128Global(*globalIndex));
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }
    m_debugServer.sendReply(response);
}

// IPInt frame layout, for suspendedFrameOperandStackDepth
// =======================================================
//
// $test pushes three i32s and calls $middle, which takes one parameter; we are stopped inside $middle
// and want $test's operand stack depth. Numbers are measured, from
// JSTests/wasm/debugger/resources/wasm/depth-wasm-wasm-wasm.js. A frame straddles its own cfr: the
// six-slot header sits at positive offsets, everything else below.
//
//   == CALLER FRAME: $test ==============================================================
//   cfr +40   slot 5  thisArgument = -144    <-- saved sp delta
//   cfr +32   slot 4  argumentCountIncludingThis
//   cfr +24   slot 3  callee
//   cfr +16   slot 2  codeBlock
//   cfr + 8   slot 1  returnPC
//   cfr + 0   slot 0  callerFrame
//   -------------------------------------------------------------------------------------
//   cfr -  8          PC
//   cfr - 16          MC
//   cfr - 24          UnboxedWasmCalleeStackSlot
//   cfr - 32          (pad)                  <-- stackEnd
//   =====================================================================================
//   cfr - 48   0x11111111   index 0   pushed 1st
//   cfr - 64   0x22222222   index 1   pushed 2nd  <-- firstNonArg
//   cfr - 80   0x33333333   index 2   pushed 3rd  = $middle's arg
//   -------------------------------------------------------------------------------------
//             (extraSpaceForReturns -- 0 bytes here)   <-- sp on entry to .ipint_call_common
//   -------------------------------------------------------------------------------------
//   cfr - 88          PC                                        |
//   cfr - 96          first_non_arg - cfr = -64                 | THE GROUP
//   cfr -104          wasmInstance                              | (4 slots)
//   cfr -112          MC -> caller metadata  <-- group base     |
//   =====================================================================================
//   == CALLEE FRAME: $middle ============================================================
//   cfr -120 = calleeCfr +40   slot 5  thisArgument            |
//   cfr -128 = calleeCfr +32   slot 4  argumentCount           | the 32 bytes the CALLER
//   cfr -136 = calleeCfr +24   slot 3  callee                  | reserved = stackFrameSize
//   cfr -144 = calleeCfr +16   slot 2  codeBlock <-- spAtCall  |
//   -------------------------------------------------------------------------------------
//   cfr -152 = calleeCfr + 8   slot 1  returnPC
//   cfr -160 = calleeCfr + 0   slot 0  callerFrame -> cfr
//   -------------------------------------------------------------------------------------
//             $middle's callee-saves, locals, operand stack continue downward...
//
// A call into JS lays the caller half out identically; only the callee frame below spAtCall differs.
//
// "group" is local shorthand. stackIndex counts from the bottom, matching LLVM's
// &Elem - &Stack[0] (WebAssemblyDebugFixup.cpp): for depth D and argumentCount A,
// indices [0, D-A) are untouched and [D-A, D) were consumed by the call.
//
// The depth mirrors what the engine does on return, so it must stay aligned with:
//   group address   mintAlign(_call) storing sp, _wasm_ipint_call_return_location adding stackFrameSize
//   group slots     _wasm_ipint_call_return_location's loads of MC and (2 * SlotSize)[sc3]
static size_t suspendedFrameOperandStackDepth(const FrameInfo& frame, IPInt::IPIntStackEntry* stackEnd)
{
    RELEASE_ASSERT(frame.inFlightCallFrameSize);

    auto* cfr = reinterpret_cast<uint8_t*>(frame.wasmCallFrame);
    auto* group = cfr + *reinterpret_cast<intptr_t*>(cfr + CallFrameSlot::thisArgument * sizeof(Register)) + frame.inFlightCallFrameSize;
    auto* stackEndBytes = reinterpret_cast<uint8_t*>(stackEnd);

    // Read first_non_arg back, then add the arguments again.
#if CPU(ARM64)
    constexpr size_t savedMCSlot = 0;
    constexpr size_t firstNonArgSlot = 2;
#elif CPU(X86_64)
    constexpr size_t savedMCSlot = 1;
    constexpr size_t firstNonArgSlot = 3;
#else
#error "No known operand stack save layout for this architecture"
#endif
    auto* firstNonArg = cfr + *reinterpret_cast<intptr_t*>(group + firstNonArgSlot * sizeof(Register));
    RELEASE_ASSERT(firstNonArg <= stackEndBytes, reinterpret_cast<uintptr_t>(firstNonArg), reinterpret_cast<uintptr_t>(stackEndBytes));
    size_t argumentDistance = static_cast<size_t>(stackEndBytes - firstNonArg);
    RELEASE_ASSERT(!(argumentDistance % sizeof(IPInt::IPIntStackEntry)), argumentDistance);

    auto* savedMC = *reinterpret_cast<const uint8_t**>(group + savedMCSlot * sizeof(Register));
    RELEASE_ASSERT(savedMC);
    auto* signature = reinterpret_cast<const IPInt::CallSignatureMetadata*>(savedMC - sizeof(IPInt::CallSignatureMetadata));

    return argumentDistance / sizeof(IPInt::IPIntStackEntry) + signature->numArguments;
}

void QueryHandler::handleWasmStackValue(StringView packet)
{
    // Format: qWasmStackValue:<frame-index>;<stack-index>
    // LLDB: Get the value of a source variable that lives on the Wasm operand stack
    // Reference: [20] in wasm/debugger/README.md

    // WebAssembly Context: An optimized build may leave a variable on the operand stack. An entry is
    // an untyped 16-byte union, so it is sent whole and LLDB narrows it to the variable's DW_AT_type,
    // which needs llvm/llvm-project#163646.
    auto parts = splitWithDelimiters(packet, ":;"_s);
    if (parts.size() != 3) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    // FIXME: Remove the suppression once the checker stops treating a copied StringView element as a loan on the Vector (rdar://193641147).
    SUPPRESS_UNBORROWED_ARG auto parsedFrameIndex = parseInteger<uint32_t>(parts[1]);
    // FIXME: Remove the suppression once the checker stops treating a copied StringView element as a loan on the Vector (rdar://193641147).
    SUPPRESS_UNBORROWED_ARG auto parsedStackIndex = parseInteger<uint32_t>(parts[2]);
    if (!parsedFrameIndex || !parsedStackIndex) {
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }
    uint32_t frameIndex = *parsedFrameIndex;
    uint32_t stackIndex = *parsedStackIndex;

    dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] qWasmStackValue frame=", frameIndex, ", index=", stackIndex);

    auto* state = m_debugServer.execution().debuggeeStateForTest();
    if (state->isStoppedAtSystemCall() || state->isStoppedAtPrologue()) {
        m_debugServer.sendErrorReply(ProtocolError::UnknownCommand);
        return;
    }

    auto& stopData = *state->stopData;
    Vector<FrameInfo> frames;
    if (frameIndex) {
        frames = collectCallStack(stopData.address, stopData.callFrame, stopData.instance->vm());
        if (frameIndex >= frames.size() || !frames[frameIndex].isWasmFrame()) {
            m_debugServer.sendErrorReply(ProtocolError::UnknownCommand);
            return;
        }
    }
    FrameInfo stoppedFrame { stopData.address, stopData.callFrame, stopData.callee, 0 };
    const FrameInfo& target = frameIndex ? frames[frameIndex] : stoppedFrame;

    // The operand stack grows downwards from stackEnd, so stackEnd is one past the deepest entry.
    IPInt::FrameAccess frame(target.wasmCallFrame, target.wasmCallee.get());
    IPInt::IPIntStackEntry* stackEnd = frame.stackEnd();

    size_t depth;
    if (!frameIndex) {
        IPInt::IPIntStackEntry* stackPointer = stopData.stack;
        RELEASE_ASSERT(stackPointer);
        RELEASE_ASSERT(stackPointer <= stackEnd, reinterpret_cast<uintptr_t>(stackPointer), reinterpret_cast<uintptr_t>(stackEnd));
        depth = static_cast<size_t>(stackEnd - stackPointer);
    } else
        depth = suspendedFrameOperandStackDepth(target, stackEnd);

    if (stackIndex >= depth) {
        dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] qWasmStackValue: index ", stackIndex, " beyond depth ", depth);
        m_debugServer.sendErrorReply(ProtocolError::InvalidPacket);
        return;
    }

    // LLVM indexes from the bottom of the stack (WebAssemblyDebugFixup.cpp), so 0 is the deepest entry.
    IPInt::IPIntStackEntry& entry = *(stackEnd - 1 - stackIndex);
    dataLogLnIf(Options::verboseWasmDebugger(), "[Debugger] qWasmStackValue depth=", depth, " i32=", entry.i32, " i64=", entry.i64);

    m_debugServer.sendReply(toNativeEndianHex(entry.v128));
}

} // namespace JSC::Wasm

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(WEBASSEMBLY_DEBUGGER)
