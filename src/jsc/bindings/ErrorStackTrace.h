/**
 * This source code is licensed under the terms found in the LICENSE file in
 * node-jsc's root directory.
 */

#pragma once

#include <JavaScriptCore/AOTFunctionDescription.h>
#include <JavaScriptCore/AOTHost.h>
#include <JavaScriptCore/StackVisitor.h>
#include <JavaScriptCore/CodeBlock.h>
#include <JavaScriptCore/WasmIndexOrName.h>

#include "ZigGlobalObject.h"

using namespace JSC;
using namespace WebCore;

namespace Zig {

/* JSCStackFrame is a view over a JSC::StackFrame, which provides the following advantages\changes:
 * - More detailed and v8 compatible "source offsets" calculations: JSC::StackFrame only provides the
 *   line number and column numbers. It's column calculation seems to be different than v8's column.
 *   According to v8's unit tests, it seems that their column number points to the beginning of
 *   the expression which raised the exception, while in JSC the column returned by computeLineAndColumn
 *   seem to point to the end of the expression. Thus, we'll do the calculations ourselves.
 *   Here, we'll also provide more information which is needed by jscshim (mainly by Message):
 *   - Full expression range in the source code
 *   - Line number
 *	 - Start\end columns (before the "throw", and after the "throw <x>")
 *	 - Line start\stop offsets in the source code
 *   Also, to avoid zero\one base confusions, we'll store all offsets as WTF::OrdinalNumber.
 * - Function name "calculation" also checks the function's "name" property. See retrieveFunctionName's
 *   documentation bellow for more information.
 * - String properties are exposed (and cached) as JSStrings, instead of WTF::String.
 * - Helper functions like isEval and isConstructor.
 *
 * Note that this is not a heap allocated, garbage collected, JSCell. It must be stack allocated, as it doesn't
 * use any write barriers and rely on the GC to see the stored JSC object pointers on the stack.
 */
class JSCStackFrame {
public:
    struct SourcePositions {
        WTF::OrdinalNumber line;
        WTF::OrdinalNumber column;
    };

private:
    JSC::VM& m_vm;
    // Points into the vector this frame was built from (JSCStackTrace::fromExisting).
    const JSC::StackFrame* m_stackFrame;
    JSC::JSCell* m_callee { nullptr };

    // May be null
    JSC::CodeBlock* m_codeBlock { nullptr };
    // m_codeBlock's, or that of a suspended async function whose code was dropped. Null for a native or compiled frame.
    JSC::ScriptExecutable* m_executable { nullptr };
    JSC::BytecodeIndex m_bytecodeIndex;

    // Lazy-initialized
    WTF::String m_sourceURL;
    WTF::String m_functionName;

    // m_wasmFunctionIndexOrName has meaning only when m_isWasmFrame is set
    JSC::Wasm::IndexOrName m_wasmFunctionIndexOrName;
    bool m_isWasmFrame = false;

    bool m_isFunctionOrEval = false;
    bool m_isAsync = false;
    bool m_isAOTCompiled = false;
#if ENABLE(AOT)
    JSC::AOT::Typed::ModuleID m_compiledModule;
#endif

    enum class SourcePositionsState {
        NotCalculated,
        Failed,
        Calculated
    };

    SourcePositions m_sourcePositions;
    SourcePositionsState m_sourcePositionsState;

public:
    JSCStackFrame(JSC::VM& vm, const JSC::StackFrame& frame);

    const JSC::StackFrame& stackFrame() const { return *m_stackFrame; }
    JSC::JSCell* callee() const { return m_callee; }
    JSC::ScriptExecutable* executable() const { return m_executable; }

    intptr_t sourceID() const;
    JSC::JSString* sourceURL();
    JSC::JSString* functionName();
#if ENABLE(AOT)
    JSC::AOT::Typed::ModuleID compiledModule() const { return m_compiledModule; }
#endif

    bool isFunctionOrEval() const { return m_isFunctionOrEval; }
    bool isAsync() const { return m_isAsync; }

    bool hasBytecodeIndex() const { return (m_bytecodeIndex.offset() != UINT_MAX) && !m_isWasmFrame; }
    JSC::BytecodeIndex bytecodeIndex() const
    {
        return m_bytecodeIndex;
    }

    // Returns null if can't retrieve the source positions
    SourcePositions* getSourcePositions();

    bool isWasmFrame() const { return m_isWasmFrame; }
    bool isNative() const
    {
        if (m_isAOTCompiled)
            return (!m_stackFrame->representsHostFunction() && m_stackFrame->isBuiltinFunction()) || !m_stackFrame->hasLineAndColumnInfo();
        return !m_executable;
    }
    bool isEval()
    {
        if (m_isAOTCompiled)
            return m_stackFrame->codeType() == JSC::EvalCode;
        if (m_codeBlock) {
            if (m_codeBlock->codeType() == JSC::EvalCode) {
                return true;
            }
            auto* executable = m_codeBlock->ownerExecutable();
            if (!executable) {
                return false;
            }

            switch (executable->evalContextType()) {
            case JSC::EvalContextType::None: {
                return false;
            }
            case JSC::EvalContextType::FunctionEvalContext:
            case JSC::EvalContextType::InstanceFieldEvalContext:
                return true;
            }
        }

        if (m_callee && m_callee->inherits<JSC::JSFunction>()) {
            auto* function = uncheckedDowncast<JSC::JSFunction>(m_callee);
            if (function->isHostFunction()) {
                return false;
            }
        }

        return false;
    }
    bool isConstructor() const
    {
        if (m_isAOTCompiled)
            return m_stackFrame->isConstructor() && !m_stackFrame->isBuiltinFunction();
        return m_codeBlock && (JSC::CodeSpecializationKind::CodeForConstruct == m_codeBlock->specializationKind());
    }

private:
    ALWAYS_INLINE String retrieveSourceURL();

    /* Regarding real functions (not eval\module\global code), both v8 and JSC seem to follow
     * the same logic, which is to first try the function's "display name", and if it's not defined,
     * the function's name. In JSC, StackFrame::functionName uses JSC::getCalculatedDisplayName,
     * which will internally call the JSFunction\InternalFunction's calculatedDisplayName function.
     * But, those function don't check the function's "name" property if the "display name" isn't defined.
     * See JSFunction::name()'s and InternalFunction::name()'s implementation. According to v8's unit tests,
     * v8 does check the name property in StackFrame::GetFunctionName (see the last part of the
     * "CaptureStackTrace" test in test-api.cc).
     * Thus, we'll reimplement the general flow of JSC::getCalculatedDisplayName and it's internal calls,
     * and just try to use the "name" property when needed, so our lookup will be:
     * "display name" property -> "name" property -> JSFunction\InternalFunction "name" methods.
     */
    ALWAYS_INLINE String retrieveFunctionName();

    bool calculateSourcePositions();
};

class JSCStackTrace {
private:
    WTF::Vector<JSCStackFrame> m_frames;

public:
    JSCStackTrace()
    {
    }

    JSCStackTrace(WTF::Vector<JSCStackFrame>&& frames)
        : m_frames(WTF::move(frames))
    {
    }

    size_t size() const { return m_frames.size(); }
    bool isEmpty() const { return m_frames.isEmpty(); }
    JSCStackFrame& at(size_t i) LIFETIME_BOUND { return m_frames.at(i); }

    WTF::Vector<JSCStackFrame>&& frames() { return WTF::move(m_frames); }

    // Drops private-visibility frames (present when Options::showPrivateScriptsInStackTraces() is on), so the result does not index like existingFrames.
    static JSCStackTrace fromExisting(JSC::VM& vm, const WTF::Vector<JSC::StackFrame>& existingFrames);

    static void getFramesForCaller(JSC::VM& vm, JSC::CallFrame* callFrame, JSC::JSCell* owner, JSC::JSValue caller, WTF::Vector<JSC::StackFrame>& stackTrace, size_t stackTraceLimit);

private:
    JSCStackTrace(WTF::Vector<JSCStackFrame>& frames)
        : m_frames(WTF::move(frames))
    {
    }
};

bool isImplementationVisibilityPrivate(JSC::StackVisitor& visitor);
bool isImplementationVisibilityPrivate(const JSC::StackFrame& frame);

#if ENABLE(AOT)
// The names and positions of such an executable are in a source map that is not shipped with it.
inline bool hasExternalSourceMap()
{
    const JSC::AOT::Image* image = JSC::AOT::Image::current();
    return image && image->isObfuscated();
}

// The file that every compiled frame of the program names in such an executable. The line and column of a frame are a position in the map.
String externalSourceMapFileURL();
// The same file, as a stack trace prints it.
String externalSourceMapDisplayPath();

String sourceURL(const JSC::AOT::TraceFrame&, const JSC::AOT::SourcePosition&);
String displayPath(const JSC::AOT::TraceFrame&, const JSC::AOT::SourcePosition&);
#endif

// The position of a compiled frame was recorded at build time, in the original source or in an external source map: no source map applies to it at run time.
inline bool hasOriginalSourcePosition(const JSC::StackFrame& frame)
{
    if (frame.isCompiledFrame()) [[unlikely]] {
        auto position = frame.compiledPosition();
        return position && (position->source || hasExternalSourceMap());
    }
    return false;
}

// An async function whose code was dropped while it was suspended (old age, Bun.shrink()) still knows its file and where it starts.
JSC::FunctionExecutable* suspendedFunctionWithoutCode(const JSC::StackFrame&);
inline bool hasSourcePosition(const JSC::StackFrame& frame) { return frame.hasLineAndColumnInfo() || suspendedFunctionWithoutCode(frame); }
JSC::LineColumn lineAndColumn(const JSC::StackFrame&);
// Null unless the frame is of evaluated code that has no `//# sourceURL`.
String evalOrigin(const JSC::StackFrame&);

String sourceURL(const JSC::SourceOrigin& origin);
String sourceURL(JSC::SourceProvider* sourceProvider);
String sourceURL(const JSC::SourceCode& sourceCode);
String sourceURL(JSC::CodeBlock* codeBlock);
String sourceURL(JSC::CodeBlock& codeBlock);
String sourceURL(JSC::VM& vm, const JSC::StackFrame& frame);
// The path that stack traces print. In an --aot executable it is relative to the build folder, so no file or module can be found by it.
String displayPath(JSC::VM& vm, const JSC::StackFrame& frame);
String sourceURL(JSC::StackVisitor& visitor);
String sourceURL(JSC::VM& vm, JSC::JSFunction* function);

class FunctionNameFlags {
public:
    static constexpr unsigned None = 0;
    static constexpr unsigned Eval = 1 << 0;
    static constexpr unsigned Constructor = 1 << 1;
    static constexpr unsigned Builtin = 1 << 2;
    static constexpr unsigned Function = 1 << 3;
    static constexpr unsigned AddNewKeyword = 1 << 4;
};

String functionName(JSC::VM& vm, JSC::CodeBlock* codeBlock);
String functionName(JSC::VM& vm, JSC::JSObject* callee);
String functionName(JSC::VM& vm, const JSC::StackFrame& frame, unsigned int* flags);

// Names come from JS. Past `String::MaxLength`, `makeString` calls `CRASH()` and `tryMakeString` returns null.
template<typename... Parts> String makeStringWithFallback(const String& fallback, const Parts&... parts)
{
    String joined = tryMakeString(parts...);
    return joined.isNull() ? fallback : joined;
}

// What V8's CallSiteInfo answers. Neither allocates in the heap nor runs script.
struct FrameNames {
    String typeName;
    String methodName;
    // What is in front of the location. Empty: the location stands alone.
    String displayName;
    String sourceURL;
    String evalOrigin;
    std::optional<uint64_t> promiseIndex;
    bool isEngineBuiltin { false };
};
FrameNames frameNames(JSC::VM&, const JSC::StackFrame&);
// Frames that the same call does not have in Node.js.
bool isFrameOmittedByV8(JSC::VM&, const WTF::Vector<JSC::StackFrame>&, size_t index);

// Node.js calls timers from JavaScript. Here the caller is native, so a frame that holds no cell stands in for it. It is added
// at capture, because a collection may format the stack: by then the limit can differ, and reading it can allocate.
void appendTimerDispatchFrame(JSC::VM&, JSC::JSCell* owner, WTF::Vector<JSC::StackFrame>&, size_t maxToAppend);
inline bool isTimerDispatchFrame(const JSC::StackFrame& frame) { return !frame.callee() && !frame.codeBlock() && frame.thisValue(); }
ASCIILiteral timerDispatchLine(const JSC::StackFrame&);

}
