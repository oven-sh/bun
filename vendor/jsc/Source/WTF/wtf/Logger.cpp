/*
 * Copyright (C) 2019 Apple Inc. All rights reserved.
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
#include <wtf/Logger.h>

#include <wtf/HexNumber.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/text/WTFString.h>

namespace WTF {

Lock loggerObserverLock;
Lock messageHandlerLoggerObserverLock;

RefPtr<StringImpl> Logger::LogSiteIdentifier::toString() const
{
    if (className)
        return makeString(className, "::"_s, unsafeSpan(methodName), '(', hex(objectIdentifier), ") "_s).releaseImpl();
    return makeString(unsafeSpan(methodName), '(', hex(objectIdentifier), ") "_s).releaseImpl();
}

RefPtr<StringImpl> LogArgument<const void*>::toString(const void* argument)
{
    return makeString('(', hex(reinterpret_cast<uintptr_t>(argument)), ')').releaseImpl();
}

Vector<std::reference_wrapper<Logger::Observer>>& Logger::observers()
{
    static NeverDestroyed<Vector<std::reference_wrapper<Observer>>> observers;
    return observers;
}

void Logger::Observer::assertIsNotRegistered() const
{
    Locker locker { observerLock() };
    RELEASE_ASSERT_WITH_SECURITY_IMPLICATION(!observers().containsIf([this](auto& observer) {
        return &observer.get() == this;
    }));
}

Vector<std::reference_wrapper<Logger::MessageHandlerObserver>>& Logger::messageHandlerObservers()
{
    static NeverDestroyed<Vector<std::reference_wrapper<MessageHandlerObserver>>> observers;
    return observers;
}

const Logger& emptyLogger()
{
    static NeverDestroyed<Ref<Logger>> emptyLogger = [&] {
        // Passing the wrapper as the "owner" of the logger ensures
        // no caller will every be able to enable this logger.
        auto logger = Logger::create(&emptyLogger);
        logger->setEnabled(&emptyLogger, false);
        return logger;
    }();
    return emptyLogger->get();
}

#if USE(OS_LOG)
void Logger::osLog(WTFLogChannel& channel, const UTF8CString& message)
{
    SUPPRESS_UNRETAINED_LOCAL SAFE_OS_LOG(channel.osLogChannel, "%{public}s", message);
}
#endif // USE(OS_LOG)

} // namespace WTF
