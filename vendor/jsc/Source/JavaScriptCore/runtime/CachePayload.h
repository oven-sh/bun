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

#pragma once

#include "VM.h"
#include <wtf/MallocSpan.h>
#include <wtf/MappedFileData.h>

namespace JSC {

class CachePayload {
public:
    using Destructor = WTF::Function<void(const void*)>;
    JS_EXPORT_PRIVATE static CachePayload makeMappedPayload(FileSystem::MappedFileData&&);
    JS_EXPORT_PRIVATE static CachePayload makeMallocPayload(MallocSpan<uint8_t, VMMalloc>&&);
    JS_EXPORT_PRIVATE static CachePayload makePayloadWithDestructor(std::span<uint8_t>, Destructor&&);
    JS_EXPORT_PRIVATE static CachePayload makeEmptyPayload();
    // Only an explicit embedder promise makes a payload borrowable; nothing is inferred from how it is stored.
    bool isPersistent() const { return m_isPersistent; }
    void setIsPersistent() { m_isPersistent = true; } // embedder promises the bytes outlive every VM use (e.g. a section of the running executable)
    // The bytes stay valid for as long as this object does. Only a bare span handed in without a destructor is a borrow of unknown duration.
    bool isOwnedOrPersistent() const { return m_isPersistent || !!m_destructor || !std::holds_alternative<std::span<uint8_t>>(m_data); }
    [[nodiscard]] bool tryCopyIfBorrowed();

    JS_EXPORT_PRIVATE CachePayload(CachePayload&&);
    JS_EXPORT_PRIVATE ~CachePayload();

    size_t size() const { return span().size(); }
    JS_EXPORT_PRIVATE std::span<const uint8_t> span() const LIFETIME_BOUND;

    private:
    using DataType = Variant<MallocSpan<uint8_t, VMMalloc>, FileSystem::MappedFileData, std::span<uint8_t>>;
    explicit CachePayload(DataType&&, Destructor&& = {nullptr});

    DataType m_data;
    bool m_isPersistent { false };
    Destructor m_destructor { nullptr };
};

} // namespace JSC
