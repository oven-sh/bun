/**
 * ZigException handling and error processing utilities.
 *
 * This file contains functions for converting JavaScript exceptions to ZigException,
 * processing stack traces, and collecting source lines.
 */
#include "root.h"

#include "JavaScriptCore/ErrorType.h"
#include "JavaScriptCore/TopExceptionScope.h"
#include "JavaScriptCore/Exception.h"
#include "ErrorCode+List.h"
#include "ErrorCode.h"
#include "JavaScriptCore/ThrowScope.h"

#include "JavaScriptCore/JSCast.h"
#include "JavaScriptCore/JSType.h"
#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/JSGlobalObject.h"
#include "headers.h"

#include "BunClientData.h"
#include "WebCoreJSBuiltins.h"

#include "JavaScriptCore/BytecodeIndex.h"
#include "JavaScriptCore/CodeBlock.h"
#include "JavaScriptCore/DeferGCInlines.h"
#include "JavaScriptCore/ErrorInstance.h"
#include "JavaScriptCore/ErrorInstanceInlines.h"
#include "JavaScriptCore/ExceptionScope.h"
#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/JSString.h"
#include "JavaScriptCore/StackFrame.h"
#include "JavaScriptCore/VM.h"
#include "ZigGlobalObject.h"
#include "helpers.h"
#include "JavaScriptCore/JSObjectInlines.h"

#include "wtf/Assertions.h"
#include "wtf/text/OrdinalNumber.h"
#include "wtf/text/StringView.h"
#include "wtf/text/WTFString.h"
#include "wtf/text/StringToIntegerConversion.h"

#include "ErrorStackFrame.h"
#include "ErrorStackTrace.h"
#include "ObjectBindings.h"

#include <JavaScriptCore/VMInlines.h>
#include "wtf-bindings.h"

static WTF::StringView StringView_slice(WTF::StringView sv, unsigned start, unsigned end)
{
    return sv.substring(start, end - start);
}
#include "BunStaticTierFrames.h"
#include "BunStaticTierLikeness.h"

using namespace JSC;
using namespace WebCore;

enum PopulateStackTraceFlags {
    OnlyPosition,
    OnlySourceLines,
};

#define SYNTAX_ERROR_CODE 4

static void populateStackFrameMetadata(JSC::VM& vm, const JSC::StackFrame& stackFrame, ZigStackFrame& frame)
{
    if (stackFrame.isWasmFrame()) {
        frame.code_type = ZigStackFrameCodeWasm;

        auto name = Zig::functionName(vm, stackFrame, nullptr);
        if (!name.isEmpty()) {
            frame.function_name = Bun::toStringRef(name);
        }

        auto sourceURL = Zig::sourceURL(vm, stackFrame);
        if (sourceURL != "[wasm code]"_s) {
            // [wasm code] is a useless source URL, so we don't bother to set it.
            // It is the default value JSC returns.
            frame.source_url = Bun::toStringRef(sourceURL);
        }
        return;
    }

    frame.source_url = Bun::toStringRef(Zig::displayPath(vm, stackFrame));
    auto m_codeBlock = stackFrame.codeBlock();
    if (m_codeBlock) {
        switch (m_codeBlock->codeType()) {
        case JSC::EvalCode: {
            frame.code_type = ZigStackFrameCodeEval;
            return;
        }
        case JSC::ModuleCode: {
            frame.code_type = ZigStackFrameCodeModule;
            return;
        }
        case JSC::GlobalCode: {
            frame.code_type = ZigStackFrameCodeGlobal;
            return;
        }
        case JSC::FunctionCode: {
            frame.code_type = !m_codeBlock->isConstructor() ? ZigStackFrameCodeFunction : ZigStackFrameCodeConstructor;
            break;
        }
        default:
            ASSERT_NOT_REACHED();
        }
    } else if (stackFrame.isCompiledFrame() && stackFrame.hasLineAndColumnInfo()) [[unlikely]] {
        switch (stackFrame.codeType()) {
        case JSC::EvalCode:
            frame.code_type = ZigStackFrameCodeEval;
            return;
        case JSC::ModuleCode:
            frame.code_type = ZigStackFrameCodeModule;
            return;
        case JSC::GlobalCode:
            frame.code_type = ZigStackFrameCodeGlobal;
            return;
        case JSC::FunctionCode:
            frame.code_type = !stackFrame.isConstructor() ? ZigStackFrameCodeFunction : ZigStackFrameCodeConstructor;
            break;
        }
    } else if (Zig::suspendedFunctionWithoutCode(stackFrame)) [[unlikely]] {
        frame.code_type = ZigStackFrameCodeFunction;
    }

    WTF::String functionName = Zig::functionName(vm, stackFrame, nullptr);
    if (!functionName.isEmpty())
        frame.function_name = Bun::toStringRef(functionName);

    frame.is_async = stackFrame.isAsyncFrame();
}

static void populateStackFramePosition(const JSC::StackFrame& stackFrame, Bun::OwnedString* source_lines,
    OrdinalNumber* source_line_numbers, uint8_t source_lines_count,
    ZigStackFramePosition& position, RefPtr<JSC::SourceProvider>& referenced_source_provider, PopulateStackTraceFlags flags)
{
#if ENABLE(AOT)
    if (stackFrame.isCompiledFrame()) [[unlikely]] {
        if (auto reported = stackFrame.compiledPosition(); reported && stackFrame.hasLineAndColumnInfo()) {
            position.line_zero_based = OrdinalNumber::fromOneBasedInt(reported->startOfExpression().line).zeroBasedInt();
            position.column_zero_based = OrdinalNumber::fromOneBasedInt(reported->startOfExpression().column).zeroBasedInt();
            position.byte_position = -1;
        }
        return;
    }
#endif
    auto code = stackFrame.codeBlock();
    if (!code) {
        if (Zig::suspendedFunctionWithoutCode(stackFrame)) {
            auto lineColumn = Zig::lineAndColumn(stackFrame);
            position.line_zero_based = OrdinalNumber::fromOneBasedInt(lineColumn.line).zeroBasedInt();
            position.column_zero_based = OrdinalNumber::fromOneBasedInt(lineColumn.column).zeroBasedInt();
            position.byte_position = -1;
        }
        return;
    }

    auto* provider = code->source().provider();
    if (!provider) [[unlikely]]
        return;
    // Make sure the range is valid:
    // https://github.com/oven-sh/bun/issues/6951
    WTF::StringView sourceString = provider->source();
    if (sourceString.isNull()) [[unlikely]]
        return;

    if (!stackFrame.hasBytecodeIndex()) {
        if (stackFrame.hasLineAndColumnInfo()) {
            auto lineColumn = stackFrame.computeLineAndColumn();
            position.line_zero_based = OrdinalNumber::fromOneBasedInt(lineColumn.line).zeroBasedInt();
            position.column_zero_based = OrdinalNumber::fromOneBasedInt(lineColumn.column).zeroBasedInt();
        }

        position.byte_position = -1;
        return;
    }

    auto location = Bun::getAdjustedPositionForBytecode(code, stackFrame.bytecodeIndex());
    memcpy(&position, &location, sizeof(ZigStackFramePosition));
    if (flags == PopulateStackTraceFlags::OnlyPosition)
        return;
    if (location.byte_position < 0 || static_cast<unsigned>(location.byte_position) > sourceString.length())
        return;

    if (source_lines_count > 1 && source_lines != nullptr && sourceString.is8Bit() && !sourceString.isEmpty()) {
        unsigned int maxSearch = sourceString.length();

        // Search for the beginning of the line. byte_position equals the source length when the expression ends at the end of the source.
        unsigned int lineStart = std::min<unsigned int>(location.byte_position, maxSearch - 1);
        while (lineStart > 0 && sourceString[lineStart] != '\n') {
            lineStart--;
        }

        // Search for the end of the line
        unsigned int lineEnd = location.byte_position;
        while (lineEnd < maxSearch && sourceString[lineEnd] != '\n') {
            lineEnd++;
        }

        const unsigned char* bytes = byteCast<uint8_t>(sourceString.span8().data());

        // Most of the time, when you look at a stack trace, you want a couple lines above.

        // It is key to not clone this data because source code strings are large.
        // Usage of toStringView (non-owning) is safe as we ref the provider.
        referenced_source_provider = provider;
        source_lines[0] = Bun::OwnedString::adopt(Bun::toStringView(sourceString.substring(lineStart, lineEnd - lineStart)));
        source_line_numbers[0] = location.line();

        if (lineStart > 0) {
            auto byte_offset_in_source_string = lineStart - 1;
            uint8_t source_line_i = 1;
            auto remaining_lines_to_grab = source_lines_count - 1;

            {
                // This should probably be code points instead of newlines
                while (byte_offset_in_source_string > 0 && bytes[byte_offset_in_source_string] != '\n') {
                    byte_offset_in_source_string--;
                }

                byte_offset_in_source_string -= byte_offset_in_source_string > 0;
            }

            while (byte_offset_in_source_string > 0 && remaining_lines_to_grab > 0) {
                unsigned int end_of_line_offset = byte_offset_in_source_string;

                // This should probably be code points instead of newlines
                while (byte_offset_in_source_string > 0 && bytes[byte_offset_in_source_string] != '\n') {
                    byte_offset_in_source_string--;
                }

                // We are at the beginning of the line
                source_lines[source_line_i] = Bun::OwnedString::adopt(Bun::toStringView(sourceString.substring(byte_offset_in_source_string, end_of_line_offset - byte_offset_in_source_string + 1)));

                source_line_numbers[source_line_i] = location.line().fromZeroBasedInt(location.line().zeroBasedInt() - source_line_i);
                source_line_i++;

                remaining_lines_to_grab--;

                byte_offset_in_source_string -= byte_offset_in_source_string > 0;
            }
        }
    }
}

static void populateStackFrame(JSC::VM& vm, ZigStackTrace& trace, const JSC::StackFrame& stackFrame,
    ZigStackFrame& frame, bool is_top, RefPtr<JSC::SourceProvider>& referenced_source_provider, PopulateStackTraceFlags flags)
{
    if (flags == PopulateStackTraceFlags::OnlyPosition) {
        populateStackFrameMetadata(vm, stackFrame, frame);
        populateStackFramePosition(stackFrame, nullptr,
            nullptr,
            0, frame.position, referenced_source_provider, flags);
        if (Zig::hasOriginalSourcePosition(stackFrame))
            frame.remapped = true;
    } else if (flags == PopulateStackTraceFlags::OnlySourceLines) {
        populateStackFramePosition(stackFrame, is_top ? trace.source_lines_ptr : nullptr,
            is_top ? trace.source_lines_numbers : nullptr,
            is_top ? trace.source_lines_to_collect : 0, frame.position, referenced_source_provider, flags);
    }
}

class V8StackTraceIterator {
public:
    class StackFrame {
    public:
        StringView functionName {};
        StringView sourceURL {};
        WTF::OrdinalNumber lineNumber = WTF::OrdinalNumber::fromZeroBasedInt(0);
        WTF::OrdinalNumber columnNumber = WTF::OrdinalNumber::fromZeroBasedInt(0);

        bool isConstructor = false;
        bool isGlobalCode = false;
        bool isFunction = false;
        bool isAsync = false;
    };

    WTF::StringView stack;
    unsigned int offset = 0;

    V8StackTraceIterator(WTF::StringView stack_)
        : stack(stack_)
    {
    }

    static bool endsWithLineAndColumn(StringView line)
    {
        size_t end = line.length();
        for (int i = 0; i < 2; ++i) {
            size_t start = end;
            while (start && isASCIIDigit(line[start - 1]))
                --start;
            if (start == end || start < 2 || line[start - 1] != ':')
                return false;
            end = start - 1;
        }
        return true;
    }

    bool parseFrame(StackFrame& frame)
    {

        if (offset >= stack.length())
            return false;

        auto start = stack.find("\n    at "_s, offset);

        if (start == WTF::notFound) {
            offset = stack.length();
            return false;
        }

        start += 8;
        auto end = stack.find("\n"_s, start);

        if (end == WTF::notFound) {
            offset = stack.length();
            end = offset;
        }

        if (start >= end || start == WTF::notFound) {
            return false;
        }

        StringView line = stack.substring(start, end - start);
        offset = end;

        // A path can have parentheses of its own. The location is in parentheses only if the line ends with one,
        // and they open after the function's name.
        auto closingParentheses = line.endsWith(')') ? line.length() - 1 : WTF::notFound;
        auto openingParentheses = closingParentheses == WTF::notFound ? WTF::notFound : line.find(" ("_s);
        if (openingParentheses != WTF::notFound)
            openingParentheses++;

        if (openingParentheses == WTF::notFound || closingParentheses == WTF::notFound) {
            // Special case: "unknown" frames don't have parentheses but are valid
            // These appear in stack traces from certain error paths
            if (line == "unknown"_s) {
                frame.sourceURL = line;
                frame.functionName = StringView();
                return true;
            }

            // The code of a module or a script has no name, and so no parentheses around its location.
            if (!endsWithLineAndColumn(line) && !(line.contains(':') && Bun__StaticTier__hasFrames())) {
                offset = stack.length();
                return false;
            }
            openingParentheses = WTF::notFound;
            if (line.startsWith("async "_s)) {
                frame.isAsync = true;
                line = line.substring(6);
            }
        }

        bool hasParentheses = openingParentheses != WTF::notFound;
        auto lineInner = hasParentheses ? StringView_slice(line, openingParentheses + 1, closingParentheses) : line;

        {
            auto marker1 = 0;
            auto marker2 = lineInner.find(':', marker1);

            if (marker2 == WTF::notFound) {
                frame.sourceURL = lineInner;
                goto done_block;
            }

            auto marker3 = lineInner.find(':', marker2 + 1);
            if (marker3 == WTF::notFound) {
                // /path/to/file.js:
                // /path/to/file.js:1
                // node:child_process
                // C:\Users\chloe\bun\file.js

                marker3 = lineInner.length();

                auto segment1 = StringView_slice(lineInner, marker1, marker2);
                auto segment2 = StringView_slice(lineInner, marker2 + 1, marker3);

                if (auto int1 = WTF::parseIntegerAllowingTrailingJunk<unsigned int>(segment2)) {
                    frame.sourceURL = segment1;
                    frame.lineNumber = WTF::OrdinalNumber::fromOneBasedInt(int1.value());
                } else {
                    frame.sourceURL = StringView_slice(lineInner, marker1, marker3);
                }
                goto done_block;
            }

            // /path/to/file.js:1:
            // /path/to/file.js:1:2
            // node:child_process:1:2
            // C:\Users\chloe\bun\file.js:
            // C:\Users\chloe\bun\file.js:1
            // C:\Users\chloe\bun\file.js:1:2

            while (true) {
                auto newcolon = lineInner.find(':', marker3 + 1);
                if (newcolon == WTF::notFound)
                    break;
                marker2 = marker3;
                marker3 = newcolon;
            }

            auto marker4 = lineInner.length();

            auto segment1 = StringView_slice(lineInner, marker1, marker2);
            auto segment2 = StringView_slice(lineInner, marker2 + 1, marker3);
            auto segment3 = StringView_slice(lineInner, marker3 + 1, marker4);

            if (auto int1 = WTF::parseIntegerAllowingTrailingJunk<unsigned int>(segment2)) {
                if (auto int2 = WTF::parseIntegerAllowingTrailingJunk<unsigned int>(segment3)) {
                    frame.sourceURL = segment1;
                    frame.lineNumber = WTF::OrdinalNumber::fromOneBasedInt(int1.value());
                    frame.columnNumber = WTF::OrdinalNumber::fromOneBasedInt(int2.value());
                } else {
                    frame.sourceURL = segment1;
                    frame.lineNumber = WTF::OrdinalNumber::fromOneBasedInt(int1.value());
                }
            } else {
                if (auto int2 = WTF::parseIntegerAllowingTrailingJunk<unsigned int>(segment3)) {
                    frame.sourceURL = StringView_slice(lineInner, marker1, marker3);
                    frame.lineNumber = WTF::OrdinalNumber::fromOneBasedInt(int2.value());
                } else {
                    frame.sourceURL = StringView_slice(lineInner, marker1, marker4);
                }
            }
        }
    done_block:

        StringView functionName = hasParentheses ? line.substring(0, openingParentheses - 1) : StringView();

        if (!hasParentheses) {
            frame.isGlobalCode = true;
        } else if (functionName == "global code"_s) {
            functionName = StringView();
            frame.isGlobalCode = true;
        } else {
            frame.isFunction = true;
        }

        if (functionName.startsWith("async "_s)) {
            frame.isAsync = true;
            functionName = functionName.substring(6);
        }

        if (functionName.startsWith("new "_s)) {
            frame.isConstructor = true;
            functionName = functionName.substring(4);
        }

        if (functionName == "<anonymous>"_s) {
            functionName = StringView();
        }

        frame.functionName = functionName;

        return true;
    }

    void forEachFrame(const WTF::Function<void(const V8StackTraceIterator::StackFrame&, bool&)> callback)
    {
        bool stop = false;
        while (!stop) {
            StackFrame frame;
            if (!parseFrame(frame))
                break;
            callback(frame, stop);
        }
    }
};

static void populateStackTraceFromText(StringView stack, ZigStackTrace& trace, bool hidesTicks = false)
{
    V8StackTraceIterator iterator(stack);
    const uint8_t frame_count = trace.frames_cap;

    trace.frames_len = 0;

    iterator.forEachFrame([&](const V8StackTraceIterator::StackFrame& frame, bool& stop) -> void {
        // As populateStackTrace would.
        if (Bun__StaticTier__hasFrames() && (frame.sourceURL.isEmpty() || frame.sourceURL == "unknown"_s))
            return;
        // See is_noisy_builtin.
        if (hidesTicks && frame.sourceURL == "native"_s && frame.functionName == "processTicksAndRejections"_s)
            return;
        ASSERT(trace.frames_len < frame_count);
        auto& current = trace.frames_ptr[trace.frames_len];
        current = {};

        String functionName = frame.functionName.toString();
        String sourceURL = frame.sourceURL.toString();
        current.function_name = Bun::toStringRef(functionName);
        current.source_url = Bun::toStringRef(sourceURL);
        current.position.line_zero_based = frame.lineNumber.zeroBasedInt();
        current.position.column_zero_based = frame.columnNumber.zeroBasedInt();

        current.remapped = true;
        current.is_async = frame.isAsync;

        if (frame.isConstructor) {
            current.code_type = ZigStackFrameCodeConstructor;
        } else if (frame.isGlobalCode) {
            current.code_type = ZigStackFrameCodeGlobal;
        } else if (frame.isFunction) {
            current.code_type = ZigStackFrameCodeFunction;
        }

        trace.frames_len += 1;

        stop = trace.frames_len >= frame_count;
    });
}

extern "C" void ZigStackTrace__populateFromText(const StringView& stack, ZigStackTrace& trace)
{
    populateStackTraceFromText(stack, trace);
}

static void populateStackTrace(JSC::VM& vm, const WTF::Vector<JSC::StackFrame>& frames, ZigStackTrace& trace, PopulateStackTraceFlags flags)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (flags == PopulateStackTraceFlags::OnlyPosition) {
        uint8_t frame_i = 0;
        size_t stack_frame_i = 0;
        const size_t total_frame_count = frames.size();
        const uint8_t frame_count = total_frame_count < trace.frames_cap ? total_frame_count : trace.frames_cap;

        while (frame_i < frame_count && stack_frame_i < total_frame_count) {
            // Skip native frames
            while (stack_frame_i < total_frame_count && !Zig::hasSourcePosition(frames.at(stack_frame_i)) && !(frames.at(stack_frame_i).isWasmFrame())) {
                stack_frame_i++;
            }
            if (stack_frame_i >= total_frame_count)
                break;

            ZigStackFrame& frame = trace.frames_ptr[frame_i];
            frame.jsc_stack_frame_index = static_cast<int32_t>(stack_frame_i);
            populateStackFrame(vm, trace, frames[stack_frame_i], frame, frame_i == 0, trace.referenced_source_provider, flags);
            RETURN_IF_EXCEPTION(scope, );
            stack_frame_i++;
            frame_i++;
        }
        trace.frames_len = frame_i;
    } else if (flags == PopulateStackTraceFlags::OnlySourceLines) {
        for (uint8_t i = 0; i < trace.frames_len; i++) {
            ZigStackFrame& frame = trace.frames_ptr[i];
            if (frame.jsc_stack_frame_index < 0 || static_cast<size_t>(frame.jsc_stack_frame_index) >= frames.size())
                continue;
            populateStackFrame(vm, trace, frames[frame.jsc_stack_frame_index], frame, i == 0, trace.referenced_source_provider, flags);
            RETURN_IF_EXCEPTION(scope, );
        }
    }
}

static JSC::JSValue getNonObservable(JSC::VM& vm, JSC::JSGlobalObject* global, JSC::JSObject* obj, const JSC::PropertyName& propertyName)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    PropertySlot slot = PropertySlot(obj, PropertySlot::InternalMethodType::VMInquiry, &vm);
    bool hasProperty = obj->getNonIndexPropertySlot(global, propertyName, slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (hasProperty) {
        if (slot.isAccessor()) {
            return {};
        }

        JSValue value = slot.getValue(global, propertyName);
        RETURN_IF_EXCEPTION(scope, {});
        if (!value || value.isUndefinedOrNull()) {
            return {};
        }
        return value;
    }
    return {};
}

static size_t nextFrameWithPosition(std::span<const JSC::StackFrame> frames, size_t index)
{
    while (index < frames.size() && !Zig::hasSourcePosition(frames[index]))
        ++index;
    return index;
}

static bool isSameFunction(JSC::VM& vm, const JSC::StackFrame& a, const JSC::StackFrame& b)
{
    if (a.sourceID() != b.sourceID())
        return false;
    if (a.codeBlock() && b.codeBlock())
        return a.ownerExecutable() == b.ownerExecutable();
    return a.functionName(vm) == b.functionName(vm);
}

static bool isThrownWhereItWasMade(JSC::VM& vm, std::span<const JSC::StackFrame> thrown, std::span<const JSC::StackFrame> made, bool comparesPositionOfTop = false)
{
    size_t i = nextFrameWithPosition(thrown, 0);
    size_t j = nextFrameWithPosition(made, 0);
    for (bool isTop = true; j < made.size(); isTop = false) {
        if (i >= thrown.size() || !isSameFunction(vm, thrown[i], made[j]))
            return false;
        if (!isTop || comparesPositionOfTop) {
            auto a = thrown[i].computeLineAndColumn();
            auto b = made[j].computeLineAndColumn();
            if (a.line != b.line || a.column != b.column)
                return false;
        }
        i = nextFrameWithPosition(thrown, i + 1);
        j = nextFrameWithPosition(made, j + 1);
    }
    return true;
}

static bool topFrameIsInString(JSC::VM& vm, const JSC::StackFrame& top, const WTF::String& stack)
{
    bool isInString = false;
    bool isFunction = true;
    if (auto* codeBlock = top.codeBlock())
        isFunction = codeBlock->codeType() == JSC::FunctionCode;
    else if (top.isCompiledFrame() && top.hasLineAndColumnInfo())
        isFunction = top.codeType() == JSC::FunctionCode;
    V8StackTraceIterator iterator(stack);
    iterator.forEachFrame([&](const V8StackTraceIterator::StackFrame& frame, bool& stop) -> void {
        bool isSameName = isFunction ? frame.functionName == top.functionName(vm) : frame.isGlobalCode;
        isInString = isSameName && frame.sourceURL == top.sourceURL(vm);
        stop = true;
    });
    return isInString;
}

// The frames to print for an exception that nothing caught. An error that is thrown again where it was not made, as a
// listener's is behind a tick, has been given a new stack by that throw, which says nothing of where it came from:
// null then stands for the text of its `stack`.
static const Vector<JSC::StackFrame>* framesOfException(JSC::VM& vm, JSC::JSGlobalObject* global, JSC::Exception* exception, JSC::ErrorInstance* error)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    const auto& thrown = exception->stackForReporting(vm);
    JSC::DeferGC deferGC(vm);
    if (auto* made = error->stackTrace(); made && !made->isEmpty())
        return isThrownWhereItWasMade(vm, thrown.span(), made->span()) ? &thrown : made;
    size_t top = nextFrameWithPosition(thrown.span(), 0);
    if (top >= thrown.size())
        return &thrown;
    JSC::JSValue stack = getNonObservable(vm, global, error, JSC::Identifiers::stackAtom());
    if (scope.exception()) [[unlikely]] {
        (void)scope.clearExceptionExceptTermination();
        return &thrown;
    }
    if (!stack || !stack.isString())
        return &thrown;
    String text = stack.toWTFString(global);
    if (scope.exception()) [[unlikely]] {
        (void)scope.clearExceptionExceptTermination();
        return &thrown;
    }
    return topFrameIsInString(vm, thrown[top], text) ? &thrown : nullptr;
}

// Whether a stack is all that is left of the other where the functions on top of that are taken away: the one of a throw of
// what a function that it called has made, or the one of an error whose constructor was told to leave frames out.
static bool isSameStackFurtherUp(JSC::VM& vm, std::span<const JSC::StackFrame> thrown, std::span<const JSC::StackFrame> made)
{
    size_t top = nextFrameWithPosition(made, 0);
    for (size_t i = nextFrameWithPosition(made, top + 1); i < made.size(); i = nextFrameWithPosition(made, i + 1)) {
        if (isThrownWhereItWasMade(vm, thrown, made.subspan(i)))
            return true;
    }
    if (top >= made.size())
        return false;
    for (size_t i = nextFrameWithPosition(thrown, 0); i < thrown.size(); i = nextFrameWithPosition(thrown, i + 1)) {
        if (isThrownWhereItWasMade(vm, thrown.subspan(i), made, true))
            return true;
    }
    return false;
}

// An error that a program keeps, and throws somewhere else, is printed with the frames of that throw as well.
static void appendFramesOfThrow(JSC::VM& vm, const Vector<JSC::StackFrame>& thrown, ZigStackTrace& trace)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    for (const auto& stackFrame : thrown) {
        if (trace.frames_len >= trace.frames_cap)
            return;
        if (!Zig::hasSourcePosition(stackFrame))
            continue;
        String path = Zig::displayPath(vm, stackFrame);
        if (path.isEmpty() || path.startsWith("node:"_s) || path.startsWith("internal:"_s) || path.startsWith("bun:"_s))
            continue;
        ZigStackFrame& frame = trace.frames_ptr[trace.frames_len];
        populateStackFrame(vm, trace, stackFrame, frame, false, trace.referenced_source_provider, PopulateStackTraceFlags::OnlyPosition);
        RETURN_IF_EXCEPTION(scope, );
        frame.is_of_throw = true;
        ++trace.frames_len;
    }
}

__attribute__((minsize)) static void fromErrorInstance(ZigException& except, JSC::JSGlobalObject* global,
    JSC::ErrorInstance* err, const Vector<JSC::StackFrame>* stackTrace,
    JSC::JSValue val, PopulateStackTraceFlags flags, const Vector<JSC::StackFrame>* framesWithoutText = nullptr, bool hasFrames = false)
{
    JSC::JSObject* obj = dynamicDowncast<JSC::JSObject>(val);
    auto& vm = JSC::getVM(global);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    bool getFromSourceURL = false;
    if (hasFrames) {
        // The caller has populated the stack.
    } else if (Bun__StaticTier__hasFrames()) [[unlikely]] {
        getFromSourceURL = true;
        JSC::JSValue likeness = Bun::likenessOf(global, err);
        if (!scope.clearExceptionExceptTermination())
            return;
        if (auto* copy = likeness ? dynamicDowncast<JSC::ErrorInstance>(likeness) : nullptr)
            obj = err = copy;

    } else if (stackTrace != nullptr && stackTrace->size() > 0) {
        populateStackTrace(vm, *stackTrace, except.stack, flags);
        RETURN_IF_EXCEPTION(scope, );

    } else if (err->stackTrace() != nullptr && err->stackTrace()->size() > 0) {
        except.stack.frames_source = ZigStackTraceSource::Error;
        populateStackTrace(vm, *err->stackTrace(), except.stack, flags);
        RETURN_IF_EXCEPTION(scope, );

    } else {
        getFromSourceURL = true;
    }
    except.type = (unsigned char)err->errorType();
    if (err->isStackOverflowError()) {
        except.type = 253;
    }
    if (err->isOutOfMemoryError()) {
        except.type = 8;
    }
    if (except.type == SYNTAX_ERROR_CODE) {
        except.message = Bun::toStringRef(err->sanitizedMessageString(global));
    } else {
        // This one intentionally calls getters.
        JSC::JSValue message = obj->getIfPropertyExists(global, JSC::Identifiers::messageAtom());
        if (scope.exception()) [[unlikely]] {
            if (!scope.clearExceptionExceptTermination())
                return;
            message = {};
        }
        if (message) {
            except.message = Bun::toStringRef(global, message);
            if (!scope.clearExceptionExceptTermination()) [[unlikely]]
                return;
        } else {
            except.message = Bun::toStringRef(err->sanitizedMessageString(global));
        }
    }

    if (!scope.clearExceptionExceptTermination()) [[unlikely]] {
        return;
    }

    except.name = Bun::toStringRef(err->sanitizedNameString(global));
    if (!scope.clearExceptionExceptTermination()) [[unlikely]] {
        return;
    }

    except.runtime_type = err->runtimeTypeForCause();

    const auto& names = builtinNames(vm);
    if (except.type != SYNTAX_ERROR_CODE) {

        JSC::JSValue syscall = getNonObservable(vm, global, obj, names.syscallPublicName());
        if (!scope.clearExceptionExceptTermination()) [[unlikely]]
            return;
        if (syscall) {
            if (syscall.isString()) {
                except.syscall = Bun::toStringRef(global, syscall);
                if (!scope.clearExceptionExceptTermination()) [[unlikely]]
                    return;
            }
        }

        JSC::JSValue code = getNonObservable(vm, global, obj, names.codePublicName());
        if (!scope.clearExceptionExceptTermination()) [[unlikely]]
            return;
        if (code) {
            if (code.isString() || code.isNumber()) {
                except.system_code = Bun::toStringRef(global, code);
                if (!scope.clearExceptionExceptTermination()) [[unlikely]]
                    return;
            }
        }

        JSC::JSValue path = getNonObservable(vm, global, obj, names.pathPublicName());
        if (!scope.clearExceptionExceptTermination()) [[unlikely]]
            return;
        if (path) {
            if (path.isString()) {
                except.path = Bun::toStringRef(global, path);
                if (!scope.clearExceptionExceptTermination()) [[unlikely]]
                    return;
            }
        }

        JSC::JSValue fd = getNonObservable(vm, global, obj, names.fdPublicName());
        if (!scope.clearExceptionExceptTermination()) [[unlikely]]
            return;
        if (fd) {
            if (fd.isNumber()) {
                except.fd = JSC::toInt32(fd.asNumber());
            }
        }

        JSC::JSValue errno_ = getNonObservable(vm, global, obj, names.errnoPublicName());
        if (!scope.clearExceptionExceptTermination()) [[unlikely]]
            return;
        if (errno_) {
            if (errno_.isNumber()) {
                except.errno_ = JSC::toInt32(errno_.asNumber());
            }
        }
    }

    if (getFromSourceURL) {

        // we don't want to serialize JSC::StackFrame longer than we need to
        // so in this case, we parse the stack trace as a string

        // This one intentionally calls getters.
        JSC::JSValue stackValue = obj->getIfPropertyExists(global, JSC::Identifiers::stackAtom());
        if (!scope.clearExceptionExceptTermination()) [[unlikely]]
            return;
        if (stackValue) {
            // Prevent infinite recursion if stack property is the error object itself
            if (stackValue == val) {
                return;
            }
            if (stackValue.isString()) {
                WTF::String stack = stackValue.toWTFString(global);
                if (!scope.clearExceptionExceptTermination()) [[unlikely]] {
                    return;
                }
                if (!stack.isEmpty()) {
                    populateStackTraceFromText(stack, except.stack, Bun__StaticTier__hasFrames());

                    if (except.stack.frames_len > 0) {
                        getFromSourceURL = false;
                        except.remapped = true;
                    }
                }
            }
        }
    }

    if (except.stack.frames_len == 0 && framesWithoutText) {
        except.stack.frames_source = ZigStackTraceSource::Throw;
        populateStackTrace(vm, *framesWithoutText, except.stack, flags);
        RETURN_IF_EXCEPTION(scope, );
    }

    if (except.stack.frames_len == 0 && getFromSourceURL) {
        JSC::JSValue sourceURL = getNonObservable(vm, global, obj, JSC::Identifiers::sourceURLAtom());
        if (!scope.clearExceptionExceptTermination()) [[unlikely]]
            return;
        if (sourceURL) {
            if (sourceURL.isString()) {
                except.stack.frames_ptr[0].source_url = Bun::toStringRef(global, sourceURL);
                if (!scope.clearExceptionExceptTermination()) [[unlikely]]
                    return;

                // Take care not to make these getter calls observable.

                JSC::JSValue column = getNonObservable(vm, global, obj, JSC::Identifiers::columnAtom());
                if (!scope.clearExceptionExceptTermination()) [[unlikely]]
                    return;
                if (column) {
                    if (column.isNumber()) {
                        except.stack.frames_ptr[0].position.column_zero_based = OrdinalNumber::fromOneBasedInt(JSC::toInt32(column.asNumber())).zeroBasedInt();
                    }
                }

                JSC::JSValue line = getNonObservable(vm, global, obj, JSC::Identifiers::lineAtom());
                if (!scope.clearExceptionExceptTermination()) [[unlikely]]
                    return;
                if (line) {
                    if (line.isNumber()) {
                        except.stack.frames_ptr[0].position.line_zero_based = OrdinalNumber::fromOneBasedInt(JSC::toInt32(line.asNumber())).zeroBasedInt();

                        JSC::JSValue lineText = getNonObservable(vm, global, obj, builtinNames(vm).lineTextPublicName());
                        if (!scope.clearExceptionExceptTermination()) [[unlikely]]
                            return;
                        if (lineText) {
                            if (lineText.isString()) {
                                auto str = asString(lineText)->value(global);
                                RETURN_IF_EXCEPTION(scope, );
                                except.stack.source_lines_ptr[0] = Bun::toStringRef(str->get());
                                except.stack.source_lines_numbers[0] = except.stack.frames_ptr[0].position.line();
                                except.stack.source_lines_len = 1;
                                except.remapped = true;
                            }
                        }
                    }
                }
            }

            {
                except.stack.frames_len = 1;
                PropertySlot slot = PropertySlot(obj, PropertySlot::InternalMethodType::VMInquiry, &vm);
                except.stack.frames_ptr[0].remapped = obj->getNonIndexPropertySlot(global, names.originalLinePublicName(), slot);
                if (!scope.clearExceptionExceptTermination()) [[unlikely]]
                    return;
            }
        }
    }
}

void exceptionFromString(ZigException& except, JSC::JSValue value, JSC::JSGlobalObject* global)
{
    auto& vm = JSC::getVM(global);
    if (vm.hasPendingTerminationException()) [[unlikely]] {
        return;
    }

    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    // Fallback case for when it's a user-defined ErrorLike-object that doesn't inherit from
    // ErrorInstance
    if (JSC::JSObject* obj = dynamicDowncast<JSC::JSObject>(value)) {
        auto name_value = obj->getIfPropertyExists(global, JSC::Identifiers::nameAtom());
        if (scope.exception()) [[unlikely]] {
            scope.clearExceptionExceptTermination();
        }
        if (name_value) {
            if (name_value.isString()) {
                WTF::String name_str = name_value.toWTFString(global);
                RETURN_IF_EXCEPTION(scope, );
                except.name = Bun::toStringRef(name_str);
                if (name_str == "Error"_s) {
                    except.type = JSErrorCodeError;
                } else if (name_str == "EvalError"_s) {
                    except.type = JSErrorCodeEvalError;
                } else if (name_str == "RangeError"_s) {
                    except.type = JSErrorCodeRangeError;
                } else if (name_str == "ReferenceError"_s) {
                    except.type = JSErrorCodeReferenceError;
                } else if (name_str == "SyntaxError"_s) {
                    except.type = JSErrorCodeSyntaxError;
                } else if (name_str == "TypeError"_s) {
                    except.type = JSErrorCodeTypeError;
                } else if (name_str == "URIError"_s) {
                    except.type = JSErrorCodeURIError;
                } else if (name_str == "AggregateError"_s) {
                    except.type = JSErrorCodeAggregateError;
                }
            }
        }

        auto message = obj->getIfPropertyExists(global, JSC::Identifiers::messageAtom());
        if (scope.exception()) [[unlikely]] {
            scope.clearExceptionExceptTermination();
        }
        if (message) {
            if (message.isString()) {
                except.message = Bun::toStringRef(message.toWTFString(global));
                RETURN_IF_EXCEPTION(scope, );
            }
        }

        if (except.stack.frames_len == 0) {
            auto sourceURL = obj->getIfPropertyExists(global, JSC::Identifiers::sourceURLAtom());
            if (scope.exception()) [[unlikely]] {
                scope.clearExceptionExceptTermination();
            }
            if (sourceURL) {
                if (sourceURL.isString()) {
                    except.stack.frames_ptr[0].source_url = Bun::toStringRef(sourceURL.toWTFString(global));
                    except.stack.frames_len = 1;
                }
            }

            if (scope.exception()) [[unlikely]] {
                scope.clearExceptionExceptTermination();
            }

            auto line = obj->getIfPropertyExists(global, JSC::Identifiers::lineAtom());
            if (scope.exception()) [[unlikely]] {
                scope.clearExceptionExceptTermination();
            }
            if (line) {
                if (line.isNumber()) {
                    except.stack.frames_ptr[0].position.line_zero_based = OrdinalNumber::fromOneBasedInt(JSC::toInt32(line.asNumber())).zeroBasedInt();

                    // TODO: don't sourcemap it twice
                    auto originalLine = obj->getIfPropertyExists(global, builtinNames(vm).originalLinePublicName());
                    if (scope.exception()) [[unlikely]] {
                        scope.clearExceptionExceptTermination();
                    }
                    if (originalLine) {
                        if (originalLine.isNumber()) {
                            except.stack.frames_ptr[0].position.line_zero_based = OrdinalNumber::fromOneBasedInt(JSC::toInt32(originalLine.asNumber())).zeroBasedInt();
                        }
                    }
                    except.stack.frames_len = 1;
                }
            }
        }

        if (scope.exception()) [[unlikely]] {
            scope.clearExceptionExceptTermination();
        }

        return;
    }

    if (value.isCell()) {
        // This code is mostly here for debugging purposes if this spot is reached.
        JSCell* cell = value.asCell();
        auto type = cell->type();

        switch (type) {
        case JSC::SymbolType: {
            auto* symbol = asSymbol(cell);
            auto& uid = symbol->uid();
            if (uid.isNullSymbol() || uid.isEmpty()) {
                except.message = Bun::OwnedString::adopt(BunStringEmpty);
            } else {
                except.message = Bun::toStringRef(WTF::String(static_cast<WTF::StringImpl&>(uid)));
            }
            return;
        }

        default: {
            break;
        }
        }
    }

    WTF::String str = value.toWTFString(global);
    if (scope.exception()) [[unlikely]] {
        scope.clearExceptionExceptTermination();
        return;
    }

    except.message = Bun::toStringRef(str);
}

extern "C" void JSC__Exception__getStackTrace(JSC::Exception* arg0, JSC::JSGlobalObject* global, ZigStackTrace* trace)
{
    populateStackTrace(arg0->vm(), arg0->stackForReporting(arg0->vm()), *trace, PopulateStackTraceFlags::OnlyPosition);
}

static void toZigException(JSC::JSValue value, JSC::JSGlobalObject* global, ZigException* exception)
{
    if (value == JSC::JSValue {}) {
        exception->type = JSErrorCodeError;
        exception->name = Bun::toStringRef("Error"_s);
        exception->message = Bun::toStringRef("Unknown error"_s);
        return;
    }

    if (value.classInfoOrNull() == JSC::Exception::info()) {
        auto* jscException = uncheckedDowncast<JSC::Exception>(value);
        JSValue unwrapped = jscException->value();

        if (JSC::ErrorInstance* error = dynamicDowncast<JSC::ErrorInstance>(unwrapped)) {
            auto& vm = global->vm();
            auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
            const auto& thrown = jscException->stackForReporting(vm);
            bool hasFrames = false;
            bool isThrownElsewhere = false;
            // The frames of the static tier are only in the text of the stack.
            if (!Bun__StaticTier__hasFrames()) [[likely]] {
                // The frames of an error go away when one of its properties is read, or in a collection.
                JSC::DeferGC deferGC(vm);
                const auto* frames = framesOfException(vm, global, jscException, error);
                isThrownElsewhere = frames != &thrown && !(frames && isSameStackFurtherUp(vm, thrown.span(), frames->span()));
                if (frames && !frames->isEmpty()) {
                    hasFrames = true;
                    exception->stack.frames_source = frames == &thrown ? ZigStackTraceSource::Throw : ZigStackTraceSource::Error;
                    populateStackTrace(vm, *frames, exception->stack, PopulateStackTraceFlags::OnlyPosition);
                    RETURN_IF_EXCEPTION(scope, );
                }
            }
            fromErrorInstance(*exception, global, error, nullptr, unwrapped, PopulateStackTraceFlags::OnlyPosition, hasFrames ? nullptr : &thrown, hasFrames);
            RETURN_IF_EXCEPTION(scope, );
            // Without text, and so without frames of their own, the frames of the throw are there already.
            bool hasFramesOfThrow = !exception->stack.frames_len || (!hasFrames && exception->stack.frames_ptr[0].jsc_stack_frame_index >= 0);
            if (isThrownElsewhere && !hasFramesOfThrow)
                appendFramesOfThrow(vm, thrown, exception->stack);
            return;
        }

        if (jscException->stack().size() > 0) {
            exception->stack.frames_source = ZigStackTraceSource::Throw;
            populateStackTrace(global->vm(), jscException->stack(), exception->stack, PopulateStackTraceFlags::OnlyPosition);
        }

        exceptionFromString(*exception, unwrapped, global);
        return;
    }

    if (JSC::ErrorInstance* error = dynamicDowncast<JSC::ErrorInstance>(value)) {
        fromErrorInstance(*exception, global, error, nullptr, value, PopulateStackTraceFlags::OnlyPosition);
        return;
    }

    exceptionFromString(*exception, value, global);
}

extern "C" [[ZIG_EXPORT(check_slow)]] void JSC__JSValue__toZigException(JSC::EncodedJSValue jsException, JSC::JSGlobalObject* global, ZigException* exception)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(JSC::getVM(global));
    toZigException(JSC::JSValue::decode(jsException), global, exception);
    // The caller prints whatever could be read, so drop anything the error's getters threw.
    (void)scope.clearExceptionExceptTermination();
}

extern "C" void ZigException__collectSourceLines(JSC::EncodedJSValue jsException, JSC::JSGlobalObject* global, ZigException* exception)
{
    JSC::JSValue value = JSC::JSValue::decode(jsException);
    if (value == JSC::JSValue {}) {
        return;
    }

    if (value.classInfoOrNull() == JSC::Exception::info()) {
        auto* jscException = uncheckedDowncast<JSC::Exception>(value);
        JSValue unwrapped = jscException->value();

        auto* error = dynamicDowncast<JSC::ErrorInstance>(unwrapped);
        {
            JSC::DeferGC deferGC(global->vm());
            const Vector<JSC::StackFrame>* frames = nullptr;
            switch (exception->stack.frames_source) {
            case ZigStackTraceSource::None:
                break;
            case ZigStackTraceSource::Error:
                // They may have gone away since.
                frames = error ? error->stackTrace() : nullptr;
                break;
            case ZigStackTraceSource::Throw:
                frames = &jscException->stackForReporting(global->vm());
                break;
            }
            if (frames && frames->size() > 0)
                populateStackTrace(global->vm(), *frames, exception->stack, PopulateStackTraceFlags::OnlySourceLines);
        }

        exceptionFromString(*exception, unwrapped, global);
        return;
    }

    if (JSC::ErrorInstance* error = dynamicDowncast<JSC::ErrorInstance>(value)) {
        if (exception->stack.frames_source == ZigStackTraceSource::Error && error->stackTrace() != nullptr && error->stackTrace()->size() > 0) {
            populateStackTrace(global->vm(), *error->stackTrace(), exception->stack, PopulateStackTraceFlags::OnlySourceLines);
        }
        return;
    }
}
