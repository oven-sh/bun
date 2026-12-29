/*
 *  Copyright (C) 1999-2001 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2003-2024 Apple Inc. All rights reserved.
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

#pragma once

#include "ErrorInstance.h"
#include "ErrorType.h"
#include "Exception.h"
#include "InternalFunction.h"
#include "JSObject.h"
#include "LineColumn.h"
#include "ThrowScope.h"
#include <stdint.h>


namespace JSC {

class CallFrame;
class VM;
class JSGlobalObject;
class JSObject;
class SourceCode;
class Structure;

JSObject* createError(JSGlobalObject*, StringImpl*, ErrorInstance::SourceAppender);
JSObject* createEvalError(JSGlobalObject*, StringImpl*, ErrorInstance::SourceAppender);
JSObject* createRangeError(JSGlobalObject*, StringImpl*, ErrorInstance::SourceAppender);
JSObject* createReferenceError(JSGlobalObject*, StringImpl*, ErrorInstance::SourceAppender);
JSObject* createSyntaxError(JSGlobalObject*, StringImpl*, ErrorInstance::SourceAppender);
JSObject* createTypeError(JSGlobalObject*, StringImpl*, ErrorInstance::SourceAppender, RuntimeType);
JSObject* createNotEnoughArgumentsError(JSGlobalObject*, ErrorInstance::SourceAppender);
JSObject* createURIError(JSGlobalObject*, StringImpl*, ErrorInstance::SourceAppender);

JS_EXPORT_PRIVATE JSObject* createError(JSGlobalObject*, StringImpl*);
JS_EXPORT_PRIVATE JSObject* createEvalError(JSGlobalObject*, StringImpl*);
JS_EXPORT_PRIVATE JSObject* createRangeError(JSGlobalObject*, StringImpl*);
JS_EXPORT_PRIVATE JSObject* createReferenceError(JSGlobalObject*, StringImpl*);
JS_EXPORT_PRIVATE JSObject* createSyntaxError(JSGlobalObject*, StringImpl*);
JS_EXPORT_PRIVATE JSObject* createSyntaxError(JSGlobalObject*);
JS_EXPORT_PRIVATE JSObject* createTypeError(JSGlobalObject*);
JS_EXPORT_PRIVATE JSObject* createTypeError(JSGlobalObject*, StringImpl*);
JS_EXPORT_PRIVATE JSObject* createNotEnoughArgumentsError(JSGlobalObject*);
JS_EXPORT_PRIVATE JSObject* createURIError(JSGlobalObject*, StringImpl*);
JS_EXPORT_PRIVATE JSObject* createOutOfMemoryError(JSGlobalObject*);
JS_EXPORT_PRIVATE JSObject* createOutOfMemoryError(JSGlobalObject*, StringImpl*);

JS_EXPORT_PRIVATE JSObject* createError(JSGlobalObject*, ErrorType, StringImpl*);
JS_EXPORT_PRIVATE JSObject* createError(JSGlobalObject*, ErrorTypeWithExtension, StringImpl*);

inline JSObject* createError(JSGlobalObject* globalObject, ASCIILiteral message) { return createError(globalObject, StringImpl::createOrNull(message).get()); }
inline JSObject* createEvalError(JSGlobalObject* globalObject, ASCIILiteral message) { return createEvalError(globalObject, StringImpl::createOrNull(message).get()); }
inline JSObject* createRangeError(JSGlobalObject* globalObject, ASCIILiteral message) { return createRangeError(globalObject, StringImpl::createOrNull(message).get()); }
inline JSObject* createReferenceError(JSGlobalObject* globalObject, ASCIILiteral message) { return createReferenceError(globalObject, StringImpl::createOrNull(message).get()); }
inline JSObject* createSyntaxError(JSGlobalObject* globalObject, ASCIILiteral message) { return createSyntaxError(globalObject, StringImpl::createOrNull(message).get()); }
inline JSObject* createTypeError(JSGlobalObject* globalObject, ASCIILiteral message) { return createTypeError(globalObject, StringImpl::createOrNull(message).get()); }
inline JSObject* createTypeError(JSGlobalObject* globalObject, ASCIILiteral message, ErrorInstance::SourceAppender appender, RuntimeType type) { return createTypeError(globalObject, StringImpl::createOrNull(message).get(), appender, type); }
inline JSObject* createURIError(JSGlobalObject* globalObject, ASCIILiteral message) { return createURIError(globalObject, StringImpl::createOrNull(message).get()); }
inline JSObject* createOutOfMemoryError(JSGlobalObject* globalObject, ASCIILiteral message) { return createOutOfMemoryError(globalObject, StringImpl::createOrNull(message).get()); }

std::unique_ptr<Vector<StackFrame>> getStackTrace(VM&, JSObject*, bool useCurrentFrame, JSCell* ownerOfCallLinkInfo = nullptr, CallLinkInfo* = nullptr, JSCell* subclassCaller = nullptr);
std::tuple<CodeBlock*, BytecodeIndex> getBytecodeIndex(VM&, CallFrame*);
bool getLineColumnAndSource(VM&, Vector<StackFrame>* stackTrace, LineColumn&, RefPtr<StringImpl>& sourceURL);
bool addErrorInfo(VM&, Vector<StackFrame>*, JSObject*);
JS_EXPORT_PRIVATE void addErrorInfo(JSGlobalObject*, JSObject*, bool);
JSObject* addErrorInfo(VM&, JSObject* error, int line, const SourceCode&);

// Converts an error to a TypeError without invoking any observable operations.
// It attempts to maintain the error message of the original error, if possible,
// and may include additional information.
JSObject* createTypeErrorCopy(JSGlobalObject*, JSValue error);

// Methods to throw Errors.

// Convenience wrappers, create an throw an exception with a default message.
JS_EXPORT_PRIVATE Exception* throwConstructorCannotBeCalledAsFunctionTypeError(JSGlobalObject*, ThrowScope&, ASCIILiteral constructorName);
JS_EXPORT_PRIVATE Exception* throwTypeError(JSGlobalObject*, ThrowScope&);
JS_EXPORT_PRIVATE Exception* throwTypeError(JSGlobalObject*, ThrowScope&, ASCIILiteral errorMessage);
JS_EXPORT_PRIVATE Exception* throwTypeError(JSGlobalObject*, ThrowScope&, StringImpl* errorMessage);
#if USE(BUN_JSC_ADDITIONS)
JS_EXPORT_PRIVATE RefPtr<StringImpl> withAOTErrorNote(const String& message);
#endif
JS_EXPORT_PRIVATE Exception* throwSyntaxError(JSGlobalObject*, ThrowScope&);
JS_EXPORT_PRIVATE Exception* throwSyntaxError(JSGlobalObject*, ThrowScope&, StringImpl* errorMessage);
inline Exception* throwSyntaxError(JSGlobalObject* globalObject, ThrowScope& scope, ASCIILiteral errorMessage) { return throwSyntaxError(globalObject, scope, StringImpl::createOrNull(errorMessage).get()); }
inline Exception* throwRangeError(JSGlobalObject* globalObject, ThrowScope& scope, StringImpl* errorMessage) { return throwException(globalObject, scope, createRangeError(globalObject, errorMessage)); }
inline Exception* throwRangeError(JSGlobalObject* globalObject, ThrowScope& scope, ASCIILiteral errorMessage) { return throwRangeError(globalObject, scope, StringImpl::createOrNull(errorMessage).get()); }
inline Exception* throwError(JSGlobalObject* globalObject, ThrowScope& scope, ErrorType errorType, StringImpl* errorMessage) { return throwException(globalObject, scope, createError(globalObject, errorType, errorMessage)); }

JS_EXPORT_PRIVATE RefPtr<StringImpl> makeDOMAttributeGetterTypeErrorMessage(StringView interfaceName, StringImpl* attributeName);
JS_EXPORT_PRIVATE RefPtr<StringImpl> makeDOMAttributeSetterTypeErrorMessage(StringView interfaceName, StringImpl* attributeName);

JS_EXPORT_PRIVATE JSValue throwDOMAttributeGetterTypeError(JSGlobalObject*, ThrowScope&, const ClassInfo*, PropertyName);
JS_EXPORT_PRIVATE JSValue throwDOMAttributeSetterTypeError(JSGlobalObject*, ThrowScope&, const ClassInfo*, PropertyName);

// Convenience wrappers, wrap result as an EncodedJSValue.
inline void throwVMError(JSGlobalObject* globalObject, ThrowScope& scope, Exception* exception) { throwException(globalObject, scope, exception); }
inline EncodedJSValue throwVMError(JSGlobalObject* globalObject, ThrowScope& scope, JSValue error) { return JSValue::encode(throwException(globalObject, scope, error)); }
inline EncodedJSValue throwVMError(JSGlobalObject* globalObject, ThrowScope& scope, StringImpl* errorMessage) { return JSValue::encode(throwException(globalObject, scope, createError(globalObject, errorMessage))); }
inline EncodedJSValue throwVMError(JSGlobalObject* globalObject, ThrowScope& scope, ASCIILiteral errorMessage) { return throwVMError(globalObject, scope, StringImpl::createOrNull(errorMessage).get()); }
inline EncodedJSValue throwVMTypeError(JSGlobalObject* globalObject, ThrowScope& scope) { return JSValue::encode(throwTypeError(globalObject, scope)); }
inline EncodedJSValue throwVMTypeError(JSGlobalObject* globalObject, ThrowScope& scope, ASCIILiteral errorMessage) { return JSValue::encode(throwTypeError(globalObject, scope, errorMessage)); }
inline EncodedJSValue throwVMTypeError(JSGlobalObject* globalObject, ThrowScope& scope, StringImpl* errorMessage) { return JSValue::encode(throwTypeError(globalObject, scope, errorMessage)); }
inline EncodedJSValue throwVMRangeError(JSGlobalObject* globalObject, ThrowScope& scope, StringImpl* errorMessage) { return JSValue::encode(throwRangeError(globalObject, scope, errorMessage)); }
inline EncodedJSValue throwVMRangeError(JSGlobalObject* globalObject, ThrowScope& scope, ASCIILiteral errorMessage) { return throwVMRangeError(globalObject, scope, StringImpl::createOrNull(errorMessage).get()); }
inline EncodedJSValue throwVMDOMAttributeGetterTypeError(JSGlobalObject* globalObject, ThrowScope& scope, const ClassInfo* classInfo, PropertyName propertyName) { return JSValue::encode(throwDOMAttributeGetterTypeError(globalObject, scope, classInfo, propertyName)); }
inline EncodedJSValue throwVMDOMAttributeSetterTypeError(JSGlobalObject* globalObject, ThrowScope& scope, const ClassInfo* classInfo, PropertyName propertyName) { return JSValue::encode(throwDOMAttributeSetterTypeError(globalObject, scope, classInfo, propertyName)); }

} // namespace JSC
