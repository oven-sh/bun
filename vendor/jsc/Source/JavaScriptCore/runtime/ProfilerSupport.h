/*
 * Copyright (C) 2025 Apple Inc. All rights reserved.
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

#include "JSExportMacros.h"
#include <stdio.h>
#include <wtf/FileHandle.h>
#include <wtf/HashMap.h>
#include <wtf/JSONValues.h>
#include <wtf/Lock.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/WorkQueue.h>
#include <wtf/text/CString.h>

namespace JSC {

#define JSC_PROFILER_SUPPORT_CATEGORY(macro) \
    macro(JSGlobalObjectSignpost) \
    macro(WebKitPerformanceSignpost) \

class ProfilerSupport {
    WTF_MAKE_TZONE_ALLOCATED(ProfilerSupport);
    WTF_MAKE_NONCOPYABLE(ProfilerSupport);
    friend class NeverDestroyed<ProfilerSupport>;
public:
    enum class Category : uint8_t {
#define JSC_DEFINE_CATEGORY(name) name,
        JSC_PROFILER_SUPPORT_CATEGORY(JSC_DEFINE_CATEGORY)
#undef JSC_DEFINE_CATEGORY
    };

#define JSC_COUNT_CATEGORY(name) + 1
    static constexpr unsigned numberOfCategories = 0 JSC_PROFILER_SUPPORT_CATEGORY(JSC_COUNT_CATEGORY);
#undef JSC_COUNT_CATEGORY

    JS_EXPORT_PRIVATE static void markStart(const void*, Category, UTF8CString&&);
    JS_EXPORT_PRIVATE static void markEnd(const void*, Category, UTF8CString&&);
    JS_EXPORT_PRIVATE static void mark(const void*, Category, UTF8CString&&);
    JS_EXPORT_PRIVATE static void markInterval(const void*, Category, MonotonicTime, MonotonicTime, UTF8CString&&);

    WorkQueue& queue() LIFETIME_BOUND { return m_queue.get(); }

    static uint64_t generateTimestamp();

    static ProfilerSupport& singleton();

    static void dumpIonGraphFunction(const String& functionName, ASCIILiteral tier, bool osr, Ref<JSON::Object>&&);

    static void barrierSync();

    static uint32_t getCurrentThreadID();

private:
    ProfilerSupport();

    void write(const AbstractLocker&, uint64_t start, uint64_t end, const UTF8CString& message) WTF_REQUIRES_LOCK(m_lock);

    const Ref<WorkQueue> m_queue;
    std::array<HashMap<const void*, uint64_t>, numberOfCategories> m_markers WTF_GUARDED_BY_LOCK(m_tableLock);
    WTF::FileSystemImpl::FileHandle m_file WTF_GUARDED_BY_LOCK(m_lock) { };
    Lock m_tableLock;
    Lock m_lock;
};

} // namespace JSC
