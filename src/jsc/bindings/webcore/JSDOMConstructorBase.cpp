/*
 *  Copyright (C) 1999-2001 Harri Porten (porten@kde.org)
 *  Copyright (C) 2004-2022 Apple Inc. All rights reserved.
 *  Copyright (C) 2007 Samuel Weinig <sam@webkit.org>
 *  Copyright (C) 2013 Michael Pruett <michael@68k.org>
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Lesser General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Lesser General Public License for more details.
 *
 *  You should have received a copy of the GNU Lesser General Public
 *  License along with this library; if not, write to the Free Software
 *  Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301  USA
 */

#include "config.h"

#include "JSDOMConstructor.h"

#include "WebCoreJSClientData.h"
#include "ErrorCode.h"

namespace WebCore {
using namespace JSC;

STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(JSDOMConstructorBase);

JSC_DEFINE_HOST_FUNCTION(callThrowTypeErrorForJSDOMConstructor, (JSGlobalObject * globalObject, CallFrame* callframe))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* callee = callframe->jsCallee();
    auto* constructor = dynamicDowncast<JSDOMConstructorBase>(callee);
    if (constructor->errorCode() == Bun::ErrorCode::ERR_CONSTRUCT_CALL_REQUIRED)
        return Bun::throwError(globalObject, scope, constructor->errorCode(), "Cannot call constructor without `new`"_s);
    const auto& name = constructor->name();
    Bun::throwError(globalObject, scope, constructor->errorCode(), makeString("Use `new "_s, name, "(...)` instead of `"_s, name, "(...)`"_s));
    return {};
}

JSC_DEFINE_HOST_FUNCTION(throwTypeErrorForJSDOMConstructorNotConstructable, (JSGlobalObject * globalObject, CallFrame* callframe))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* callee = callframe->jsCallee();
    auto* constructor = dynamicDowncast<JSDOMConstructorBase>(callee);
    // The message belongs to the error code: interfaces opting into a non-default
    // code (MessagePort -> ERR_CONSTRUCT_CALL_INVALID) carry Node's wording for it.
    auto errorCode = constructor->errorCode();
    auto message = errorCode == Bun::ErrorCode::ERR_CONSTRUCT_CALL_INVALID
        ? "Constructor cannot be called"_s
        : "Illegal constructor"_s;
    Bun::throwError(globalObject, scope, errorCode, message);
    return {};
}

JSC::GCClient::IsoSubspace* JSDOMConstructorBase::subspaceForImpl(JSC::VM& vm)
{
    return &static_cast<JSVMClientData*>(vm.clientData)->domConstructorSpace();
}

void JSDOMConstructorBase::initializeBaseProperties(JSC::VM& vm, unsigned length, ASCIILiteral name, JSC::JSObject* prototype)
{
    putDirect(vm, JSC::Identifiers::lengthAtom(), jsNumber(length), JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontEnum);
    JSString* nameString = jsNontrivialString(vm, name);
    m_originalName.set(vm, this, nameString);
    putDirect(vm, JSC::Identifiers::nameAtom(), nameString, JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontEnum);
    putDirect(vm, JSC::Identifiers::prototypeAtom(), prototype, JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::DontDelete);
}

} // namespace WebCore
