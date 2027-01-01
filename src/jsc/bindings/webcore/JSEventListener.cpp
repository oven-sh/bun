/*
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2003-2021 Apple Inc. All Rights Reserved.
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
#include "JSEventListener.h"

#include "WebCoreJSClientData.h"
#include <JavaScriptCore/JSCInlines.h>

namespace WebCore {
using namespace JSC;

static constinit JSC::SharedStateLock clientListsLock;

JSEventListener::JSEventListener(JSObject& function, JSObject& wrapper, DOMWrapperWorld& isolatedWorld)
    : EventListener(JSEventListenerType)
    , m_jsFunction(&function)
    , m_wrapper(&wrapper)
    , m_isolatedWorld(&isolatedWorld)
{
    auto* clientData = WebCore::clientData(isolatedWorld.vm());
    if (clientData->isWorkerVM()) {
        JSC::SharedStateLocker locker { clientListsLock };
        clientData->addClient(*this);
    }
}

JSEventListener::~JSEventListener()
{
    // Still linked ⇒ the VM is alive (its teardown unlinks before invalidating).
    JSC::SharedStateLocker locker { clientListsLock };
    if (isOnList())
        remove();
}

// ~JSVMClientData, after unlinking: the heap these handles point into is going.
void JSEventListener::willDestroyVM()
{
    m_jsFunction.clear();
    m_wrapper.clear();
    m_isolatedWorld = nullptr;
}

Ref<JSEventListener> JSEventListener::create(JSC::JSObject& listener, JSC::JSObject& wrapper, DOMWrapperWorld& world)
{
    return adoptRef(*new JSEventListener(listener, wrapper, world));
}

template<typename Visitor>
inline void JSEventListener::visitJSFunctionImpl(Visitor& visitor)
{
    // If m_wrapper is null, we are not keeping m_jsFunction alive.
    if (!m_wrapper)
        return;

    visitor.append(m_jsFunction);
}

void JSEventListener::visitJSFunction(AbstractSlotVisitor& visitor) { visitJSFunctionImpl(visitor); }
void JSEventListener::visitJSFunction(SlotVisitor& visitor) { visitJSFunctionImpl(visitor); }

bool JSEventListener::operator==(const EventListener& listener) const
{
    if (!is<JSEventListener>(listener))
        return false;
    return m_jsFunction == downcast<JSEventListener>(listener).m_jsFunction;
}

} // namespace WebCore
