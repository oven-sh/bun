/*
 *  Copyright (C) 1999-2001 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2003-2025 Apple Inc. All rights reserved.
 *  Copyright (C) 2007 Eric Seidel (eric@webkit.org)
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Library General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Library General Public License for more details.
 *
 *  You should have received a copy of the GNU Library General Public License
 *  along with this library; see the file COPYING.LIB.  If not, write to
 *  the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 *  Boston, MA 02110-1301, USA.
 *
 */

#include "config.h"
#include "Error.h"

#include "AOTCallSiteTable.h"
#include "AOTCompiledFrame.h"
#include "AOTStackTrace.h"
#include "ErrorInstanceInlines.h"
#include "ExecutableBaseInlines.h"
#include "Interpreter.h"
#include "JSCJSValueInlines.h"
#include "JSGlobalObject.h"
#include "MarkedBlockCage.h"
#include "SourceCode.h"
#include "StackFrame.h"
#include "TopExceptionScope.h"
#include <wtf/text/MakeString.h>

namespace JSC {

JSObject* createError(JSGlobalObject* globalObject, StringImpl* message, ErrorInstance::SourceAppender appender)
{
    ASSERT(!isEmpty(message));
    return ErrorInstance::create(globalObject->vm(), globalObject->errorStructure(), message, JSValue(), appender, TypeNothing, ErrorType::Error, true);
}

JSObject* createEvalError(JSGlobalObject* globalObject, StringImpl* message, ErrorInstance::SourceAppender appender)
{
    ASSERT(!isEmpty(message));
    return ErrorInstance::create(globalObject->vm(), globalObject->errorStructure(ErrorType::EvalError), message, JSValue(), appender, TypeNothing, ErrorType::EvalError, true);
}

JSObject* createRangeError(JSGlobalObject* globalObject, StringImpl* message, ErrorInstance::SourceAppender appender)
{
    ASSERT(!isEmpty(message));
    return ErrorInstance::create(globalObject->vm(), globalObject->errorStructure(ErrorType::RangeError), message, JSValue(), appender, TypeNothing, ErrorType::RangeError, true);
}

JSObject* createReferenceError(JSGlobalObject* globalObject, StringImpl* message, ErrorInstance::SourceAppender appender)
{
    ASSERT(!isEmpty(message));
    return ErrorInstance::create(globalObject->vm(), globalObject->errorStructure(ErrorType::ReferenceError), message, JSValue(), appender, TypeNothing, ErrorType::ReferenceError, true);
}

JSObject* createSyntaxError(JSGlobalObject* globalObject, StringImpl* message, ErrorInstance::SourceAppender appender)
{
    ASSERT(!isEmpty(message));
    return ErrorInstance::create(globalObject->vm(), globalObject->errorStructure(ErrorType::SyntaxError), message, JSValue(), appender, TypeNothing, ErrorType::SyntaxError, true);
}

JSObject* createTypeError(JSGlobalObject* globalObject, StringImpl* message, ErrorInstance::SourceAppender appender, RuntimeType type)
{
    ASSERT(!isEmpty(message));
    return ErrorInstance::create(globalObject->vm(), globalObject->errorStructure(ErrorType::TypeError), message, JSValue(), appender, type, ErrorType::TypeError, true);
}

JSObject* createNotEnoughArgumentsError(JSGlobalObject* globalObject, ErrorInstance::SourceAppender appender)
{
    return createTypeError(globalObject, "Not enough arguments"_s, appender, TypeNothing);
}

JSObject* createURIError(JSGlobalObject* globalObject, StringImpl* message, ErrorInstance::SourceAppender appender)
{
    ASSERT(!isEmpty(message));
    return ErrorInstance::create(globalObject->vm(), globalObject->errorStructure(ErrorType::URIError), message, JSValue(), appender, TypeNothing, ErrorType::URIError, true);
}

JSObject* createError(JSGlobalObject* globalObject, ErrorType errorType, StringImpl* message)
{
    return createError(globalObject, static_cast<ErrorTypeWithExtension>(errorType), message);
}

JSObject* createError(JSGlobalObject* globalObject, ErrorTypeWithExtension errorType, StringImpl* message)
{
    switch (errorType) {
    case ErrorTypeWithExtension::Error:
        return createError(globalObject, message);
    case ErrorTypeWithExtension::EvalError:
        return createEvalError(globalObject, message);
    case ErrorTypeWithExtension::RangeError:
        return createRangeError(globalObject, message);
    case ErrorTypeWithExtension::ReferenceError:
        return createReferenceError(globalObject, message);
    case ErrorTypeWithExtension::SyntaxError:
        return createSyntaxError(globalObject, message);
    case ErrorTypeWithExtension::TypeError:
        return createTypeError(globalObject, message);
    case ErrorTypeWithExtension::URIError:
        return createURIError(globalObject, message);
    case ErrorTypeWithExtension::AggregateError:
        break;
    case ErrorTypeWithExtension::SuppressedError:
        break;
    case ErrorTypeWithExtension::OutOfMemoryError:
        return createOutOfMemoryError(globalObject, message);
    }
    ASSERT_NOT_REACHED();
    return nullptr;
}

static JSObject* createGetterTypeError(JSGlobalObject* globalObject, StringImpl* message)
{
    ASSERT(!isEmpty(message));
    auto* error = ErrorInstance::create(globalObject->vm(), globalObject->errorStructure(ErrorType::TypeError), message, JSValue(), nullptr, TypeNothing, ErrorType::TypeError);
    error->setNativeGetterTypeError();
    return error;
}

class FindFirstCallerFrameWithCodeblockFunctor {
public:
    FindFirstCallerFrameWithCodeblockFunctor(CallFrame* startCallFrame)
        : m_startCallFrame(startCallFrame)
    { }

    template<typename Visitor>
    IterationStatus operator()(Visitor& visitor) const
    {
        if (!m_foundStartCallFrame && (visitor->callFrame() == m_startCallFrame))
            m_foundStartCallFrame = true;

        if (!m_foundStartCallFrame)
            return IterationStatus::Continue;

        if (visitor->isNativeCalleeFrame())
            return IterationStatus::Continue;

        if (visitor->isImplementationVisibilityPrivate())
            return IterationStatus::Continue;

#if ENABLE(AOT)
        if constexpr (Visitor::visitsCompiledFrames) {
            if (visitor->isCompiledFrame())
                return IterationStatus::Done;
        }
#endif

        auto* codeBlock = visitor->codeBlock();
        if (!codeBlock)
            return IterationStatus::Continue;

        m_codeBlock = codeBlock;

        if (!codeBlock->unlinkedCodeBlock()->isBuiltinFunction())
            m_bytecodeIndex = visitor->bytecodeIndex();
        return IterationStatus::Done;
    }

    NODELETE CodeBlock* codeBlock() const { return m_codeBlock; }
    NODELETE BytecodeIndex bytecodeIndex() const { return m_bytecodeIndex; }

private:
    CallFrame* m_startCallFrame;
    mutable CodeBlock* m_codeBlock { nullptr };
    mutable bool m_foundStartCallFrame { false };
    mutable BytecodeIndex m_bytecodeIndex { 0 };
};

std::unique_ptr<Vector<StackFrame>> getStackTrace(VM& vm, JSObject* obj, bool useCurrentFrame, JSCell* ownerOfCallLinkInfo, CallLinkInfo* callLinkInfo, JSCell* subclassCaller)
{
    std::optional<unsigned> stackTraceLimit = obj->realm()->stackTraceLimit();
    if (!stackTraceLimit)
        return nullptr;

    size_t framesToSkip = useCurrentFrame ? 0 : 1;
    std::unique_ptr<Vector<StackFrame>> stackTrace = makeUnique<Vector<StackFrame>>();
    vm.interpreter.getStackTrace(obj, *stackTrace, framesToSkip, *stackTraceLimit, subclassCaller, ownerOfCallLinkInfo, callLinkInfo);
    return stackTrace;
}

std::tuple<CodeBlock*, BytecodeIndex> getBytecodeIndex(VM& vm, CallFrame* startCallFrame)
{
#if ENABLE(AOT)
    if (vm.hasCompiledCode() && startCallFrame && vm.topCallFrame == startCallFrame && AOT::isTopFrameCompiled(vm)) [[unlikely]]
        return { nullptr, BytecodeIndex(0) };
#endif
    if (startCallFrame && vm.topCallFrame == startCallFrame && startCallFrame->isZombieFrame()) {
        auto* entryFrame = vm.topEntryFrame;
        auto* callerFrame = startCallFrame->callerFrameUnlessCompiled(vm, entryFrame);
        if (callerFrame)
            startCallFrame = callerFrame;
    }
    FindFirstCallerFrameWithCodeblockFunctor functor(startCallFrame);
    StackVisitor::visit(vm.topCallFrame, vm, functor);
    return { functor.codeBlock(), functor.bytecodeIndex() };
}

bool getLineColumnAndSource(VM& vm, Vector<StackFrame>* stackTrace, LineColumn& lineColumn, RefPtr<StringImpl>& sourceURL)
{
    lineColumn = { };
    sourceURL = nullptr;
    
    if (!stackTrace)
        return false;
    
    for (unsigned i = 0 ; i < stackTrace->size(); ++i) {
        StackFrame& frame = stackTrace->at(i);
#if ENABLE(AOT)
        if (frame.isCompiledFrame()) [[unlikely]] {
            auto position = frame.representsHostFunction() ? std::nullopt : frame.compiledPosition();
            if (!position || !position->lineColumn.line)
                continue;
            lineColumn = position->lineColumn;
            sourceURL = AOT::sourceProviderURLOf(position->source).releaseImpl();
            if (!isEmpty(sourceURL))
                sourceURL = AOT::displayPathOf(*position).releaseImpl();
            return true;
        }
#endif
        if (frame.hasLineAndColumnInfo()) {
            lineColumn = frame.computeLineAndColumn();
            sourceURL = frame.sourceURLStripped(vm).releaseImpl();
            return true;
        }
    }
    
    return false;
}

bool addErrorInfo(VM& vm, Vector<StackFrame>* stackTrace, JSObject* obj)
{
    if (!stackTrace)
        return false;

    if (!stackTrace->isEmpty()) {
        LineColumn lineColumn;
        RefPtr<StringImpl> sourceURL;
        getLineColumnAndSource(vm, stackTrace, lineColumn, sourceURL);
        obj->putDirect(vm, Identifiers::lineAtom(), jsNumber(lineColumn.line));
        obj->putDirect(vm, Identifiers::columnAtom(), jsNumber(lineColumn.column));
        if (!isEmpty(sourceURL))
            obj->putDirect(vm, Identifiers::sourceURLAtom(), jsString(vm, WTF::move(sourceURL)));

        obj->putDirect(vm, Identifiers::stackAtom(), jsString(vm, Interpreter::stackTraceAsString(vm, *stackTrace).impl()), static_cast<unsigned>(PropertyAttribute::DontEnum));

        return true;
    }

    obj->putDirect(vm, Identifiers::stackAtom(), vm.smallStrings.emptyString(), static_cast<unsigned>(PropertyAttribute::DontEnum));
    return false;
}

void addErrorInfo(JSGlobalObject* globalObject, JSObject* obj, bool useCurrentFrame)
{
    VM& vm = globalObject->vm();
#if ENABLE(AOT)
    if (vm.hasCompiledCode() && useCurrentFrame) [[unlikely]] {
        Vector<StackFrame> stackTrace;
        if (auto stackTraceLimit = obj->realm()->stackTraceLimit(); stackTraceLimit && AOT::tryGetStackTrace(vm, obj, stackTrace, 0, *stackTraceLimit)) {
            addErrorInfo(vm, &stackTrace, obj);
            return;
        }
    }
#endif
    std::unique_ptr<Vector<StackFrame>> stackTrace = getStackTrace(vm, obj, useCurrentFrame);
    addErrorInfo(vm, stackTrace.get(), obj);
}

JSObject* addErrorInfo(VM& vm, JSObject* error, int line, const SourceCode& source)
{
    const RefPtr<StringImpl>& sourceURL = source.provider()->sourceURL().impl();
    
    // The putDirect() calls below should really be put() so that they trigger materialization of
    // the line/sourceURL properties. Otherwise, what we set here will just be overwritten later.
    // But calling put() would be bad because we'd rather not do effectful things here. Luckily, we
    // know that this will get called on some kind of error - so we can just directly ask the
    // ErrorInstance to materialize whatever it needs to. There's a chance that we get passed some
    // other kind of object, which also has materializable properties. But this code is heuristic-ey
    // enough that if we're wrong in such corner cases, it's not the end of the world.
    if (ErrorInstance* errorInstance = dynamicDowncast<ErrorInstance>(error)) {
#if USE(BUN_JSC_ADDITIONS)
        // A host that formats the stack itself (VM::onComputeErrorInfo; Bun) reads the parser's position from these
        // fields, maps it through its source maps and hands back the line to report: what it computed stands. It is
        // only asked when the stack has a frame.
        bool hostComputes = (vm.onComputeErrorInfoJSValue() || vm.onComputeErrorInfo())
            && !errorInstance->hasMaterializedErrorInfo() && errorInstance->stackTrace() && !errorInstance->stackTrace()->isEmpty();

        if (line != -1) {
            errorInstance->setLine(line);
            errorInstance->setColumn(0);
        }

        if (!isEmpty(sourceURL)) {
            errorInstance->setSourceURL(sourceURL.get());
        }

        if (hostComputes) {
            // The host's formatter can run user code (Error.prepareStackTrace), so it can throw. The caller made this
            // error to throw it, or to hand it to someone who does, and expects no exception from here: what the
            // formatter threw is dropped, short of a termination.
            auto catchScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
            errorInstance->materializeErrorInfoIfNeeded(vm);
            catchScope.clearExceptionExceptTermination();
            return errorInstance;
        }
#endif

        errorInstance->materializeErrorInfoIfNeeded(vm);
    }

    // Without such a host, materializing takes line and sourceURL from the top frame of the stack (the caller of eval or
    // load, not the code that failed to parse), and sets neither when the stack has no frame, so the parser's go on
    // afterwards, as upstream. The properties stay DontEnum, as ErrorInstance makes them.
#if USE(BUN_JSC_ADDITIONS)
    constexpr unsigned attributes = static_cast<unsigned>(PropertyAttribute::DontEnum);
#else
    constexpr unsigned attributes = 0;
#endif

    // FIXME: This does not modify the column property, which confusingly continues to reflect
    // the column at which the exception was thrown.
    // https://bugs.webkit.org/show_bug.cgi?id=176673
    if (line != -1)
        error->putDirect(vm, Identifiers::lineAtom(), jsNumber(line), attributes);
    if (sourceURL)
        error->putDirect(vm, Identifiers::sourceURLAtom(), jsString(vm, sourceURL), attributes);
    return error;
}

JSObject* createTypeErrorCopy(JSGlobalObject* globalObject, JSValue error)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    RefPtr<StringImpl> errorString = "Error encountered during evaluation"_s;

    if (error.isPrimitive()) {
        errorString = error.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
    } else if (error.isObject()) {
        auto structure = error.asCell()->structure();
        if (!structure->isProxy()) {
            auto slot = PropertySlot(error, PropertySlot::InternalMethodType::GetOwnProperty);
            bool found = error.getOwnPropertySlot(globalObject, Identifiers::messageAtom(), slot);
            RETURN_IF_EXCEPTION(scope, { });
            if (found) {
                if (slot.isValue()) {
                    JSValue message = slot.getValue(globalObject, Identifiers::messageAtom());
                    RETURN_IF_EXCEPTION(scope, { });
                    errorString = message.toWTFString(globalObject);
                    RETURN_IF_EXCEPTION(scope, { });
                }
            }
        }
    }

    return createTypeError(globalObject, errorString);
}

RefPtr<StringImpl> makeDOMAttributeGetterTypeErrorMessage(StringView interfaceName, StringImpl* attributeName)
{
    return makeString("The "_s, interfaceName, '.', attributeName, " getter can only be used on instances of "_s, interfaceName).releaseImpl();
}

RefPtr<StringImpl> makeDOMAttributeSetterTypeErrorMessage(StringView interfaceName, StringImpl* attributeName)
{
    return makeString("The "_s, interfaceName, '.', attributeName, " setter can only be used on instances of "_s, interfaceName).releaseImpl();
}

Exception* throwConstructorCannotBeCalledAsFunctionTypeError(JSGlobalObject* globalObject, ThrowScope& scope, ASCIILiteral constructorName)
{
    return throwTypeError(globalObject, scope, makeString("calling "_s, constructorName, " constructor without new is invalid"_s).impl());
}

Exception* throwTypeError(JSGlobalObject* globalObject, ThrowScope& scope)
{
    return throwException(globalObject, scope, createTypeError(globalObject));
}

Exception* throwTypeError(JSGlobalObject* globalObject, ThrowScope& scope, ASCIILiteral errorMessage)
{
    return throwTypeError(globalObject, scope, StringImpl::create(errorMessage).ptr());
}

Exception* throwTypeError(JSGlobalObject* globalObject, ThrowScope& scope, StringImpl* message)
{
    return throwException(globalObject, scope, createTypeError(globalObject, message));
}

#if USE(BUN_JSC_ADDITIONS)
RefPtr<StringImpl> withAOTErrorNote(const String& message)
{
    constexpr ASCIILiteral note = " (bun compile differs from bun run here: https://bun.com/docs/compiler/compatibility)"_s;
    size_t endOfFirstLine = message.find('\n');
    if (endOfFirstLine == notFound)
        return makeString(message, note).releaseImpl();
    return makeString(StringView(message).left(endOfFirstLine), note, StringView(message).substring(endOfFirstLine)).releaseImpl();
}
#endif

Exception* throwSyntaxError(JSGlobalObject* globalObject, ThrowScope& scope)
{
    return throwException(globalObject, scope, createSyntaxError(globalObject));
}

Exception* throwSyntaxError(JSGlobalObject* globalObject, ThrowScope& scope, StringImpl* message)
{
    return throwException(globalObject, scope, createSyntaxError(globalObject, message));
}

JSValue throwDOMAttributeGetterTypeError(JSGlobalObject* globalObject, ThrowScope& scope, const ClassInfo* classInfo, PropertyName propertyName)
{
    return throwException(globalObject, scope, createGetterTypeError(globalObject, makeDOMAttributeGetterTypeErrorMessage(classInfo->className, RefPtr<StringImpl>(propertyName.uid()))));
}

JSValue throwDOMAttributeSetterTypeError(JSGlobalObject* globalObject, ThrowScope& scope, const ClassInfo* classInfo, PropertyName propertyName)
{
    return throwException(globalObject, scope, createTypeError(globalObject, makeDOMAttributeSetterTypeErrorMessage(classInfo->className, RefPtr<StringImpl>(propertyName.uid()))));
}

JSObject* createError(JSGlobalObject* globalObject, StringImpl* message)
{
    return createError(globalObject, message, nullptr);
}

JSObject* createEvalError(JSGlobalObject* globalObject, StringImpl* message)
{
    return createEvalError(globalObject, message, nullptr);
}

JSObject* createRangeError(JSGlobalObject* globalObject, StringImpl* message)
{
    return createRangeError(globalObject, message, nullptr);
}

JSObject* createReferenceError(JSGlobalObject* globalObject, StringImpl* message)
{
    return createReferenceError(globalObject, message, nullptr);
}

JSObject* createSyntaxError(JSGlobalObject* globalObject, StringImpl* message)
{
    return createSyntaxError(globalObject, message, nullptr);
}

JSObject* createSyntaxError(JSGlobalObject* globalObject)
{
    return createSyntaxError(globalObject, "Syntax error"_s);
}

JSObject* createTypeError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "Type error"_s);
}

JSObject* createTypeError(JSGlobalObject* globalObject, StringImpl* message)
{
    return createTypeError(globalObject, message, nullptr, TypeNothing);
}

JSObject* createNotEnoughArgumentsError(JSGlobalObject* globalObject)
{
    return createNotEnoughArgumentsError(globalObject, nullptr);
}

JSObject* createURIError(JSGlobalObject* globalObject, StringImpl* message)
{
    return createURIError(globalObject, message, nullptr);
}

JSObject* createOutOfMemoryError(JSGlobalObject* globalObject)
{
    auto* error = createRangeError(globalObject, "Out of memory"_s);
    uncheckedDowncast<ErrorInstance>(error)->setOutOfMemoryError();
    if (MarkedBlockCage::isRequired())
        globalObject->vm().heap.cage().didCreateOutOfMemoryError(globalObject->vm());
    return error;
}

JSObject* createOutOfMemoryError(JSGlobalObject* globalObject, StringImpl* message)
{
    if (isEmpty(message))
        return createOutOfMemoryError(globalObject);
    auto* error = createRangeError(globalObject, makeString("Out of memory: "_s, message).impl(), nullptr);
    uncheckedDowncast<ErrorInstance>(error)->setOutOfMemoryError();
    if (MarkedBlockCage::isRequired())
        globalObject->vm().heap.cage().didCreateOutOfMemoryError(globalObject->vm());
    return error;
}

} // namespace JSC
