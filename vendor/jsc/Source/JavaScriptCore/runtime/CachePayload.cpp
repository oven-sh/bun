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
#include "CachePayload.h"
#include <span>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

CachePayload CachePayload::makeMappedPayload(FileSystem::MappedFileData&& data)
{
    return CachePayload(WTF::move(data));
}

CachePayload CachePayload::makeMallocPayload(MallocSpan<uint8_t, VMMalloc>&& data)
{
    return CachePayload(WTF::move(data));
}

CachePayload CachePayload::makeEmptyPayload()
{
    return CachePayload({ });
}

CachePayload CachePayload::makePayloadWithDestructor(std::span<uint8_t> data, Destructor&& destructor)
{
    return CachePayload(data, WTF::move(destructor));
}

CachePayload::CachePayload(CachePayload&&) = default;

CachePayload::CachePayload(DataType&& data, Destructor&& destructor)
    : m_data(WTF::move(data)), m_destructor(WTF::move(destructor))
{
}

CachePayload::~CachePayload() {
    if (m_destructor)
        m_destructor(span().data());
}

bool CachePayload::tryCopyIfBorrowed()
{
    if (isOwnedOrPersistent())
        return true;
    auto copy = MallocSpan<uint8_t, VMMalloc>::tryMalloc(size());
    if (!copy)
        return false;
    memcpySpan(copy.mutableSpan(), span());
    m_data = WTF::move(copy);
    return true;
}

std::span<const uint8_t> CachePayload::span() const LIFETIME_BOUND
{
    return WTF::switchOn(m_data, 
        [](const std::span<uint8_t>&data) -> std::span<const uint8_t> {
            return data;
        }, [](const auto& data) {
            return data.span();
        }
    );
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
