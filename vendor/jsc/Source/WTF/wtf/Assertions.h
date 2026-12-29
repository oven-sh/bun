/*
 * Copyright (C) 2003-2025 Apple Inc. All rights reserved.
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

#include <wtf/Platform.h>

/*
   no namespaces because this file has to be includable from C and Objective-C

   Note, this file uses many GCC extensions, but it should be compatible with
   C, Objective C, C++, and Objective C++.

   For non-debug builds, everything is disabled by default except for "always
   on" logging. Defining any of the symbols explicitly prevents this from
   having any effect.
*/

#undef __STDC_FORMAT_MACROS
#define __STDC_FORMAT_MACROS
#include <inttypes.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdlib.h>
#include <wtf/ExportMacros.h>
#include <wtf/StdIntExtras.h>
#include <wtf/SwiftBridging.h>

#if OS(ANDROID)
#include <android/log.h>
#endif

#if OS(DARWIN)
#include <wtf/spi/darwin/ReasonSPI.h>
#endif

#if USE(OS_LOG)
#include <os/log.h>
#endif

#if ENABLE(JOURNALD_LOG)
#define SD_JOURNAL_SUPPRESS_LOCATION
#include <systemd/sd-journal.h>
#endif

#ifdef __cplusplus
#include <concepts>
#include <cstdlib>
#include <span>
#include <type_traits>
#include <utility>
#endif

#define _XSTRINGIFY(line) #line
#define _STRINGIFY(line) _XSTRINGIFY(line)

/* ASSERT_ENABLED, the *_DISABLED macros derived from it and RELEASE_LOG_DISABLED are defined in PlatformEnable.h. */

#ifndef VERBOSE_RELEASE_LOG
#define VERBOSE_RELEASE_LOG (ENABLE(JOURNALD_LOG) || OS(ANDROID))
#endif

#define WTF_PRETTY_FUNCTION __PRETTY_FUNCTION__

#if USE(CF)
#define WTF_ATTRIBUTE_NSSTRING(formatStringArgument, extraArguments) __attribute__((__format__(__NSString__, formatStringArgument, extraArguments)))
#else
#define WTF_ATTRIBUTE_NSSTRING WTF_ATTRIBUTE_PRINTF
#endif

#define WTF_ATTRIBUTE_PRINTF(formatStringArgument, extraArguments) __attribute__((__format__(printf, formatStringArgument, extraArguments)))

#if COMPILER_HAS_ATTRIBUTE(format_matches)
#define WTF_ATTRIBUTE_PRINTF_MATCHES(formatStringArgument, formatStringTemplate) __attribute__((format_matches(printf, formatStringArgument, formatStringTemplate)))
#else
#define WTF_ATTRIBUTE_PRINTF_MATCHES(formatStringArgument, formatStringTemplate)
#endif

#if PLATFORM(IOS_FAMILY)
/* For a project that uses WTF but has no config.h, we need to explicitly set the export defines here. */
#ifndef WTF_EXPORT_PRIVATE
#define WTF_EXPORT_PRIVATE
#endif
#endif // PLATFORM(IOS_FAMILY)

/* These helper functions are always declared, but not necessarily always defined if the corresponding function is disabled. */

#ifdef __cplusplus
extern "C" {
#endif

/*
   This header file needs to be compatible with C code, [noreturn]] cannot be used here.
   Use [[noreturn]] in WebKit except this header file.
*/
#if !defined(NO_RETURN_FOR_C)
#define NO_RETURN_FOR_C __attribute((__noreturn__))
#endif

/* CRASH() - Raises a fatal error resulting in program termination and triggering either the debugger or the crash reporter.

   Use CRASH() in response to known, unrecoverable errors like out-of-memory.
   Macro is enabled in both debug and release mode.
   To test for unknown errors and verify assumptions, use ASSERT instead, to avoid impacting performance in release builds.

   Signals are ignored by the crash reporter on OS X so we must do better.
*/
#define NO_RETURN_DUE_TO_CRASH NO_RETURN_FOR_C

#ifdef __cplusplus
enum class WTFLogChannelState : uint8_t { Off, On, OnWithAccumulation };
#undef Always
enum class WTFLogLevel : uint8_t { Always, Error, Warning, Info, Debug };
namespace WTF {
class PrintStream;
}
#else
typedef uint8_t WTFLogChannelState;
typedef uint8_t WTFLogLevel;
#endif

// Channels are global variables that are never destroyed.
typedef struct SWIFT_IMMORTAL_REFERENCE {
    WTFLogChannelState state;
    const char* name;
    WTFLogLevel level;
#if !RELEASE_LOG_DISABLED && USE(OS_LOG)
    SUPPRESS_UNRETAINED_MEMBER __unsafe_unretained os_log_t osLogChannel;
#endif
} WTFLogChannel;

typedef struct {
    const char* file;
    const char* function;
    int line;
} WTFLogLocation;

#define LOG_CHANNEL(name) JOIN_LOG_CHANNEL_WITH_PREFIX(LOG_CHANNEL_PREFIX, name)
#define LOG_CHANNEL_ADDRESS(name) &LOG_CHANNEL(name),
#define JOIN_LOG_CHANNEL_WITH_PREFIX(prefix, channel) JOIN_LOG_CHANNEL_WITH_PREFIX_LEVEL_2(prefix, channel)
#define JOIN_LOG_CHANNEL_WITH_PREFIX_LEVEL_2(prefix, channel) prefix ## channel

#if PLATFORM(GTK)
#define LOG_CHANNEL_WEBKIT_SUBSYSTEM "WebKitGTK"
#elif PLATFORM(WPE)
#define LOG_CHANNEL_WEBKIT_SUBSYSTEM "WPEWebKit"
#elif PLATFORM(PLAYSTATION)
#define LOG_CHANNEL_WEBKIT_SUBSYSTEM "SceNKWebKit"
#elif PLATFORM(WIN)
#define LOG_CHANNEL_WEBKIT_SUBSYSTEM "WebKitWin"
#else
#define LOG_CHANNEL_WEBKIT_SUBSYSTEM "com.apple.WebKit"
#endif

#define DECLARE_LOG_CHANNEL(name) \
    extern WTFLogChannel LOG_CHANNEL(name);

#if !defined(DEFINE_LOG_CHANNEL)
#if USE(OS_LOG)
#define DEFINE_LOG_CHANNEL_WITH_DETAILS(name, initialState, level) \
    WTFLogChannel LOG_CHANNEL(name) = { initialState, #name, level, OS_LOG_DEFAULT };
#else
#define DEFINE_LOG_CHANNEL_WITH_DETAILS(name, initialState, level) \
    WTFLogChannel LOG_CHANNEL(name) = { initialState, #name, level };
#endif
#endif

// This file is included from C (not C++) files, so we can't say things like WTFLogChannelState::Off.
static const WTFLogChannelState logChannelStateOff = (WTFLogChannelState)0;
static const WTFLogChannelState logChannelStateOn = (WTFLogChannelState)1;
static const WTFLogLevel logLevelError = (WTFLogLevel)1;
#define DEFINE_LOG_CHANNEL(name) DEFINE_LOG_CHANNEL_WITH_DETAILS(name, logChannelStateOff, logLevelError);

WTF_EXPORT_PRIVATE void WTFReportNotImplementedYet(const char* file, int line, const char* function);
WTF_EXPORT_PRIVATE void WTFReportAssertionFailure(const char* file, int line, const char* function, const char* assertion);
WTF_EXPORT_PRIVATE void WTFReportAssertionFailureWithMessage(const char* file, int line, const char* function, const char* assertion, const char* format, ...) WTF_ATTRIBUTE_NSSTRING(5, 6);
WTF_EXPORT_PRIVATE void WTFReportArgumentAssertionFailure(const char* file, int line, const char* function, const char* argName, const char* assertion);
WTF_EXPORT_PRIVATE void WTFReportFatalError(const char* file, int line, const char* function, const char* format, ...) WTF_ATTRIBUTE_NSSTRING(4, 5);
WTF_EXPORT_PRIVATE void WTFReportError(const char* file, int line, const char* function, const char* format, ...) WTF_ATTRIBUTE_NSSTRING(4, 5);
WTF_EXPORT_PRIVATE void WTFLog(WTFLogChannel*, const char* format, ...) WTF_ATTRIBUTE_NSSTRING(2, 3);
WTF_EXPORT_PRIVATE void WTFLogVerbose(const char* file, int line, const char* function, WTFLogChannel*, const char* format, ...) WTF_ATTRIBUTE_NSSTRING(5, 6);
WTF_EXPORT_PRIVATE void WTFLogAlwaysV(const char* format, va_list) WTF_ATTRIBUTE_NSSTRING(1, 0);
WTF_EXPORT_PRIVATE void WTFLogAlways(const char* format, ...) WTF_ATTRIBUTE_NSSTRING(1, 2);
WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH void WTFLogAlwaysAndCrash(const char* format, ...) WTF_ATTRIBUTE_NSSTRING(1, 2);
WTF_EXPORT_PRIVATE void WTFLogWithLevel(WTFLogChannel*, WTFLogLevel, const char* format, ...) WTF_ATTRIBUTE_NSSTRING(3, 4);
NODELETE WTF_EXPORT_PRIVATE void WTFSetLogChannelLevel(WTFLogChannel*, WTFLogLevel);
NODELETE WTF_EXPORT_PRIVATE bool WTFWillLogWithLevel(WTFLogChannel*, WTFLogLevel);

#if ENABLE(JOURNALD_LOG)
WTF_EXPORT_PRIVATE bool WTFShouldLogToJournal(void);
#endif

WTF_EXPORT_PRIVATE NEVER_INLINE void WTFGetBacktrace(void** stack, int* size);
WTF_EXPORT_PRIVATE void WTFReportBacktraceWithPrefix(const char*);
WTF_EXPORT_PRIVATE void WTFReportBacktraceWithStackDepth(int);
WTF_EXPORT_PRIVATE void WTFReportBacktraceWithPrefixAndStackDepth(const char*, int);
WTF_EXPORT_PRIVATE void WTFReportBacktrace(void);
#ifdef __cplusplus
WTF_EXPORT_PRIVATE void WTFReportBacktraceWithPrefixAndPrintStream(WTF::PrintStream&, const char*);
WTF_EXPORT_PRIVATE void WTFPrintBacktraceWithPrefixAndPrintStream(WTF::PrintStream&, std::span<void* const> stack, const char* prefix);
WTF_EXPORT_PRIVATE void WTFPrintBacktrace(std::span<void* const> stack);
#endif

WTF_EXPORT_PRIVATE bool WTFIsDebuggerAttached(void);

#if CPU(X86_64) || CPU(X86)

#define WTF_FATAL_CRASH_INST "int3"

// This ordering was chosen to be consistent with JSC's JIT asserts. We probably shouldn't change this ordering
// since it would make tooling crash reports much harder. If, for whatever reason, we decide to change the ordering
// here we should update the abortWithReason functions.
#define CRASH_ARG_GPR0 "rdi"
#define CRASH_ARG_GPR1 "rsi"
#define CRASH_ARG_GPR2 "rdx"
#define CRASH_ARG_GPR3 "rcx"

#define CRASH_GPR0 "r11"
#define CRASH_GPR1 "r10"
#define CRASH_GPR2 "r9"
#define CRASH_GPR3 "r8"
#define CRASH_GPR4 "r15"
#define CRASH_GPR5 "r14"
#define CRASH_GPR6 "r13"

#elif CPU(ARM64)

// Bun reports crashes from a SIGTRAP handler. macOS 26 kills a process that executes
// `brk #0xbb08` with SIGKILL before any signal handler runs, so Bun uses `brk #0`, the
// instruction the ASAN configuration already uses, which is delivered as a normal SIGTRAP.
#if !defined(WTF_FATAL_CRASH_CODE)
#if ASAN_ENABLED || USE(BUN_JSC_ADDITIONS)
#define WTF_FATAL_CRASH_CODE 0x0
#else
#define WTF_FATAL_CRASH_CODE 0xbb08
#endif
#endif

#if !defined(WTF_FATAL_CRASH_INST)
#if ASAN_ENABLED || USE(BUN_JSC_ADDITIONS)
#define WTF_FATAL_CRASH_INST "brk #0x0"
#else
#define WTF_FATAL_CRASH_INST "brk #0xbb08"
#endif
#endif

// See comment above on the ordering.
#define CRASH_ARG_GPR0 "x0"
#define CRASH_ARG_GPR1 "x1"
#define CRASH_ARG_GPR2 "x2"
#define CRASH_ARG_GPR3 "x3"

#define CRASH_GPR0 "x16"
#define CRASH_GPR1 "x17"
#define CRASH_GPR2 "x19" // We skip x18, which is reserved on ARM64 for platform use.
#define CRASH_GPR3 "x20"
#define CRASH_GPR4 "x21"
#define CRASH_GPR5 "x22"
#define CRASH_GPR6 "x23"

#elif CPU(ARM_THUMB2)

#define WTF_FATAL_CRASH_INST "bkpt #0" // Remember to build with -mthumb

// See comment above on the ordering.
#define CRASH_ARG_GPR0 "r0"
#define CRASH_ARG_GPR1 "r1"
#define CRASH_ARG_GPR2 "r2"
#define CRASH_ARG_GPR3 "r3"

#define CRASH_GPR0 "r4"
#define CRASH_GPR1 "r5"
#define CRASH_GPR2 "r6"
#define CRASH_GPR3 "r8"
#define CRASH_GPR4 "r9"
#define CRASH_GPR5 "r10"
#define CRASH_GPR6 "r11"

#endif // CPU(ARM_THUMB2)

#if ASAN_ENABLED || defined(__clang_analyzer__)
#define WTFBreakpointTrap()  __builtin_trap()
#elif CPU(X86_64) || CPU(X86) || CPU(ARM64) || CPU(ARM_THUMB2)
#define WTFBreakpointTrap()  __asm__ volatile (WTF_FATAL_CRASH_INST)
#else
#define WTFBreakpointTrap() WTFCrash() // Not implemented.
#endif

#define WTFBreakpointTrapUnderConstexprContext() __builtin_trap()

#ifndef CRASH

#if defined(NDEBUG) && (OS(DARWIN) || PLATFORM(PLAYSTATION))
// Crash with a SIGTRAP i.e EXC_BREAKPOINT.
// We are not using __builtin_trap because it is only guaranteed to abort, but not necessarily
// trigger a SIGTRAP. Instead, we use inline asm to ensure that we trigger the SIGTRAP.
#define CRASH() do { \
    WTFBreakpointTrap(); \
    __builtin_unreachable(); \
} while (0)
#define CRASH_UNDER_CONSTEXPR_CONTEXT() do { \
    WTFBreakpointTrapUnderConstexprContext(); \
    __builtin_unreachable(); \
} while (0)
#elif !ENABLE(DEVELOPER_MODE) && OS(WINDOWS) && USE(BUN_JSC_ADDITIONS)
#define CRASH() WTFAbort()
#define CRASH_UNDER_CONSTEXPR_CONTEXT() WTFBreakpointTrapUnderConstexprContext()
#elif !ENABLE(DEVELOPER_MODE) && !OS(DARWIN)
#ifdef __cplusplus
#define CRASH() std::abort()
#define CRASH_UNDER_CONSTEXPR_CONTEXT() WTFBreakpointTrapUnderConstexprContext()
#else
#define CRASH() abort()
#define CRASH_UNDER_CONSTEXPR_CONTEXT() WTFBreakpointTrapUnderConstexprContext()
#endif // __cplusplus
#else
#define CRASH() WTFCrash()
#define CRASH_UNDER_CONSTEXPR_CONTEXT() WTFBreakpointTrapUnderConstexprContext()
#endif

#endif // !defined(CRASH)

NODELETE WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH void WTFCrash(void);

#if OS(WINDOWS) && USE(BUN_JSC_ADDITIONS)
// abort() puts the default action for SIGABRT back before it calls a handler, so of two threads that call it at the same moment the second ends the process
// before the handler has said anything. The reporter is called in front of abort() and does not return.
WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH void LEGACY_NODELETE WTFAbort(void);
WTF_EXPORT_PRIVATE void WTFSetAbortReporter(void (*)(void));
#endif

#ifndef CRASH_WITH_SECURITY_IMPLICATION
#define CRASH_WITH_SECURITY_IMPLICATION() WTFCrashWithSecurityImplication()
#endif

#if ENABLE(CONJECTURE_ASSERT)
extern WTF_EXPORT_PRIVATE int wtfConjectureAssertIsEnabled;
WTF_EXPORT_PRIVATE NEVER_INLINE NO_RETURN_DUE_TO_CRASH void WTFCrashDueToConjectureAssert(const char* file, int line, const char* function, const char* assertion);
#endif

NODELETE WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH void WTFCrashWithSecurityImplication(void);

#ifdef __cplusplus
}

namespace WTF {
class StringView;
}

NODELETE WTF_EXPORT_PRIVATE WTFLogChannel* WTFLogChannelByName(WTFLogChannel*[], size_t count, WTF::StringView name);
WTF_EXPORT_PRIVATE void WTFInitializeLogChannelStatesFromString(WTFLogChannel*[], size_t count, WTF::StringView logLevel);

namespace WTF {

// Notes that the current thread is about to crash, so that isAnotherThreadCrashing() is true on other threads.
WTF_EXPORT_PRIVATE void notifyCurrentThreadIsCrashing();
// Whether a thread other than the current one is about to crash.
WTF_EXPORT_PRIVATE bool isAnotherThreadCrashing();

#if LOG_DISABLED && RELEASE_LOG_DISABLED
// Lets Swift code name channels when all logging is compiled out.
inline WTFLogChannel& disabledLogChannel()
{
    static WTFLogChannel channel { };
    return channel;
}
#endif

} // namespace WTF
#endif

/* BACKTRACE

  Print a backtrace to the same location as ASSERT messages.
*/

#if BACKTRACE_DISABLED

#define BACKTRACE() ((void)0)

#else

#define BACKTRACE() do { \
    WTFReportBacktrace(); \
} while(false)

#endif

/* ASSERT, ASSERT_NOT_REACHED, ASSERT_UNUSED

  These macros are compiled out of release builds.
  Expressions inside them are evaluated in debug builds only.
*/

#if OS(WINDOWS)
/* FIXME: Change to use something other than ASSERT to avoid this conflict with the underlying platform */
#undef ASSERT
#endif

/* This header may be used in C code so we cannot rely on [[unlikely]]. */
/* Use [[likely]] / [[unlikely]] in WebKit, do not call this macro outside this header. */
#if !defined(UNLIKELY_FOR_C_ASSERTIONS)
#define UNLIKELY_FOR_C_ASSERTIONS(x) __builtin_expect(!!(x), 0)
#endif

#if !ASSERT_ENABLED

#define ASSERT(assertion, ...) ((void)0)
#define ASSERT_UNDER_CONSTEXPR_CONTEXT(assertion) ((void)0)
#define ASSERT_AT(assertion, file, line, function) ((void)0)
#define ASSERT_NOT_REACHED(...) ((void)0)
#define ASSERT_NOT_REACHED_UNDER_CONSTEXPR_CONTEXT(...) ((void)0)
#define ASSERT_NOT_IMPLEMENTED_YET() ((void)0)
#define ASSERT_IMPLIES(condition, assertion) ((void)0)
#define NO_RETURN_DUE_TO_ASSERT

#define ASSERT_UNUSED(variable, assertion, ...) ((void)variable)

#if ENABLE(SECURITY_ASSERTIONS)
#define ASSERT_NOT_REACHED_WITH_SECURITY_IMPLICATION(...) CRASH_WITH_SECURITY_IMPLICATION_AND_INFO(__VA_ARGS__)
#define ASSERT_WITH_SECURITY_IMPLICATION(assertion) \
    (UNLIKELY_FOR_C_ASSERTIONS(!(assertion)) ? \
        (WTFReportAssertionFailure(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #assertion), \
         CRASH_WITH_SECURITY_IMPLICATION()) : \
        (void)0)

#define ASSERT_WITH_SECURITY_IMPLICATION_DISABLED 0
#define NO_RETURN_DUE_TO_ASSERT_WITH_SECURITY_IMPLICATION NO_RETURN_DUE_TO_CRASH
#else /* not ENABLE(SECURITY_ASSERTIONS) */
#define ASSERT_NOT_REACHED_WITH_SECURITY_IMPLICATION(...) ((void)0)
#define ASSERT_WITH_SECURITY_IMPLICATION(assertion) ((void)0)
#define ASSERT_WITH_SECURITY_IMPLICATION_DISABLED 1
#define NO_RETURN_DUE_TO_ASSERT_WITH_SECURITY_IMPLICATION
#endif /* ENABLE(SECURITY_ASSERTIONS) */

#else /* ASSERT_ENABLED */

#define ASSERT(assertion, ...) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS(!(assertion))) { \
        WTFReportAssertionFailure(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #assertion); \
        BACKTRACE(); \
        CRASH_WITH_INFO(__VA_ARGS__); \
    } \
} while (0)

#define ASSERT_UNDER_CONSTEXPR_CONTEXT(assertion) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS(!(assertion))) { \
        WTFReportAssertionFailure(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #assertion); \
        if (!std::is_constant_evaluated()) \
            BACKTRACE(); \
        CRASH_UNDER_CONSTEXPR_CONTEXT(); \
    } \
} while (0)

#define ASSERT_AT(assertion, file, line, function) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS(!(assertion))) { \
        WTFReportAssertionFailure(file, line, function, #assertion); \
        BACKTRACE(); \
        CRASH(); \
    } \
} while (0)

#define ASSERT_NOT_REACHED(...) do { \
    WTFReportAssertionFailure(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, 0); \
    BACKTRACE(); \
    CRASH_WITH_INFO(__VA_ARGS__); \
} while (0)

#define ASSERT_NOT_REACHED_WITH_SECURITY_IMPLICATION(...) do { \
    WTFReportAssertionFailure(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, 0); \
    BACKTRACE(); \
    CRASH_WITH_SECURITY_IMPLICATION_AND_INFO(__VA_ARGS__); \
} while (0)

#define ASSERT_NOT_REACHED_UNDER_CONSTEXPR_CONTEXT(...) do { \
    if (!std::is_constant_evaluated()) \
        BACKTRACE(); \
    CRASH_UNDER_CONSTEXPR_CONTEXT(); \
} while (0)

#define ASSERT_NOT_IMPLEMENTED_YET() do { \
    WTFReportNotImplementedYet(__FILE__, __LINE__, WTF_PRETTY_FUNCTION); \
    BACKTRACE(); \
    CRASH(); \
} while (0)

#define ASSERT_IMPLIES(condition, assertion) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS((condition) && !(assertion))) { \
        WTFReportAssertionFailure(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #condition " => " #assertion); \
        BACKTRACE(); \
        CRASH(); \
    } \
} while (0)

#define ASSERT_UNUSED(variable, assertion, ...) ASSERT(assertion, __VA_ARGS__)

#define NO_RETURN_DUE_TO_ASSERT NO_RETURN_DUE_TO_CRASH
#define NO_RETURN_DUE_TO_ASSERT_WITH_SECURITY_IMPLICATION NO_RETURN_DUE_TO_CRASH

/* ASSERT_WITH_SECURITY_IMPLICATION
 
   Failure of this assertion indicates a possible security vulnerability.
   Class of vulnerabilities that it tests include bad casts, out of bounds
   accesses, use-after-frees, etc. Please file a bug using the security
   template - https://bugs.webkit.org/enter_bug.cgi?product=Security.
 
*/
#define ASSERT_WITH_SECURITY_IMPLICATION(assertion) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS(!(assertion))) { \
        WTFReportAssertionFailure(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #assertion); \
        BACKTRACE(); \
        CRASH_WITH_SECURITY_IMPLICATION(); \
    } \
} while (0)

#define ASSERT_WITH_SECURITY_IMPLICATION_DISABLED 0
#endif /* ASSERT_ENABLED */

/* Logging and assertion macros convert their arguments with PRINTF_TYPE() so that a call site
   can hand them a string or a CString directly. This header is also included from C and Objective-C files,
   where that C++ helper does not exist and the arguments have to go through unchanged.

   The conversion lives here rather than next to the SAFE_PRINTF() family in wtf/StdLibExtras.h,
   which shares it, because the macros that use it are defined here: a call site that reaches
   RELEASE_LOG() through this header has no reason to have included StdLibExtras.h, and cannot be
   made to include it from here without a cycle. */

#ifdef __cplusplus

/* WTF_FOR_EACH */

// https://www.scs.stanford.edu/~dm/blog/va-opt.html
#define WTF_PARENS ()
#define WTF_EXPAND(...) WTF_EXPAND4(WTF_EXPAND4(WTF_EXPAND4(WTF_EXPAND4(__VA_ARGS__))))
#define WTF_EXPAND4(...) WTF_EXPAND3(WTF_EXPAND3(WTF_EXPAND3(WTF_EXPAND3(__VA_ARGS__))))
#define WTF_EXPAND3(...) WTF_EXPAND2(WTF_EXPAND2(WTF_EXPAND2(WTF_EXPAND2(__VA_ARGS__))))
#define WTF_EXPAND2(...) WTF_EXPAND1(WTF_EXPAND1(WTF_EXPAND1(WTF_EXPAND1(__VA_ARGS__))))
#define WTF_EXPAND1(...) __VA_ARGS__
#define WTF_FOR_EACH_HELPER(macro, a1, ...) macro(a1) __VA_OPT__(, WTF_FOR_EACH_AGAIN WTF_PARENS (macro, __VA_ARGS__))
#define WTF_FOR_EACH_AGAIN() WTF_FOR_EACH_HELPER
#define WTF_FOR_EACH(macro, ...) __VA_OPT__(WTF_EXPAND(WTF_FOR_EACH_HELPER(macro, __VA_ARGS__)))

namespace WTF {

/* SAFE_PRINTF */

// https://gist.github.com/sehe/3374327
template<std::integral T> inline T safePrintfType(T arg) { return arg; }
template<std::floating_point T> inline T safePrintfType(T arg) { return arg; }
template<typename T> requires (std::is_pointer_v<T>) inline T CLANG_POINTER_CONVERSION safePrintfType(T arg)
{
    static_assert(!std::same_as<std::remove_cv_t<std::remove_pointer_t<T>>, char>, "char* is not bounds safe; please use a null terminated string type");
    return arg;
}

// The logging counterpart to safePrintfType(), used by the LOG and RELEASE_LOG macro families so
// that a call site can hand them a CString and let the macro reach for the pointer.
//
// Unlike safePrintfType(), this never rejects an argument: it converts what it knows how to convert
// and passes everything else through untouched, leaving the format-string checking on the log
// function itself to catch a mismatch. A log call site is a consumer of whatever the surrounding
// code already has, which may be a const char* owned by a C interface, an Objective-C object or
// block, or an enumeration, none of which it can convert to a WTF string type without a copy.
// Passing those through is also what keeps the macros working unchanged for every call site that
// has not been migrated.
//
// Scalars are taken by value rather than forwarded because the argument can be a bit-field or a
// SIMD vector element, neither of which a reference can bind to.
//
// The overloads that hand a pointer straight back are annotated CLANG_POINTER_CONVERSION rather than
// NODELETE so that the static analyzer traces an argument back to its origin through them. NODELETE
// only tells it the call is harmless, which leaves a CF or NS pointer the call site had already made
// safe, as in someFormatMacro("%@", string.createCFString().get()), looking like it originates from
// the conversion call once the macro wraps it, and so reported as unretained.
template<typename T> concept PrintfConvertibleType = !std::is_scalar_v<std::decay_t<T>>
    && requires (T&& argument) { safePrintfType(std::forward<T>(argument)); };

template<typename T> requires (std::is_scalar_v<T>) inline T CLANG_POINTER_CONVERSION printfType(T argument) { return argument; }
template<PrintfConvertibleType T> NODELETE inline decltype(auto) printfType(T&& argument) { return safePrintfType(std::forward<T>(argument)); }
template<typename T> requires (!std::is_scalar_v<std::decay_t<T>> && !PrintfConvertibleType<T>)
NODELETE inline T printfType(T argument) { return argument; }

// Before safePrintfType() or printfType() sees an argument, printfStorage() turns a string into a
// UTF8CString. That temporary lasts until the end of the full expression, so the pointer taken from it
// stays valid for the call. Everything else passes through as is. The overloads for strings are next to
// makeUTF8CString() in wtf/text/StringView.h and wtf/text/StringImplFunctions.h, which
// wtf/text/WTFString.h includes. They win over the pass-through below by being non-template functions
// or more constrained templates.
template<typename T> concept PrintfStorageScalar = std::is_scalar_v<T>;
template<typename T> concept PrintfStorageObject = !std::is_scalar_v<std::decay_t<T>>;

template<PrintfStorageScalar T> inline T CLANG_POINTER_CONVERSION printfStorage(T argument) { return argument; }
template<PrintfStorageObject T> NODELETE inline const T& printfStorage(const T& argument LIFETIME_BOUND) { return argument; }

} // namespace WTF

// SAFE_PRINTF_TYPE() is what the SAFE_PRINTF() family in wtf/StdLibExtras.h converts its arguments
// with: it rejects char* but accepts strings, which it converts to UTF-8, and known null terminated
// string types, like ASCIILiteral and CString. A type can overload 'safePrintfType' to advertise
// conversion to a null terminated string.

// We do this as a macro so that we still get compile-time checking that our
// arguments match our format string.

#define WTF_SAFE_PRINTF_ARGUMENT(argument) WTF::safePrintfType(WTF::printfStorage(argument))
#define SAFE_PRINTF_TYPE(...) WTF_FOR_EACH(WTF_SAFE_PRINTF_ARGUMENT, __VA_ARGS__)

#define WTF_PRINTF_ARGUMENT(argument) WTF::printfType(WTF::printfStorage(argument))
#define PRINTF_TYPE(...) WTF_FOR_EACH(WTF_PRINTF_ARGUMENT, __VA_ARGS__)

#define WTF_LOG_PRINTF_ARGS(...) __VA_OPT__(, PRINTF_TYPE(__VA_ARGS__))
#else
#define WTF_LOG_PRINTF_ARGS(...) __VA_OPT__(, __VA_ARGS__)
#endif

/* ASSERT_WITH_MESSAGE */

#if ASSERT_MSG_DISABLED
#define ASSERT_WITH_MESSAGE(assertion, ...) ((void)0)
#else
#define ASSERT_WITH_MESSAGE(assertion, format, ...) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS(!(assertion))) { \
        WTFReportAssertionFailureWithMessage(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #assertion, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); \
        BACKTRACE(); \
        CRASH(); \
    } \
} while (0)
#endif

#ifdef __cplusplus
constexpr bool assertionFailureDueToUnreachableCode = false;
#define ASSERT_NOT_REACHED_WITH_MESSAGE(...) ASSERT_WITH_MESSAGE(assertionFailureDueToUnreachableCode, __VA_ARGS__)
#endif

/* ASSERT_WITH_MESSAGE_UNUSED */

#if ASSERT_MSG_DISABLED
#define ASSERT_WITH_MESSAGE_UNUSED(variable, assertion, ...) ((void)variable)
#else
#define ASSERT_WITH_MESSAGE_UNUSED(variable, assertion, format, ...) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS(!(assertion))) { \
        WTFReportAssertionFailureWithMessage(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #assertion, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); \
        BACKTRACE(); \
        CRASH(); \
    } \
} while (0)
#endif
                        
                        
/* ASSERT_ARG */

#if ASSERT_ARG_DISABLED

#define ASSERT_ARG(argName, assertion) ((void)0)

#else

#define ASSERT_ARG(argName, assertion) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS(!(assertion))) { \
        WTFReportArgumentAssertionFailure(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #argName, #assertion); \
        BACKTRACE(); \
        CRASH(); \
    } \
} while (0)

#endif

/* COMPILE_ASSERT */
#ifndef COMPILE_ASSERT
#if COMPILER_SUPPORTS(C_STATIC_ASSERT)
/* Unlike static_assert below, this also works in plain C code. */
#define COMPILE_ASSERT(exp, name) _Static_assert((exp), #name)
#else
#define COMPILE_ASSERT(exp, name) static_assert((exp), #name)
#endif
#endif

#ifdef __cplusplus
namespace WTF {
template <typename T>
static constexpr bool unreachableForType = false;
template <auto v>
static constexpr bool unreachableForValue = false;
} // namespace WTF
// This could be used in a function template, or a member function of a class template.
// It will trigger in code that gets instantiated when it shouldn't, for example a template function invocation, or a constexpr-if/else branch that is actually taken.
// The 1st parameter TYPE or COMPILE_TIME_VALUE is necessary as part of delaying the assertion evaluation until instantiation, and that parameter will be visible in compiler errors.
// The 2nd parameter is an optional explanation string.
#define STATIC_ASSERT_NOT_REACHED_FOR_TYPE(TYPE, ...) do { \
    static_assert(WTF::unreachableForType<TYPE>, ##__VA_ARGS__); \
    CRASH(); \
} while (0)

#define STATIC_ASSERT_NOT_REACHED_FOR_VALUE(COMPILE_TIME_VALUE, ...) do { \
    static_assert(WTF::unreachableForValue<COMPILE_TIME_VALUE>, ##__VA_ARGS__); \
    CRASH(); \
} while (0)
#endif // __cplusplus

/* FATAL */

#if FATAL_DISABLED
#define FATAL(...) ((void)0)
#else
#define FATAL(...) do { \
    WTFReportFatalError(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, __VA_ARGS__); \
    BACKTRACE(); \
    CRASH(); \
} while (0)
#endif

/* LOG_ERROR */

#if ERROR_DISABLED
#define LOG_ERROR(...) ((void)0)
#define LOG_ERROR_ONCE(...) ((void)0)
#else
#define LOG_ERROR(format, ...) WTFReportError(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__))
#define LOG_ERROR_ONCE(...) do { \
    static std::once_flag onceFlag; \
    std::call_once( \
        onceFlag, \
        [&] { \
            LOG_ERROR(__VA_ARGS__); \
        }); \
} while (0)
#endif

/* LOG */

#if LOG_DISABLED
#define LOG(channel, ...) ((void)0)
#define LOG_ONCE(channel, ...) ((void)0)
#else
#define LOG(channel, format, ...) do { \
        if (LOG_CHANNEL(channel).state != logChannelStateOff) \
            WTFLog(&LOG_CHANNEL(channel), format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); \
    } while (0)
#define LOG_ONCE(channel, ...) do { \
    static std::once_flag onceFlag; \
    std::call_once( \
        onceFlag, \
        [&] { \
            LOG(channel, __VA_ARGS__); \
        }); \
} while (0)
#endif

/* LOG_VERBOSE */

#if LOG_DISABLED
#define LOG_VERBOSE(channel, ...) ((void)0)
#else
#define LOG_VERBOSE(channel, format, ...) do { \
        if (LOG_CHANNEL(channel).state != logChannelStateOff) \
            WTFLogVerbose(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, &LOG_CHANNEL(channel), format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); \
    } while (0)
#endif

/* LOG_WITH_LEVEL */

#if LOG_DISABLED
#define LOG_WITH_LEVEL(channel, logLevel, ...) ((void)0)
#else
#define LOG_WITH_LEVEL(channel, logLevel, format, ...) do { \
        if  (LOG_CHANNEL(channel).state != logChannelStateOff && LOG_CHANNEL(channel).level >= (logLevel)) \
            WTFLogWithLevel(&LOG_CHANNEL(channel), logLevel, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); \
    } while (0)
#endif

/* LOG_WITH_STREAM */

#if LOG_DISABLED
#define LOG_WITH_STREAM(channel, commands) ((void)0)
#else
#define LOG_WITH_STREAM(channel, commands) do { \
        if (LOG_CHANNEL(channel).state != logChannelStateOff) { \
            WTF::TextStream stream(WTF::TextStream::LineMode::SingleLine); \
            commands; \
            LOG(channel, "%s", stream.release()); \
        } \
    } while (0)
#endif

/* RELEASE_LOG */

#if USE(OS_LOG)
#define PUBLIC_LOG    "{public}"
#define PRIVATE_LOG   "{private}"
#define SENSITIVE_LOG "{sensitive}"
#else
#define PUBLIC_LOG    ""
#define PRIVATE_LOG   ""
#define SENSITIVE_LOG ""
#endif

// Convenience macros.
#define PUBLIC_LOG_STRING    PUBLIC_LOG    "s"
#define PRIVATE_LOG_STRING   PRIVATE_LOG   "s"
#define SENSITIVE_LOG_STRING SENSITIVE_LOG "s"

#if RELEASE_LOG_DISABLED

#define RELEASE_LOG(channel, ...) ((void)0)
#define RELEASE_LOG_ERROR(channel, format, ...) LOG_ERROR(format __VA_OPT__(, __VA_ARGS__))
#define RELEASE_LOG_FAULT(channel, format, ...) LOG_ERROR(format __VA_OPT__(, __VA_ARGS__))
#define RELEASE_LOG_FAULT_WITH_PAYLOAD(channel, format, ...) RELEASE_LOG_FAULT(channel, format __VA_OPT__(, __VA_ARGS__))
#define RELEASE_LOG_INFO(channel, ...) ((void)0)
#define RELEASE_LOG_DEBUG(channel, ...) ((void)0)

#define RELEASE_LOG_IF(isAllowed, channel, ...) ((void)0)
#define RELEASE_LOG_ERROR_IF(isAllowed, channel, ...) do { if (UNLIKELY_FOR_C_ASSERTIONS(isAllowed)) RELEASE_LOG_ERROR(channel, __VA_ARGS__); } while (0)
#define RELEASE_LOG_INFO_IF(isAllowed, channel, ...) ((void)0)
#define RELEASE_LOG_DEBUG_IF(isAllowed, channel, ...) ((void)0)

#define RELEASE_LOG_WITH_LEVEL(channel, level, ...) ((void)0)
#define RELEASE_LOG_WITH_LEVEL_IF(isAllowed, channel, level, ...) do { if (isAllowed) RELEASE_LOG_WITH_LEVEL(channel, level, __VA_ARGS__); } while (0)

#elif USE(OS_LOG)

#define RELEASE_LOG(channel, format, ...) WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN SUPPRESS_UNCOUNTED_LOCAL os_log(LOG_CHANNEL(channel).osLogChannel, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)) WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
#define RELEASE_LOG_ERROR(channel, format, ...) WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN SUPPRESS_UNCOUNTED_LOCAL os_log_error(LOG_CHANNEL(channel).osLogChannel, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)) WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
#define RELEASE_LOG_FAULT(channel, format, ...) WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN SUPPRESS_UNCOUNTED_LOCAL os_log_fault(LOG_CHANNEL(channel).osLogChannel, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)) WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
#define RELEASE_LOG_FAULT_WITH_PAYLOAD(channel, format, ...) do { \
    RELEASE_LOG_ERROR(channel, format __VA_OPT__(, __VA_ARGS__)); \
    std::array<char, 1024> buffer { }; \
    SAFE_SPRINTF(std::span { buffer }, format, __VA_ARGS__); \
    os_fault_with_payload(OS_REASON_WEBKIT, 0, nullptr, 0, buffer.data(), 0); \
} while (0)
#define RELEASE_LOG_INFO(channel, format, ...) WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN SUPPRESS_UNCOUNTED_LOCAL os_log_info(LOG_CHANNEL(channel).osLogChannel, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)) WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
#define RELEASE_LOG_DEBUG(channel, format, ...) WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN SUPPRESS_UNCOUNTED_LOCAL os_log_debug(LOG_CHANNEL(channel).osLogChannel, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)) WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
#define RELEASE_LOG_WITH_LEVEL(channel, logLevel, format, ...) do { \
    if (LOG_CHANNEL(channel).level >= (logLevel)) \
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN \
        SUPPRESS_UNCOUNTED_LOCAL os_log(LOG_CHANNEL(channel).osLogChannel, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); \
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END \
} while (0)

#define RELEASE_LOG_WITH_LEVEL_IF(isAllowed, channel, logLevel, format, ...) do { \
    if ((isAllowed) && LOG_CHANNEL(channel).level >= (logLevel)) \
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN \
        SUPPRESS_UNCOUNTED_LOCAL os_log(LOG_CHANNEL(channel).osLogChannel, format WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); \
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END \
} while (0)

#elif OS(ANDROID)

// WTF_RELEASE_LOG_SEND is the only implementation of RELEASE_LOG for each non-os_log platform.
// WTF::releaseLogPreformatted() also uses it, so that Swift shares the backend.
#define WTF_RELEASE_LOG_PRIORITY_DEFAULT ANDROID_LOG_VERBOSE
#define WTF_RELEASE_LOG_PRIORITY_INFO ANDROID_LOG_INFO
#define WTF_RELEASE_LOG_PRIORITY_DEBUG ANDROID_LOG_DEBUG
#define WTF_RELEASE_LOG_PRIORITY_ERROR ANDROID_LOG_ERROR
#define WTF_RELEASE_LOG_PRIORITY_FAULT ANDROID_LOG_FATAL
#define WTF_RELEASE_LOG_WITH_LEVEL_PRIORITY(logLevel) WTF_RELEASE_LOG_PRIORITY_DEFAULT

#define WTF_RELEASE_LOG_SEND(channel, priority, file, line, function, fmt, ...) do { \
    auto& logChannel = (channel); \
    if (logChannel.state != WTFLogChannelState::Off) \
        __android_log_print(priority, LOG_CHANNEL_WEBKIT_SUBSYSTEM, "[%s] " fmt, logChannel.name WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); \
} while (0)

#define RELEASE_LOG_FAULT_WITH_PAYLOAD(channel, format, ...) RELEASE_LOG_FAULT(channel, format __VA_OPT__(, __VA_ARGS__))

#elif ENABLE(JOURNALD_LOG)

inline void wtfCompileTimeCheckPrintfSpecifier(const char*, ...) WTF_ATTRIBUTE_PRINTF(1, 2);
inline void wtfCompileTimeCheckPrintfSpecifier(const char* format, ...)
{
    UNUSED_PARAM(format); // Function intentionally empty.
}

inline const char* wtfLogPriorityName(int priority)
{
    switch (priority) {
    case LOG_CRIT:
        return "crit";
    case LOG_ERR:
        return "err";
    case LOG_WARNING:
        return "warning";
    case LOG_NOTICE:
        return "notice";
    case LOG_INFO:
        return "info";
    case LOG_DEBUG:
        return "debug";
    default:
        return "log";
    }
}

#define JOURNAL_FALLBACK_LOGF(logChannel, priority, file, line, function, fmt, ...) do { \
    IGNORE_WARNINGS_BEGIN("unsafe-buffer-usage-in-libc-call") \
    fprintf(stderr, "[" LOG_CHANNEL_WEBKIT_SUBSYSTEM ":%s:%s] " fmt " [%s:%u %s]\n", logChannel.name, wtfLogPriorityName(priority) WTF_LOG_PRINTF_ARGS(__VA_ARGS__), file, static_cast<unsigned>(line), function); /* NOLINT(safercpp/printf): SAFE_FPRINTF rejects the const char* arguments that the logging macros accept. */ \
    IGNORE_WARNINGS_END \
} while (0)

#define WTF_RELEASE_LOG_PRIORITY_DEFAULT LOG_NOTICE
#define WTF_RELEASE_LOG_PRIORITY_INFO LOG_INFO
#define WTF_RELEASE_LOG_PRIORITY_DEBUG LOG_DEBUG
#define WTF_RELEASE_LOG_PRIORITY_ERROR LOG_ERR
#define WTF_RELEASE_LOG_PRIORITY_FAULT LOG_CRIT
#define WTF_RELEASE_LOG_WITH_LEVEL_PRIORITY(logLevel) WTF_RELEASE_LOG_PRIORITY_INFO

// The CODE_* fields are what sd_journal_send_with_location() adds, but this form also accepts a location that is not a literal.
#define WTF_RELEASE_LOG_SEND(channel, priority, file, line, function, fmt, ...) do { \
    IGNORE_WARNINGS_BEGIN("unsafe-buffer-usage-in-format-attr-call") \
    wtfCompileTimeCheckPrintfSpecifier(fmt WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); \
    auto& logChannel = (channel); \
    if (logChannel.state != WTFLogChannelState::Off) { \
        if (WTFShouldLogToJournal()) \
            sd_journal_send("CODE_FILE=%s", file, "CODE_LINE=%u", static_cast<unsigned>(line), "CODE_FUNC=%s", function, "WEBKIT_SUBSYSTEM=" LOG_CHANNEL_WEBKIT_SUBSYSTEM, "WEBKIT_CHANNEL=%s", logChannel.name, "PRIORITY=%u", static_cast<unsigned>(priority), "MESSAGE=" fmt WTF_LOG_PRINTF_ARGS(__VA_ARGS__), nullptr); \
        else \
            JOURNAL_FALLBACK_LOGF(logChannel, priority, file, line, function, fmt __VA_OPT__(, __VA_ARGS__)); \
    } \
    IGNORE_WARNINGS_END \
} while (0)

#define RELEASE_LOG_FAULT_WITH_PAYLOAD(channel, format, ...) RELEASE_LOG_FAULT(channel, format __VA_OPT__(, SAFE_PRINTF_TYPE(__VA_ARGS__)))

#else

#define WTF_RELEASE_LOG_PRIORITY_DEFAULT 4
#define WTF_RELEASE_LOG_PRIORITY_INFO 3
#define WTF_RELEASE_LOG_PRIORITY_DEBUG 4
#define WTF_RELEASE_LOG_PRIORITY_ERROR 1
#define WTF_RELEASE_LOG_PRIORITY_FAULT 2
#define WTF_RELEASE_LOG_WITH_LEVEL_PRIORITY(logLevel) (logLevel)

#define WTF_RELEASE_LOG_SEND(channel, priority, file, line, function, fmt, ...) do { \
    auto& logChannel = (channel); \
    if (logChannel.state != WTFLogChannelState::Off) { \
        IGNORE_WARNINGS_BEGIN("unsafe-buffer-usage-in-libc-call") \
        fprintf(stderr, "[" LOG_CHANNEL_WEBKIT_SUBSYSTEM ":%s:%u] " fmt "\n", logChannel.name, static_cast<unsigned>(priority) WTF_LOG_PRINTF_ARGS(__VA_ARGS__)); /* NOLINT(safercpp/printf): SAFE_FPRINTF rejects the const char* arguments that the logging macros accept. */ \
        IGNORE_WARNINGS_END \
    } \
} while (0)

#define RELEASE_LOG_FAULT_WITH_PAYLOAD(channel, format, ...) RELEASE_LOG_FAULT(channel, format __VA_OPT__(, __VA_ARGS__))

#endif

#if !RELEASE_LOG_DISABLED && !USE(OS_LOG)

#define WTF_RELEASE_LOG_AT(channel, priority, ...) WTF_RELEASE_LOG_SEND(LOG_CHANNEL(channel), priority, __FILE__, __LINE__, __func__, __VA_ARGS__)

#define RELEASE_LOG(channel, ...) WTF_RELEASE_LOG_AT(channel, WTF_RELEASE_LOG_PRIORITY_DEFAULT, __VA_ARGS__)
#define RELEASE_LOG_ERROR(channel, ...) WTF_RELEASE_LOG_AT(channel, WTF_RELEASE_LOG_PRIORITY_ERROR, __VA_ARGS__)
#define RELEASE_LOG_FAULT(channel, ...) WTF_RELEASE_LOG_AT(channel, WTF_RELEASE_LOG_PRIORITY_FAULT, __VA_ARGS__)
#define RELEASE_LOG_INFO(channel, ...) WTF_RELEASE_LOG_AT(channel, WTF_RELEASE_LOG_PRIORITY_INFO, __VA_ARGS__)
#define RELEASE_LOG_DEBUG(channel, ...) WTF_RELEASE_LOG_AT(channel, WTF_RELEASE_LOG_PRIORITY_DEBUG, __VA_ARGS__)

#define RELEASE_LOG_WITH_LEVEL(channel, logLevel, ...) do { \
    if (LOG_CHANNEL(channel).level >= (logLevel)) \
        WTF_RELEASE_LOG_AT(channel, WTF_RELEASE_LOG_WITH_LEVEL_PRIORITY(logLevel), __VA_ARGS__); \
} while (0)

#define RELEASE_LOG_WITH_LEVEL_IF(isAllowed, channel, logLevel, ...) do { \
    if ((isAllowed) && LOG_CHANNEL(channel).level >= (logLevel)) \
        WTF_RELEASE_LOG_AT(channel, WTF_RELEASE_LOG_WITH_LEVEL_PRIORITY(logLevel), __VA_ARGS__); \
} while (0)

#endif

#if !RELEASE_LOG_DISABLED
#define RELEASE_LOG_IF(isAllowed, channel, ...) do { if (isAllowed) RELEASE_LOG(channel, __VA_ARGS__); } while (0)
#define RELEASE_LOG_ERROR_IF(isAllowed, channel, ...) do { if (UNLIKELY_FOR_C_ASSERTIONS(isAllowed)) RELEASE_LOG_ERROR(channel, __VA_ARGS__); } while (0)
#define RELEASE_LOG_INFO_IF(isAllowed, channel, ...) do { if (UNLIKELY_FOR_C_ASSERTIONS(isAllowed)) RELEASE_LOG_INFO(channel, __VA_ARGS__); } while (0)
#define RELEASE_LOG_DEBUG_IF(isAllowed, channel, ...) do { if (UNLIKELY_FOR_C_ASSERTIONS(isAllowed)) RELEASE_LOG_DEBUG(channel, __VA_ARGS__); } while (0)
#endif

/* ALWAYS_LOG */

#define ALWAYS_LOG_WITH_STREAM(commands) do { \
        WTF::TextStream stream(WTF::TextStream::LineMode::SingleLine); \
        commands; \
        SAFE_WTFLOGALWAYS("%s", stream.release()); \
    } while (0)

#define WTF_ALWAYS_LOG(commands) do { \
        WTF::TextStream stream(WTF::TextStream::LineMode::SingleLine); \
        stream << commands; \
        SAFE_WTFLOGALWAYS("%s", stream.release()); \
    } while (0)

/* RELEASE_ASSERT */

#if !ASSERT_ENABLED

#define RELEASE_ASSERT(assertion, ...) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS(!(assertion))) \
        CRASH_WITH_INFO(__VA_ARGS__); \
} while (0)
#define RELEASE_ASSERT_WITH_MESSAGE(assertion, ...) RELEASE_ASSERT(assertion)
#define RELEASE_ASSERT_WITH_SECURITY_IMPLICATION(assertion) RELEASE_ASSERT(assertion)
#define RELEASE_ASSERT_NOT_REACHED(...) CRASH_WITH_INFO(__VA_ARGS__)
#define RELEASE_ASSERT_NOT_REACHED_UNDER_CONSTEXPR_CONTEXT() CRASH_UNDER_CONSTEXPR_CONTEXT();
#define RELEASE_ASSERT_UNDER_CONSTEXPR_CONTEXT(assertion) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS(!(assertion))) { \
        CRASH_UNDER_CONSTEXPR_CONTEXT(); \
    } \
} while (0)
#define RELEASE_ASSERT_IMPLIES(condition, assertion) do { \
    if (UNLIKELY_FOR_C_ASSERTIONS((condition) && !(assertion))) { \
        CRASH(); \
    } \
} while (0)

#else /* ASSERT_ENABLED */

#define RELEASE_ASSERT(assertion, ...) ASSERT(assertion, __VA_ARGS__)
#define RELEASE_ASSERT_WITH_MESSAGE(assertion, ...) ASSERT_WITH_MESSAGE(assertion, __VA_ARGS__)
#define RELEASE_ASSERT_WITH_SECURITY_IMPLICATION(assertion) ASSERT_WITH_SECURITY_IMPLICATION(assertion)
#define RELEASE_ASSERT_NOT_REACHED(...) ASSERT_NOT_REACHED(__VA_ARGS__)
#define RELEASE_ASSERT_NOT_REACHED_UNDER_CONSTEXPR_CONTEXT() ASSERT_NOT_REACHED_UNDER_CONSTEXPR_CONTEXT()
#define RELEASE_ASSERT_UNDER_CONSTEXPR_CONTEXT(assertion) ASSERT_UNDER_CONSTEXPR_CONTEXT(assertion)
#define RELEASE_ASSERT_IMPLIES(condition, assertion) ASSERT_IMPLIES(condition, assertion)

#endif /* ASSERT_ENABLED */

/* CONJECTURE_ASSERT is only used to facilitate on-going analysis work to test conjectures
   about the code. We want to be able to land these in the code base for some time to enable
   extended testing.

   If the conjecture is proven false, then the CONJECTURE_ASSERT should either be removed or
   updated to test a new conjecture. If the conjecture is proven true, the CONJECTURE_ASSERT
   should either be promoted to an ASSERT or RELEASE_ASSERT as appropriate, or removed if
   deemed of low value.

   The number of CONJECTURE_ASSERTs should not be growing unboundedly, and they should not
   stay in the codebase perpetually.

   There is no EWS coverage for CONJECTURE_ASSERTs. So, if you add one, you are responsible
   for making sure it builds with ENABLE_CONJECTURE_ASSERT set to 1, and for running tests on
   your build to make sure that the assertion is not immediately failing.

   To run with CONJECTURE_ASSERTs enabled, you also need to define the environmental variable
   ENABLE_WEBKIT_CONJECTURE_ASSERT. Otherwise, the assertion will not be tested.
*/
#if ENABLE(CONJECTURE_ASSERT)
#define CONJECTURE_ASSERT(assertion, ...) do { \
        if (UNLIKELY_FOR_C_ASSERTIONS(wtfConjectureAssertIsEnabled && !(assertion))) \
            WTFCrashDueToConjectureAssert(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #assertion); \
    } while (false)
#define CONJECTURE_ASSERT_IMPLIES(condition, assertion)  do { \
        if (UNLIKELY_FOR_C_ASSERTIONS(wtfConjectureAssertIsEnabled && (condition) && !(assertion))) \
            WTFCrashDueToConjectureAssert(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, #assertion); \
    } while (false)
#else
#define CONJECTURE_ASSERT(assertion, ...)
#define CONJECTURE_ASSERT_IMPLIES(condition, assertion)
#endif

#ifdef __cplusplus
#define RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE(...) RELEASE_ASSERT_WITH_MESSAGE(assertionFailureDueToUnreachableCode, __VA_ARGS__)

// The combination of line, file, and function should be a unique number per call to this crash. This tricks the compiler into not coalescing calls to WTFCrashWithInfo.
// The easiest way to fill these values per translation unit is to pass __LINE__, __FILE__, and WTF_PRETTY_FUNCTION.
NODELETE WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH NOT_TAIL_CALLED void WTFCrashWithInfoImpl(int line, const char* file, const char* function, UCPURegister reason, UCPURegister misc1, UCPURegister misc2, UCPURegister misc3, UCPURegister misc4, UCPURegister misc5, UCPURegister misc6);
NODELETE WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH NOT_TAIL_CALLED void WTFCrashWithInfoImpl(int line, const char* file, const char* function, UCPURegister reason, UCPURegister misc1, UCPURegister misc2, UCPURegister misc3, UCPURegister misc4, UCPURegister misc5);
WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH NOT_TAIL_CALLED void WTFCrashWithInfoImpl(int line, const char* file, const char* function, UCPURegister reason, UCPURegister misc1, UCPURegister misc2, UCPURegister misc3, UCPURegister misc4);
WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH NOT_TAIL_CALLED void WTFCrashWithInfoImpl(int line, const char* file, const char* function, UCPURegister reason, UCPURegister misc1, UCPURegister misc2, UCPURegister misc3);
WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH NOT_TAIL_CALLED void WTFCrashWithInfoImpl(int line, const char* file, const char* function, UCPURegister reason, UCPURegister misc1, UCPURegister misc2);
WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH NOT_TAIL_CALLED void WTFCrashWithInfoImpl(int line, const char* file, const char* function, UCPURegister reason, UCPURegister misc1);
WTF_EXPORT_PRIVATE NO_RETURN_DUE_TO_CRASH NOT_TAIL_CALLED void WTFCrashWithInfoImpl(int line, const char* file, const char* function, UCPURegister reason);
#if !ASAN_ENABLED && !defined(__clang_analyzer__) && (OS(DARWIN) || PLATFORM(PLAYSTATION)) && (CPU(X86_64) || CPU(ARM64))
NO_RETURN_DUE_TO_CRASH ALWAYS_INLINE void WTFCrashWithInfo(int line, const char* file, const char* function);
#else
NO_RETURN_DUE_TO_CRASH NOT_TAIL_CALLED void WTFCrashWithInfo(int line, const char* file, const char* function);
#endif

template<typename T>
ALWAYS_INLINE UCPURegister wtfCrashArg(T* arg) { return reinterpret_cast<UCPURegister>(arg); }

template<typename T>
ALWAYS_INLINE UCPURegister wtfCrashArg(T arg) { return static_cast<UCPURegister>(arg); }

template<typename T>
NO_RETURN_DUE_TO_CRASH ALWAYS_INLINE void WTFCrashWithInfo(int line, const char* file, const char* function, T reason)
{
    WTFCrashWithInfoImpl(line, file, function, wtfCrashArg(reason));
}

template<typename T, typename U>
NO_RETURN_DUE_TO_CRASH ALWAYS_INLINE void WTFCrashWithInfo(int line, const char* file, const char* function, T reason, U misc1)
{
    WTFCrashWithInfoImpl(line, file, function, wtfCrashArg(reason), wtfCrashArg(misc1));
}

template<typename T, typename U, typename V>
NO_RETURN_DUE_TO_CRASH ALWAYS_INLINE void WTFCrashWithInfo(int line, const char* file, const char* function, T reason, U misc1, V misc2)
{
    WTFCrashWithInfoImpl(line, file, function, wtfCrashArg(reason), wtfCrashArg(misc1), wtfCrashArg(misc2));
}

template<typename T, typename U, typename V, typename W>
NO_RETURN_DUE_TO_CRASH ALWAYS_INLINE void WTFCrashWithInfo(int line, const char* file, const char* function, T reason, U misc1, V misc2, W misc3)
{
    WTFCrashWithInfoImpl(line, file, function, wtfCrashArg(reason), wtfCrashArg(misc1), wtfCrashArg(misc2), wtfCrashArg(misc3));
}

template<typename T, typename U, typename V, typename W, typename X>
NO_RETURN_DUE_TO_CRASH ALWAYS_INLINE void WTFCrashWithInfo(int line, const char* file, const char* function, T reason, U misc1, V misc2, W misc3, X misc4)
{
    WTFCrashWithInfoImpl(line, file, function, wtfCrashArg(reason), wtfCrashArg(misc1), wtfCrashArg(misc2), wtfCrashArg(misc3), wtfCrashArg(misc4));
}

template<typename T, typename U, typename V, typename W, typename X, typename Y>
NO_RETURN_DUE_TO_CRASH ALWAYS_INLINE void WTFCrashWithInfo(int line, const char* file, const char* function, T reason, U misc1, V misc2, W misc3, X misc4, Y misc5)
{
    WTFCrashWithInfoImpl(line, file, function, wtfCrashArg(reason), wtfCrashArg(misc1), wtfCrashArg(misc2), wtfCrashArg(misc3), wtfCrashArg(misc4), wtfCrashArg(misc5));
}

template<typename T, typename U, typename V, typename W, typename X, typename Y, typename Z>
NO_RETURN_DUE_TO_CRASH ALWAYS_INLINE void WTFCrashWithInfo(int line, const char* file, const char* function, T reason, U misc1, V misc2, W misc3, X misc4, Y misc5, Z misc6)
{
    WTFCrashWithInfoImpl(line, file, function, wtfCrashArg(reason), wtfCrashArg(misc1), wtfCrashArg(misc2), wtfCrashArg(misc3), wtfCrashArg(misc4), wtfCrashArg(misc5), wtfCrashArg(misc6));
}

#if !ASAN_ENABLED && !defined(__clang_analyzer__) && (OS(DARWIN) || PLATFORM(PLAYSTATION)) && (CPU(X86_64) || CPU(ARM64))

NO_RETURN_DUE_TO_CRASH ALWAYS_INLINE void WTFCrashWithInfo(int line, const char* file, const char* function)
{
    UCPURegister x0Value = static_cast<UCPURegister>(static_cast<int64_t>(line));
    UCPURegister x1Value = reinterpret_cast<UCPURegister>(file);
    UCPURegister x2Value = reinterpret_cast<UCPURegister>(function);
    register UCPURegister x0GPR __asm__(CRASH_ARG_GPR0) = x0Value;
    register UCPURegister x1GPR __asm__(CRASH_ARG_GPR1) = x1Value;
    register UCPURegister x2GPR __asm__(CRASH_ARG_GPR2) = x2Value;
    __asm__ volatile (WTF_FATAL_CRASH_INST : : "r"(x0GPR), "r"(x1GPR), "r"(x2GPR));
    __builtin_unreachable();
}

#else

inline void WTFCrashWithInfo(int, const char*, const char*)
// optnone prevents inlining so a breakpoint here sees the crash site in its arguments; it costs ~3.6 MB, so GTK/WPE production builds skip it.
#if COMPILER(CLANG) && (ENABLE(DEVELOPER_MODE) || !(PLATFORM(GTK) || PLATFORM(WPE)))
    __attribute__((optnone))
#endif
{
    CRASH();
}

#endif

namespace WTF {
inline void isIntegralOrPointerType() { }

template<typename T, typename... Types>
void isIntegralOrPointerType(T, Types... types)
{
    static_assert(std::is_integral<T>::value || std::is_enum<T>::value || std::is_pointer<T>::value, "All types need to be std::bit_cast-able to integral type for logging");
    isIntegralOrPointerType(types...);
}

#if PLATFORM(COCOA) || OS(ANDROID)
NODELETE WTF_EXPORT_PRIVATE void disableForwardingVPrintfStdErrToOSLog();
#endif

} // namespace WTF

inline void compilerFenceForCrash()
{
    asm volatile("" ::: "memory");
}

#ifndef CRASH_WITH_INFO

#define PP_THIRD_ARG(a,b,c,...) c
#define VA_OPT_SUPPORTED_I(...) PP_THIRD_ARG(__VA_OPT__(,),true,false,)
#define VA_OPT_SUPPORTED VA_OPT_SUPPORTED_I(?)

// Avoid fully qualified names in release builds because they bloat binary size and prevent linker de-duplication.
// FIXME: Using __func__ on Windows makes the Swift module of WebKit produce an object file the linker rejects
// with LNK1136 (invalid or corrupt file).
#if ASSERT_ENABLED || OS(WINDOWS)
#define WTF_CRASH_FUNCTION_NAME WTF_PRETTY_FUNCTION
#else
#define WTF_CRASH_FUNCTION_NAME __func__
#endif

// This is useful if you are going to stuff data into registers before crashing, like the
// crashWithInfo functions below.
#if USE(BUN_JSC_ADDITIONS) && !ASSERT_ENABLED && !(!ASAN_ENABLED && (OS(DARWIN) || PLATFORM(PLAYSTATION)) && (CPU(X86_64) || CPU(ARM64)))
// On platforms where WTFCrashWithInfo / WTFCrashWithInfoImpl ignore the
// file/function arguments and just CRASH() (see the #else branches above and
// in Assertions.cpp), don't materialize __FILE__ / __PRETTY_FUNCTION__ at the
// ~17,000 call sites — they account for ~550 KB of unreferenced .rodata in
// release builds. __LINE__ is kept so call sites remain distinct for ICF.
// DFG_CRASH and similar macros that *do* print their arguments take
// WTF_PRETTY_FUNCTION directly and are unaffected.
#if !VA_OPT_SUPPORTED
#define CRASH_WITH_INFO(...) do { \
        WTF::isIntegralOrPointerType(__VA_ARGS__); \
        compilerFenceForCrash(); \
        WTFCrashWithInfo(__LINE__, nullptr, nullptr, ##__VA_ARGS__); \
    } while (false)
#else
#define CRASH_WITH_INFO(...) do { \
        WTF::isIntegralOrPointerType(__VA_ARGS__); \
        compilerFenceForCrash(); \
        WTFCrashWithInfo(__LINE__, nullptr, nullptr __VA_OPT__(,) __VA_ARGS__); \
    } while (false)
#endif
#elif !VA_OPT_SUPPORTED
#define CRASH_WITH_INFO(...) do { \
        WTF::isIntegralOrPointerType(__VA_ARGS__); \
        compilerFenceForCrash(); \
        WTFCrashWithInfo(__LINE__, __FILE__, WTF_CRASH_FUNCTION_NAME, ##__VA_ARGS__); \
    } while (false)
#else
#define CRASH_WITH_INFO(...) do { \
        WTF::isIntegralOrPointerType(__VA_ARGS__); \
        compilerFenceForCrash(); \
        WTFCrashWithInfo(__LINE__, __FILE__, WTF_CRASH_FUNCTION_NAME __VA_OPT__(,) __VA_ARGS__); \
    } while (false)
#endif
#endif // CRASH_WITH_INFO

#ifndef CRASH_WITH_SECURITY_IMPLICATION_AND_INFO
#define CRASH_WITH_SECURITY_IMPLICATION_AND_INFO CRASH_WITH_INFO
#endif // CRASH_WITH_SECURITY_IMPLICATION_AND_INFO

#else /* not __cplusplus */

#ifndef CRASH_WITH_INFO
#define CRASH_WITH_INFO() CRASH()
#endif

#endif /* __cplusplus */

#if OS(DARWIN) && !USE(BUN_JSC_ADDITIONS)
#define CRASH_WITH_EXTRA_SECURITY_IMPLICATION_AND_INFO(abortReason, abortMsg, ...) do { \
        if (g_wtfConfig.useSpecialAbortForExtraSecurityImplications) \
            abort_with_reason(OS_REASON_WEBKIT, abortReason, abortMsg, OS_REASON_FLAG_SECURITY_SENSITIVE); \
        CRASH_WITH_INFO(__VA_ARGS__); \
    } while (false)
#else
#define CRASH_WITH_EXTRA_SECURITY_IMPLICATION_AND_INFO(abortReason, abortMsg, ...) CRASH_WITH_INFO(__VA_ARGS__)
#endif

/* UNREACHABLE_FOR_PLATFORM */

#if COMPILER(CLANG)
// This would be a macro except that its use of #pragma works best around
// a function. Hence it uses macro naming convention.
IGNORE_WARNINGS_BEGIN("missing-noreturn")
static inline void UNREACHABLE_FOR_PLATFORM(void)
{
    // This *MUST* be a release assert. We use it in places where it's better to crash than to keep
    // going.
    RELEASE_ASSERT_NOT_REACHED();
}
IGNORE_WARNINGS_END
#else
#define UNREACHABLE_FOR_PLATFORM() RELEASE_ASSERT_NOT_REACHED()
#endif
