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

#include "config.h"
#include "SourceProfiler.h"

#include <array>
#include <mutex>

namespace JSC::SourceProfiler {

#if OS(DARWIN)
__attribute__((section("__DATA_DIRTY,__data")))
#endif

// Deprecated: This legacy hook exists for compatibility purposes and is treated
// specially. If set, it takes precedence over those set via setHandler.
ProfilerHook g_profilerHook = nullptr;
static constexpr Version legacyHookVersion { 1, 0 };

// The oldest Payload version still supported. Raise this (and bump majorVersion)
// when an old version is no longer supported.
static constexpr Version minSupportedVersion { 1, 0 };

const SupportedVersions& supportedVersions()
{
    static constexpr std::array versions {
        Version { 1, 0 },
        Version { 1, 1 },
    };
    static_assert(versions.front() == minSupportedVersion);
    static_assert(versions.back() == currentVersion);

    static constexpr SupportedVersions supportedVersions {
        versions,
    };
    return supportedVersions;
}

bool SupportedVersions::supports(Version version) const
{
    Version minVersion = versions.front();
    Version maxVersion = versions.back();
    if (version < minVersion || version > maxVersion)
        return false;
    for (auto supportedVersion : versions) {
        if (version == supportedVersion)
            return true;
    }
    return false;
}

static bool applyLegacyProfilerHookOverrideIfNeeded()
{
    // Treat g_profilerHook as a special legacy case for compatibility. If
    // specified, it takes precedence, and implies v1.0.
    if (!g_profilerHook)
        return false;

    g_jscConfig.sourceProfiler = { legacyHookVersion, g_profilerHook };
    return true;
}

bool setHandler(ProfilerHandler handler, Version requiredVersion)
{
    RELEASE_ASSERT(g_jscConfig.initializeHasBeenCalled);
    RELEASE_ASSERT(!g_jscConfig.isPermanentlyFrozen());
    RELEASE_ASSERT(handler);

    if (!supportedVersions().supports(requiredVersion))
        return false;

    if (applyLegacyProfilerHookOverrideIfNeeded())
        return false;

    // If setHandler() is called more than once, the request with the newest supported version will be given precedence.
    auto& config = g_jscConfig.sourceProfiler;
    if (!(config.version < requiredVersion))
        return false;

    config.version = requiredVersion;
    config.handler = handler;
    return true;
}

bool clearHandler()
{
    RELEASE_ASSERT(g_jscConfig.initializeHasBeenCalled);
    RELEASE_ASSERT(!g_jscConfig.isPermanentlyFrozen());

    bool hadHandler = !!g_jscConfig.sourceProfiler.handler;
    g_jscConfig.sourceProfiler = { };

    return hadHandler;
}

void finalize()
{
    static std::once_flag once;
    std::call_once(once, [] {
        RELEASE_ASSERT(!g_jscConfig.isPermanentlyFrozen());
        applyLegacyProfilerHookOverrideIfNeeded();
    });
}

void profile(Type type, JSGlobalObject* globalObject, const SourceCode& source)
{
    auto handler = g_jscConfig.sourceProfiler.handler;
    if (!handler)
        return;

    RefPtr<SourceProvider> provider = source.provider();
    StringView sourceView = source.view();
    StringView urlView = provider ? provider->sourceURLStripped() : nullString();

    Payload payload = {
        .majorVersion = majorVersion,
        .minorVersion = minorVersion,
        .sourceStr = sourceView.rawCharacters(),
        .sourceLength = sourceView.length(),
        .sourceCharSize = sourceView.is8Bit() ? CharacterSize::Char8Bit : CharacterSize::Char16Bit,
        .urlStr = urlView.rawCharacters(),
        .urlLength = urlView.length(),
        .urlCharSize = urlView.is8Bit() ? CharacterSize::Char8Bit : CharacterSize::Char16Bit,
        .globalObject = globalObject,
        .sourceCode = &source,
    };

    handler(type, &payload);
}

} // namespace JSC::SourceProfiler
