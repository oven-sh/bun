/*
 * Copyright (C) 2015 Yusuke Suzuki <utatane.tea@gmail.com>.
 * Copyright (C) 2019-2022 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <wtf/Ref.h>
#include <wtf/RefPtr.h>
#include <wtf/text/SymbolImpl.h>

namespace WTF {

class SymbolRegistry final {
public:
    enum class Type : SymbolImpl::Flags {
        Public = SymbolImpl::s_flagIsRegistered,
        Private = SymbolImpl::s_flagIsRegistered | SymbolImpl::s_flagIsPrivate,
    };

    WTF_EXPORT_PRIVATE static Ref<RegisteredSymbolImpl> symbolForKey(StringImpl&);
    WTF_EXPORT_PRIVATE static Ref<RegisteredSymbolImpl> privateSymbolForKey(StringImpl&);
    WTF_EXPORT_PRIVATE static RefPtr<RegisteredSymbolImpl> lookUp(StringImpl&);
    WTF_EXPORT_PRIVATE static RefPtr<RegisteredSymbolImpl> lookUpPrivate(StringImpl&);

    static void remove(RegisteredSymbolImpl&);

private:
    template<Type> friend struct RegisteredSymbolTranslator;

    static Ref<RegisteredSymbolImpl> createSymbol(StringImpl&, unsigned hash, SymbolImpl::Flags);
};

} // namespace WTF

using WTF::SymbolRegistry;
