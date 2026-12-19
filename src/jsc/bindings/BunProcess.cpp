#include "ModuleLoader.h"
#include "ModuleHooks.h"
#include "NodeCommandLine.h"
#include "NodeRequireModule.h"
#include "napi.h"

#include "BunPermission.h"
#include "isBuiltinModule.h"
#include <JavaScriptCore/EvalOrigin.h>
#include <JavaScriptCore/JSWeakMap.h>
#include "UtilInspect.h"
#include "BunProcess.h"
#include "JSBuffer.h"
#include "JSBufferEncodingType.h"
#include "TraceSigint.h"
#include "BunDebugger.h"
#include "ProcessTimeout.h"
#include "NodeAsyncHooks.h"
#include "GeneratedGlobalScope.h"
#include "BunCompiledModules.h"
#include "BunSignalActions.h"
#include "ObjectBindings.h"
#include "OutPtr.h"
#include "OwnedFd.h"
#include "DLHandleMap.h"
#include "WebCoreJSBuiltins.h"
#include "v8/node.h"

// Include the CMake-generated dependency versions header
#include "bun_dependency_versions.h"
#include <node_version.h>
#include <node/zlib.h>
#include <wtf/Scope.h>
#include <JavaScriptCore/AOTBuiltinModules.h>
#include <JavaScriptCore/ExceptionHelpers.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/ProxyObject.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSMicrotask.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/NumberPrototype.h>
#include "JSCommonJSModule.h"
#include "ErrorCode+List.h"
#include "JavaScriptCore/ArgList.h"
#include "JavaScriptCore/CallData.h"
#include "JavaScriptCore/TopExceptionScope.h"
#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/JSCast.h"
#include "JavaScriptCore/JSMap.h"
#include "JavaScriptCore/JSMapInlines.h"
#include "JavaScriptCore/JSObjectInlines.h"
#include "JavaScriptCore/JSString.h"
#include "JavaScriptCore/JSType.h"
#include "JavaScriptCore/MathCommon.h"
#include "JavaScriptCore/Protect.h"
#include "JavaScriptCore/PutPropertySlot.h"
#include "GeneratedDomContext.h"
#include "headers-handwritten.h"
#include "ZigGlobalObject.h"
#include "ModuleGraph.h"
#include "FormatStackTraceForJS.h"
#include "headers.h"
#include "JSEnvironmentVariableMap.h"
#include "ImportMetaObject.h"
#include "JavaScriptCore/ScriptCallStackFactory.h"
#include "JavaScriptCore/ConsoleMessage.h"
#include "JavaScriptCore/InspectorConsoleAgent.h"
#include "JavaScriptCore/JSGlobalObjectDebuggable.h"
#include <JavaScriptCore/StackFrame.h>
#include <sys/stat.h>
#include "ConsoleObject.h"
#include <JavaScriptCore/GetterSetter.h>
#include <JavaScriptCore/LazyProperty.h>
#include <JavaScriptCore/LazyPropertyInlines.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include "wtf-bindings.h"
#include "EventLoopTask.h"
#include "JSEventListener.h"
#include <JavaScriptCore/StructureCache.h>

#include "ProcessBindingTTYWrap.h"
#include "wtf/Threading.h"
#include "wtf/text/ASCIILiteral.h"
#include "wtf/text/StringToIntegerConversion.h"
#include "wtf/text/OrdinalNumber.h"
#include "NodeValidator.h"
#include "NodeModuleModule.h"
#include "JSX509Certificate.h"
#include "PathInlines.h"
#include <JavaScriptCore/JSONObject.h>
#include <wtf/ProcessID.h>

#include "AsyncContextFrame.h"
#include "ErrorCode.h"
#include "GeneratedIpcHost.h"
#include "GeneratedBlob.h"

#include "napi_handle_scope.h"
#include "napi_external.h"

#ifndef WIN32
#include <errno.h>
#include <dlfcn.h>
#include <limits.h>
#include <sys/ioctl.h>
#include <termios.h>
#include <netdb.h>
#include <unistd.h>
#include <sys/utsname.h>
#include <sys/types.h>
#include <pwd.h>
#include <grp.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/resource.h>
#include <poll.h>
#include <sys/select.h>
#else
#include <uv.h>
#include <io.h>
#include <fcntl.h>
#include "NodeExeImportsWindows.h"
typedef int mode_t;
extern "C" uint32_t Bun__getUmask();
extern "C" uint32_t Bun__setUmask(uint32_t);
#define umask Bun__setUmask
#endif
#include "JSNextTickQueue.h"
#include "ProcessBindingUV.h"
#include "ProcessBindingNatives.h"

#if OS(LINUX)
#include <features.h>
#ifdef __GNU_LIBRARY__
#include <gnu/libc-version.h>
#endif
#endif

#if ASSERT_ENABLED
#include <JavaScriptCore/IntegrityInlines.h>
#endif

#if OS(DARWIN)
#include <mach-o/dyld.h>
#include <unicode/uversion.h>
#elif !OS(WINDOWS)
#include <link.h>
#endif

#pragma mark - Node.js Process

#if defined(__APPLE__)
#include <mach/mach.h>
#include <mach/mach_time.h>
#include <pthread.h>
#include <spawn.h>
#include <sys/sysctl.h>
#endif

#if defined(__linux__) || defined(__FreeBSD__)
#include <sys/resource.h>
#include <sys/time.h>
#include <sys/stat.h>
#include <fcntl.h>
#endif

#if defined(__FreeBSD__)
#include <sys/types.h>
#include <sys/sysctl.h>
#include <sys/user.h>
#endif

#if !defined(_MSC_VER)
#include <unistd.h> // setuid, getuid
#endif

#include <cstring>
#include "ErrorStackTrace.h"
extern "C" bool isBunTest;
extern "C" bool Bun__Node__ProcessNoDeprecation;
extern "C" bool Bun__Node__ProcessNoWarnings;
extern "C" bool Bun__Node__ProcessTraceWarnings;
extern "C" bool Bun__Node__ProcessTraceDeprecation;
extern "C" bool Bun__Node__ProcessPendingDeprecation;
extern "C" BunString Bun__Node__getRedirectWarnings();
extern "C" bool Bun__Node__appendToFile(const uint8_t* path, size_t pathLength, const uint8_t* bytes, size_t length);
extern "C" JSC::EncodedJSValue Bun__Node__getDisabledWarnings(JSC::JSGlobalObject*);
extern "C" bool Bun__getEnvValue(JSC::JSGlobalObject* globalObject, const EncodedSlice* name, EncodedSlice* value);
extern "C" bool Bun__Node__ProcessThrowDeprecation;
extern "C" bool Bun__Node__AbortOnUncaughtException;
extern "C" int32_t Bun__Node__workerWarningOptions(JSC::JSGlobalObject*);

struct WarningOptions {
    bool traceWarnings, traceDeprecation, throwDeprecation, noDeprecation, pendingDeprecation, noWarnings;

    static WarningOptions of(JSC::JSGlobalObject* globalObject)
    {
        int32_t bits = Bun__Node__workerWarningOptions(globalObject);
        if (bits < 0)
            return { Bun__Node__ProcessTraceWarnings, Bun__Node__ProcessTraceDeprecation, Bun__Node__ProcessThrowDeprecation, Bun__Node__ProcessNoDeprecation, Bun__Node__ProcessPendingDeprecation, Bun__Node__ProcessNoWarnings };
        return { !!(bits & 1), !!(bits & 2), !!(bits & 4), !!(bits & 8), !!(bits & 16), !!(bits & 32) };
    }
};
extern "C" void Bun__writeProfilesBeforeSelfKill(bool signalEndsProcess);
#if !OS(WINDOWS)
extern "C" void onExitSignal(int);
extern "C" [[noreturn]] void Bun__raiseDefaultAction(int);
#endif
extern "C" int32_t bun_stdio_tty[3];
BUN_DECLARE_FFI_DELETER(DlOpenAction, CrashHandler__endDlOpenAction);

namespace Bun {

// Out-of-line so the many cold object builders below (process.report,
// process.config, ...) don't each inline Identifier creation + putDirect.
NEVER_INLINE void putDirectNamed(JSC::VM& vm, JSC::JSObject* object, ASCIILiteral name, JSC::JSValue value)
{
    object->putDirect(vm, JSC::Identifier::fromString(vm, name), value, 0);
}

using namespace JSC;

#if !defined(BUN_WEBKIT_VERSION)
#define BUN_WEBKIT_VERSION "unknown"
#endif

using JSGlobalObject = JSC::JSGlobalObject;
using JSValue = JSC::JSValue;
using JSString = JSC::JSString;
using Identifier = JSC::Identifier;
using JSObject = JSC::JSObject;
namespace JSCastingHelpers = JSC::JSCastingHelpers;

JSC_DECLARE_HOST_FUNCTION(Process_functionCwd);

extern "C" uint8_t Bun__getExitCode(void*);
extern "C" void Bun__setExitCode(void*, uint8_t);
extern "C" void Bun__closeChildIPC(JSGlobalObject*);

extern "C" bool Bun__GlobalObject__connectedIPC(JSGlobalObject*);
extern "C" bool Bun__GlobalObject__hasIPC(JSGlobalObject*);
extern "C" void Bun__ensureProcessIPCInitialized(JSGlobalObject*);
extern "C" void Bun__openProcessIPCIfValid(JSGlobalObject*);
extern "C" bool Bun__isProcessIPCReadOverdue(JSGlobalObject*, bool opensOnDemand);
extern "C" void Bun__deliverHeldIPCMessage(JSGlobalObject*, EncodedJSValue, EncodedJSValue);
extern "C" const char* Bun__githubURL;
extern "C" const char* Bun__sqlite3_version();
extern "C" const char* Bun__typescript_version();

extern "C" void Process__emitDisconnectEvent(Zig::GlobalObject* global);
extern "C" void Process__emitErrorEvent(Zig::GlobalObject* global, EncodedJSValue value);

static Process* getProcessObject(JSC::JSGlobalObject* lexicalGlobalObject, JSValue thisValue);
bool setProcessExitCodeInner(JSC::JSGlobalObject* lexicalGlobalObject, Process* process, JSValue code);

static JSValue constructArch(VM& vm, JSObject* processObject)
{
#if CPU(X86_64)
    return JSC::jsString(vm, makeAtomString("x64"_s));
#elif CPU(ARM64)
    return JSC::jsString(vm, makeAtomString("arm64"_s));
#else
#error "Unknown architecture"
#endif
}

static JSValue constructPlatform(VM& vm, JSObject* processObject)
{
#if defined(__APPLE__)
    return JSC::jsString(vm, makeAtomString("darwin"_s));
#elif defined(__ANDROID__)
    return JSC::jsString(vm, makeAtomString("android"_s));
#elif defined(__linux__)
    return JSC::jsString(vm, makeAtomString("linux"_s));
#elif defined(__FreeBSD__)
    return JSC::jsString(vm, makeAtomString("freebsd"_s));
#elif OS(WINDOWS)
    return JSC::jsString(vm, makeAtomString("win32"_s));
#else
#error "Unknown platform"
#endif
}

// macOS links the system libicucore dynamically, so the compile-time U_ICU_VERSION can be newer than what actually runs.
static inline String icuVersionString()
{
#if OS(DARWIN)
    UVersionInfo version;
    char buf[U_MAX_VERSION_STRING_LENGTH];
    u_getVersion(version);
    u_versionToString(version, buf);
    return String::fromLatin1(buf);
#else
    return String(U_ICU_VERSION ""_s);
#endif
}

static inline String unicodeVersionString()
{
#if OS(DARWIN)
    UVersionInfo version;
    char buf[U_MAX_VERSION_STRING_LENGTH];
    u_getUnicodeVersion(version);
    u_versionToString(version, buf);
    return String::fromLatin1(buf);
#else
    return String(U_UNICODE_VERSION ""_s);
#endif
}

// `bun build --compile --aot` folds reads of process.versions.node, process.versions.bun and process.release.name, so a compiled program must not change the three.
// They are locked as the built-in objects are: a store, a definition and a deletion throw, in sloppy code too, and the message names the member.
static void lockFoldedMembers(VM& vm, JSGlobalObject* globalObject, JSObject* object, ASCIILiteral holder, std::initializer_list<ASCIILiteral> names)
{
    if (vm.hasCompiledCode())
        JSC::AOT::hostDidFillObjectWithFoldedMembers(globalObject, object, holder, std::span<const ASCIILiteral>(names.begin(), names.size()));
}

__attribute__((minsize)) static JSValue constructVersions(VM& vm, JSObject* processObject)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* globalObject = processObject->globalObject();
    JSC::JSObject* object = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 24);
    RETURN_IF_EXCEPTION(scope, {});

    object->putDirect(vm, JSC::Identifier::fromString(vm, "node"_s), JSC::jsOwnedString(vm, makeAtomString(ASCIILiteral::fromLiteralUnsafe(REPORTED_NODEJS_VERSION))), 0);
    object->putDirect(vm, JSC::Identifier::fromString(vm, "bun"_s), JSC::jsOwnedString(vm, String(ASCIILiteral::fromLiteralUnsafe(Bun__version)).substring(1)), 0);

    struct VersionEntry {
        const char* name;
        const char* version;
    };
    // Use CMake-generated versions
    static constexpr VersionEntry versions[] = {
        { "boringssl", BUN_VERSION_BORINGSSL },
        // https://github.com/oven-sh/bun/issues/7921
        // BoringSSL is a fork of OpenSSL 1.1.0, so we can report OpenSSL 1.1.0
        { "openssl", "1.1.0" },
        // Not linked: src/http1/message (HTTPParser) is modeled on this version. A node:http server that listens parses with src/http1/request.
        { "llhttp", "9.4.4" },
        // Not linked: src/malloc has its interface.
        { "mimalloc", "3.6.0" },
        { "uwebsockets", BUN_VERSION_UWS },
        { "webkit", BUN_VERSION_WEBKIT },
        { "zig", BUN_VERSION_ZIG },
        // Not linked: src/zlib stands in for the one that Node.js has.
        { "zlib", ZLIB_VERSION },
        { "tinycc", BUN_VERSION_TINYCC },
        { "lolhtml", BUN_VERSION_LOLHTML },
        // Not linked: src/dns/client is modeled on this version.
        { "ares", "1.34.9" },
        { "usockets", BUN_VERSION_USOCKETS },
        // Not linked: src/zstd writes what this version writes.
        { "zstd", "1.5.7" },
        { "v8", REPORTED_NODEJS_V8_VERSION },
        { "uv", reportedLibuvVersion },
    };
    auto putVersion = [&](const char* name, String&& version) {
        object->putDirect(vm, JSC::Identifier::fromString(vm, ASCIILiteral::fromLiteralUnsafe(name)), JSC::jsOwnedString(vm, version), 0);
    };
    for (auto& entry : versions)
        putVersion(entry.name, String(ASCIILiteral::fromLiteralUnsafe(entry.version)));
#define STRINGIFY_IMPL(x) #x
#define STRINGIFY(x) STRINGIFY_IMPL(x)
    putVersion("napi", STRINGIFY(NODE_API_SUPPORTED_VERSION_MAX) ""_s);
    putVersion("icu", icuVersionString());
    putVersion("unicode", unicodeVersionString());
    putVersion("sqlite", String::fromLatin1(Bun__sqlite3_version()));
    // What `bun check` is a port of.
    putVersion("typescript", String::fromLatin1(Bun__typescript_version()));
    putVersion("modules", STRINGIFY(REPORTED_NODEJS_ABI_VERSION) ""_s);
#undef STRINGIFY
#undef STRINGIFY_IMPL

    // A program that runs in place, as a test does, reads these two as plain Bun does.
    if (!Bun::runsCompiledModules())
        lockFoldedMembers(vm, globalObject, object, "process.versions"_s, { "node"_s, "bun"_s });
    return object;
}

static JSValue constructProcessReleaseObject(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* release = JSC::constructEmptyObject(globalObject);

    release->putDirect(vm, vm.propertyNames->name, jsOwnedString(vm, String("node"_s)), 0); // maybe this should be 'bun' eventually
    putDirectNamed(vm, release, "sourceUrl"_s, jsOwnedString(vm, String::fromLatin1(Bun__githubURL)));
    putDirectNamed(vm, release, "headersUrl"_s, jsOwnedString(vm, String("https://nodejs.org/download/release/v" REPORTED_NODEJS_VERSION "/node-v" REPORTED_NODEJS_VERSION "-headers.tar.gz"_s)));

    RETURN_IF_EXCEPTION(scope, {});
    if (!Bun::runsCompiledModules())
        lockFoldedMembers(vm, globalObject, release, "process.release"_s, { "name"_s });
    return release;
}

// False: script may run no longer. What the function throws is handed back, cleared: it is reported behind the listeners of 'exit'.
static bool runWhatRunsWhenProcessExits(JSC::JSGlobalObject* globalObject, Process* process, JSC::Exception*& thrown)
{
    auto* function = process->runsWhenProcessExits();
    if (!function)
        return true;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(JSC::getVM(globalObject));
    MarkedArgumentBuffer noArguments;
    JSC::call(globalObject, function, noArguments, "What runs when the process exits is not a function"_s);
    thrown = scope.exception();
    return !thrown || scope.tryClearException();
}

// signal-exit learns of the end of the process from a process.emit of its own, and tools filter warnings with one.
static bool emitThroughReplacedEmit(JSC::JSGlobalObject* globalObject, Process* process, ASCIILiteral event, JSValue argument)
{
    auto& vm = JSC::getVM(globalObject);
    JSValue emit = process->getDirect(vm, Identifier::fromString(vm, "emit"_s));
    if (!emit || emit.isGetterSetter() || !emit.isCallable()) [[likely]]
        return false;
    MarkedArgumentBuffer arguments;
    arguments.append(jsNontrivialString(vm, event));
    arguments.append(argument);
    NakedPtr<JSC::Exception> exception;
    JSC::call(globalObject, emit, JSC::getCallData(emit), process, arguments, exception);
    if (exception) [[unlikely]]
        Bun__reportUnhandledError(globalObject, JSValue::encode(exception.get()));
    return true;
}

static void dispatchExitInternal(JSC::JSGlobalObject* globalObject, Process* process, int exitCode)
{
    if (process->m_isExiting)
        return;
    process->m_isExiting = true;
    auto& emitter = process->wrapped();
    auto& vm = JSC::getVM(globalObject);

    if (vm.hasTerminationRequest() || vm.hasExceptionsAfterHandlingTraps())
        return;

    JSC::Exception* thrown = nullptr;
    if (!runWhatRunsWhenProcessExits(globalObject, process, thrown))
        return;

    putDirectNamed(vm, process, "_exiting"_s, jsBoolean(true));
    auto event = Identifier::fromString(vm, "exit"_s);
    if (!emitThroughReplacedEmit(globalObject, process, "exit"_s, jsNumber(exitCode)) && emitter.hasEventListeners(event)) {
        MarkedArgumentBuffer arguments;
        arguments.append(jsNumber(exitCode));
        emitter.emit(event, arguments);
    }

    // A handler of 'uncaughtException' may exit: the listeners of 'exit' have run by now.
    if (thrown && !vm.hasTerminationRequest()) [[unlikely]]
        Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, thrown);
}

extern "C" BunString Bun__resolveEmbeddedNodeFile(const BunString*);
extern "C" bool Bun__canLoadLibrary(const char*);
#if OS(WINDOWS)
extern "C" HMODULE Bun__LoadLibraryBunString(BunString*);
#else
extern "C" BunString Bun__describeUnusableTmpdir(const BunString*, bool isWritten);
extern "C" bool Bun__loadLibrariesBesideAddon(const BunString* name, const BunString* writtenPath);
#endif

static std::unique_ptr<char[]> toFileURI(std::string_view path)
{
    auto needs_escape = [](char ch) {
        return !(('a' <= ch && ch <= 'z') || ('A' <= ch && ch <= 'Z') || ('0' <= ch && ch <= '9')
            || ch == '_' || ch == '-' || ch == '.' || ch == '!' || ch == '~' || ch == '*' || ch == '\'' || ch == '(' || ch == ')' || ch == '/' || ch == ':');
    };

    auto to_hex = [](uint8_t nybble) -> char {
        if (nybble < 0xa) {
            return '0' + nybble;
        }

        return 'a' + (nybble - 0xa);
    };

    size_t escape_count = 0;
    for (char ch : path) {
#if OS(WINDOWS)
        if (needs_escape(ch) && ch != '\\') {
#else
        if (needs_escape(ch)) {
#endif
            ++escape_count;
        }
    }

#if OS(WINDOWS)
#define FILE_URI_START "file:///"
#else
#define FILE_URI_START "file://"
#endif

    const size_t string_size = sizeof(FILE_URI_START) + path.size() + 2 * escape_count; // null byte is included in the sizeof expression
    auto characters = std::make_unique_for_overwrite<char[]>(string_size);
    strncpy(characters.get(), FILE_URI_START, sizeof(FILE_URI_START));
    size_t i = sizeof(FILE_URI_START) - 1;
    for (char ch : path) {
#if OS(WINDOWS)
        if (ch == '\\') {
            characters[i++] = '/';
            continue;
        }
#endif
        if (needs_escape(ch)) {
            characters[i++] = '%';
            characters[i++] = to_hex(static_cast<uint8_t>(ch) >> 4);
            characters[i++] = to_hex(ch & 0xf);
        } else {
            characters[i++] = ch;
        }
    }

    characters[i] = '\0';
    ASSERT(i + 1 == string_size);
    return characters;
}

static std::unique_ptr<char[]> toFileURI(std::span<const char> span)
{
    return toFileURI(std::string_view(span.data(), span.size()));
}

extern "C" size_t Bun__process_dlopen_count;

extern "C" DlOpenAction* CrashHandler__beginDlOpenAction(const char* path);
extern "C" bool Bun__VM__allowAddons(void* vm);
extern "C" int32_t Bun__addonNeedsGlibcOnMusl(const char* path, size_t len, char* soname_out, size_t soname_cap);

// Drops only this load's reference. A library that registered modules on an earlier load is still referenced by that load.
struct CloseLibrary {
    void operator()(Bun::DLHandleMap::DLHandle handle) const
    {
#if OS(WINDOWS)
        Bun::NodeExeImports::forget(handle);
        FreeLibrary(handle);
#else
        dlclose(handle);
#endif
    }
};
// Released, so never closed, once an init function of the library is going to run.
using Library = std::unique_ptr<std::remove_pointer_t<Bun::DLHandleMap::DLHandle>, CloseLibrary>;

bool resolveEmbeddedLibrary(String& filename)
{
    // See src/standalone_graph/StandaloneModuleGraph.rs for what this "$bunfs" thing is
#if OS(WINDOWS)
#define StandaloneModuleGraph__base_path "B:/~BUN/"_s
#else
#define StandaloneModuleGraph__base_path "/$bunfs/"_s
#endif
    if (!filename.startsWith(StandaloneModuleGraph__base_path) && !Bun::hasCompiledModules())
        return false;

    BunString bunStr = Bun::toString(filename);
    auto resolved = Bun::OwnedString::adopt(Bun__resolveEmbeddedNodeFile(&bunStr));
    bool isEmbedded = !resolved.isDead();
    // The extracted file is content-hashed and shared across dlopens
    // and restarts (#29587), so it is never deleted here.
    if (isEmbedded)
        filename = resolved.transferToWTFString();
#if OS(WINDOWS)
    // The libraries beside an addon are found only if its path has backslashes, and a file of an executable may be named with forward slashes.
    if (Bun::hasCompiledModules())
        filename = makeStringByReplacingAll(filename, '/', '\\');
#endif
    return isEmbedded;
}

#if OS(LINUX)
// A glibc-linked addon loaded into a musl process segfaults inside the
// loader (gcompat provides the soname but not the ABI). Inspect the ELF
// DT_NEEDED list first so the user sees a catchable error instead of a
// crash report. See https://github.com/oven-sh/bun/issues/15753.
String glibcOnMuslError(const String& filename, const UTF8CString& utf8)
{
    char soname[64] = { 0 };
    if (!Bun__addonNeedsGlibcOnMusl(utf8.legacyCStringPointer(), utf8.length(), soname, sizeof(soname))) [[likely]]
        return {};
    return makeString(filename, " is linked against glibc (DT_NEEDED "_s, WTF::StringView::fromLatin1(soname), "), but this Bun build uses musl. glibc-targeted native addons cannot be loaded on Alpine/musl even with gcompat. Use a glibc-based image (e.g. oven/bun:debian) or install a musl build of this addon."_s);
}
#endif

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(Process_functionDlopen, __attribute__((minsize)), (JSC::JSGlobalObject * globalObject_, JSC::CallFrame* callFrame))
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(NativeAddons, Process_functionDlopen);
    Zig::GlobalObject* globalObject = static_cast<Zig::GlobalObject*>(globalObject_);
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    auto& vm = JSC::getVM(globalObject);

    if (!Bun__VM__allowAddons(globalObject->bunVM())) {
        return ERR::DLOPEN_DISABLED(scope, globalObject, "Cannot load native addon because loading addons is disabled."_s);
    }
    Bun::Permission::check(globalObject, Bun::Permission::Scope::Addon);
    RETURN_IF_EXCEPTION(scope, {});

    auto argCount = callFrame->argumentCount();
    if (argCount < 2) {
        JSC::throwTypeError(globalObject, scope, "dlopen requires 2 arguments"_s);
        return {};
    }

    JSC::JSValue moduleValue = callFrame->uncheckedArgument(0);
    JSC::JSObject* moduleObject = dynamicDowncast<JSC::JSObject>(moduleValue);
    if (!moduleObject) [[unlikely]] {
        JSC::throwTypeError(globalObject, scope, "dlopen requires an object as first argument"_s);
        return {};
    }

    JSValue exports = moduleObject->getIfPropertyExists(globalObject, builtinNames(vm).exportsPublicName());
    RETURN_IF_EXCEPTION(scope, {});

    if (!exports) [[unlikely]] {
        JSC::throwTypeError(globalObject, scope, "dlopen requires an object with an exports property"_s);
        return {};
    }

    Strong<JSC::Unknown> strongExports;

    if (exports.isCell()) {
        strongExports = { vm, exports.asCell() };
    }

    Strong<JSC::JSObject> strongModule = { vm, moduleObject };

    WTF::String filename = callFrame->uncheckedArgument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (filename.isEmpty()) {
        JSC::throwTypeError(globalObject, scope, "dlopen requires a non-empty string as the second argument"_s);
        return {};
    }

    if (filename.startsWith("file://"_s)) {
        WTF::URL fileURL = WTF::URL(filename);
        if (!fileURL.isValid() || !fileURL.protocolIsFile()) {
            JSC::throwTypeError(globalObject, scope, "invalid file: URL passed to dlopen"_s);
            return {};
        }

        filename = fileURL.fileSystemPath();
    }

    UTF8CString utf8;

    [[maybe_unused]] WTF::String embeddedName = filename;
    [[maybe_unused]] bool fromEmbedded = resolveEmbeddedLibrary(filename);

    RETURN_IF_EXCEPTION(scope, {});

    // Handle known yet-to-be-working in Bun
    {
        static constexpr ASCIILiteral better_sqlite3_node = "better_sqlite3.node"_s;
        static constexpr ASCIILiteral better_sqlite3_message = "'better-sqlite3' is not yet supported in Bun.\nTrack the status in https://github.com/oven-sh/bun/issues/4290\nIn the meantime, you could try bun:sqlite which has a similar API."_s;
        if (filename.endsWith(better_sqlite3_node)) {
            return throwError(globalObject, scope, ErrorCode::ERR_DLOPEN_FAILED,
                better_sqlite3_message);
        }
    }

#if !OS(WINDOWS)
    // glibc's dlopen() alloca()s a copy of a name without a '/'. A path this long can't be opened anyway.
    if (filename.length() >= PATH_MAX) [[unlikely]] {
        return throwError(globalObject, scope, ErrorCode::ERR_DLOPEN_FAILED, "dlopen failed: File name too long"_s);
    }
#endif

    {
        auto utf8_filename = tryMakeUTF8CString(filename);
        if (!utf8_filename) [[unlikely]] {
            JSC::throwTypeError(globalObject, scope, "process.dlopen requires a valid UTF-8 string for the filename"_s);
            return {};
        }
        utf8 = *utf8_filename;
    }

    if (!Bun__canLoadLibrary(utf8.legacyCStringPointer())) [[unlikely]]
        return throwError(globalObject, scope, ErrorCode::ERR_DLOPEN_FAILED, "The path of a library must be absolute under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set"_s);

    // An init function can call process.dlopen() recursively, so save the outer call's pending registrations and restore them on return.
    auto outerNapiModules = std::exchange(globalObject->m_pendingNapiModules, {});
    auto outerV8Modules = std::exchange(globalObject->m_pendingV8Modules, {});
    auto outerRegisterCallCount = std::exchange(globalObject->napiModuleRegisterCallCount, 0);
    auto restorePendingRegistrations = WTF::makeScopeExit([&] {
        globalObject->m_pendingNapiModules = WTF::move(outerNapiModules);
        globalObject->m_pendingV8Modules = WTF::move(outerV8Modules);
        globalObject->napiModuleRegisterCallCount = outerRegisterCallCount;
    });

    Bun__process_dlopen_count++;

#if OS(WINDOWS)
    BunString filename_str = Bun::toString(filename);
    Bun::NodeExeImports::Scope nodeExeImports;
    Library library { Bun__LoadLibraryBunString(&filename_str) };
#else
#if OS(LINUX)
    // Skipped for addons embedded via `bun build --compile`.
    if (String error = fromEmbedded ? String() : glibcOnMuslError(filename, utf8); !error.isNull()) [[unlikely]]
        return throwError(globalObject, scope, ErrorCode::ERR_DLOPEN_FAILED, error);
#endif
    // Keep the addon's name in crash reports until this call returns, because its init functions run after dlopen().
    std::unique_ptr<DlOpenAction> dlOpenAction { CrashHandler__beginDlOpenAction(utf8.legacyCStringPointer()) };
    Library library { dlopen(utf8.legacyCStringPointer(), RTLD_LAZY) };
    if (!library && fromEmbedded) {
        BunString name = Bun::toString(embeddedName);
        BunString writtenPath = Bun::toString(filename);
        if (Bun__loadLibrariesBesideAddon(&name, &writtenPath))
            library.reset(dlopen(utf8.legacyCStringPointer(), RTLD_LAZY));
    }
#endif

    if (!library) {
#if OS(WINDOWS)
        DWORD errorId = GetLastError();
        std::unique_ptr<WCHAR[], decltype([](LPWSTR buffer) { LocalFree(buffer); })> messageBuffer;
        DWORD charCount = FormatMessageW(
            FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS | FORMAT_MESSAGE_MAX_WIDTH_MASK, // Prevents automatic line breaks
            NULL, // No source needed when using FORMAT_MESSAGE_FROM_SYSTEM
            errorId,
            MAKELANGID(LANG_NEUTRAL, SUBLANG_DEFAULT), // Default language
            reinterpret_cast<LPWSTR>(static_cast<LPWSTR*>(outPtr(messageBuffer))), // Buffer will be allocated by the function
            0, // Minimum size to allocate - 0 means "determine size automatically"
            NULL // No arguments since we're using FORMAT_MESSAGE_IGNORE_INSERTS
        );

        WTF::StringBuilder errorBuilder;
        errorBuilder.append("LoadLibrary failed: "_s);
        if (messageBuffer && charCount > 0) {
            // Trim trailing whitespace, carriage returns, and newlines that FormatMessageW often includes
            while (charCount > 0 && (messageBuffer[charCount - 1] == L'\r' || messageBuffer[charCount - 1] == L'\n' || messageBuffer[charCount - 1] == L' '))
                charCount--;

            errorBuilder.append(WTF::StringView(messageBuffer.get(), charCount, false));
        } else {
            errorBuilder.append("error code "_s);
            errorBuilder.append(WTF::String::number(errorId));
        }
        if (WTF::String unresolved = nodeExeImports.unresolvedImportError(nullptr); !unresolved.isNull())
            errorBuilder.append(" "_s, unresolved, "."_s);
        errorBuilder.append("\r\n"_s, filename);

        WTF::String msg = errorBuilder.toString();
#else
        WTF::String msg = WTF::String::fromUTF8(dlerror());
        if (!embeddedName.isNull()) {
            BunString name = Bun::toString(embeddedName);
            auto reason = Bun::OwnedString::adopt(Bun__describeUnusableTmpdir(&name, fromEmbedded));
            if (!reason.isDead())
                msg = makeString(msg, reason.transferToWTFString());
        }
#endif
        return throwError(globalObject, scope, ErrorCode::ERR_DLOPEN_FAILED, msg);
    }

#if OS(WINDOWS)
    if (WTF::String unresolved = nodeExeImports.unresolvedImportError(library.get()); !unresolved.isNull()) {
        return throwError(globalObject, scope, ErrorCode::ERR_DLOPEN_FAILED, makeString("Cannot load native addon "_s, filename, ": "_s, unresolved));
    }
#endif

#if OS(WINDOWS)
#define dlsym GetProcAddress
#endif
    auto v8Initializer = reinterpret_cast<node::addon_initializer_func>(dlsym(library.get(), "node_register_module_v" STRINGIZE_VALUE_OF(REPORTED_NODEJS_ABI_VERSION)));

    if (globalObject->napiModuleRegisterCallCount != 0) {
        // Module self-registered via static constructor(s).
        // Move pending registrations into locals before iterating: an
        // nm_register_func can itself call napi_module_register(), which
        // appends to m_pendingNapiModules. Appending to a WTF::Vector while
        // range-for iterating it reallocates the buffer and leaves the
        // iterator dangling.
        auto pendingNapiModules = std::exchange(globalObject->m_pendingNapiModules, {});
        auto pendingV8Modules = std::exchange(globalObject->m_pendingV8Modules, {});
        auto handle = library.release();

        // Save all NAPI module registrations
        for (auto& mod : pendingNapiModules) {
            auto* heapModule = new napi_module(mod);
            Bun::DLHandleMap::singleton().add(handle, heapModule);
        }

        // Save all V8 C++ module registrations
        for (auto* mod : pendingV8Modules) {
            Bun::DLHandleMap::singleton().add(handle, mod, vm);
        }

        // Run V8 init functions here instead of in node_module_register(). See https://github.com/oven-sh/bun/issues/20454
        for (auto* mod : pendingV8Modules) {
            node::executePendingV8Module(globalObject, mod, v8Initializer, strongModule.get());
            RETURN_IF_EXCEPTION(scope, {});
        }

        // Execute all NAPI modules. If an nm_register_func registers more
        // modules re-entrantly, they accumulate back in m_pendingNapiModules;
        // drain those too once the current batch is done.
        for (;;) {
            for (auto& mod : pendingNapiModules) {
                Napi::executePendingNapiModule(globalObject, mod, handle, strongModule.get());
                RETURN_IF_EXCEPTION(scope, {});
            }
            if (globalObject->m_pendingNapiModules.isEmpty())
                break;
            pendingNapiModules = std::exchange(globalObject->m_pendingNapiModules, {});
        }

        return JSValue::encode(jsUndefined());
    }

    auto throwDidNotSelfRegister = [&] {
        return throwError(globalObject, scope, ErrorCode::ERR_DLOPEN_FAILED, makeString("Module did not self-register: '"_s, filename, "'."_s));
    };

    // Module didn't self-register on this load. Check if we have cached registrations.
    auto cachedModules = Bun::DLHandleMap::singleton().get(library.get());
    bool canReplay = cachedModules && Bun::DLHandleMap::singleton().claimForVM(library.get(), vm);
    if (!canReplay && v8Initializer) {
        (void)library.release();
        node::executePendingV8Module(globalObject, nullptr, v8Initializer, strongModule.get());
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(jsUndefined());
    }
    if (cachedModules) {
        if (!canReplay)
            return throwDidNotSelfRegister();
        auto handle = library.release();

        // Replay all registrations from this handle. napi ones only queue into
        // m_pendingNapiModules; a V8 one runs its nm_register_func right here.
        for (auto& registration : *cachedModules) {
            if (auto* v8Module = std::get_if<Bun::V8ModuleRegistration>(&registration)) {
                node::executePendingV8Module(globalObject, v8Module->module, v8Initializer, strongModule.get());
                RETURN_IF_EXCEPTION(scope, {});
            } else {
                napi_module_register(std::get<napi_module*>(registration));
            }
        }

        // Execute all NAPI modules that were just registered. Move to a
        // local first and drain so re-entrant napi_module_register() calls
        // from inside nm_register_func can't invalidate our iterator.
        while (!globalObject->m_pendingNapiModules.isEmpty()) {
            auto pendingNapiModules = std::exchange(globalObject->m_pendingNapiModules, {});
            for (auto& mod : pendingNapiModules) {
                Napi::executePendingNapiModule(globalObject, mod, handle, strongModule.get());
                RETURN_IF_EXCEPTION(scope, {});
            }
        }

        return JSValue::encode(jsUndefined());
    }

    auto napi_register_module_v1 = reinterpret_cast<napi_value (*)(napi_env, napi_value)>(dlsym(library.get(), "napi_register_module_v1"));

    auto node_api_module_get_api_version_v1 = reinterpret_cast<int32_t (*)()>(dlsym(library.get(), "node_api_module_get_api_version_v1"));

#if OS(WINDOWS)
#undef dlsym
#endif

    if (!napi_register_module_v1)
        return throwDidNotSelfRegister();
    auto handle = library.release();

    // TODO(@heimskr): get the API version without node_api_module_get_api_version_v1 a different way
    int module_version = 8;
    if (node_api_module_get_api_version_v1) {
        module_version = node_api_module_get_api_version_v1();
    }

    NapiHandleScope handleScope(globalObject);

    EncodedJSValue exportsValue = JSC::JSValue::encode(exports);

    auto filename_cstr = toFileURI(byteCast<char>(utf8.span()));

    napi_module nmodule {
        .nm_version = module_version,
        .nm_flags = 0,
        .nm_filename = filename_cstr.get(),
        .nm_register_func = nullptr,
        .nm_modname = "[no modname]",
        .nm_priv = nullptr,
        .reserved = {},
    };

    static_assert(sizeof(napi_value) == sizeof(EncodedJSValue), "EncodedJSValue must be reinterpretable as a pointer");

    auto env = globalObject->makeNapiEnv(nmodule);
    env->filename = WTF::move(filename_cstr);

    auto encoded = reinterpret_cast<EncodedJSValue>(napi_register_module_v1(env.ptr(), reinterpret_cast<napi_value>(exportsValue)));
    env->throwPendingException();
    RETURN_IF_EXCEPTION(scope, {});
    JSC::JSValue resultValue = encoded == 0 ? exports : JSValue::decode(encoded);

    if (auto resultObject = resultValue.getObject()) {
#if OS(DARWIN) || OS(LINUX) || OS(FREEBSD)
        // If this is a native bundler plugin we want to store the handle from dlopen
        // as we are going to call `dlsym()` on it later to get the plugin implementation.
        const char** pointer_to_plugin_name = (const char**)dlsym(handle, "BUN_PLUGIN_NAME");
#elif OS(WINDOWS)
        const char** pointer_to_plugin_name = (const char**)GetProcAddress(handle, "BUN_PLUGIN_NAME");
#endif
        if (pointer_to_plugin_name) {
            Bun::NapiExternal* napi_external = Bun::NapiExternal::create(vm, globalObject->NapiExternalStructure(), handle, nullptr, nullptr, env.ptr());
            bool success = resultObject->putDirect(vm, WebCore::builtinNames(vm).napiDlopenHandlePrivateName(), napi_external, JSC::PropertyAttribute::DontDelete | JSC::PropertyAttribute::ReadOnly);
            ASSERT(success);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    // https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/src/node_api.cc#L734-L742
    // https://github.com/oven-sh/bun/issues/1288
    if (!resultValue.isEmpty() && (!strongExports || resultValue != strongExports.get())) {
        PutPropertySlot slot(strongModule.get(), false);
        strongModule->put(strongModule.get(), globalObject, builtinNames(vm).exportsPublicName(), resultValue, slot);
        RETURN_IF_EXCEPTION(scope, {});
    }

    return JSValue::encode(resultValue);
}

JSC_DEFINE_HOST_FUNCTION(Process_functionUmask, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (callFrame->argumentCount() == 0 || callFrame->argument(0).isUndefined()) {
#if OS(WINDOWS)
        mode_t currentMask = Bun__getUmask();
#else
        mode_t currentMask = umask(0);
        umask(currentMask);
#endif
        return JSValue::encode(jsNumber(currentMask));
    }

    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    auto value = callFrame->argument(0);

    mode_t newUmask;
    if (value.isString()) {
        auto str = value.getString(globalObject);
        RETURN_IF_EXCEPTION(throwScope, {});
        auto policy = WTF::TrailingJunkPolicy::Disallow;
        auto opt = str.is8Bit() ? WTF::parseInteger<mode_t, Latin1Character>(str.span8(), 8, policy) : WTF::parseInteger<mode_t, char16_t>(str.span16(), 8, policy);
        if (!opt.has_value()) return Bun::ERR::INVALID_ARG_VALUE(throwScope, globalObject, "mask"_s, value, "must be a 32-bit unsigned integer or an octal string"_s);
        newUmask = opt.value();
    } else {
        Bun::V::validateUint32(throwScope, globalObject, value, "mask"_s, jsUndefined());
        RETURN_IF_EXCEPTION(throwScope, {});
        newUmask = JSC::toUInt32(value.asNumber());
    }

    return JSC::JSValue::encode(JSC::jsNumber(umask(newUmask)));
}

extern "C" uint64_t Bun__readOriginTimer(void*);
extern "C" double Bun__readOriginTimerStart(void*);
extern "C" void Bun__VirtualMachine__exitDuringUncaughtException(void*);

// https://github.com/nodejs/node/blob/1936160c31afc9780e4365de033789f39b7cbc0c/src/api/hooks.cc#L49
extern "C" void Process__dispatchOnBeforeExit(Zig::GlobalObject* globalObject, uint8_t exitCode)
{
    if (!globalObject->hasProcessObject()) {
        return;
    }
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* process = globalObject->processObject();
    emitAsyncHooksEvent(globalObject, AsyncHooksEvent::BeforeExit);
    RETURN_IF_EXCEPTION(scope, );
    MarkedArgumentBuffer arguments;
    arguments.append(jsNumber(exitCode));
    Bun__VirtualMachine__exitDuringUncaughtException(bunVM(vm));
    // What the entry point entered is not the context of the listeners.
    globalObject->m_asyncContextData->putInternalField(vm, 0, jsUndefined());
    auto fired = emitThroughReplacedEmit(globalObject, process, "beforeExit"_s, jsNumber(exitCode)) || process->wrapped().emit(Identifier::fromString(vm, "beforeExit"_s), arguments);
    RETURN_IF_EXCEPTION(scope, );
    if (fired) {
        // The ticks and the microtasks of the listeners run now, with or without a tick queue (node: MakeCallback).
        globalObject->drainMicrotasks();
        RETURN_IF_EXCEPTION(scope, );
    }
}

extern "C" void Process__dispatchOnExit(Zig::GlobalObject* globalObject, uint8_t exitCode)
{
    if (!globalObject->hasProcessObject()) {
        return;
    }

    auto* process = globalObject->processObject();
    if (exitCode > 0)
        process->m_isExitCodeObservable = true;
    dispatchExitInternal(globalObject, process, exitCode);
}

JSC_DEFINE_HOST_FUNCTION(Process_functionUptime, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    double now = static_cast<double>(Bun__readOriginTimer(bunVM(lexicalGlobalObject)));
    double result = (now / 1000000.0) / 1000.0;
    return JSC::JSValue::encode(JSC::jsNumber(result));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionExit, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    auto* zigGlobal = defaultGlobalObject(globalObject);
    auto process = zigGlobal->processObject();

    auto code = callFrame->argument(0);

    setProcessExitCodeInner(globalObject, process, code);
    RETURN_IF_EXCEPTION(throwScope, {});

    Process__dispatchOnExit(zigGlobal, Bun__getExitCode(bunVM(zigGlobal)));
    RETURN_IF_EXCEPTION(throwScope, {});

    // process.reallyExit(process.exitCode) — re-read: an 'exit' listener may have set it.
    auto reallyExitVal = process->get(globalObject, Identifier::fromString(vm, "reallyExit"_s));
    RETURN_IF_EXCEPTION(throwScope, {});
    MarkedArgumentBuffer args;
    args.append(jsNumber(Bun__getExitCode(bunVM(zigGlobal))));
    JSC::call(globalObject, reallyExitVal, process, args, "process.reallyExit is not a function"_s);
    RETURN_IF_EXCEPTION(throwScope, {});

    return JSC::JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_setUncaughtExceptionCaptureCallback, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto* globalObject = static_cast<Zig::GlobalObject*>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    auto arg0 = callFrame->argument(0);
    auto process = globalObject->processObject();

    if (arg0.isNull()) {
        process->setUncaughtExceptionCaptureCallback(arg0);
        process->m_hasUserCaptureCallback = false;
        return JSC::JSValue::encode(jsUndefined());
    }
    if (!arg0.isCallable()) {
        return Bun::ERR::INVALID_ARG_TYPE(throwScope, globalObject, "fn"_s, "function or null"_s, arg0);
    }
    if (process->m_hasUserCaptureCallback) {
        return Bun::ERR::UNCAUGHT_EXCEPTION_CAPTURE_ALREADY_SET(throwScope, globalObject);
    }

    process->setUncaughtExceptionCaptureCallback(arg0);
    process->m_hasUserCaptureCallback = true;
    return JSC::JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_addUncaughtExceptionCaptureCallback, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    auto callback = callFrame->argument(0);
    V::validateFunction(scope, globalObject, callback, "fn"_s);
    RETURN_IF_EXCEPTION(scope, {});

    auto* process = globalObject->processObject();
    if (!process->auxiliaryCaptureCallbacks()) {
        auto* callbacks = JSC::constructEmptyArray(globalObject, nullptr);
        RETURN_IF_EXCEPTION(scope, {});
        process->setAuxiliaryCaptureCallbacks(callbacks);
    }
    process->auxiliaryCaptureCallbacks()->push(globalObject, callback);
    RETURN_IF_EXCEPTION(scope, {});
    return JSC::JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionSetDomainErrorHandler, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    defaultGlobalObject(lexicalGlobalObject)->processObject()->setDomainHandlers(callFrame->argument(0), callFrame->argument(1), callFrame->argument(2));
    return JSC::JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_hasUncaughtExceptionCaptureCallback, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto* zigGlobal = defaultGlobalObject(globalObject);
    JSValue cb = zigGlobal->processObject()->getUncaughtExceptionCaptureCallback();
    if (cb.isEmpty() || !cb.isCell()) {
        return JSValue::encode(jsBoolean(false));
    }

    return JSValue::encode(jsBoolean(true));
}

extern "C" uint64_t Bun__readHRTime(void*);

JSC_DEFINE_HOST_FUNCTION(Process_functionHRTime, (JSC::JSGlobalObject * globalObject_, JSC::CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = static_cast<Zig::GlobalObject*>(globalObject_);
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    uint64_t time = Bun__readHRTime(globalObject->bunVM());
    double seconds = static_cast<double>(time / 1000000000);
    double nanoseconds = static_cast<double>(time % 1000000000);

    auto arg0 = callFrame->argument(0);
    if (callFrame->argumentCount() > 0 && !arg0.isUndefined()) {
        JSArray* relativeArray = dynamicDowncast<JSC::JSArray>(arg0);
        if (!relativeArray) {
            return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, globalObject, "time"_s, "Array"_s, arg0);
        }
        if (relativeArray->length() != 2) return Bun::ERR::OUT_OF_RANGE(throwScope, globalObject_, "time"_s, "2"_s, jsNumber(relativeArray->length()));

        JSValue relativeSecondsValue = relativeArray->getIndex(globalObject, 0);
        RETURN_IF_EXCEPTION(throwScope, {});
        JSValue relativeNanosecondsValue = relativeArray->getIndex(globalObject, 1);
        RETURN_IF_EXCEPTION(throwScope, {});

        // Node subtracts the tuple in JS, so the elements go through ToNumber and
        // non-numeric ones propagate NaN rather than reaching an int64 conversion.
        double relativeSeconds = relativeSecondsValue.toNumber(globalObject);
        RETURN_IF_EXCEPTION(throwScope, {});
        double relativeNanoseconds = relativeNanosecondsValue.toNumber(globalObject);
        RETURN_IF_EXCEPTION(throwScope, {});

        bool needsBorrow = nanoseconds < relativeNanoseconds;
        seconds = needsBorrow ? seconds - relativeSeconds - 1 : seconds - relativeSeconds;
        nanoseconds = needsBorrow ? nanoseconds + 1000000000 - relativeNanoseconds : nanoseconds - relativeNanoseconds;
    }

    JSC::JSArray* array = nullptr;
    {
        JSC::ObjectInitializationScope initializationScope(vm);
        if ((array = JSC::JSArray::tryCreateUninitializedRestricted(
                 initializationScope, nullptr,
                 globalObject->arrayStructureForIndexingTypeDuringAllocation(JSC::ArrayWithContiguous),
                 2))) {

            array->initializeIndex(initializationScope, 0, JSC::jsNumber(seconds));
            array->initializeIndex(initializationScope, 1, JSC::jsNumber(nanoseconds));
        }
    }

    if (!array) [[unlikely]] {
        JSC::throwOutOfMemoryError(globalObject, throwScope);
        return {};
    }

    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(array));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionHRTimeBigInt, (JSC::JSGlobalObject * globalObject_, JSC::CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = static_cast<Zig::GlobalObject*>(globalObject_);
    return JSC::JSValue::encode(JSValue(JSC::JSBigInt::createFrom(globalObject, Bun__readHRTime(globalObject->bunVM()))));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionChdir, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto value = callFrame->argument(0);
    Bun::V::validateString(scope, globalObject, value, "directory"_s);
    RETURN_IF_EXCEPTION(scope, {});

    WTF::String directory = value.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::Permission::check(globalObject, Bun::Permission::Scope::FileSystemRead, directory);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::Permission::pin(directory);
    EncodedSlice str = Zig::toEncodedSlice(directory);
    // Invalidates the cached cwd. As in Node (does_own_process_state.js), the next process.cwd() queries the OS.
    RELEASE_AND_RETURN(scope, Bun__Process__setCwd(globalObject, &str));
}

// One number can have two names, e.g. SIGABRT and SIGIOT.
static HashMap<int, Vector<String, 2>>* signalNumberToNamesMap = nullptr;
static HashMap<String, int>* signalNameToNumberMap = nullptr;

static HashSet<int>* signalsWithListeners = nullptr;

static const NeverDestroyed<String>* getSignalNames()
{
    static const NeverDestroyed<String> signalNames[] = {
        MAKE_STATIC_STRING_IMPL("SIGHUP"),
        MAKE_STATIC_STRING_IMPL("SIGINT"),
        MAKE_STATIC_STRING_IMPL("SIGQUIT"),
        MAKE_STATIC_STRING_IMPL("SIGILL"),
        MAKE_STATIC_STRING_IMPL("SIGTRAP"),
        MAKE_STATIC_STRING_IMPL("SIGABRT"),
        MAKE_STATIC_STRING_IMPL("SIGIOT"),
        MAKE_STATIC_STRING_IMPL("SIGBUS"),
        MAKE_STATIC_STRING_IMPL("SIGFPE"),
        MAKE_STATIC_STRING_IMPL("SIGKILL"),
        MAKE_STATIC_STRING_IMPL("SIGUSR1"),
        MAKE_STATIC_STRING_IMPL("SIGSEGV"),
        MAKE_STATIC_STRING_IMPL("SIGUSR2"),
        MAKE_STATIC_STRING_IMPL("SIGPIPE"),
        MAKE_STATIC_STRING_IMPL("SIGALRM"),
        MAKE_STATIC_STRING_IMPL("SIGTERM"),
        MAKE_STATIC_STRING_IMPL("SIGCHLD"),
        MAKE_STATIC_STRING_IMPL("SIGCONT"),
        MAKE_STATIC_STRING_IMPL("SIGSTOP"),
        MAKE_STATIC_STRING_IMPL("SIGTSTP"),
        MAKE_STATIC_STRING_IMPL("SIGTTIN"),
        MAKE_STATIC_STRING_IMPL("SIGTTOU"),
        MAKE_STATIC_STRING_IMPL("SIGURG"),
        MAKE_STATIC_STRING_IMPL("SIGXCPU"),
        MAKE_STATIC_STRING_IMPL("SIGXFSZ"),
        MAKE_STATIC_STRING_IMPL("SIGVTALRM"),
        MAKE_STATIC_STRING_IMPL("SIGPROF"),
        MAKE_STATIC_STRING_IMPL("SIGWINCH"),
        MAKE_STATIC_STRING_IMPL("SIGIO"),
        MAKE_STATIC_STRING_IMPL("SIGINFO"),
        MAKE_STATIC_STRING_IMPL("SIGSYS"),
        MAKE_STATIC_STRING_IMPL("SIGBREAK"),
    };

    return signalNames;
}

static void loadSignalNumberMap()
{

    static std::once_flag signalNameToNumberMapOnceFlag;
    std::call_once(signalNameToNumberMapOnceFlag, [] {
        auto signalNames = getSignalNames();
        signalNameToNumberMap = new HashMap<String, int>();
        signalNameToNumberMap->reserveInitialCapacity(31);
#if OS(WINDOWS)
        // Console-control signals on Windows:
        // CTRL_C_EVENT → SIGINT, CTRL_BREAK_EVENT → SIGBREAK,
        // CTRL_CLOSE_EVENT → SIGHUP, plus SIGWINCH on console resize.
        signalNameToNumberMap->add(signalNames[0], SIGHUP);
        signalNameToNumberMap->add(signalNames[1], SIGINT);
        signalNameToNumberMap->add(signalNames[2], SIGQUIT);
        signalNameToNumberMap->add(signalNames[9], SIGKILL);
        signalNameToNumberMap->add(signalNames[15], SIGTERM);
        signalNameToNumberMap->add(signalNames[27], SIGWINCH);
        signalNameToNumberMap->add(signalNames[31], SIGBREAK);
#else
        signalNameToNumberMap->add(signalNames[0], SIGHUP);
        signalNameToNumberMap->add(signalNames[1], SIGINT);
        signalNameToNumberMap->add(signalNames[2], SIGQUIT);
        signalNameToNumberMap->add(signalNames[3], SIGILL);
#ifdef SIGTRAP
        signalNameToNumberMap->add(signalNames[4], SIGTRAP);
#endif
        signalNameToNumberMap->add(signalNames[5], SIGABRT);
#ifdef SIGIOT
        signalNameToNumberMap->add(signalNames[6], SIGIOT);
#endif
#ifdef SIGBUS
        signalNameToNumberMap->add(signalNames[7], SIGBUS);
#endif
        signalNameToNumberMap->add(signalNames[8], SIGFPE);
        signalNameToNumberMap->add(signalNames[9], SIGKILL);
#ifdef SIGUSR1
        signalNameToNumberMap->add(signalNames[10], SIGUSR1);
#endif
        signalNameToNumberMap->add(signalNames[11], SIGSEGV);
#ifdef SIGUSR2
        signalNameToNumberMap->add(signalNames[12], SIGUSR2);
#endif
#ifdef SIGPIPE
        signalNameToNumberMap->add(signalNames[13], SIGPIPE);
#endif
#ifdef SIGALRM
        signalNameToNumberMap->add(signalNames[14], SIGALRM);
#endif
        signalNameToNumberMap->add(signalNames[15], SIGTERM);
#ifdef SIGCHLD
        signalNameToNumberMap->add(signalNames[16], SIGCHLD);
#endif
#ifdef SIGCONT
        signalNameToNumberMap->add(signalNames[17], SIGCONT);
#endif
#ifdef SIGSTOP
        signalNameToNumberMap->add(signalNames[18], SIGSTOP);
#endif
#ifdef SIGTSTP
        signalNameToNumberMap->add(signalNames[19], SIGTSTP);
#endif
#ifdef SIGTTIN
        signalNameToNumberMap->add(signalNames[20], SIGTTIN);
#endif
#ifdef SIGTTOU
        signalNameToNumberMap->add(signalNames[21], SIGTTOU);
#endif
#ifdef SIGURG
        signalNameToNumberMap->add(signalNames[22], SIGURG);
#endif
#ifdef SIGXCPU
        signalNameToNumberMap->add(signalNames[23], SIGXCPU);
#endif
#ifdef SIGXFSZ
        signalNameToNumberMap->add(signalNames[24], SIGXFSZ);
#endif
#ifdef SIGVTALRM
        signalNameToNumberMap->add(signalNames[25], SIGVTALRM);
#endif
#ifdef SIGPROF
        signalNameToNumberMap->add(signalNames[26], SIGPROF);
#endif
        signalNameToNumberMap->add(signalNames[27], SIGWINCH);
#ifdef SIGIO
        signalNameToNumberMap->add(signalNames[28], SIGIO);
#endif
#ifdef SIGINFO
        signalNameToNumberMap->add(signalNames[29], SIGINFO);
#endif

#ifndef SIGINFO
        signalNameToNumberMap->add(signalNames[29], 255);
#endif
#ifdef SIGSYS
        signalNameToNumberMap->add(signalNames[30], SIGSYS);
#endif
#endif
    });
}

static void loadSignalNumberToNamesMap()
{
    static std::once_flag signalNumberToNamesMapOnceFlag;
    std::call_once(signalNumberToNamesMapOnceFlag, [] {
        auto signalNames = getSignalNames();
        signalNumberToNamesMap = new HashMap<int, Vector<String, 2>>();
        signalNumberToNamesMap->reserveInitialCapacity(31);
        auto add = [](int signalNumber, const String& signalName) {
            signalNumberToNamesMap->add(signalNumber, Vector<String, 2>()).iterator->value.append(signalName);
        };
        add(SIGHUP, signalNames[0]);
        add(SIGINT, signalNames[1]);
        add(SIGQUIT, signalNames[2]);
        add(SIGILL, signalNames[3]);
#ifdef SIGTRAP
        add(SIGTRAP, signalNames[4]);
#endif
        add(SIGABRT, signalNames[5]);
#ifdef SIGIOT
        add(SIGIOT, signalNames[6]);
#endif
#ifdef SIGBUS
        add(SIGBUS, signalNames[7]);
#endif
        add(SIGFPE, signalNames[8]);
        add(SIGKILL, signalNames[9]);
#ifdef SIGUSR1
        add(SIGUSR1, signalNames[10]);
#endif
        add(SIGSEGV, signalNames[11]);
#ifdef SIGUSR2
        add(SIGUSR2, signalNames[12]);
#endif
#ifdef SIGPIPE
        add(SIGPIPE, signalNames[13]);
#endif
#ifdef SIGALRM
        add(SIGALRM, signalNames[14]);
#endif
        add(SIGTERM, signalNames[15]);
#ifdef SIGCHLD
        add(SIGCHLD, signalNames[16]);
#endif
#ifdef SIGCONT
        add(SIGCONT, signalNames[17]);
#endif
#ifdef SIGSTOP
        add(SIGSTOP, signalNames[18]);
#endif
#ifdef SIGTSTP
        add(SIGTSTP, signalNames[19]);
#endif
#ifdef SIGTTIN
        add(SIGTTIN, signalNames[20]);
#endif
#ifdef SIGTTOU
        add(SIGTTOU, signalNames[21]);
#endif
#ifdef SIGURG
        add(SIGURG, signalNames[22]);
#endif
#ifdef SIGXCPU
        add(SIGXCPU, signalNames[23]);
#endif
#ifdef SIGXFSZ
        add(SIGXFSZ, signalNames[24]);
#endif
#ifdef SIGVTALRM
        add(SIGVTALRM, signalNames[25]);
#endif
#ifdef SIGPROF
        add(SIGPROF, signalNames[26]);
#endif
        add(SIGWINCH, signalNames[27]);
#ifdef SIGIO
        add(SIGIO, signalNames[28]);
#endif
#ifdef SIGINFO
        add(SIGINFO, signalNames[29]);
#endif
#ifdef SIGSYS
        add(SIGSYS, signalNames[30]);
#endif
#ifdef SIGBREAK
        add(SIGBREAK, signalNames[31]);
#endif
    });
}

JSValue Process::asyncContextOfSignal(int signalNumber) const
{
    if (!m_asyncContextsOfSignals || static_cast<size_t>(signalNumber) >= signalCount) [[likely]]
        return jsUndefined();
    return (*m_asyncContextsOfSignals)[signalNumber].get();
}

void Process::setAsyncContextOfSignal(VM& vm, int signalNumber, JSValue asyncContext)
{
    if (static_cast<size_t>(signalNumber) >= signalCount || (!m_asyncContextsOfSignals && asyncContext.isUndefined()))
        return;
    if (!m_asyncContextsOfSignals) {
        auto asyncContexts = std::make_unique<std::array<WriteBarrier<Unknown>, signalCount>>();
        Locker locker { cellLock() };
        m_asyncContextsOfSignals = WTF::move(asyncContexts);
    }
    (*m_asyncContextsOfSignals)[signalNumber].set(vm, this, asyncContext);
}

#if OS(WINDOWS)
// Only a number in the queue of signals, which no name maps to.
static constexpr int inspectorSignal = 30;
#else
static constexpr int inspectorSignal = SIGUSR1;
#endif
static bool startsInspectorOnSignal = false;

static NEVER_INLINE void startInspectorForSignal(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue module = Bun::DeclaredModuleLoad::requireForCommandLine(globalObject, InternalModuleRegistry::NodeInspector);
    RETURN_IF_EXCEPTION(scope, );
    JSValue open = module.get(globalObject, Identifier::fromString(vm, "open"_s));
    RETURN_IF_EXCEPTION(scope, );
    scope.release();
    JSC::call(globalObject, open, JSC::ArgList(), "inspector.open is not a function"_s);
}

extern "C" bool Bun__onSignalForJS(int signalNumber, Zig::GlobalObject* globalObject)
{
    Process* process = globalObject->processObject();
    auto& vm = JSC::getVM(globalObject);

    loadSignalNumberToNamesMap();
    auto entry = signalNumberToNamesMap->find(signalNumber);

    // Node has one watcher per name, so emit the event under every name that has a listener.
    Vector<Identifier, 2> eventNames;
    if (entry != signalNumberToNamesMap->end()) [[likely]] {
        for (const String& signalName : entry->value) {
            Identifier eventName = Identifier::fromString(vm, signalName);
            if (process->wrapped().hasEventListeners(eventName))
                eventNames.append(eventName);
        }
    } else if (signalNumber != inspectorSignal) {
        return false;
    }

    if (signalNumber == inspectorSignal && startsInspectorOnSignal && eventNames.isEmpty()) [[unlikely]] {
        if (hasProcessTimeout()) {
            fprintf(stderr, "(node:%d) Warning: Ignoring the request to activate the inspector because --process-timeout is used.\n", getpid());
            return false;
        }
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        startInspectorForSignal(globalObject);
        // It is running already, or is not allowed to.
        scope.clearExceptionExceptTermination();
        return false;
    }

    AsyncContextScope inContextOfFirstListener(globalObject, process->asyncContextOfSignal(signalNumber));
    JSValue asyncId = emitAsyncHooksEvent(globalObject, AsyncHooksEvent::SignalBefore, jsNumber(signalNumber));
    bool fired = false;
    for (const Identifier& eventName : eventNames) {
        MarkedArgumentBuffer args;
        args.append(jsString(vm, eventName.string()));
        args.append(jsNumber(signalNumber));
        fired |= process->wrapped().emitForBindings(eventName, args);
    }
    if (asyncId && asyncId.isNumber()) [[unlikely]] {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        if (!scope.exception())
            emitAsyncHooksEvent(globalObject, AsyncHooksEvent::SignalAfter, asyncId);
    }
    return fired;
}

extern "C" void Bun__logUnhandledException(JSC::EncodedJSValue exception);
extern "C" bool Bun__isMainThreadVM();
#if OS(WINDOWS)
extern "C" void Bun__restoreWindowsStdio();
#else
static void restoreDefaultSignalDisposition(int signalNumber);
#endif

static bool shouldAbortOnUncaughtException()
{
    return Bun__Node__AbortOnUncaughtException && Bun__isMainThreadVM();
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionAbortsOnUncaughtException, (JSC::JSGlobalObject*, JSC::CallFrame*))
{
    return JSValue::encode(jsBoolean(shouldAbortOnUncaughtException()));
}

// Mirrors bun_jsc::virtual_machine::UncaughtExceptionOrigin (FFI int).
enum class UncaughtExceptionOrigin : int {
    Exception = 0,
    Rejection = 1,
    EntryPointRejection = 2,
    EntryPointException = 3,
};

[[noreturn]] static void abortOnUncaughtException(JSValue exception, [[maybe_unused]] UncaughtExceptionOrigin origin)
{
    Bun__logUnhandledException(JSValue::encode(exception));
#if OS(WINDOWS)
    // V8 aborts at a throw, with a breakpoint. Node does at a rejection, with ABORT() of src/util.h.
    bool isRejection = origin == UncaughtExceptionOrigin::Rejection || origin == UncaughtExceptionOrigin::EntryPointRejection;
    Bun__restoreWindowsStdio();
    _exit(isRejection ? 134 : static_cast<int>(STATUS_BREAKPOINT));
#else
    // Requested abort, like process.abort(): keep Bun's crash reporter out of it.
    restoreDefaultSignalDisposition(SIGABRT);
    abort();
#endif
}

static bool isHandlerSet(JSValue handler)
{
    return handler && !handler.isUndefinedOrNull();
}

static bool domainWouldHandleError(Zig::GlobalObject* globalObject, Process* process, bool isEntryPointError)
{
    auto wouldHandleError = process->getDomainWouldHandleError();
    if (!isHandlerSet(wouldHandleError))
        return false;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(JSC::getVM(globalObject));
    MarkedArgumentBuffer args;
    args.append(jsBoolean(isEntryPointError));
    JSValue claims = call(globalObject, wouldHandleError, args, "domainWouldHandleError"_s);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return false;
    }
    return claims.isTrue();
}

void Process::recordThrowAsyncContext(JSC::Exception* exception, JSValue context)
{
    if (!context.isCell() || m_lastCallbackException.get() == exception)
        return;
    m_lastCallbackException = JSC::Weak<JSC::Exception>(exception);
    m_lastThrowAsyncContext = JSC::Weak<JSC::JSCell>(context.asCell());
}

JSValue Process::takeThrowAsyncContext(JSValue thrown)
{
    auto* exception = m_lastCallbackException.get();
    JSValue context = exception && exception->value() == thrown ? JSValue(m_lastThrowAsyncContext.get()) : JSValue();
    m_lastCallbackException.clear();
    m_lastThrowAsyncContext.clear();
    return context;
}

extern "C" bool Bun__observesUncaughtExceptions(JSC::JSGlobalObject* lexicalGlobalObject)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    return shouldAbortOnUncaughtException()
        || (globalObject->hasProcessObject() && globalObject->processObject()->wrapped().listenerCount(Identifier::fromString(JSC::getVM(globalObject), "uncaughtExceptionMonitor"_s)) > 0);
}

extern "C" bool Bun__hasAuxiliaryCaptureCallbacks(JSC::JSGlobalObject* lexicalGlobalObject)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    return globalObject->hasProcessObject() && globalObject->processObject()->auxiliaryCaptureCallbacks();
}

extern "C" bool Bun__hasUncaughtExceptionHandler(JSC::JSGlobalObject* lexicalGlobalObject, bool isEntryPointError)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if (!globalObject->hasProcessObject())
        return false;
    auto* process = globalObject->processObject();
    return isHandlerSet(process->getUncaughtExceptionCaptureCallback())
        || process->auxiliaryCaptureCallbacks()
        || process->wrapped().listenerCount(Identifier::fromString(JSC::getVM(globalObject), "uncaughtException"_s)) > 0
        || domainWouldHandleError(globalObject, process, isEntryPointError);
}

static void writeUncaughtExceptionReport(Zig::GlobalObject*, JSValue);

// substituteError out-param: a domain handler / capture callback throw in a
// Worker is routed to the parent 'error' + exit 1 instead of exit 7.
extern "C" __attribute__((minsize)) int Bun__handleUncaughtException(JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSValue exception, int originValue, JSC::EncodedJSValue* substituteError)
{
    const auto origin = static_cast<UncaughtExceptionOrigin>(originValue);

    // The exception can come from a node:vm context, which doesn't have its own process object.
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto* process = globalObject->processObject();
    auto& wrapped = process->wrapped();
    auto& vm = JSC::getVM(globalObject);
    if (vm.hasPendingTerminationException()) [[unlikely]]
        return true;
    AsyncContextScope throwContextScope(globalObject, process->takeThrowAsyncContext(exception));
    // The process's handlers are the realm's: they run as it, whichever Bun.ModuleGraph's error this is.
    Bun::ErrorHandlerContextScope inRealmsContext(globalObject, nullptr);

    const bool capturesAtThrow = process->auxiliaryCaptureCallbacks() || isHandlerSet(process->getUncaughtExceptionCaptureCallback());
    // An entry-point throw is still the module's own synchronous execution:
    // node:domain must not treat its async-context box as a restored pairing.
    const bool isEntryPointError = origin == UncaughtExceptionOrigin::EntryPointRejection
        || origin == UncaughtExceptionOrigin::EntryPointException;

    if (shouldAbortOnUncaughtException()) {
        if (origin == UncaughtExceptionOrigin::Rejection)
            abortOnUncaughtException(exception, origin);
        bool domainHandlesError = isHandlerSet(process->getDomainErrorHandler()) && domainWouldHandleError(globalObject, process, isEntryPointError);
        if (!domainHandlesError && !capturesAtThrow)
            abortOnUncaughtException(exception, origin);
    }

    // Node exits with code 6 (InvalidFatalExceptionMonkeyPatching) when process._fatalException
    // is replaced with a non-callable. Top exception scope: no caller declares a ThrowScope
    // around this call (Rust FFI and Process_functionFatalException).
    {
        auto fatalScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        JSValue fatalException = process->get(globalObject, Identifier::fromString(vm, "_fatalException"_s));
        if (fatalScope.exception()) [[unlikely]] {
            (void)fatalScope.tryClearException();
            if (vm.hasPendingTerminationException()) [[unlikely]]
                return true;
        } else if (!fatalException.isCallable()) {
            Bun__Process__exit(globalObject, 6);
            // Bun__Process__exit returns in a worker (only requests termination); don't
            // fall through to the emit logic and report handled so exit code is preserved.
            return true;
        }
    }

    MarkedArgumentBuffer args;
    args.append(exception);
    if (origin == UncaughtExceptionOrigin::Exception || origin == UncaughtExceptionOrigin::EntryPointException) {
        args.append(jsString(vm, String("uncaughtException"_s)));
    } else {
        args.append(jsString(vm, String("unhandledRejection"_s)));
    }

    auto uncaughtExceptionMonitor = Identifier::fromString(JSC::getVM(globalObject), "uncaughtExceptionMonitor"_s);
    if (wrapped.listenerCount(uncaughtExceptionMonitor) > 0) {
        auto monitorScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        wrapped.emit(uncaughtExceptionMonitor, args);
        RETURN_IF_EXCEPTION(monitorScope, true);
    }

    auto uncaughtExceptionIdent = Identifier::fromString(JSC::getVM(globalObject), "uncaughtException"_s);

    auto didThrowInHandler = [&](JSC::TopExceptionScope& scope, JSC::Exception* thrown) {
        (void)scope.tryClearException();
        if (vm.hasPendingTerminationException()) [[unlikely]]
            return true;
        if (shouldAbortOnUncaughtException())
            abortOnUncaughtException(thrown, origin);
        if (!Bun__isMainThreadVM()) {
            if (substituteError) *substituteError = JSValue::encode(thrown);
            return false;
        }
        Bun__logUnhandledException(JSValue::encode(thrown));
        Bun__Process__exit(globalObject, 7);
        RELEASE_ASSERT_NOT_REACHED();
    };

    if (auto domainHandler = process->getDomainErrorHandler(); isHandlerSet(domainHandler)) {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        MarkedArgumentBuffer domainArgs;
        domainArgs.append(exception);
        domainArgs.append(jsBoolean(isEntryPointError));
        JSValue handled = call(globalObject, domainHandler, domainArgs, "domainErrorHandler"_s);
        if (auto* thrown = scope.exception())
            return didThrowInHandler(scope, thrown);
        if (handled.toBoolean(globalObject)) {
            return true;
        }
    }

    auto capture = process->getUncaughtExceptionCaptureCallback();

    // The primary callback always handles the exception, an auxiliary one by answering true.
    MarkedArgumentBuffer callbacks;
    const bool hasPrimary = isHandlerSet(capture);
    if (hasPrimary) {
        callbacks.append(capture);
    } else if (auto* auxiliary = process->auxiliaryCaptureCallbacks()) {
        for (unsigned i = auxiliary->length(); i--;)
            callbacks.append(auxiliary->getIndexQuickly(i));
    }
    for (size_t i = 0; i < callbacks.size(); i++) {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        JSValue handled = call(globalObject, callbacks.at(i), args, "uncaughtExceptionCaptureCallback"_s);
        if (auto* thrown = scope.exception())
            return didThrowInHandler(scope, thrown);
        if (hasPrimary || handled.isTrue())
            return true;
    }

    if (!wrapped.listenerCount(uncaughtExceptionIdent)) {
        if (process->m_reportSettings.reportOnUncaughtException) [[unlikely]]
            JSC::callRemovable<Bun::Feature::ProcessReport, JSC::RemovedFeatureStub::ReturnDefault, writeUncaughtExceptionReport>(globalObject, exception);
        return false;
    }
    auto emitScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    wrapped.emit(uncaughtExceptionIdent, args);
    RETURN_IF_EXCEPTION(emitScope, true);
    return true;
}
extern "C" bool Bun__promises__isErrorLike(JSC::JSGlobalObject* globalObject, JSC::JSValue obj)
{
    //   return typeof obj === 'object' &&
    //      obj !== null &&
    //      ObjectPrototypeHasOwnProperty(obj, 'stack');
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto object = obj.getObject();
    if (!object)
        return false;

    RELEASE_AND_RETURN(scope, JSC::objectPrototypeHasOwnProperty(globalObject, object, vm.propertyNames->stack));
}

extern "C" JSC::EncodedJSValue Bun__noSideEffectsToString(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue reason)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto decodedReason = JSValue::decode(reason);
    if (decodedReason.isSymbol()) {
        auto result = asSymbol(decodedReason)->tryGetDescriptiveString();
        if (result.has_value()) {
            RELEASE_AND_RETURN(scope, JSC::JSValue::encode(jsNontrivialString(globalObject->vm(), result.value())));
        }
        RELEASE_AND_RETURN(scope, JSC::JSValue::encode(vm.smallStrings.symbolString()));
    }

    if (decodedReason.isInt32())
        RELEASE_AND_RETURN(scope, JSC::JSValue::encode(jsString(vm, decodedReason.toWTFString(globalObject))));
    if (decodedReason.isDouble())
        RELEASE_AND_RETURN(scope, JSC::JSValue::encode(jsString(vm, decodedReason.toWTFString(globalObject))));
    if (decodedReason.isTrue())
        return JSC::JSValue::encode(vm.smallStrings.trueString());
    if (decodedReason.isFalse())
        return JSC::JSValue::encode(vm.smallStrings.falseString());
    if (decodedReason.isNull())
        return JSC::JSValue::encode(vm.smallStrings.nullString());
    if (decodedReason.isUndefined())
        return JSC::JSValue::encode(vm.smallStrings.undefinedString());
    if (decodedReason.isString())
        return JSC::JSValue::encode(decodedReason);
    if (decodedReason.isBigInt())
        RELEASE_AND_RETURN(scope, JSC::JSValue::encode(jsString(vm, decodedReason.toWTFString(globalObject))));
    return JSC::JSValue::encode(vm.smallStrings.objectObjectString());
}

extern "C" void Bun__promises__emitUnhandledRejectionWarning(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue reason, JSC::EncodedJSValue promise)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (vm.hasPendingTerminationException()) [[unlikely]]
        return;
    auto warning = JSC::createError(globalObject, makeString("Unhandled promise rejection. This error originated either by "
                                                             "throwing inside of an async function without a catch block, "
                                                             "or by rejecting a promise which was not handled with .catch(). "
                                                             "To terminate the node process on unhandled promise "
                                                             "rejection, use the CLI flag `--unhandled-rejections=strict` (see "
                                                             "https://nodejs.org/api/cli.html#cli_unhandled_rejections_mode). "
                                                             "(rejection id: "_s,
                                                      defaultGlobalObject(globalObject)->currentRejectionId(), ')'));
    warning->putDirect(vm, vm.propertyNames->name, jsString(vm, "UnhandledPromiseRejectionWarning"_str), JSC::PropertyAttribute::DontEnum | 0);

    JSValue reasonStack {};
    auto is_errorlike = Bun__promises__isErrorLike(globalObject, JSValue::decode(reason));
    CLEAR_IF_EXCEPTION(scope);
    if (vm.hasPendingTerminationException()) [[unlikely]]
        return;
    if (is_errorlike) {
        reasonStack = JSValue::decode(reason).get(globalObject, vm.propertyNames->stack);
        CLEAR_IF_EXCEPTION(scope);
        if (vm.hasPendingTerminationException()) [[unlikely]]
            return;
        if (reasonStack)
            warning->putDirect(vm, vm.propertyNames->stack, reasonStack);
    }
    if (!reasonStack) {
        reasonStack = JSValue::decode(Bun__noSideEffectsToString(vm, globalObject, reason));
        CLEAR_IF_EXCEPTION(scope);
        if (vm.hasPendingTerminationException()) [[unlikely]]
            return;
    }
    if (!reasonStack) reasonStack = jsUndefined();

    Process::emitWarning(globalObject, reasonStack, jsString(globalObject->vm(), "UnhandledPromiseRejectionWarning"_str), jsUndefined(), jsUndefined());
    CLEAR_IF_EXCEPTION(scope);
    if (vm.hasPendingTerminationException()) [[unlikely]]
        return;
    Process::emitWarningErrorInstance(globalObject, warning);
    CLEAR_IF_EXCEPTION(scope);
}

extern "C" __attribute__((minsize)) int Bun__handleUnhandledRejection(JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSValue reason, JSC::JSValue promise)
{
    if (!lexicalGlobalObject->inherits(Zig::GlobalObject::info()))
        return false;
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    if (vm.hasPendingTerminationException()) [[unlikely]]
        return true;
    auto* process = globalObject->processObject();
    // As in Bun__handleUncaughtException.
    Bun::ErrorHandlerContextScope inRealmsContext(globalObject, nullptr);

    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto reportIfThrown = [&] {
        auto* exception = scope.exception();
        if (!exception)
            return false;
        if (scope.tryClearException())
            Bun__reportUnhandledError(globalObject, JSValue::encode(exception));
        return true;
    };

    if (auto handler = process->getDomainRejectionHandler(); isHandlerSet(handler)) [[unlikely]] {
        MarkedArgumentBuffer args;
        args.append(reason);
        // undefined: it was rejected outside any domain.
        JSValue handled = call(globalObject, handler, args, "domainRejectionHandler"_s);
        if (reportIfThrown()) [[unlikely]]
            return true;
        if (!handled.isUndefined())
            return handled.isTrue();
    }

    if (!process->wrapped().listenerCount(Identifier::fromString(vm, "unhandledRejection"_s)))
        return false;

    JSValue handled;
    JSValue emit = process->get(globalObject, Identifier::fromString(vm, "emit"_s));
    if (!scope.exception()) [[likely]] {
        MarkedArgumentBuffer args;
        args.append(jsString(vm, String("unhandledRejection"_s)));
        args.append(reason);
        args.append(promise);
        handled = call(globalObject, emit, process, args, "process.emit is not a function"_s);
    }
    if (reportIfThrown()) [[unlikely]]
        return true;
    return handled.toBoolean(globalObject);
}

extern "C" bool Bun__VM__allowRejectionHandledWarning(void* vm);

extern "C" bool Bun__emitHandledPromiseEvent(JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSValue promise)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (!lexicalGlobalObject->inherits(Zig::GlobalObject::info()))
        return false;
    if (vm.hasPendingTerminationException()) [[unlikely]]
        return true;
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto* process = globalObject->processObject();

    auto eventType = Identifier::fromString(vm, "rejectionHandled"_s);

    auto& wrapped = process->wrapped();
    if (wrapped.listenerCount(eventType) > 0) {
        MarkedArgumentBuffer args;
        args.append(promise);
        wrapped.emit(eventType, args);
        RETURN_IF_EXCEPTION(scope, true);
        return true;
    }
    if (Bun__VM__allowRejectionHandledWarning(globalObject->bunVM())) {
        Process::emitWarning(globalObject, jsString(vm, String("Promise rejection was handled asynchronously"_s)), jsString(vm, String("PromiseRejectionHandledWarning"_s)), jsUndefined(), jsUndefined());
        CLEAR_IF_EXCEPTION(scope);
        if (vm.hasPendingTerminationException()) [[unlikely]]
            return true;
    }

    return false;
}

extern "C" void Bun__didChangeChannelListeners(JSC::JSGlobalObject* globalObject, int32_t count, bool isAdded);
extern "C" bool Bun__shouldIgnoreOneDisconnectEventListener(JSC::JSGlobalObject* globalObject);
extern "C" bool Bun__isClusterWorkerYetToBeSetUp(JSC::JSGlobalObject* globalObject);

extern "C" void Bun__ensureSignalHandler();
extern "C" bool Bun__isMainThreadVM();
extern "C" void Bun__onPosixSignal(int signalNumber);
extern "C" void Bun__onSignalListenerCountChanged(int signalNumber, int listenerCount);
#if OS(WINDOWS)
extern "C" void Bun__watchConsoleSignal(int signalNumber, bool isWatched);
extern "C" int Bun__killProcess(int pid, int signalNumber);
extern "C" void Bun__restoreWindowsStdio();
#endif
extern "C" bool Bun__AOT__isRecordingOrder();

// `bun run --watch` keeps this signal's handler installed for the process
// lifetime (node's watcher process owns SIGINT the same way), so the
// listener-removal path below must never restore SIG_DFL for it.
#if !OS(WINDOWS)
static int watchModeStickySignal = 0;
static bool isSigusr1Disabled = false;

__attribute__((noinline)) static void forwardSignal(int signalNumber, siginfo_t* info, void* context)
{
    Bun::reportOwnCrash(signalNumber, info, context);
    // We want a function that's equivalent to Bun__onPosixSignal but whose address is different.
    // This is so that we can be sure not to uninstall signal handlers that we didn't install here.
    Bun__onPosixSignal(signalNumber);
}

#if OS(LINUX)
// Tells the seccomp SIGSYS handler in c-bindings.cpp whether to forward a SIGSYS sent with kill(2).
extern "C" bool Bun__forwardSIGSYSToJS(bool enabled);
#endif

static void installForwardSignalHandler(int signalNumber)
{
    if (signalNumber == SIGUSR1 && isSigusr1Disabled)
        return;
#if OS(LINUX)
    if (signalNumber == SIGSYS && Bun__forwardSIGSYSToJS(true))
        return;
#endif
    struct sigaction action;
    memset(&action, 0, sizeof(struct sigaction));
    action.sa_sigaction = forwardSignal;
    sigemptyset(&action.sa_mask);
    sigaddset(&action.sa_mask, signalNumber);
    action.sa_flags = SA_RESTART | SA_SIGINFO | (Bun::mayReportOwnCrash(signalNumber) ? SA_ONSTACK : 0);
    Bun::setSignalAction(signalNumber, &action, nullptr);
}

static void uninstallForwardSignalHandler(int signalNumber)
{
#if OS(LINUX)
    if (signalNumber == SIGSYS && Bun__forwardSIGSYSToJS(false))
        return;
#endif
    struct sigaction current;
    if (Bun::setSignalAction(signalNumber, nullptr, &current) == 0 && current.sa_sigaction == forwardSignal)
        Bun::setDefaultSignalAction(signalNumber);
    if (signalNumber == SIGINT)
        Bun::resumeTracingSigint();
}

static bool isInspectorSignalTakenByGC()
{
#if OS(DARWIN)
    return false;
#else
    return g_wtfConfig.sigThreadSuspendResume == SIGUSR1;
#endif
}

// Node leaves the signal blocked. A mask would be handed down to child processes, a handler is not.
extern "C" void Bun__dropInspectorSignal()
{
    if (isInspectorSignalTakenByGC())
        return;
    isSigusr1Disabled = true;
    struct sigaction action {};
    action.sa_handler = [](int) {};
    sigemptyset(&action.sa_mask);
    action.sa_flags = SA_RESTART;
    Bun::setSignalAction(SIGUSR1, &action, nullptr);
}

extern "C" void Bun__installInspectorSignalHandler()
{
    if (isInspectorSignalTakenByGC())
        return;
    Bun__ensureSignalHandler();
    startsInspectorOnSignal = true;
    installForwardSignalHandler(SIGUSR1);
}

extern "C" void Bun__installWatchModeSignalHandler(int signalNumber)
{
    Bun__ensureSignalHandler();
    watchModeStickySignal = signalNumber;
    installForwardSignalHandler(signalNumber);
}
#else
// As in Node.js, _debugProcess() finds the function to run in the other process in a mapping named after its pid.
static std::array<wchar_t, 32> debugHandlerMappingName(DWORD pid)
{
    // Not swprintf(): nothing else links the wide printf of the C runtime.
    std::array<char, 32> narrow {};
    snprintf(narrow.data(), narrow.size(), "node-debug-handler-%lu", pid);
    std::array<wchar_t, 32> name {};
    std::copy(narrow.begin(), narrow.end(), name.begin());
    return name;
}

static DWORD WINAPI queueInspectorSignal(void*)
{
    Bun__onPosixSignal(inspectorSignal);
    return 0;
}

extern "C" void Bun__installInspectorSignalHandler()
{
    Bun__ensureSignalHandler();
    startsInspectorOnSignal = true;
    // Stays open until the process ends.
    HANDLE mapping = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, sizeof(LPTHREAD_START_ROUTINE), debugHandlerMappingName(GetCurrentProcessId()).data());
    if (!mapping)
        return;
    auto* handler = static_cast<LPTHREAD_START_ROUTINE*>(MapViewOfFile(mapping, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(LPTHREAD_START_ROUTINE)));
    if (!handler) {
        CloseHandle(mapping);
        return;
    }
    *handler = queueInspectorSignal;
    UnmapViewOfFile(handler);
}
#endif

extern "C" void Bun__MemoryPressure__install(JSC::JSGlobalObject* global);
extern "C" void Bun__MemoryPressure__uninstall(JSC::JSGlobalObject* global);

// The OS handler is per signal number, so count the listeners under every name for that number.
static int listenerCountForSignal(EventEmitter& eventEmitter, const Identifier& eventName, int signalNumber)
{
    int listenerCount = eventEmitter.listenerCount(eventName);
    // On platforms without SIGINFO, "SIGINFO" maps to 255, which isn't in the map.
    auto names = signalNumberToNamesMap->find(signalNumber);
    if (names == signalNumberToNamesMap->end())
        return listenerCount;
    for (const String& signalName : names->value) {
        if (signalName != eventName.string())
            listenerCount += eventEmitter.listenerCount(Identifier::fromString(eventEmitter.scriptExecutionContext()->globalObject()->vm(), signalName));
    }
    return listenerCount;
}

static void onDidChangeListeners(EventEmitter& eventEmitter, const Identifier& eventName, bool isAdded)
{
    if (Bun__isMainThreadVM()) {
        if (eventName == "memoryPressure") {
            auto* global = eventEmitter.scriptExecutionContext()->globalObject();
            if (isAdded) {
                if (eventEmitter.listenerCount(eventName) == 1) {
                    Bun__MemoryPressure__install(global);
                }
            } else if (eventEmitter.listenerCount(eventName) == 0) {
                Bun__MemoryPressure__uninstall(global);
            }
            return;
        }

        // IPC handlers
        if (eventName == "message" || eventName == "disconnect") {
            auto* global = uncheckedDowncast<GlobalObject>(eventEmitter.scriptExecutionContext()->globalObject());
            auto& vm = JSC::getVM(global);
            auto messageListenerCount = eventEmitter.listenerCount(vm.propertyNames->message);
            auto disconnectListenerCount = eventEmitter.listenerCount(Identifier::fromString(vm, "disconnect"_s));
            if (disconnectListenerCount >= 1 && Bun__shouldIgnoreOneDisconnectEventListener(global)) {
                disconnectListenerCount--;
            }
            auto totalListenerCount = messageListenerCount + disconnectListenerCount;
            if (!Bun__GlobalObject__hasIPC(global))
                return;
            if (isAdded && totalListenerCount == 1) {
                JSC::callRemovable<Bun::Feature::Ipc, JSC::RemovedFeatureStub::ReturnDefault, Bun__ensureProcessIPCInitialized>(global);
                global->processObject()->releaseChannelEvents();
            }
            Bun__didChangeChannelListeners(global, totalListenerCount, isAdded);
            if (isAdded && eventName == vm.propertyNames->message)
                global->processObject()->schedulePendingMessages(global);
            return;
        }

        // Signal Handlers
        loadSignalNumberMap();
        loadSignalNumberToNamesMap();

        if (!signalsWithListeners) {
            signalsWithListeners = new HashSet<int>();
        }

        if (auto signalNumber = signalNameToNumberMap->get(eventName.string())) {
            int listenerCount = listenerCountForSignal(eventEmitter, eventName, signalNumber);
            // Mirror the count for the watcher thread's --watch-kill-signal check.
            Bun__onSignalListenerCountChanged(signalNumber, listenerCount);
#if OS(LINUX)
            // SIGKILL and SIGSTOP cannot be handled, and JSC needs its own signal handler to
            // suspend and resume the JS thread which we must not override.
            if (signalNumber != SIGKILL && signalNumber != SIGSTOP && signalNumber != g_wtfConfig.sigThreadSuspendResume && !(eventEmitter.scriptExecutionContext()->globalObject()->vm().hasCompiledCode() && signalNumber == SIGTRAP && Bun__AOT__isRecordingOrder())) {
#elif OS(DARWIN) || OS(FREEBSD)
            // these signals cannot be handled
            if (signalNumber != SIGKILL && signalNumber != SIGSTOP) {
#elif OS(WINDOWS)
            // windows has no SIGSTOP
            if (signalNumber != SIGKILL) {
#else
#error unknown OS
#endif

                if (isAdded) {
#if !OS(WINDOWS)
                    if (signalNumber == SIGPROF && !eventEmitter.scriptExecutionContext()->globalObject()->vm().hasCompiledCode()) [[unlikely]] {
                        auto* global = eventEmitter.scriptExecutionContext()->globalObject();
                        if (JSC::callRemovable<Bun::Feature::Inspector, JSC::RemovedFeatureStub::ReturnDefault, isNodeInspectorListening>(global)) {
                            auto scope = DECLARE_TOP_EXCEPTION_SCOPE(global->vm());
                            Process::emitWarning(global, jsString(global->vm(), String("process.on(SIGPROF) is reserved while debugging"_s)), jsUndefined(), jsUndefined(), jsUndefined());
                            scope.clearExceptionExceptTermination();
                            return;
                        }
                    }
#endif
                    if (signalsWithListeners->add(signalNumber).isNewEntry) {
                        auto* globalObject = defaultGlobalObject(eventEmitter.scriptExecutionContext()->globalObject());
                        JSValue asyncContext = Bun::asyncContextWithoutModuleGraphs(globalObject, globalObject->m_asyncContextData.get()->getInternalField(0));
                        globalObject->processObject()->setAsyncContextOfSignal(globalObject->vm(), signalNumber, asyncContext);
                        Bun__ensureSignalHandler();
#if !OS(WINDOWS)
                        installForwardSignalHandler(signalNumber);
#else
                        Bun__watchConsoleSignal(signalNumber, true);
#endif
                        emitAsyncHooksEvent(defaultGlobalObject(eventEmitter.scriptExecutionContext()->globalObject()), AsyncHooksEvent::SignalInit, jsNumber(signalNumber));
                    }
                } else {
                    if (listenerCount == 0 && signalsWithListeners->remove(signalNumber)) {
                        auto* globalObject = defaultGlobalObject(eventEmitter.scriptExecutionContext()->globalObject());
                        globalObject->processObject()->setAsyncContextOfSignal(globalObject->vm(), signalNumber, jsUndefined());
                        // The watch-mode sticky signal keeps its OS handler installed; only the
                        // handler teardown is skipped. The set entry is still removed — it is the
                        // "has JS listeners" source of truth that e.g. self-kill flush consults.
#if !OS(WINDOWS)
                        if (signalNumber != watchModeStickySignal)
                            uninstallForwardSignalHandler(signalNumber);
#else
                        Bun__watchConsoleSignal(signalNumber, false);
#endif
                        emitAsyncHooksEvent(defaultGlobalObject(eventEmitter.scriptExecutionContext()->globalObject()), AsyncHooksEvent::SignalDestroy, jsNumber(signalNumber));
                    }
                }
            }
        }
    }
}

Process::~Process()
{
}

extern "C" bool Bun__NODE_NO_WARNINGS();

// All of the bytes, to a descriptor that the process has had from its start. Zero, or the number of the error.
#if OS(WINDOWS)
extern "C" bool Bun__Process__writeAllToStdio(int descriptor, FfiSlice<char> bytes);

static int writeToStandardDescriptor(int descriptor, std::span<const char> bytes)
{
    return Bun__Process__writeAllToStdio(descriptor, { bytes.data(), bytes.size() }) ? 0 : EIO;
}
#else
static bool waitUntilWritable(int descriptor)
{
    struct pollfd polled = { descriptor, POLLOUT, 0 };
    int ready;
    do {
        ready = ::poll(&polled, 1, -1);
    } while (ready < 0 && errno == EINTR);
    bool mayBeUnpollableDevice = ready == 1 && polled.revents == POLLNVAL;
    if (!mayBeUnpollableDevice)
        return ready == 1;
    do {
        fd_set writable;
        FD_ZERO(&writable);
        FD_SET(descriptor, &writable);
        ready = ::select(descriptor + 1, nullptr, &writable, nullptr, nullptr);
    } while (ready < 0 && errno == EINTR);
    return ready == 1;
}

static int writeToStandardDescriptor(int descriptor, std::span<const char> bytes)
{
    while (!bytes.empty()) {
        ssize_t written = ::write(descriptor, bytes.data(), bytes.size());
        if (written > 0) {
            bytes = bytes.subspan(static_cast<size_t>(written));
            continue;
        }
        if (written < 0 && errno == EINTR)
            continue;
        if (written < 0 && errno == EAGAIN && waitUntilWritable(descriptor))
            continue;
        return written < 0 ? errno : EIO;
    }
    return 0;
}
#endif

static void writeToStandardError(std::span<const char> bytes)
{
    writeToStandardDescriptor(2, bytes);
}

static void readMembers(Zig::GlobalObject* globalObject, JSValue holder, std::span<const ASCIILiteral> names)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!holder.isObject())
        return;
    for (auto name : names) {
        holder.get(globalObject, Identifier::fromString(vm, name));
        RETURN_IF_EXCEPTION(scope, void());
    }
}

static void readMembersOfGlobal(Zig::GlobalObject* globalObject, ASCIILiteral global, std::span<const ASCIILiteral> names)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue holder = globalObject->get(globalObject, Identifier::fromString(vm, global));
    RETURN_IF_EXCEPTION(scope, void());
    scope.release();
    readMembers(globalObject, holder, names);
}

// A built-in object lists a member from when it is first read. The modules that make process.stderr read these when they load, those of an object in this order,
// whatever the descriptor is. test/aot/parallel/process/keys-of-built-in-objects-behind-a-warning.mjs compares.
static void readMembersThatMakingStandardErrorReads(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    static constexpr ASCIILiteral membersOfObject[] = { "freeze"_s, "create"_s, "defineProperty"_s, "setPrototypeOf"_s, "getOwnPropertyDescriptor"_s, "keys"_s, "getPrototypeOf"_s, "defineProperties"_s, "assign"_s, "is"_s };
    static constexpr ASCIILiteral membersOfReflect[] = { "defineProperty"_s, "getPrototypeOf"_s, "ownKeys"_s, "getOwnPropertyDescriptor"_s };
    static constexpr ASCIILiteral membersOfSymbol[] = { "for"_s };
    static constexpr ASCIILiteral membersOfNumber[] = { "isNaN"_s };
    static constexpr ASCIILiteral membersOfPromisePrototype[] = { "finally"_s };
    readMembersOfGlobal(globalObject, "Object"_s, membersOfObject);
    RETURN_IF_EXCEPTION(scope, void());
    readMembersOfGlobal(globalObject, "Reflect"_s, membersOfReflect);
    RETURN_IF_EXCEPTION(scope, void());
    readMembersOfGlobal(globalObject, "Symbol"_s, membersOfSymbol);
    RETURN_IF_EXCEPTION(scope, void());
    readMembersOfGlobal(globalObject, "Number"_s, membersOfNumber);
    RETURN_IF_EXCEPTION(scope, void());
    JSValue promise = globalObject->get(globalObject, Identifier::fromString(vm, "Promise"_s));
    RETURN_IF_EXCEPTION(scope, void());
    if (!promise.isObject())
        return;
    JSValue promisePrototype = promise.get(globalObject, vm.propertyNames->prototype);
    RETURN_IF_EXCEPTION(scope, void());
    scope.release();
    readMembers(globalObject, promisePrototype, membersOfPromisePrototype);
}

static JSValue constructStderr(VM&, JSObject* processObject);

JSC_DEFINE_CUSTOM_GETTER(lazyProcessStderr, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName name))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* process = asObject(JSValue::decode(thisValue));
    JSValue stream = constructStderr(vm, process);
    RETURN_IF_EXCEPTION(scope, {});
    AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
    process->putDirect(vm, name, stream, 0);
    return JSValue::encode(stream);
}

// Appends to the file that its second operand names. Where there is none, or that fails, it calls process.stderr.write.
// It answers true where it has written to the descriptor itself, in the place of the stream that `bun run` makes at this call.
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(Process_functionWriteWarning, __attribute__((minsize)), (JSC::JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* process = globalObject->processObject();
    if (JSValue file = callFrame->argument(1); file.isString() && asString(file)->length()) {
        auto path = makeUTF8CString(asString(file)->value(globalObject).data);
        RETURN_IF_EXCEPTION(scope, {});
        auto text = callFrame->argument(0).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        auto bytes = makeUTF8CString(text);
        if (Bun__Node__appendToFile(byteCast<uint8_t>(path.span()).data(), path.length(), byteCast<uint8_t>(bytes.span()).data(), bytes.length()))
            return JSValue::encode(jsUndefined());
    }
    Identifier stderrName = Identifier::fromString(vm, "stderr"_s);
    bool holdsEveryModule = !Bun::hasCompiledModules() && !JSC::Bun__removableFeatureState.isTrimmed;
    unsigned stderrAttributes = 0;
    JSValue stderrProperty = process->getDirect(vm, stderrName, stderrAttributes);
    bool isStderrPlaceholder = stderrProperty && stderrAttributes & PropertyAttribute::CustomValue;
    bool shouldWriteThroughStream = holdsEveryModule || Bindgen::Generated::JSGlobalScope::stdioPorts(globalObject).isObject() || process->staticPropertiesReified() || (stderrProperty && !isStderrPlaceholder);
    if (!shouldWriteThroughStream) {
        readMembersThatMakingStandardErrorReads(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        // Writing through the stream reads process.stderr, which lists the key from then on.
        if (!isStderrPlaceholder) {
            AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
            process->putDirectCustomAccessor(vm, stderrName, CustomGetterSetter::create(vm, lazyProcessStderr, nullptr), static_cast<unsigned>(PropertyAttribute::CustomValue));
        }
        auto text = callFrame->argument(0).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        auto bytes = makeUTF8CString(text);
        writeToStandardError(byteCast<char>(bytes.span()));
        return JSValue::encode(jsBoolean(true));
    }
    JSValue stream = process->get(globalObject, stderrName);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue write = stream.get(globalObject, builtinNames(vm).writePublicName());
    RETURN_IF_EXCEPTION(scope, {});
    JSC::MarkedArgumentBuffer args;
    args.append(callFrame->argument(0));
    JSC::call(globalObject, write, stream, args, "process.stderr.write is not a function"_s);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSObject* Process::ensureOnWarning(Zig::GlobalObject* globalObject)
{
    if (auto* onWarning = m_onWarning.get())
        return onWarning;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* factory = JSC::JSFunction::create(vm, globalObject, processObjectInternalsCreateOnWarningCodeGenerator(vm), globalObject);
    JSC::MarkedArgumentBuffer args;
    args.append(this);
    // --redirect-warnings, then NODE_REDIRECT_WARNINGS.
    JSValue redirectPath = jsUndefined();
    auto redirect = Bun::OwnedString::adopt(Bun__Node__getRedirectWarnings());
    if (!redirect.isDead()) {
        redirectPath = jsString(vm, redirect.transferToWTFString());
    } else {
        EncodedSlice name = toEncodedSlice("NODE_REDIRECT_WARNINGS"_s);
        EncodedSlice value = { nullptr, 0 };
        if (Bun__getEnvValue(globalObject, &name, &value) && value.len > 0)
            redirectPath = jsString(vm, Zig::toStringCopy(value));
    }
    args.append(redirectPath);
    // --disable-warning entries as a JS array (write-once at CLI parse), so
    // onWarning builds a Set once instead of an FFI + utf8() + mutex per emit.
    JSValue disabled = JSValue::decode(Bun__Node__getDisabledWarnings(globalObject));
    RETURN_IF_EXCEPTION(scope, nullptr);
    args.append(disabled);
    args.append(JSFunction::create(vm, globalObject, 2, ""_s, Process_functionWriteWarning, JSC::ImplementationVisibility::Private));
    JSValue onWarning = JSC::profiledCall(globalObject, ProfilingReason::API, factory, JSC::getCallData(factory), jsUndefined(), args);
    RETURN_IF_EXCEPTION(scope, nullptr);
    m_onWarning.set(vm, this, asObject(onWarning));
    return asObject(onWarning);
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(Process_functionDefaultOnWarning, __attribute__((minsize)), (JSC::JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    // The emitter invokes with the process it was registered on (setThisObject below);
    // fall back for a listener plucked out of listeners('warning') and called bare.
    auto* process = dynamicDowncast<Process>(callFrame->thisValue());
    if (!process)
        process = defaultGlobalObject(lexicalGlobalObject)->processObject();
    auto* globalObject = defaultGlobalObject(process->globalObject());
    auto* onWarning = process->ensureOnWarning(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSC::MarkedArgumentBuffer args;
    args.append(callFrame->argument(0));
    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::profiledCall(globalObject, ProfilingReason::API, onWarning, JSC::getCallData(onWarning), process, args)));
}

// Node registers its printer as an ordinary 'warning' listener during bootstrap
// (lib/internal/process/pre_execution.js setupWarningHandler), so user code observes
// listenerCount('warning') === 1 and removeAllListeners('warning') silences it. Only this
// stub is registered up front; the printer behind it is built on the first warning.
void Process::installDefaultWarningListener(JSC::VM& vm)
{
    if (Bun__NODE_NO_WARNINGS() || WarningOptions::of(defaultGlobalObject(this->globalObject())).noWarnings)
        return;
    auto* globalObject = defaultGlobalObject(this->globalObject());
    auto* onWarning = JSFunction::create(vm, globalObject, 1, "onWarning"_s, Process_functionDefaultOnWarning, ImplementationVisibility::Public);
    wrapped().addListener(builtinNames(vm).warningPublicName(), WebCore::JSEventListener::create(*onWarning, *this, globalObject->world()), false, false);
    // The listener map holds the function weakly and is only marked through this object.
    vm.writeBarrier(this, onWarning);
    wrapped().setThisObject(this);
}

// Node's doEmitWarning: process.emit('warning', warning). The default print is a real
// 'warning' listener (onWarning), so filtering/trace/property reads live in JS like Node.
JSC_DEFINE_HOST_FUNCTION(jsFunction_emitWarning, (JSC::JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* process = globalObject->processObject();
    auto value = callFrame->argument(0);

    bool wasEmitted = emitThroughReplacedEmit(globalObject, process, "warning"_s, value);
    RETURN_IF_EXCEPTION(scope, {});
    if (wasEmitted)
        return JSValue::encode(jsUndefined());

    auto ident = builtinNames(vm).warningPublicName();
    JSC::MarkedArgumentBuffer args;
    args.append(value);
    process->wrapped().emit(ident, args);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

static JSValue constructRawDebug(VM& vm, JSObject* processObject)
{
    auto* globalObject = defaultGlobalObject(processObject->globalObject());
    return JSC::JSFunction::create(vm, globalObject, processObjectInternalsRawDebugCodeGenerator(vm), globalObject);
}

static JSValue constructLoadEnvFile(VM& vm, JSObject* processObject)
{
    auto* globalObject = defaultGlobalObject(processObject->globalObject());
    return JSC::JSFunction::create(vm, globalObject, processObjectInternalsLoadEnvFileCodeGenerator(vm), globalObject);
}

// Lazy PropertyCallback builders that enter JS. reifyAllStaticProperties wraps these in
// DeferTerminationForAWhile; a non-termination throw is cleared+reported so the worker's
// reifyAllStaticProperties (node:worker_threads preload) doesn't leave a pending exception.
// A builder that was not compiled into the executable has not run: whoever reads the property gets the error.
static JSValue callLazyProcessBuilder(VM& vm, JSC::JSGlobalObject* globalObject, JSC::BuiltinCode (*generator)(VM&), const JSC::ArgList& args)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* function = JSC::JSFunction::create(vm, globalObject, generator(vm), globalObject);
    auto result = JSC::profiledCall(globalObject, ProfilingReason::API, function, JSC::getCallData(function), globalObject->globalThis(), args);
    if (auto* exception = scope.exception()) [[unlikely]] {
        if (JSC::AOT::isFunctionDisallowed(function))
            return {};
        (void)scope.tryClearException();
        Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
        RETURN_IF_EXCEPTION(scope, jsUndefined());
        return jsUndefined();
    }
    return result;
}

static JSValue constructFinalization(VM& vm, JSObject* processObject)
{
    auto* globalObject = defaultGlobalObject(processObject->globalObject());
    JSC::MarkedArgumentBuffer args;
    args.append(processObject);
    return callLazyProcessBuilder(vm, globalObject, processObjectInternalsCreateProcessFinalizationCodeGenerator, JSC::ArgList(args));
}

static JSValue constructAllowedNodeEnvironmentFlags(VM& vm, JSObject* processObject)
{
    auto* globalObject = defaultGlobalObject(processObject->globalObject());
    return callLazyProcessBuilder(vm, globalObject, processObjectInternalsBuildAllowedNodeEnvironmentFlagsCodeGenerator, JSC::ArgList());
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_throwValue, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto value = callFrame->argument(0);
    scope.throwException(globalObject, value);
    return {};
}

#if !OS(WINDOWS)
static void restoreDefaultSignalDisposition(int signalNumber)
{
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = SIG_DFL;
    sigemptyset(&sa.sa_mask);
    sigaction(signalNumber, &sa, nullptr);
}
#endif

extern "C" size_t CrashHandler__captureStackTrace(void** frames, size_t length);

// https://github.com/nodejs/node/blob/v26.12.1/src/debug_utils.cc#L317-L344
__attribute__((minsize)) static NEVER_INLINE void printBacktracesBeforeAbort(JSGlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Tools, printBacktracesBeforeAbort);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    fputs("----- Native stack trace -----\n\n", stderr);
    void* frames[256] {};
    int size = CrashHandler__captureStackTrace(frames, std::size(frames));
#if !OS(WINDOWS)
    // musl and dyld name the file behind the `node` link, which process.execPath does not.
    Dl_info executable {};
    dladdr(reinterpret_cast<void*>(&printBacktracesBeforeAbort), &executable);
    auto execPath = makeUTF8CString(JSValue::decode(Bun__Process__getExecPath(globalObject)).getString(globalObject));
    if (scope.exception())
        return;
#endif
    for (int i = 1; i < size; i++) {
        fprintf(stderr, "%2d: %p ", i, frames[i]);
#if !OS(WINDOWS)
        if (Dl_info info; dladdr(frames[i], &info) && info.dli_fname)
            fprintf(stderr, "%s [%s]", info.dli_sname ? info.dli_sname : "", info.dli_fbase == executable.dli_fbase ? execPath.legacyCStringPointer() : info.dli_fname);
#endif
        fputc('\n', stderr);
    }

    WTF::Vector<JSC::StackFrame> stackFrames;
    vm.interpreter.getStackTrace(globalObject, stackFrames, 1, 10);
    OrdinalNumber line = OrdinalNumber::beforeFirst();
    OrdinalNumber column = OrdinalNumber::beforeFirst();
    String sourceURL;
    String text = Bun::formatStackTrace(vm, defaultGlobalObject(globalObject), globalObject, emptyString(), emptyString(), line, column, sourceURL, stackFrames, nullptr, BunPositionSpace::Original);
    if (scope.exception() || stackFrames.isEmpty())
        return;
    fputs("\n----- JavaScript stack trace -----\n\n", stderr);
    int index = 0;
    for (auto frame : StringView(text).split('\n')) {
        frame = frame.trim(isASCIIWhitespace<char16_t>);
        if (frame.startsWith("at "_s))
            fprintf(stderr, "%d: %s\n", ++index, makeUTF8CString(frame.substring(3)).legacyCStringPointer());
    }
    fputs("\n\n", stderr);
}

[[noreturn]] static void abortWithoutCrashReport()
{
#if OS(WINDOWS)
    // Raising SIGABRT is handled in the CRT in windows, calling _exit() with ambiguous code "3" by default.
    // This adjustment to the abort behavior gives a more sane exit code on abort, by calling _exit directly with code 134.
    Bun__restoreWindowsStdio();
    _exit(134);
#else
    // Bypass the crash handler so it does not print "Bun has crashed" or upload a report.
    restoreDefaultSignalDisposition(SIGABRT);
    abort();
#endif
}

void abortWithBacktraces(JSGlobalObject* globalObject)
{
    if (globalObject && !JSC::isFeatureRemoved(Bun::Feature::Tools))
        printBacktracesBeforeAbort(globalObject);
    fflush(stderr);
    abortWithoutCrashReport();
}

JSC_DEFINE_HOST_FUNCTION(Process_functionAbort, (JSGlobalObject * globalObject, CallFrame*))
{
    abortWithBacktraces(Bun__pretendsToBeNode ? globalObject : nullptr);
}

static JSObject* createErrnoException(JSGlobalObject* globalObject, const String& message, const String& code, ASCIILiteral syscall, int err)
{
    auto& vm = JSC::getVM(globalObject);
    auto& names = WebCore::builtinNames(vm);
    auto* error = JSC::createError(globalObject, message);
    error->putDirect(vm, names.errnoPublicName(), jsNumber(err), 0);
    error->putDirect(vm, names.codePublicName(), jsString(vm, code), 0);
    error->putDirect(vm, names.syscallPublicName(), jsString(vm, String(syscall)), 0);
    return error;
}

#if !OS(WINDOWS)
#if OS(LINUX) || OS(FREEBSD)
extern "C" ssize_t bun_close_range(unsigned int start, unsigned int end, unsigned int flags);
#endif

// Records the stdio fds whose FD_CLOEXEC bit execve() clears so a failed
// execve(2) can put them back: the failure now throws back to JS, and Node
// likewise restores exactly the flags it changed.
struct ExecveCloexecRestorer {
    WTF::Vector<std::pair<int, int>, 8> changed; // (fd, original flags)

    bool setFlags(int fd, int oldFlags, int newFlags)
    {
        if (newFlags == oldFlags)
            return true;
        if (fcntl(fd, F_SETFD, newFlags) < 0)
            return false;
        changed.append({ fd, oldFlags });
        return true;
    }
    void restore()
    {
        for (auto& entry : changed)
            fcntl(entry.first, F_SETFD, entry.second);
    }
};

// String::utf8() asserts on failure, and converting a Latin-1 string of 2^30 or more characters fails.
static bool appendUTF8(Vector<UTF8CString>& storage, const WTF::String& string)
{
    auto utf8 = tryMakeUTF8CString(string);
    if (!utf8) [[unlikely]]
        return false;
    storage.append(WTF::move(*utf8));
    return true;
}

static JSArray* toArrayOfStrings(JSGlobalObject* globalObject, const Vector<UTF8CString>& storage)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSArray* array = constructEmptyArray(globalObject, nullptr, storage.size());
    RETURN_IF_EXCEPTION(scope, nullptr);
    for (size_t i = 0; i < storage.size(); i++) {
        array->putDirectIndex(globalObject, i, jsString(vm, WTF::String::fromUTF8(storage[i].span())));
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    return array;
}

static void readArrayOfStrings(JSGlobalObject* globalObject, JSArray* array, ASCIILiteral name, Vector<UTF8CString>& storage)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    storage.clear();
    for (unsigned i = 0; i < array->length(); i++) {
        JSValue item = array->getIndex(globalObject, i);
        RETURN_IF_EXCEPTION(scope, );
        WTF::String string = item.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        if (string.contains(static_cast<char16_t>(0))) {
            Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, makeString(name, '[', i, ']'), item, "must be a string without null bytes"_s);
            return;
        }
        if (!appendUTF8(storage, string)) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return;
        }
    }
}

// A subscriber can change both lists. Node does not check them again, so it cuts an item at a null byte.
static void publishExecve(JSGlobalObject* globalObject, JSObject* hook, JSValue execPath, Vector<UTF8CString>& argvStorage, Vector<UTF8CString>& envStorage)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSArray* args = toArrayOfStrings(globalObject, argvStorage);
    RETURN_IF_EXCEPTION(scope, );
    JSArray* env = toArrayOfStrings(globalObject, envStorage);
    RETURN_IF_EXCEPTION(scope, );

    MarkedArgumentBuffer arguments;
    arguments.append(execPath);
    arguments.append(args);
    arguments.append(env);
    JSC::call(globalObject, hook, JSC::getCallData(hook), jsUndefined(), arguments);
    RETURN_IF_EXCEPTION(scope, );

    readArrayOfStrings(globalObject, args, "args"_s, argvStorage);
    RETURN_IF_EXCEPTION(scope, );
    RELEASE_AND_RETURN(scope, readArrayOfStrings(globalObject, env, "env"_s, envStorage));
}

extern "C" const char* Bun__missingCallerEnvEntry(const char* const* environment, size_t length);
#endif

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(Process_functionExecve, __attribute__((minsize)), (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // Reject workers before doing any other work. The experimental warning is
    // queued on nextTick; scheduling it on a worker VM that is about to throw
    // (and likely be torn down by the main thread's process.exit) is a race we
    // don't need, and a worker call shouldn't consume the process-wide
    // once_flag anyway.
    if (!Bun__isMainThreadVM()) {
        scope.throwException(globalObject, createError(globalObject, ErrorCode::ERR_WORKER_UNSUPPORTED_OPERATION, "Calling process.execve is not supported in workers"_s));
        return {};
    }

    static std::once_flag experimentalWarningFlag;
    std::call_once(experimentalWarningFlag, [&] {
        Process::emitWarning(globalObject,
            jsString(vm, String("process.execve is an experimental feature and might change at any time"_s)),
            jsString(vm, String("ExperimentalWarning"_s)), jsUndefined(), jsUndefined());
    });
    RETURN_IF_EXCEPTION(scope, {});

#if OS(WINDOWS)
    scope.throwException(globalObject, createError(globalObject, ErrorCode::ERR_FEATURE_UNAVAILABLE_ON_PLATFORM, "The feature process.execve is unavailable on the current platform, which is being used to run Node.js"_s));
    return {};
#else
    JSValue execPathValue = callFrame->argument(0);
    JSValue argsValue = callFrame->argument(1);
    JSValue envValue = callFrame->argument(2);

    Bun::V::validateString(scope, globalObject, execPathValue, "execPath"_s);
    RETURN_IF_EXCEPTION(scope, {});

    // Node declares execve(execPath, args = [], env = process.env), so an
    // omitted args parameter is valid and means "no extra argv entries".
    if (!argsValue.isUndefined()) {
        bool isArr = JSC::isArray(globalObject, argsValue);
        RETURN_IF_EXCEPTION(scope, {});
        if (!isArr)
            return Bun::ERR::INVALID_ARG_TYPE_INSTANCE(scope, globalObject, "args"_s, "Array"_s, argsValue);
    }

    WTF::String execPath = execPathValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (execPath.contains(static_cast<char16_t>(0))) {
        return Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, "execPath"_s,
            execPathValue, "must be a string without null bytes"_s);
    }
    Bun::Permission::check(globalObject, Bun::Permission::Scope::ChildProcess, execPath);
    RETURN_IF_EXCEPTION(scope, {});

    JSObject* argsObject = argsValue.isUndefined() ? nullptr : argsValue.getObject();
    unsigned argsLength = 0;
    if (argsObject) {
        argsLength = static_cast<unsigned>(toLength(globalObject, argsObject));
        RETURN_IF_EXCEPTION(scope, {});
    }

    Vector<UTF8CString> argvStorage;
    argvStorage.reserveInitialCapacity(argsLength);

    for (unsigned i = 0; i < argsLength; i++) {
        JSValue item = argsObject->getIndex(globalObject, i);
        RETURN_IF_EXCEPTION(scope, {});
        bool invalid = !item.isString();
        WTF::String str;
        if (!invalid) {
            str = item.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            invalid = str.contains(static_cast<char16_t>(0));
        }
        if (invalid) {
            return Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, makeString("args["_s, i, "]"_s),
                item, "must be a string without null bytes"_s);
        }
        if (!appendUTF8(argvStorage, str)) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
    }

    // Node declares env = process.env as the default, so an omitted env
    // inherits the current environment rather than exec'ing with an empty
    // one.
    if (envValue.isUndefined()) {
        envValue = globalObject->processEnvObject();
        RETURN_IF_EXCEPTION(scope, {});
    }

    Vector<UTF8CString> envStorage;
    {
        Bun::V::validateObject(scope, globalObject, envValue, "env"_s);
        RETURN_IF_EXCEPTION(scope, {});

        JSObject* envObject = envValue.getObject();
        JSC::PropertyNameArrayBuilder envNames(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
        envObject->methodTable()->getOwnPropertyNames(envObject, globalObject, envNames, DontEnumPropertiesMode::Exclude);
        RETURN_IF_EXCEPTION(scope, {});

        envStorage.reserveInitialCapacity(envNames.size());

        for (unsigned i = 0; i < envNames.size(); i++) {
            JSValue value = envObject->get(globalObject, envNames[i]);
            RETURN_IF_EXCEPTION(scope, {});
            // The accessor-backed keys (TZ, NODE_TLS_REJECT_UNAUTHORIZED,
            // BUN_CONFIG_VERBOSE_FETCH) read back undefined for an unset /
            // empty value; skip rather than rejecting the defaulted env.
            if (value.isUndefined())
                continue;
            const WTF::String& keyStr = envNames[i].string();
            bool invalid = !value.isString();
            WTF::String valueStr;
            if (!invalid) {
                valueStr = value.toWTFString(globalObject);
                RETURN_IF_EXCEPTION(scope, {});
                invalid = keyStr.contains(static_cast<char16_t>(0)) || valueStr.contains(static_cast<char16_t>(0));
            }
            if (invalid && !hasCompiledModules()) {
                String inspected = inspectLikeNode(globalObject, envValue, jsUndefined());
                RETURN_IF_EXCEPTION(scope, {});
                return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE,
                    makeString("The argument 'env' must be an object with string keys and values without null bytes. Received "_s,
                        StringView(inspected).left(128), inspected.length() > 128 ? "..."_s : ""_s));
            }
            if (invalid) {
                return Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, "env"_s,
                    envValue, "must be an object with string keys and values without null bytes"_s);
            }
            WTF::String entry = tryMakeString(keyStr, '=', valueStr);
            if (entry.isNull() || !appendUTF8(envStorage, entry)) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return {};
            }
        }
    }

    auto execPathConversion = tryMakeUTF8CString(execPath);
    if (!execPathConversion) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    UTF8CString execPathUtf8 = WTF::move(*execPathConversion);

    if (JSObject* hook = globalObject->diagnosticsHook(DiagnosticsHook::ProcessExecve)) {
        publishExecve(globalObject, hook, execPathValue, argvStorage, envStorage);
        RETURN_IF_EXCEPTION(scope, {});
    }

    // Build the null-terminated argv/envp pointer arrays only after the
    // backing storage is fully populated so there is no risk of pointers
    // becoming stale across any intermediate Vector growth.
    Vector<char*> argv;
    argv.reserveInitialCapacity(argvStorage.size() + 1);
    for (auto& s : argvStorage)
        argv.append(const_cast<char*>(s.legacyCStringPointer()));
    argv.append(nullptr);

    Vector<char*> envp;
    envp.reserveInitialCapacity(envStorage.size() + 1);
    for (auto& s : envStorage)
        envp.append(const_cast<char*>(s.legacyCStringPointer()));
    envp.append(nullptr);
    if (const char* caller = Bun__missingCallerEnvEntry(envp.begin(), envp.size())) [[unlikely]] {
        envp.last() = const_cast<char*>(caller);
        envp.append(nullptr);
    }

    // Set stdin, stdout and stderr to be non-close-on-exec so that the new
    // process will inherit them. Record the previous flags so a failed
    // execve(2), which throws back to JS, leaves them unchanged.
    ExecveCloexecRestorer cloexecRestorer;
    for (int fd = 0; fd <= 2; fd++) {
        int flags = fcntl(fd, F_GETFD);
        if (flags < 0 || !cloexecRestorer.setFlags(fd, flags, flags & ~FD_CLOEXEC)) {
            int fcntlErrno = errno;
            cloexecRestorer.restore();
            throwSystemError(scope, globalObject, "fcntl"_s, fcntlErrno);
            return {};
        }
    }

    int savedErrno;

#if OS(DARWIN)
    // macOS lacks SOCK_CLOEXEC/close_range, so use posix_spawn with the Apple
    // extensions: POSIX_SPAWN_SETEXEC makes posix_spawn(2) behave like a more
    // featureful execve(2) (replace the current image rather than fork), and
    // POSIX_SPAWN_CLOEXEC_DEFAULT atomically closes every descriptor that
    // isn't explicitly inherited via file actions.
    posix_spawnattr_t attrs;
    posix_spawn_file_actions_t actions;
    posix_spawnattr_init(&attrs);
    posix_spawn_file_actions_init(&actions);

    // Reset the blocked signal mask, but don't touch dispositions:
    // POSIX_SPAWN_SETEXEC already gives execve(2) semantics (caught handlers
    // become SIG_DFL; SIG_IGN is preserved), which matches the non-Darwin
    // path and Node. SETSIGDEF with a full set would additionally force
    // SIG_IGN dispositions (e.g. Bun's SIGPIPE) back to SIG_DFL, diverging
    // from Linux.
    sigset_t emptyMask;
    sigemptyset(&emptyMask);
    posix_spawnattr_setsigmask(&attrs, &emptyMask);
    posix_spawnattr_setflags(&attrs,
        POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETEXEC | POSIX_SPAWN_SETSIGMASK);

    posix_spawn_file_actions_addinherit_np(&actions, 0);
    posix_spawn_file_actions_addinherit_np(&actions, 1);
    posix_spawn_file_actions_addinherit_np(&actions, 2);

    pid_t pid;
    savedErrno = posix_spawn(&pid, execPathUtf8.legacyCStringPointer(), &actions, &attrs, argv.begin(), envp.begin());
    // With POSIX_SPAWN_SETEXEC a successful call never returns; reaching
    // here means it failed and the return value is the errno.
    posix_spawn_file_actions_destroy(&actions);
    posix_spawnattr_destroy(&attrs);
#else
    // Ensure all other file descriptors are close-on-exec so they don't leak
    // into the replacement process. Bun opens descriptors with
    // O_CLOEXEC/SOCK_CLOEXEC where available, so the loop is a best-effort
    // fallback for kernels without close_range(2). This is intentionally not
    // undone if execve(2) fails: FD_CLOEXEC only takes effect at the next
    // exec, so the still-running image is unaffected.
#if OS(LINUX) || OS(FREEBSD)
    if (bun_close_range(3, ~0U, /* CLOSE_RANGE_CLOEXEC */ (1U << 2)) != 0)
#endif
    {
        int maxfd = static_cast<int>(sysconf(_SC_OPEN_MAX));
        if (maxfd < 0 || maxfd > 65536) maxfd = 65536;
        for (int fd = 3; fd < maxfd; fd++) {
            int flags = fcntl(fd, F_GETFD);
            if (flags >= 0) fcntl(fd, F_SETFD, flags | FD_CLOEXEC);
        }
    }

    // Reset the signal mask so the new process starts with defaults. execve(2)
    // resets handlers for caught signals but preserves the blocked mask.
    sigset_t emptyMask;
    sigset_t previousMask;
    sigemptyset(&emptyMask);
    pthread_sigmask(SIG_SETMASK, &emptyMask, &previousMask);

    ::execve(execPathUtf8.legacyCStringPointer(), argv.begin(), envp.begin());
    savedErrno = errno;

    // execve(2) failed; put back the signal mask we cleared above.
    pthread_sigmask(SIG_SETMASK, &previousMask, nullptr);
#endif

    // execve(2) failed and the original image is still running. Restore the
    // FD_CLOEXEC flags we cleared on stdio, then throw back to JS so the
    // caller can handle it and recover. Node does the same (nodejs/node#62878).
    cloexecRestorer.restore();

    // Match Node's ErrnoException: a plain Error with errno/code/syscall/path.
    auto errName = String::fromLatin1(Bun__errnoName(savedErrno));
    auto* error = createErrnoException(globalObject, makeString(errName, ", "_s, String::fromLatin1(strerror(savedErrno)), " '"_s, execPath, "'"_s), errName, "execve"_s, savedErrno);
    error->putDirect(vm, WebCore::builtinNames(vm).pathPublicName(), jsString(vm, execPath), 0);
    scope.throwException(globalObject, error);
    return {};
#endif
}

static bool isJSValueEqualToASCIILiteral(JSC::JSGlobalObject* globalObject, JSC::JSValue value, const ASCIILiteral literal)
{
    if (!value.isString()) {
        return false;
    }

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* str = value.toStringOrNull(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    if (!str) {
        return false;
    }
    auto view = str->view(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    return view == literal;
}

extern "C" void Bun__Process__emitWarning(Zig::GlobalObject* globalObject, EncodedJSValue warning, EncodedJSValue type, EncodedJSValue code, EncodedJSValue ctor)
{
    // ignoring return value -- emitWarning only ever returns undefined or throws
    (void)Process::emitWarning(
        globalObject,
        JSValue::decode(warning),
        JSValue::decode(type),
        JSValue::decode(code),
        JSValue::decode(ctor));
}

__attribute__((minsize)) JSValue Process::emitWarningErrorInstance(JSC::JSGlobalObject* lexicalGlobalObject, JSValue errorInstance)
{
    Zig::GlobalObject* globalObject = defaultGlobalObject(lexicalGlobalObject);
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* process = globalObject->processObject();

    auto warningName = errorInstance.get(lexicalGlobalObject, vm.propertyNames->name);
    RETURN_IF_EXCEPTION(scope, {});
    bool isDeprecationWarning = isJSValueEqualToASCIILiteral(globalObject, warningName, "DeprecationWarning"_s);
    RETURN_IF_EXCEPTION(scope, {});
    if (isDeprecationWarning) {
        // Read the per-Process data properties (per-Worker), not the CLI seed:
        // a Worker's `process.throwDeprecation = true` must not affect other VMs.
        JSValue noDep = process->getIfPropertyExists(globalObject, Identifier::fromString(vm, "noDeprecation"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (noDep && noDep.toBoolean(globalObject))
            return jsUndefined();
        JSValue throwDep = process->getIfPropertyExists(globalObject, Identifier::fromString(vm, "throwDeprecation"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (throwDep && throwDep.toBoolean(globalObject)) {
            // // Delay throwing the error to guarantee that all former warnings were properly logged.
            // return process.nextTick(() => {
            //    throw warning;
            // });
            auto func = JSFunction::create(vm, globalObject, 1, ""_s, jsFunction_throwValue, JSC::ImplementationVisibility::Private);
            process->queueNextTick(globalObject, func, errorInstance);
            RETURN_IF_EXCEPTION(scope, {});
            return jsUndefined();
        }
    }

    //   process.nextTick(doEmitWarning, warning);
    auto func = JSFunction::create(vm, globalObject, 1, ""_s, jsFunction_emitWarning, JSC::ImplementationVisibility::Private);
    process->queueNextTick(globalObject, func, errorInstance);
    RETURN_IF_EXCEPTION(scope, {});
    return jsUndefined();
}
__attribute__((minsize)) JSValue Process::emitWarning(JSC::JSGlobalObject* lexicalGlobalObject, JSValue warning, JSValue type, JSValue code, JSValue ctor)
{
    Zig::GlobalObject* globalObject = defaultGlobalObject(lexicalGlobalObject);
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue detail = jsUndefined();

    bool isDeprecationWarning = isJSValueEqualToASCIILiteral(globalObject, type, "DeprecationWarning"_s);
    RETURN_IF_EXCEPTION(scope, {});
    if (isDeprecationWarning) {
        JSValue noDep = globalObject->processObject()->getIfPropertyExists(globalObject, Identifier::fromString(vm, "noDeprecation"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (noDep && noDep.toBoolean(globalObject))
            return jsUndefined();
    }

    if (!type.isNull() && type.isObject() && !isJSArray(type)) {
        ctor = type.get(globalObject, Identifier::fromString(vm, "ctor"_s));
        RETURN_IF_EXCEPTION(scope, {});

        code = type.get(globalObject, builtinNames(vm).codePublicName());
        RETURN_IF_EXCEPTION(scope, {});

        detail = type.get(globalObject, vm.propertyNames->detail);
        RETURN_IF_EXCEPTION(scope, {});
        if (!detail.isString()) detail = jsUndefined();

        type = type.get(globalObject, vm.propertyNames->type);
        RETURN_IF_EXCEPTION(scope, {});
        if (!type.toBoolean(globalObject)) type = jsString(vm, String("Warning"_s));
    } else if (type.isCallable()) {
        ctor = type;
        code = jsUndefined();
        type = jsString(vm, String("Warning"_s));
    }

    if (!type.isUndefined()) {
        Bun::V::validateString(scope, globalObject, type, "type"_s);
        RETURN_IF_EXCEPTION(scope, {});
    } else {
        type = jsString(vm, String("Warning"_s));
    }

    if (code.isCallable()) {
        ctor = code;
        code = jsUndefined();
    } else if (!code.isUndefined()) {
        Bun::V::validateString(scope, globalObject, code, "code"_s);
        RETURN_IF_EXCEPTION(scope, {});
    }

    JSObject* errorInstance;

    if (warning.isString()) {
        auto s = warning.getString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        errorInstance = createError(globalObject, !s.isEmpty() ? s : "Warning"_s);
        errorInstance->putDirect(vm, vm.propertyNames->name, type, 0);
        // With no script on the stack the engine gives an error no `stack`.
        if (!vm.topCallFrame) {
            auto name = asString(type)->value(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            errorInstance->putDirect(vm, vm.propertyNames->stack, jsString(vm, makeString(name.data, ": "_s, s)), JSC::PropertyAttribute::DontEnum | 0);
        }
    } else if (warning.isCell() && warning.asCell()->type() == ErrorInstanceType) {
        errorInstance = warning.getObject();
    } else {
        return JSValue::decode(Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "warning"_s, "string or Error"_s, warning));
    }

    if (!code.isUndefined()) errorInstance->putDirect(vm, builtinNames(vm).codePublicName(), code, 0);
    if (!detail.isUndefined()) errorInstance->putDirect(vm, vm.propertyNames->detail, detail, 0);

    RELEASE_AND_RETURN(scope, emitWarningErrorInstance(lexicalGlobalObject, errorInstance));
}

JSC_DEFINE_HOST_FUNCTION(Process_emitWarning, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto warning = callFrame->argument(0);
    auto type = callFrame->argument(1);
    auto code = callFrame->argument(2);
    auto ctor = callFrame->argument(3);
    return JSValue::encode(Process::emitWarning(globalObject, warning, type, code, ctor));
}

JSC_DEFINE_CUSTOM_GETTER(processExitCode, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName name))
{
    Process* process = dynamicDowncast<Process>(JSValue::decode(thisValue));
    if (!process) {
        return JSValue::encode(jsUndefined());
    }
    if (!process->m_isExitCodeObservable) {
        return JSValue::encode(jsUndefined());
    }

    return JSValue::encode(jsNumber(Bun__getExitCode(process->globalObject()->bunVM())));
}

bool setProcessExitCodeInner(JSC::JSGlobalObject* lexicalGlobalObject, Process* process, JSValue code)
{
    auto throwScope = DECLARE_THROW_SCOPE(process->vm());

    if (!code.isUndefinedOrNull()) {
        if (code.isString()) {
            auto codeString = code.getString(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(throwScope, false);
            if (!codeString.isEmpty()) {
                auto num = code.toNumber(lexicalGlobalObject);
                RETURN_IF_EXCEPTION(throwScope, {});
                if (!std::isnan(num)) {
                    code = jsNumber(num);
                }
            }
        }
        ssize_t exitCodeInt;
        Bun::V::validateInteger(throwScope, lexicalGlobalObject, code, "code"_s, jsUndefined(), jsUndefined(), &exitCodeInt);
        RETURN_IF_EXCEPTION(throwScope, false);

        process->m_isExitCodeObservable = true;
        void* ptr = process->globalObject()->bunVM();
        Bun__setExitCode(ptr, static_cast<uint8_t>(exitCodeInt % 256));
    }
    return true;
}
JSC_DEFINE_CUSTOM_SETTER(setProcessExitCode, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, JSC::PropertyName))
{
    Process* process = dynamicDowncast<Process>(JSValue::decode(thisValue));
    if (!process) {
        return false;
    }
    auto throwScope = DECLARE_THROW_SCOPE(process->vm());
    auto code = JSValue::decode(value);

    if (code.isUndefinedOrNull()) {
        process->m_isExitCodeObservable = false;
        Bun__setExitCode(process->globalObject()->bunVM(), 0);
        return true;
    }

    RELEASE_AND_RETURN(throwScope, setProcessExitCodeInner(lexicalGlobalObject, process, code));
}

JSC_DEFINE_CUSTOM_GETTER(processConnected, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName name))
{
    Process* process = dynamicDowncast<Process>(JSValue::decode(thisValue));
    if (!process) {
        return JSValue::encode(jsUndefined());
    }

    return JSValue::encode(jsBoolean(JSC::callRemovable<Bun::Feature::Ipc, JSC::RemovedFeatureStub::ReturnDefault, Bun__GlobalObject__connectedIPC>(process->globalObject())));
}
JSC_DEFINE_CUSTOM_SETTER(setProcessConnected, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, JSC::PropertyName))
{
    return false;
}

extern "C" EncodedJSValue Bun__Process__createCommandLine(JSGlobalObject*);
extern "C" int Bun__Node__writeFile(const uint8_t* path, size_t pathLength, const uint8_t* bytes, size_t length);
extern "C" BunString Bun__diagnosticFilename(const BunString* prefix, const BunString* extension, uint32_t threadId);
extern "C" uint64_t Bun__Os__getFreeMemory(void);

static uint32_t currentThreadId(Zig::GlobalObject* globalObject)
{
    return Bindgen::Generated::JSGlobalScope::threadId(globalObject);
}

String diagnosticFilename(Zig::GlobalObject* globalObject, ASCIILiteral prefix, ASCIILiteral extension)
{
    String prefixString = prefix;
    String extensionString = extension;
    BunString prefixArgument = Bun::toString(prefixString);
    BunString extensionArgument = Bun::toString(extensionString);
    return OwnedString::adopt(Bun__diagnosticFilename(&prefixArgument, &extensionArgument, currentThreadId(globalObject))).transferToWTFString();
}

static JSValue constructReportObjectComplete(VM&, Zig::GlobalObject*, const ProcessReportRequest&);

__attribute__((minsize)) void putReportHeaderStart(VM& vm, Zig::GlobalObject* globalObject, JSObject* header, const ProcessReportRequest& request)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    putDirectNamed(vm, header, "reportVersion"_s, jsNumber(5));
    putDirectNamed(vm, header, "event"_s, jsString(vm, request.event));
    putDirectNamed(vm, header, "trigger"_s, jsString(vm, request.trigger));
    putDirectNamed(vm, header, "filename"_s, request.fileName.isEmpty() ? jsNull() : jsString(vm, request.fileName));

    double time = WTF::jsCurrentTime();
    char timeBuf[64] = { 0 };
    Bun::toISOString(vm, time, timeBuf);
    // Whole seconds: yyyy-mm-ddThh:mm:ssZ
    putDirectNamed(vm, header, "dumpEventTime"_s, jsString(vm, makeString(StringView::fromLatin1(timeBuf).left(19), 'Z')));
    putDirectNamed(vm, header, "dumpEventTimeStamp"_s, JSC::numberToString(vm, time, 10));
    putDirectNamed(vm, header, "processId"_s, jsNumber(getCurrentProcessID()));
    putDirectNamed(vm, header, "threadId"_s, jsNumber(request.threadId));

    JSValue commandLine = JSValue::decode(Bun__Process__createCommandLine(globalObject));
    RETURN_IF_EXCEPTION(scope, );
    putDirectNamed(vm, header, "commandLine"_s, commandLine);
    putDirectNamed(vm, header, "nodejsVersion"_s, jsString(vm, String("v" REPORTED_NODEJS_VERSION ""_s)));
    putDirectNamed(vm, header, "wordSize"_s, jsNumber(64));
    putDirectNamed(vm, header, "arch"_s, constructArch(vm, header));
    putDirectNamed(vm, header, "platform"_s, constructPlatform(vm, header));
    JSValue componentVersions = constructVersions(vm, header);
    RETURN_IF_EXCEPTION(scope, );
    putDirectNamed(vm, header, "componentVersions"_s, componentVersions);
    JSValue release = constructProcessReleaseObject(vm, header);
    RETURN_IF_EXCEPTION(scope, );
    putDirectNamed(vm, header, "release"_s, release);
}

__attribute__((minsize)) static String reportErrorToString(VM& vm, JSGlobalObject* globalObject, JSValue error)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (error.isSymbol())
        return asSymbol(error)->tryGetDescriptiveString().value_or(String());
    if (!error.isObject())
        RELEASE_AND_RETURN(scope, error.toWTFString(globalObject));
    JSValue stack = error.getObject()->get(globalObject, vm.propertyNames->stack);
    RETURN_IF_EXCEPTION(scope, {});
    if (!stack.isString())
        return {};
    RELEASE_AND_RETURN(scope, stack.toWTFString(globalObject));
}

__attribute__((minsize)) JSValue constructReportJavaScriptStack(VM& vm, Zig::GlobalObject* globalObject, const ProcessReportRequest& request)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* javascriptStack = constructEmptyObject(globalObject, globalObject->objectPrototype(), 3);
    JSObject* errorProperties = constructEmptyObject(globalObject);
    JSValue error = request.error;

    String text;
    if (request.isWorkerReport) {
        // The stack belongs to another thread.
    } else if (!error) {
        WTF::Vector<JSC::StackFrame> stackFrames;
        vm.interpreter.getStackTrace(javascriptStack, stackFrames, 1);
        OrdinalNumber line = OrdinalNumber::beforeFirst();
        OrdinalNumber column = OrdinalNumber::beforeFirst();
        String sourceURL;
        text = Bun::formatStackTrace(vm, globalObject, globalObject, "Error [ERR_SYNTHETIC]"_s, "JavaScript Callstack"_s, line, column, sourceURL, stackFrames, nullptr, BunPositionSpace::Original);
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, errorProperties, "code"_s, jsString(vm, String("ERR_SYNTHETIC"_s)));
    } else {
        text = reportErrorToString(vm, globalObject, error);
        if (scope.exception() && !scope.tryClearException()) [[unlikely]]
            return {};
    }

    if (text.isNull()) {
        text = "No stack.\nUnavailable."_s;
        error = {};
    }

    size_t firstLine = text.find('\n');
    javascriptStack->putDirect(vm, vm.propertyNames->message, jsString(vm, text.left(firstLine)), 0);
    if (firstLine != WTF::notFound) {
        JSArray* stackArray = constructEmptyArray(globalObject, nullptr);
        RETURN_IF_EXCEPTION(scope, {});
        for (auto line : StringView(text).substring(firstLine + 1).split('\n')) {
            stackArray->push(globalObject, jsString(vm, line.trim(isASCIIWhitespace<char16_t>).toString()));
            RETURN_IF_EXCEPTION(scope, {});
        }
        javascriptStack->putDirect(vm, vm.propertyNames->stack, stackArray, 0);
    }

    if (JSObject* object = error ? error.getObject() : nullptr) {
        PropertyNameArrayBuilder names(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
        object->methodTable()->getOwnPropertyNames(object, globalObject, names, DontEnumPropertiesMode::Exclude);
        if (scope.exception() && !scope.tryClearException()) [[unlikely]]
            return {};
        for (auto& name : names) {
            if (name == vm.propertyNames->stack || name == vm.propertyNames->message || parseIndex(name))
                continue;
            JSValue value = object->get(globalObject, name);
            JSString* string = scope.exception() ? nullptr : value.toStringOrNull(globalObject);
            if (scope.exception()) [[unlikely]] {
                if (!scope.tryClearException())
                    return {};
                continue;
            }
            errorProperties->putDirect(vm, name, string);
        }
    }
    putDirectNamed(vm, javascriptStack, "errorProperties"_s, errorProperties);
    return javascriptStack;
}

// JavaScriptCore manages one undivided heap: a single space, and 0 for what it does not track.
__attribute__((minsize)) JSValue constructReportJavaScriptHeap(VM& vm, Zig::GlobalObject* globalObject)
{
    size_t used = vm.heap.size();
    size_t capacity = std::max(vm.heap.capacity(), used);
    size_t limit = heapSizeLimit(vm);
    if (!limit)
        limit = std::max<size_t>(WTF::ramSize(), capacity);

    JSObject* space = constructEmptyObject(globalObject);
    putDirectNamed(vm, space, "memorySize"_s, jsNumber(capacity));
    putDirectNamed(vm, space, "committedMemory"_s, jsNumber(capacity));
    putDirectNamed(vm, space, "capacity"_s, jsNumber(capacity));
    putDirectNamed(vm, space, "used"_s, jsNumber(used));
    putDirectNamed(vm, space, "available"_s, jsNumber(capacity - used));
    JSObject* heapSpaces = constructEmptyObject(globalObject);
    putDirectNamed(vm, heapSpaces, "old_space"_s, space);

    JSObject* heap = constructEmptyObject(globalObject, globalObject->objectPrototype(), 15);
    putDirectNamed(vm, heap, "totalMemory"_s, jsNumber(capacity));
    putDirectNamed(vm, heap, "executableMemory"_s, jsNumber(0));
    putDirectNamed(vm, heap, "totalCommittedMemory"_s, jsNumber(capacity));
    putDirectNamed(vm, heap, "availableMemory"_s, jsNumber(limit - std::min(limit, used)));
    putDirectNamed(vm, heap, "totalGlobalHandlesMemory"_s, jsNumber(0));
    putDirectNamed(vm, heap, "usedGlobalHandlesMemory"_s, jsNumber(0));
    putDirectNamed(vm, heap, "usedMemory"_s, jsNumber(used));
    putDirectNamed(vm, heap, "memoryLimit"_s, jsNumber(limit));
    putDirectNamed(vm, heap, "mallocedMemory"_s, jsNumber(0));
    putDirectNamed(vm, heap, "externalMemory"_s, jsNumber(vm.heap.externalMemorySize()));
    putDirectNamed(vm, heap, "peakMallocedMemory"_s, jsNumber(0));
    putDirectNamed(vm, heap, "nativeContextCount"_s, jsNumber(vm.heap.globalObjectCount()));
    putDirectNamed(vm, heap, "detachedContextCount"_s, jsNumber(0));
    putDirectNamed(vm, heap, "doesZapGarbage"_s, jsNumber(0));
    putDirectNamed(vm, heap, "heapSpaces"_s, heapSpaces);
    return heap;
}

void putReportCpuUsage(VM& vm, Zig::GlobalObject* globalObject, JSObject* usage, double userSeconds, double kernelSeconds)
{
    double uptime = std::max<uint64_t>(Bun__readOriginTimer(globalObject->bunVM()) / 1'000'000'000, 1);
    putDirectNamed(vm, usage, "userCpuSeconds"_s, jsNumber(userSeconds));
    putDirectNamed(vm, usage, "kernelCpuSeconds"_s, jsNumber(kernelSeconds));
    putDirectNamed(vm, usage, "cpuConsumptionPercent"_s, jsNumber((userSeconds + kernelSeconds) / uptime * 100));
    putDirectNamed(vm, usage, "userCpuConsumptionPercent"_s, jsNumber(userSeconds / uptime * 100));
    putDirectNamed(vm, usage, "kernelCpuConsumptionPercent"_s, jsNumber(kernelSeconds / uptime * 100));
}

// What the parent thread knows of each worker: its stack and heap can only be read on its own thread.
__attribute__((minsize)) JSValue constructReportWorkers(VM& vm, Zig::GlobalObject* globalObject, const ProcessReportRequest& request)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSArray* workers = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    if (request.isWorkerReport)
        return workers;

    for (auto& worker : runningWorkers(globalObject)) {
        if (request.trigger == "ProcessTimeout"_s && !didWorkerRespondToProcessTimeout(worker.context))
            continue;
        ProcessReportRequest workerRequest {
            .event = makeString("Worker thread subreport ["_s, worker.name, ']'),
            .threadId = worker.context - 1,
            .isWorkerReport = true,
        };
        workerRequest.trigger = request.trigger;
        JSValue report = constructReportObjectComplete(vm, globalObject, workerRequest);
        RETURN_IF_EXCEPTION(scope, {});
        workers->push(globalObject, report);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return workers;
}

#if !OS(WINDOWS)
extern "C" EncodedJSValue Bun__Os__cpus(JSGlobalObject*);
extern "C" EncodedJSValue Bun__Os__networkInterfaces(JSGlobalObject*);

static void copyReportFields(VM& vm, JSObject* from, JSObject* to, std::initializer_list<ASCIILiteral> names)
{
    for (auto name : names) {
        if (JSValue value = from->getDirect(vm, Identifier::fromString(vm, name)))
            putDirectNamed(vm, to, name, value);
    }
}

__attribute__((minsize)) static JSValue constructReportCpus(VM& vm, Zig::GlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue value = JSValue::decode(Bun__Os__cpus(globalObject));
    if (scope.exception()) [[unlikely]]
        return scope.tryClearException() ? JSValue(result) : JSValue();
    auto* cpus = uncheckedDowncast<JSArray>(value);
    for (unsigned i = 0; i < cpus->length(); i++) {
        JSObject* cpu = cpus->getIndexQuickly(i).getObject();
        JSObject* entry = constructEmptyObject(globalObject, globalObject->objectPrototype(), 7);
        copyReportFields(vm, cpu, entry, { "model"_s, "speed"_s });
        if (JSValue times = cpu->getDirect(vm, Identifier::fromString(vm, "times"_s)))
            copyReportFields(vm, times.getObject(), entry, { "user"_s, "nice"_s, "sys"_s, "idle"_s, "irq"_s });
        result->push(globalObject, entry);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return result;
}

__attribute__((minsize)) static JSValue constructReportNetworkInterfaces(VM& vm, Zig::GlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue value = JSValue::decode(Bun__Os__networkInterfaces(globalObject));
    if (scope.exception()) [[unlikely]]
        return scope.tryClearException() ? JSValue(result) : JSValue();
    JSObject* interfaces = value.getObject();
    PropertyNameArrayBuilder names(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    interfaces->methodTable()->getOwnPropertyNames(interfaces, globalObject, names, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, {});
    for (auto& name : names) {
        JSValue addressesValue = interfaces->get(globalObject, name);
        RETURN_IF_EXCEPTION(scope, {});
        auto* addresses = uncheckedDowncast<JSArray>(addressesValue);
        for (unsigned i = 0; i < addresses->length(); i++) {
            JSObject* entry = constructEmptyObject(globalObject, globalObject->objectPrototype(), 7);
            entry->putDirect(vm, vm.propertyNames->name, jsString(vm, name.string()));
            copyReportFields(vm, addresses->getIndexQuickly(i).getObject(), entry, { "internal"_s, "mac"_s, "address"_s, "netmask"_s, "family"_s, "scopeid"_s });
            result->push(globalObject, entry);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }
    return result;
}

static Vector<String> loadedLibraries()
{
    Vector<String> libraries;
#if OS(DARWIN)
    for (uint32_t i = 0; const char* name = _dyld_get_image_name(i); i++)
        libraries.append(String::fromUTF8ReplacingInvalidSequences(byteCast<Latin1Character>(unsafeSpan(name))));
#else
    dl_iterate_phdr([](struct dl_phdr_info* info, size_t, void* data) {
        if (info->dlpi_name && *info->dlpi_name)
            static_cast<Vector<String>*>(data)->append(String::fromUTF8ReplacingInvalidSequences(byteCast<Latin1Character>(unsafeSpan(info->dlpi_name))));
        return 0;
    },
        &libraries);
#endif
    return libraries;
}

static double toSeconds(const timeval& time)
{
    return time.tv_sec + time.tv_usec / 1e6;
}
#endif

// process.report.getReport(): cold and large, favour size.
__attribute__((minsize)) static JSValue constructReportObjectComplete(VM& vm, Zig::GlobalObject* globalObject, const ProcessReportRequest& request)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    Process* process = globalObject->processObject();
#if !OS(WINDOWS)
    const auto& settings = process->m_reportSettings;
    auto constructUserLimits = [&]() -> JSValue {
        JSC::JSObject* userLimits = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 11);
        RETURN_IF_EXCEPTION(scope, {});

        static constexpr int resourceLimits[] = {
            RLIMIT_CORE,
            RLIMIT_DATA,
            RLIMIT_FSIZE,
            RLIMIT_MEMLOCK,
            RLIMIT_RSS,
            RLIMIT_NOFILE,
            RLIMIT_STACK,
            RLIMIT_CPU,
            RLIMIT_NPROC,
            RLIMIT_AS,
        };

        static constexpr ASCIILiteral labels[] = {
            "core_file_size_blocks"_s,
            "data_seg_size_bytes"_s,
            "file_size_blocks"_s,
            "max_locked_memory_bytes"_s,
            "max_memory_size_bytes"_s,
            "open_files"_s,
            "stack_size_bytes"_s,
            "cpu_time_seconds"_s,
            "max_user_processes"_s,
            "virtual_memory_bytes"_s,
        };

        for (size_t i = 0; i < std::size(resourceLimits); i++) {
            // Node leaves out a limit it cannot read.
            struct rlimit limit;
            if (getrlimit(resourceLimits[i], &limit) != 0)
                continue;
            JSC::JSObject* limitObject = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);
            RETURN_IF_EXCEPTION(scope, {});

            JSValue soft = limit.rlim_cur == RLIM_INFINITY ? JSC::jsString(vm, String("unlimited"_s)) : JSC::jsNumber(limit.rlim_cur);

            JSValue hard = limit.rlim_max == RLIM_INFINITY ? JSC::jsString(vm, String("unlimited"_s)) : JSC::jsNumber(limit.rlim_max);

            putDirectNamed(vm, limitObject, "soft"_s, soft);
            putDirectNamed(vm, limitObject, "hard"_s, hard);

            userLimits->putDirect(vm, JSC::Identifier::fromString(vm, labels[i]), limitObject, 0);
        }

        return userLimits;
    };

    auto constructResourceUsage = [&]() -> JSC::JSValue {
        JSC::JSObject* resourceUsage = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 11);
        RETURN_IF_EXCEPTION(scope, {});

        rusage usage;

        getrusage(RUSAGE_SELF, &usage);

        // Bytes, like Node's report: rss is the current value, maxRss the peak.
        size_t rss = 0;
        size_t maxRss = 0;
        getRSS(&rss);
        getPeakRSS(&maxRss);

        uint64_t freeMemory = Bun__Os__getFreeMemory();
        putDirectNamed(vm, resourceUsage, "free_memory"_s, JSC::jsNumber(freeMemory));
        putDirectNamed(vm, resourceUsage, "total_memory"_s, JSC::jsNumber(WTF::ramSize()));
        putDirectNamed(vm, resourceUsage, "rss"_s, JSC::jsNumber(rss));
        putDirectNamed(vm, resourceUsage, "available_memory"_s, JSC::jsNumber(freeMemory));
        putReportCpuUsage(vm, globalObject, resourceUsage, toSeconds(usage.ru_utime), toSeconds(usage.ru_stime));
        putDirectNamed(vm, resourceUsage, "maxRss"_s, JSC::jsNumber(maxRss));

        JSC::JSObject* pageFaults = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, pageFaults, "IORequired"_s, JSC::jsNumber(usage.ru_majflt));
        putDirectNamed(vm, pageFaults, "IONotRequired"_s, JSC::jsNumber(usage.ru_minflt));

        putDirectNamed(vm, resourceUsage, "pageFaults"_s, pageFaults);

        JSC::JSObject* fsActivity = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, fsActivity, "reads"_s, JSC::jsNumber(usage.ru_inblock));
        putDirectNamed(vm, fsActivity, "writes"_s, JSC::jsNumber(usage.ru_oublock));

        putDirectNamed(vm, resourceUsage, "fsActivity"_s, fsActivity);

        return resourceUsage;
    };

    auto constructHeader = [&]() -> JSC::JSValue {
        JSC::JSObject* header = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype());
        RETURN_IF_EXCEPTION(scope, {});

        putReportHeaderStart(vm, globalObject, header, request);
        RETURN_IF_EXCEPTION(scope, {});

        {
            char cwd[PATH_MAX] = { 0 };

            if (getcwd(cwd, PATH_MAX) == nullptr) {
                cwd[0] = '.';
                cwd[1] = '\0';
            }

            putDirectNamed(vm, header, "cwd"_s, JSC::jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const Latin1Character*>(cwd), strlen(cwd) })));
            RETURN_IF_EXCEPTION(scope, {});
        }

        {
            // uname
            struct utsname buf;
            if (uname(&buf) != 0) {
                memset(&buf, 0, sizeof(buf));
            }

            putDirectNamed(vm, header, "osName"_s, JSC::jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const Latin1Character*>(buf.sysname), strlen(buf.sysname) })));
            putDirectNamed(vm, header, "osRelease"_s, JSC::jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const Latin1Character*>(buf.release), strlen(buf.release) })));
            putDirectNamed(vm, header, "osVersion"_s, JSC::jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const Latin1Character*>(buf.version), strlen(buf.version) })));
            putDirectNamed(vm, header, "osMachine"_s, JSC::jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const Latin1Character*>(buf.machine), strlen(buf.machine) })));
        }

        // host
        {
            // TODO: use HOSTNAME_MAX
            char host[1024] = { 0 };
            if (gethostname(host, 1024) != 0) {
                host[0] = '0';
            }

            putDirectNamed(vm, header, "host"_s, JSC::jsString(vm, String::fromUTF8ReplacingInvalidSequences(std::span { reinterpret_cast<const Latin1Character*>(host), strlen(host) })));
        }

#if OS(LINUX)
#ifdef __GNU_LIBRARY__
        putDirectNamed(vm, header, "glibcVersionCompiler"_s, JSC::jsString(vm, makeString(__GLIBC__, '.', __GLIBC_MINOR__)));
        putDirectNamed(vm, header, "glibcVersionRuntime"_s, JSC::jsString(vm, String::fromUTF8(gnu_get_libc_version())));
#else
#endif
#endif

        JSValue cpus = constructReportCpus(vm, globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, header, "cpus"_s, cpus);
        if (!settings.excludeNetwork) {
            JSValue networkInterfaces = constructReportNetworkInterfaces(vm, globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            putDirectNamed(vm, header, "networkInterfaces"_s, networkInterfaces);
        }

        return header;
    };

#if defined(RUSAGE_THREAD)
    auto constructUVThreadResourceUsage = [&]() -> JSC::JSValue {
        rusage usage {};
        getrusage(RUSAGE_THREAD, &usage);

        JSC::JSObject* uvthreadResourceUsage = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 6);
        putReportCpuUsage(vm, globalObject, uvthreadResourceUsage, toSeconds(usage.ru_utime), toSeconds(usage.ru_stime));

        JSC::JSObject* fsActivity = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);
        putDirectNamed(vm, fsActivity, "reads"_s, JSC::jsNumber(usage.ru_inblock));
        putDirectNamed(vm, fsActivity, "writes"_s, JSC::jsNumber(usage.ru_oublock));
        putDirectNamed(vm, uvthreadResourceUsage, "fsActivity"_s, fsActivity);

        return uvthreadResourceUsage;
    };
#endif

    auto constructSharedObjects = [&]() -> JSC::JSValue {
        JSC::JSArray* sharedObjects = JSC::constructEmptyArray(globalObject, nullptr);
        RETURN_IF_EXCEPTION(scope, {});
        for (auto& library : loadedLibraries()) {
            sharedObjects->push(globalObject, jsString(vm, library));
            RETURN_IF_EXCEPTION(scope, {});
        }
        return sharedObjects;
    };

    {
        JSC::JSObject* report = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 19);
        RETURN_IF_EXCEPTION(scope, {});

        JSValue header = constructHeader();
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, report, "header"_s, header);
        JSValue javascriptStack = constructReportJavaScriptStack(vm, globalObject, request);
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, report, "javascriptStack"_s, javascriptStack);
        if (!request.isWorkerReport)
            putDirectNamed(vm, report, "javascriptHeap"_s, constructReportJavaScriptHeap(vm, globalObject));
        JSValue nativeStack = JSC::constructEmptyArray(globalObject, nullptr);
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, report, "nativeStack"_s, nativeStack);
        JSValue resourceUsage = constructResourceUsage();
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, report, "resourceUsage"_s, resourceUsage);
#if defined(RUSAGE_THREAD)
        if (!request.isWorkerReport)
            putDirectNamed(vm, report, "uvthreadResourceUsage"_s, constructUVThreadResourceUsage());
#endif
        JSValue libuv = request.isWorkerReport ? JSC::constructEmptyArray(globalObject, nullptr) : constructReportHandles(vm, globalObject, settings.excludeNetwork);
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, report, "libuv"_s, libuv);
        JSValue workers = constructReportWorkers(vm, globalObject, request);
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, report, "workers"_s, workers);
        if (!settings.excludeEnv) {
            JSValue environmentVariables = globalObject->processEnvObject();
            RETURN_IF_EXCEPTION(scope, {});
            putDirectNamed(vm, report, "environmentVariables"_s, environmentVariables);
        }
        JSValue userLimits = constructUserLimits();
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, report, "userLimits"_s, userLimits);
        JSValue sharedObjects = constructSharedObjects();
        RETURN_IF_EXCEPTION(scope, {});
        putDirectNamed(vm, report, "sharedObjects"_s, sharedObjects);

        return report;
    }
#else // OS(WINDOWS)
    // Forward declaration - implemented in BunProcessReportObjectWindows.cpp
    JSValue constructReportObjectWindows(VM & vm, Zig::GlobalObject * globalObject, Process * process, const ProcessReportRequest&);

    RELEASE_AND_RETURN(scope, constructReportObjectWindows(vm, globalObject, process, request));
#endif
}

// Returns the name of the file, or an empty string if it could not be opened.
__attribute__((minsize)) static String writeReport(VM& vm, Zig::GlobalObject* globalObject, ProcessReportRequest&& request)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    const auto& settings = globalObject->processObject()->m_reportSettings;
    request.threadId = currentThreadId(globalObject);
    if (request.fileName.isEmpty())
        request.fileName = settings.filename;
    if (request.fileName.isEmpty())
        request.fileName = diagnosticFilename(globalObject, "report"_s, ".json"_s);
    const String& fileName = request.fileName;
    String directory = settings.directory;

    JSValue report = constructReportObjectComplete(vm, globalObject, request);
    RETURN_IF_EXCEPTION(scope, {});
    String json = JSONStringify(globalObject, report, settings.compact ? 0 : 2);
    RETURN_IF_EXCEPTION(scope, {});

    auto contents = tryMakeUTF8CString(makeString(json, '\n'));
    if (!contents) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    auto print = [](const String& text) {
        writeToStandardError(byteCast<char>(makeUTF8CString(text).span()));
    };

    if (fileName == "stderr"_s) {
        writeToStandardError(byteCast<char>(contents->span()));
        return fileName;
    }
    if (fileName == "stdout"_s) {
        writeToStandardDescriptor(1, byteCast<char>(contents->span()));
    } else {
        String pathString = directory.isEmpty() ? fileName : makeString(directory, PLATFORM_SEP, fileName);
        Bun::Permission::check(globalObject, Bun::Permission::Scope::FileSystemWrite, pathString);
        RETURN_IF_EXCEPTION(scope, {});
        auto path = makeUTF8CString(pathString);
        // These two are links, which Bun__Node__writeFile() refuses.
        if (pathString == "/dev/stdout"_s || pathString == "/dev/stderr"_s)
            writeToStandardDescriptor(pathString == "/dev/stdout"_s ? 1 : 2, byteCast<char>(contents->span()));
        else if (int error = Bun__Node__writeFile(byteCast<uint8_t>(path.span()).data(), path.length(), byteCast<uint8_t>(contents->span()).data(), contents->length())) {
            print(makeString("\nFailed to open Node.js report file: "_s, fileName, directory.isEmpty() ? ""_s : " directory: "_s, directory, " (errno: "_s, error, ")\n"_s));
            return emptyString();
        }
        print(makeString("\nWriting Node.js report to file: "_s, fileName));
    }
    print("\nNode.js report completed\n"_s);
    return fileName;
}

static NEVER_INLINE void writeProcessTimeoutReportImpl(Zig::GlobalObject* globalObject, const String& stack)
{
    BUN_REMOVABLE_DEFINITION(ProcessReport, writeProcessTimeoutReportImpl);
    auto& vm = JSC::getVM(globalObject);
    String event = "Process timed out (--process-timeout)"_s;
    JSValue error = jsString(vm, stack.isEmpty() ? String("No stack.\nUnavailable."_s) : makeString(event, stack));
    writeReport(vm, globalObject, { .event = event, .trigger = "ProcessTimeout"_s, .error = error });
}

void writeProcessTimeoutReport(Zig::GlobalObject* globalObject, const String& stack)
{
    if (!JSC::isFeatureRemoved(Bun::Feature::ProcessReport))
        writeProcessTimeoutReportImpl(globalObject, stack);
}

static void writeUncaughtExceptionReport(Zig::GlobalObject* globalObject, JSValue error)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    writeReport(vm, globalObject, { .event = "Exception"_s, .trigger = "Exception"_s, .error = error });
    (void)scope.tryClearException();
}

static constexpr auto heapOutOfMemoryMessage = "Allocation failed - JavaScript heap out of memory"_s;

static NEVER_INLINE void writeHeapSizeLimitReport(Zig::GlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(ProcessReport, writeHeapSizeLimitReport);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    writeReport(vm, globalObject, { .event = heapOutOfMemoryMessage, .trigger = "OOMError"_s, .error = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure()) });
    (void)scope.tryClearException();
}

void abortForHeapSizeLimit(Zig::GlobalObject* globalObject)
{
    JSC::DeferGCForAWhile deferGC(globalObject->vm());
    writeToStandardError(byteCast<char>(makeUTF8CString(makeString("FATAL ERROR: Reached heap limit "_s, heapOutOfMemoryMessage, '\n')).span()));
    if (globalObject->hasProcessObject() && globalObject->processObject()->m_reportSettings.reportOnFatalError && !JSC::isFeatureRemoved(Bun::Feature::ProcessReport))
        writeHeapSizeLimitReport(globalObject);
    abortWithoutCrashReport();
}

JSC_DEFINE_HOST_FUNCTION(Process_functionGetReport, (JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(ProcessReport, Process_functionGetReport);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue error = callFrame->argument(0);
    if (!error.isUndefined()) {
        Bun::V::validateObject(scope, globalObject, error, "err"_s);
        RETURN_IF_EXCEPTION(scope, {});
    }
    ProcessReportRequest request {
        .event = "JavaScript API"_s,
        .trigger = "GetReport"_s,
        .error = error.isUndefined() ? JSValue() : error,
        .threadId = currentThreadId(globalObject),
    };
    RELEASE_AND_RETURN(scope, JSValue::encode(constructReportObjectComplete(vm, globalObject, request)));
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(Process_functionWriteReport, __attribute__((minsize)), (JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(ProcessReport, Process_functionWriteReport);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue file = callFrame->argument(0);
    JSValue error = callFrame->argument(1);
    String fileName;
    if (file.isObject() && !file.isCallable()) {
        error = file;
    } else if (!file.isUndefined()) {
        Bun::V::validateString(scope, globalObject, file, "file"_s);
        RETURN_IF_EXCEPTION(scope, {});
        fileName = file.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (fileName.contains('\0'))
            return Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, "path"_s, file, "must be a string, Uint8Array, or URL without null bytes"_s);
    }
    if (Bun__Permission__isEnabled()) [[unlikely]] {
        const String& directory = globalObject->processObject()->m_reportSettings.directory;
        String resource = directory.isEmpty() ? fileName : makeString(directory, PLATFORM_SEP, fileName);
        if (fileName.isNull()) {
            JSValue cwd = getCachedCwd(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            resource = cwd.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
        Bun::Permission::check(globalObject, Bun::Permission::Scope::FileSystemWrite, resource);
        RETURN_IF_EXCEPTION(scope, {});
    }
    if (!error.isUndefined()) {
        Bun::V::validateObject(scope, globalObject, error, "err"_s);
        RETURN_IF_EXCEPTION(scope, {});
    }
    String written = writeReport(vm, globalObject, { .event = "JavaScript API"_s, .trigger = "API"_s, .fileName = WTF::move(fileName), .error = error.isUndefined() ? JSValue() : error });
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsString(vm, written));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionWriteReportOnSignal, (JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(ProcessReport, Process_functionWriteReportOnSignal);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    String signal = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    writeReport(vm, globalObject, { .event = WTF::move(signal), .trigger = "Signal"_s, .error = jsEmptyString(vm) });
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

void Process::listenForReportSignal(const String& signal)
{
    auto& vm = this->vm();
    auto* globalObject = defaultGlobalObject(this->globalObject());
    if (!m_reportSignalHandler)
        m_reportSignalHandler.set(vm, this, JSFunction::create(vm, globalObject, 1, "signalHandler"_s, Process_functionWriteReportOnSignal, ImplementationVisibility::Public));
    auto listener = WebCore::JSEventListener::create(*m_reportSignalHandler.get(), *this, globalObject->world());
    wrapped().removeListener(Identifier::fromString(vm, m_reportSettings.signal), listener.get());
    m_reportSettings.signal = signal;
    if (m_reportSettings.reportOnSignal)
        wrapped().addListener(Identifier::fromString(vm, signal), WTF::move(listener), false, false);
}

template<bool ProcessReportSettings::* field>
static EncodedJSValue reportFlag(JSGlobalObject* globalObject, EncodedJSValue, PropertyName)
{
    return JSValue::encode(jsBoolean(defaultGlobalObject(globalObject)->processObject()->m_reportSettings.*field));
}

template<bool ProcessReportSettings::* field>
static bool setReportFlag(JSGlobalObject* globalObject, EncodedJSValue, EncodedJSValue encodedValue, PropertyName name)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSValue value = JSValue::decode(encodedValue);
    if (!value.isBoolean()) {
        String argumentName = name.publicName();
        Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, argumentName.startsWith("reportOn"_s) ? String("trigger"_s) : argumentName, "boolean"_s, value);
        return false;
    }
    auto* process = defaultGlobalObject(globalObject)->processObject();
    process->m_reportSettings.*field = value.asBoolean();
    if constexpr (field == &ProcessReportSettings::reportOnSignal) {
        process->listenForReportSignal(String(process->m_reportSettings.signal));
        RETURN_IF_EXCEPTION(scope, false);
    }
    return true;
}

template<String ProcessReportSettings::* field>
static EncodedJSValue reportString(JSGlobalObject* globalObject, EncodedJSValue, PropertyName)
{
    return JSValue::encode(jsString(JSC::getVM(globalObject), defaultGlobalObject(globalObject)->processObject()->m_reportSettings.*field));
}

template<String ProcessReportSettings::* field>
static bool setReportString(JSGlobalObject* globalObject, EncodedJSValue, EncodedJSValue encodedValue, PropertyName name)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSValue value = JSValue::decode(encodedValue);
    if (!value.isString()) {
        Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, String(name.publicName()), "string"_s, value);
        return false;
    }
    String string = value.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    auto* process = defaultGlobalObject(globalObject)->processObject();
    if constexpr (field == &ProcessReportSettings::signal) {
        loadSignalNumberMap();
        if (!signalNameToNumberMap->contains(string)) {
            bool isWrongCase = signalNameToNumberMap->contains(string.convertToASCIIUppercase());
            throwError(globalObject, scope, ErrorCode::ERR_UNKNOWN_SIGNAL, makeString("Unknown signal: "_s, string, isWrongCase ? " (signals must use all capital letters)"_s : ""_s));
            return false;
        }
        process->listenForReportSignal(string);
        RETURN_IF_EXCEPTION(scope, false);
    } else {
        if (string.contains(static_cast<char16_t>(0))) {
            Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, String(name.publicName()), value, "must be a string without null bytes"_s);
            return false;
        }
        process->m_reportSettings.*field = WTF::move(string);
    }
    return true;
}

#define FOR_EACH_REPORT_SETTING(macro)                                                      \
    macro(directory, reportString, setReportString)                                         \
        macro(filename, reportString, setReportString)                                      \
            macro(compact, reportFlag, setReportFlag)                                       \
                macro(excludeNetwork, reportFlag, setReportFlag)                            \
                    macro(signal, reportString, setReportString)                            \
                        macro(reportOnFatalError, reportFlag, setReportFlag)                \
                            macro(reportOnSignal, reportFlag, setReportFlag)                \
                                macro(reportOnUncaughtException, reportFlag, setReportFlag) \
                                    macro(excludeEnv, reportFlag, setReportFlag)

#define DEFINE_REPORT_ACCESSOR(name, getter, setter)                                                                                                          \
    JSC_DEFINE_CUSTOM_GETTER(processReport_##name, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName property))                          \
    {                                                                                                                                                         \
        return getter<&ProcessReportSettings::name>(globalObject, thisValue, property);                                                                       \
    }                                                                                                                                                         \
    JSC_DEFINE_CUSTOM_SETTER(setProcessReport_##name, (JSGlobalObject * globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName property)) \
    {                                                                                                                                                         \
        return setter<&ProcessReportSettings::name>(globalObject, thisValue, value, property);                                                                \
    }
FOR_EACH_REPORT_SETTING(DEFINE_REPORT_ACCESSOR)
#undef DEFINE_REPORT_ACCESSOR

__attribute__((minsize)) static JSValue constructProcessReportObject(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();

    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* report = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 11);
    putDirectNamed(vm, report, "writeReport"_s, JSC::JSFunction::create(vm, globalObject, 2, String("writeReport"_s), Process_functionWriteReport, ImplementationVisibility::Public));
    putDirectNamed(vm, report, "getReport"_s, JSC::JSFunction::create(vm, globalObject, 1, String("getReport"_s), Process_functionGetReport, ImplementationVisibility::Public));
#define PUT_REPORT_ACCESSOR(name, getter, setter) \
    report->putDirectCustomAccessor(vm, Identifier::fromString(vm, #name##_s), CustomGetterSetter::create(vm, processReport_##name, setProcessReport_##name), PropertyAttribute::CustomAccessor | 0);
    FOR_EACH_REPORT_SETTING(PUT_REPORT_ACCESSOR)
#undef PUT_REPORT_ACCESSOR
    RETURN_IF_EXCEPTION(scope, {});
    return report;
}
#undef FOR_EACH_REPORT_SETTING

__attribute__((minsize)) static JSValue constructProcessConfigObject(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    //   target_defaults:
    //    { cflags: [],
    //      default_configuration: 'Release',
    //      defines: [],
    //      include_dirs: [],
    //      libraries: [] },
    //   variables:
    //    {
    //      host_arch: 'x64',
    //      napi_build_version: 5,
    //      node_install_npm: 'true',
    //      node_prefix: '',
    //      node_shared_cares: 'false',
    //      node_shared_http_parser: 'false',
    //      node_shared_libuv: 'false',
    //      node_shared_zlib: 'false',
    //      node_use_openssl: 'true',
    //      node_shared_openssl: 'false',
    //      strict_aliasing: 'true',
    //      target_arch: 'x64',
    //      v8_use_snapshot: 1
    //    }
    // }
    // Lazy property builder: exceptions must not propagate into
    // reifyStaticProperty, which performs no exception check.
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSC::JSObject* config = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);
    JSC::JSObject* variables = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);
    JSC::JSArray* shareableBuiltins = JSC::constructEmptyArray(globalObject, nullptr);
    if (auto* exception = scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
        RETURN_IF_EXCEPTION(scope, JSC::jsUndefined());
        return JSC::jsUndefined();
    }
    putDirectNamed(vm, variables, "v8_enable_i18n_support"_s, JSC::jsNumber(1));
#if OS(DARWIN)
    putDirectNamed(vm, variables, "icu_gyp_path"_s, JSC::jsString(vm, String("tools/icu/icu-system.gyp"_s)));
#else
    putDirectNamed(vm, variables, "icu_gyp_path"_s, JSC::jsString(vm, String("tools/icu/icu-generic.gyp"_s)));
    putDirectNamed(vm, variables, "icu_ver_major"_s, JSC::jsString(vm, String(U_ICU_VERSION_SHORT ""_s)));
#endif
    putDirectNamed(vm, variables, "enable_lto"_s, JSC::jsBoolean(false));
    // Node 26's common.gypi evaluates enable_thin_lto/lto_jobs conditions; gyp
    // hard-fails on undefined variables, so node-gyp builds need them present.
    putDirectNamed(vm, variables, "enable_thin_lto"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "lto_jobs"_s, JSC::jsString(vm, String(""_s)));
    putDirectNamed(vm, variables, "node_module_version"_s, JSC::jsNumber(REPORTED_NODEJS_ABI_VERSION));
    putDirectNamed(vm, variables, "napi_build_version"_s, JSC::jsNumber(Napi::DEFAULT_NAPI_VERSION));
    putDirectNamed(vm, variables, "node_builtin_shareable_builtins"_s, shareableBuiltins);
    putDirectNamed(vm, variables, "node_byteorder"_s, JSC::jsString(vm, String("little"_s)));
    putDirectNamed(vm, variables, "node_use_amaro"_s, JSC::jsBoolean(true));
#if defined(BUN_DISABLE_FFI)
    putDirectNamed(vm, variables, "node_use_ffi"_s, JSC::jsBoolean(false));
#else
    putDirectNamed(vm, variables, "node_use_ffi"_s, JSC::jsBoolean(true));
#endif
    putDirectNamed(vm, variables, "node_without_node_options"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "clang"_s, JSC::jsNumber(0));

    JSC::JSObject* targetDefaults = JSC::constructEmptyObject(globalObject);
    // What node-gyp builds addons as.
    putDirectNamed(vm, targetDefaults, "default_configuration"_s, JSC::jsString(vm, String("Release"_s)));
    putDirectNamed(vm, config, "target_defaults"_s, targetDefaults);
    putDirectNamed(vm, config, "variables"_s, variables);

#if OS(WINDOWS)
    putDirectNamed(vm, variables, "control_flow_guard"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "coverage"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "dcheck_always_on"_s, JSC::jsNumber(0));
    putDirectNamed(vm, variables, "debug_nghttp2"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "debug_node"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "enable_lto"_s, JSC::jsBoolean(false));
    // Node 26's common.gypi evaluates enable_thin_lto/lto_jobs conditions; gyp
    // hard-fails on undefined variables, so node-gyp builds need them present.
    putDirectNamed(vm, variables, "enable_thin_lto"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "lto_jobs"_s, JSC::jsString(vm, String(""_s)));
    putDirectNamed(vm, variables, "enable_pgo_generate"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "enable_pgo_use"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "error_on_warn"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "force_dynamic_crt"_s, JSC::jsNumber(0));
    putDirectNamed(vm, variables, "napi_build_version"_s, JSC::jsNumber(Napi::DEFAULT_NAPI_VERSION));
    putDirectNamed(vm, variables, "nasm_version"_s, JSC::jsNumber(2));
#elif OS(MACOS)
    // Real Node on macOS reports clang=1; common.gypi only applies
    // CLANG_CXX_LANGUAGE_STANDARD (gnu++20) to addon builds when clang==1,
    // and Apple clang's default standard is far older.
    putDirectNamed(vm, variables, "clang"_s, JSC::jsNumber(1));
    putDirectNamed(vm, variables, "control_flow_guard"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "coverage"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "dcheck_always_on"_s, JSC::jsNumber(0));
    putDirectNamed(vm, variables, "debug_nghttp2"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "debug_node"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "enable_lto"_s, JSC::jsBoolean(false));
    // Node 26's common.gypi evaluates enable_thin_lto/lto_jobs conditions; gyp
    // hard-fails on undefined variables, so node-gyp builds need them present.
    putDirectNamed(vm, variables, "enable_thin_lto"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "lto_jobs"_s, JSC::jsString(vm, String(""_s)));
    putDirectNamed(vm, variables, "enable_pgo_generate"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "enable_pgo_use"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "error_on_warn"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "force_dynamic_crt"_s, JSC::jsNumber(0));
#if CPU(ARM64)
    putDirectNamed(vm, variables, "arm_fpu"_s, JSC::jsString(vm, String("neon"_s)));
#endif
#elif OS(LINUX) || OS(FREEBSD)
    putDirectNamed(vm, variables, "control_flow_guard"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "coverage"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "dcheck_always_on"_s, JSC::jsNumber(0));
    putDirectNamed(vm, variables, "debug_nghttp2"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "debug_node"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "enable_lto"_s, JSC::jsBoolean(false));
    // Node 26's common.gypi evaluates enable_thin_lto/lto_jobs conditions; gyp
    // hard-fails on undefined variables, so node-gyp builds need them present.
    putDirectNamed(vm, variables, "enable_thin_lto"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "lto_jobs"_s, JSC::jsString(vm, String(""_s)));
    putDirectNamed(vm, variables, "enable_pgo_generate"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "enable_pgo_use"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "error_on_warn"_s, JSC::jsBoolean(false));
    putDirectNamed(vm, variables, "force_dynamic_crt"_s, JSC::jsNumber(0));
    putDirectNamed(vm, variables, "napi_build"_s, JSC::jsString(vm, String("0.0"_s)));
#else
#error "Unsupported OS"
#endif

#if CPU(X86_64)
    putDirectNamed(vm, variables, "host_arch"_s, JSC::jsString(vm, String("x64"_s)));
    putDirectNamed(vm, variables, "target_arch"_s, JSC::jsString(vm, String("x64"_s)));
#elif CPU(ARM64)
    putDirectNamed(vm, variables, "host_arch"_s, JSC::jsString(vm, String("arm64"_s)));
    putDirectNamed(vm, variables, "target_arch"_s, JSC::jsString(vm, String("arm64"_s)));
#else
#error "Unsupported architecture"
#endif

#if ASAN_ENABLED
    // TODO: figure out why this causes v8.test.ts to fail.
    // variables->putDirect(vm, JSC::Identifier::fromString(vm, "asan"_s), JSC::jsNumber(1), 0);
    putDirectNamed(vm, variables, "asan"_s, JSC::jsNumber(0));
#else
    putDirectNamed(vm, variables, "asan"_s, JSC::jsNumber(0));
#endif

    config->freeze(vm);
    RETURN_IF_EXCEPTION(scope, {});
    return config;
}

static JSValue constructProcessHrtimeObject(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    JSC::JSFunction* hrtime = JSC::JSFunction::create(vm, globalObject, 0, String("hrtime"_s), Process_functionHRTime, ImplementationVisibility::Public);

    JSC::JSFunction* hrtimeBigInt = JSC::JSFunction::create(vm, globalObject, 0, String("bigint"_s), Process_functionHRTimeBigInt, ImplementationVisibility::Public);

    putDirectNamed(vm, hrtime, "bigint"_s, hrtimeBigInt);

    return hrtime;
}
enum class BunProcessStdinFdType : int32_t {
    file = 0,
    pipe = 1,
    socket = 2,
    closed = 3,
};
extern "C" BunProcessStdinFdType Bun__Process__getStdinFdType(void*, int fd);

extern "C" bool Bun__Node__NoStripTypes;

static BunProcessStdinFdType stdioTypeOrClosed(VM& vm, int fd)
{
#if !OS(WINDOWS)
    if (fcntl(fd, F_GETFD) == -1)
        return BunProcessStdinFdType::closed;
#endif
    return Bun__Process__getStdinFdType(Bun::vm(vm), fd);
}

extern "C" void Bun__ForceFileSinkToBeSynchronousForProcessObjectStdio(JSC::JSGlobalObject*, JSC::EncodedJSValue);
// node:worker_threads worker: process.stdout/stderr forward to the parent Worker's
// worker.stdout/stderr over a MessagePort; process.stdin is port-fed for { stdin: true }
// and otherwise an already-ended Readable (never the process-wide fd 0). fd 0/1/2 selects the port.
static JSValue constructNodeWorkerStdioStream(JSC::JSGlobalObject* globalObject, JSC::JSObject* processObject, JSObject* ports, int fd)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSC::JSFunction* getStream = JSC::JSFunction::create(vm, globalObject, processObjectInternalsGetNodeWorkerStdioStreamCodeGenerator(vm), globalObject);
    JSC::MarkedArgumentBuffer args;
    args.append(processObject);
    args.append(JSC::jsNumber(fd));
    args.append(ports);
    auto result = JSC::profiledCall(globalObject, ProfilingReason::API, getStream, JSC::getCallData(getStream), globalObject->globalThis(), args);
    RETURN_IF_EXCEPTION(scope, {});
    return result;
}

// What the traps of getLightStdioWriteStreams() and getLightStdinStream() call. The function that makes the whole stream was left out of the executable, and a call of it says so.
static EncodedJSValue throwThatStreamWasLeftOut(JSGlobalObject* globalObject, JSC::JSFunction* makesWholeStream)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (JSC::AOT::isFunctionDisallowed(makesWholeStream)) {
        JSC::MarkedArgumentBuffer args;
        JSC::profiledCall(globalObject, ProfilingReason::API, makesWholeStream, JSC::getCallData(makesWholeStream), globalObject->globalThis(), args);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return throwVMTypeError(globalObject, scope, "This standard stream was made without its other members"_s);
}

JSC_DEFINE_HOST_FUNCTION(Process_functionNeedsWholeOutputStream, (JSC::JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    return throwThatStreamWasLeftOut(globalObject, JSC::JSFunction::create(vm, globalObject, processObjectInternalsGetStdioWriteStreamCodeGenerator(vm), globalObject));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionNeedsWholeInputStream, (JSC::JSGlobalObject * globalObject, CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    return throwThatStreamWasLeftOut(globalObject, JSC::JSFunction::create(vm, globalObject, processObjectInternalsGetStdinStreamCodeGenerator(vm), globalObject));
}

// object[name](arguments). A program can change what a name holds, so what is found there is called only if it can be.
static JSValue callMethod(JSC::JSGlobalObject* globalObject, JSValue object, ASCIILiteral name, const JSC::ArgList& arguments)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue method = object.get(globalObject, Identifier::fromString(vm, name));
    RETURN_IF_EXCEPTION(scope, {});
    JSC::CallData callData = JSC::getCallData(method);
    if (callData.type == JSC::CallData::Type::None) {
        throwTypeError(globalObject, scope, makeString(name, " is not a function"_s));
        return {};
    }
    RELEASE_AND_RETURN(scope, JSC::profiledCall(globalObject, ProfilingReason::API, method, callData, object, arguments));
}

// write(data) of the sink of the descriptor
JSC_DEFINE_HOST_FUNCTION(Process_functionWriteToStandardSink, (JSC::JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue kept = defaultGlobalObject(globalObject)->processObject()->getDirect(vm, WebCore::builtinNames(vm).lightStandardStreamsPrivateName());
    JSValue sink = asObject(kept)->getDirectIndex(globalObject, callFrame->argument(0).asInt32());
    RETURN_IF_EXCEPTION(scope, {});
    JSValue data = callFrame->argument(1);
    if (JSValue name = callFrame->argument(2); name.isString() && data.isString()) {
        auto encoding = WebCore::parseEnumeration<WebCore::BufferEncodingType>(*globalObject, name);
        RETURN_IF_EXCEPTION(scope, {});
        if (encoding && *encoding != WebCore::BufferEncodingType::utf8) {
            auto text = data.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            data = JSValue::decode(WebCore::constructFromEncoding(globalObject, text, *encoding));
            RETURN_IF_EXCEPTION(scope, {});
        }
    }
    JSC::MarkedArgumentBuffer args;
    args.append(data);
    RELEASE_AND_RETURN(scope, JSValue::encode(callMethod(globalObject, sink, "write"_s, args)));
}

// write(data) of a stream for which no sink could be opened. It takes what write() of a sink takes and answers as that does: a number, or a promise that is rejected.
static JSC::EncodedJSValue writeWithoutDescriptorOfItsOwn(JSC::JSGlobalObject* globalObject, CallFrame* callFrame, int fd)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue data = callFrame->argument(0);
    size_t length = 0;
    int error = 0;
    auto write = [&](std::span<const uint8_t> bytes) {
        length = bytes.size();
        error = writeToStandardDescriptor(fd, byteCast<char>(bytes));
    };
    if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(data)) {
        if (!view->isDetached())
            write(view->span());
    } else if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(data))
        write(buffer->impl()->span());
    else if (data.isString()) {
        auto text = data.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        auto bytes = makeUTF8CString(text);
        write(byteCast<uint8_t>(bytes.span()));
    } else
        return Bun::throwError(globalObject, scope, data.isUndefinedOrNull() ? ErrorCode::ERR_STREAM_NULL_VALUES : ErrorCode::ERR_INVALID_ARG_TYPE, "write() expects a string, ArrayBufferView, or ArrayBuffer"_s);
    if (error)
        return JSValue::encode(JSC::JSPromise::rejectedPromise(globalObject, createSystemError(globalObject, "write"_s, error)));
    return JSValue::encode(jsNumber(length));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionWriteToStandardOutputWithoutSink, (JSC::JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return writeWithoutDescriptorOfItsOwn(globalObject, callFrame, 1);
}

JSC_DEFINE_HOST_FUNCTION(Process_functionWriteToStandardErrorWithoutSink, (JSC::JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return writeWithoutDescriptorOfItsOwn(globalObject, callFrame, 2);
}

// Bun.file(fd).writer(), whatever the program has stored in Bun.file.
// The writer takes a descriptor of its own, and a process that has opened as many files as it may gets none. The constructor of fs.WriteStream catches that and writes to the descriptor
// that it was given. So here: what is answered then has write() alone, which is all that these streams ask of a sink. A read of process.stderr does not throw for want of a descriptor.
static JSValue openStandardSink(JSC::JSGlobalObject* globalObject, int fd)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSFunction* file = JSFunction::create(vm, globalObject, 1, "file"_s, Bun::Bindgen::Generated::Blob::jsFile, JSC::ImplementationVisibility::Private);
    JSC::MarkedArgumentBuffer descriptor;
    descriptor.append(JSC::jsNumber(fd));
    JSValue blob = JSC::profiledCall(globalObject, ProfilingReason::API, file, JSC::getCallData(file), jsUndefined(), descriptor);
    RETURN_IF_EXCEPTION(scope, {});
    {
        auto catchScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        JSC::MarkedArgumentBuffer none;
        JSValue sink = callMethod(globalObject, blob, "writer"_s, none);
        if (!catchScope.exception()) [[likely]]
            return sink;
        if (!catchScope.tryClearException())
            return {};
    }
    JSObject* withoutDescriptor = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    withoutDescriptor->putDirect(vm, Identifier::fromString(vm, "write"_s), JSFunction::create(vm, globalObject, 1, "write"_s, fd == 1 ? Process_functionWriteToStandardOutputWithoutSink : Process_functionWriteToStandardErrorWithoutSink, JSC::ImplementationVisibility::Private));
    return withoutDescriptor;
}

static bool writesSynchronously(BunProcessStdinFdType fdType)
{
#if OS(WINDOWS)
    return fdType == BunProcessStdinFdType::file || fdType == BunProcessStdinFdType::pipe;
#else
    UNUSED_PARAM(fdType);
    return true;
#endif
}

// A list: what getLightStdioWriteStreams() answered and then, under its descriptor, the sink of each stream that was read.
static JSObject* lightStandardStreamsOf(JSC::JSGlobalObject* globalObject, JSC::JSObject* processObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    const Identifier& name = WebCore::builtinNames(vm).lightStandardStreamsPrivateName();
    if (JSValue made = processObject->getDirect(vm, name))
        return asObject(made);
    JSC::JSFunction* makeStreams = JSC::JSFunction::create(vm, globalObject, stdioGetLightStdioWriteStreamsCodeGenerator(vm), globalObject);
    JSC::MarkedArgumentBuffer args;
    for (int fd : { 1, 2 }) {
        args.append(jsBoolean(bun_stdio_tty[fd]));
        args.append(jsBoolean(Bun__Process__getStdinFdType(Bun::vm(vm), fd) == BunProcessStdinFdType::file));
    }
    args.append(JSFunction::create(vm, globalObject, 0, ""_s, Process_functionNeedsWholeOutputStream, JSC::ImplementationVisibility::Private));
    args.append(JSFunction::create(vm, globalObject, 2, ""_s, Process_functionWriteToStandardSink, JSC::ImplementationVisibility::Private));
    args.append(JSFunction::create(vm, globalObject, 2, ""_s, Bun::Process_functionInternalGetWindowSize, JSC::ImplementationVisibility::Private));
    JSValue made = JSC::profiledCall(globalObject, ProfilingReason::API, makeStreams, JSC::getCallData(makeStreams), globalObject->globalThis(), args);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSC::JSArray* kept = JSC::constructEmptyArray(globalObject, nullptr, 3);
    RETURN_IF_EXCEPTION(scope, nullptr);
    kept->putDirectIndex(globalObject, 0, made);
    RETURN_IF_EXCEPTION(scope, nullptr);
    processObject->putDirect(vm, name, kept);
    return kept;
}

// Which object of a bare stream: one of the prototypes, or the stream itself.
enum class BareStreamLevel : uint8_t {
    EventEmitter,
    Stream,
    Writable,
    WriteStream,
    Readable,
    ReadStream,
    TerminalReadStream,
    Output,
    Input,
};

// A method of plain Bun's stream. Leaving code out of the executable takes implementations away and keeps names:
// the method is there with its name and length, and a call of it throws the error that names the function left out.
struct BareStreamMethod {
    enum class Kind : uint8_t {
        Method,
        SameAsPrevious,
        Constructor,
    };
    ASCIILiteral key;
    ASCIILiteral name;
    uint8_t length;
    bool isEnumerable { true };
    Kind kind { Kind::Method };
};

static constexpr BareStreamMethod methodsOfEventEmitter[] = {
    { "setMaxListeners"_s, "setMaxListeners"_s, 1 },
    { "constructor"_s, "EventEmitter"_s, 1, true, BareStreamMethod::Kind::Constructor },
    { "getMaxListeners"_s, "getMaxListeners"_s, 0 },
    { "emit"_s, "emit"_s, 1 },
    { "addListener"_s, "addListener"_s, 2 },
    { "on"_s, "addListener"_s, 2, true, BareStreamMethod::Kind::SameAsPrevious },
    { "prependListener"_s, "prependListener"_s, 2 },
    { "once"_s, "once"_s, 2 },
    { "prependOnceListener"_s, "prependOnceListener"_s, 2 },
    { "removeListener"_s, "removeListener"_s, 2 },
    { "off"_s, "removeListener"_s, 2, true, BareStreamMethod::Kind::SameAsPrevious },
    { "removeAllListeners"_s, "removeAllListeners"_s, 1 },
    { "listeners"_s, "listeners"_s, 1 },
    { "rawListeners"_s, "rawListeners"_s, 1 },
    { "listenerCount"_s, "listenerCount"_s, 2 },
    { "eventNames"_s, "eventNames"_s, 0 },
};
static constexpr BareStreamMethod methodsOfStream[] = {
    { "constructor"_s, "Stream"_s, 1, false, BareStreamMethod::Kind::Constructor },
    { "pipe"_s, ""_s, 2 },
    { "eventNames"_s, "eventNames"_s, 0 },
};
static constexpr BareStreamMethod methodsOfWritable[] = {
    { "constructor"_s, "Writable"_s, 1, false, BareStreamMethod::Kind::Constructor },
    { "pipe"_s, ""_s, 0 },
    { "write"_s, ""_s, 3 },
    { "cork"_s, ""_s, 0 },
    { "uncork"_s, ""_s, 0 },
    { "setDefaultEncoding"_s, "setDefaultEncoding"_s, 1 },
    { "_write"_s, ""_s, 3 },
    { "end"_s, ""_s, 3 },
    { "destroy"_s, ""_s, 2 },
    { "_undestroy"_s, "undestroy"_s, 0 },
    { "_destroy"_s, ""_s, 2 },
};
static constexpr BareStreamMethod methodsOfWriteStream[] = {
    { "constructor"_s, "WriteStream"_s, 2, false, BareStreamMethod::Kind::Constructor },
    { "open"_s, "open"_s, 0 },
    { "_construct"_s, "streamConstruct"_s, 1 },
    { "_write"_s, "_write"_s, 3 },
    { "_writev"_s, ""_s, 2 },
    { "_destroy"_s, ""_s, 2 },
    { "close"_s, ""_s, 1 },
    { "destroySoon"_s, ""_s, 3 },
};
// Plain Bun lays these on the same prototype once a stream for output is a terminal.
static constexpr BareStreamMethod methodsOfTerminalWriteStream[] = {
    { "_refreshSize"_s, ""_s, 0 },
    { "clearLine"_s, ""_s, 2 },
    { "clearScreenDown"_s, ""_s, 1 },
    { "cursorTo"_s, ""_s, 3 },
    { "getColorDepth"_s, ""_s, 0 },
    { "getWindowSize"_s, ""_s, 0 },
    { "hasColors"_s, ""_s, 2 },
    { "moveCursor"_s, ""_s, 3 },
};
static constexpr BareStreamMethod methodsOfReadable[] = {
    { "constructor"_s, "Readable"_s, 1, false, BareStreamMethod::Kind::Constructor },
    { "destroy"_s, "destroy"_s, 2 },
    { "_undestroy"_s, "undestroy"_s, 0 },
    { "_destroy"_s, ""_s, 2 },
    { "push"_s, ""_s, 2 },
    { "unshift"_s, ""_s, 2 },
    { "isPaused"_s, ""_s, 0 },
    { "setEncoding"_s, ""_s, 1 },
    { "read"_s, ""_s, 1 },
    { "_read"_s, ""_s, 1 },
    { "pipe"_s, ""_s, 2 },
    { "unpipe"_s, ""_s, 1 },
    { "on"_s, ""_s, 2 },
    { "addListener"_s, ""_s, 2, true, BareStreamMethod::Kind::SameAsPrevious },
    { "removeListener"_s, ""_s, 2 },
    { "off"_s, ""_s, 2, true, BareStreamMethod::Kind::SameAsPrevious },
    { "removeAllListeners"_s, ""_s, 1 },
    { "resume"_s, ""_s, 0 },
    { "pause"_s, ""_s, 0 },
    { "wrap"_s, ""_s, 1 },
    { "iterator"_s, ""_s, 1 },
    { "compose"_s, "compose"_s, 2 },
    { "drop"_s, "drop"_s, 1, false },
    { "filter"_s, "filter"_s, 2, false },
    { "flatMap"_s, "flatMap"_s, 2, false },
    { "map"_s, "map"_s, 2, false },
    { "take"_s, "take"_s, 1, false },
    { "every"_s, "every"_s, 1, false },
    { "forEach"_s, "forEach"_s, 2, false },
    { "reduce"_s, "reduce"_s, 3, false },
    { "toArray"_s, "toArray"_s, 1, false },
    { "some"_s, "some"_s, 1, false },
    { "find"_s, "find"_s, 2, false },
};
static constexpr BareStreamMethod methodsOfReadStream[] = {
    { "constructor"_s, "ReadStream"_s, 2, false, BareStreamMethod::Kind::Constructor },
    { "open"_s, "open"_s, 0 },
    { "_construct"_s, "streamConstruct"_s, 1 },
    { "_read"_s, ""_s, 1 },
    { "_destroy"_s, ""_s, 2 },
    { "close"_s, ""_s, 1 },
};
static constexpr BareStreamMethod methodsOfTerminalReadStream[] = {
    { "ref"_s, ""_s, 0 },
    { "unref"_s, ""_s, 0 },
    { "setRawMode"_s, ""_s, 1 },
};
static constexpr BareStreamMethod methodsOfOutputBeforeWrite[] = {
    { "_write"_s, "underscoreWriteFast"_s, 3 },
};
static constexpr BareStreamMethod methodsOfOutputAfterWrite[] = {
    { "_final"_s, "finalFast"_s, 1 },
    { "destroySoon"_s, ""_s, 2 },
    { "_destroy"_s, ""_s, 2 },
};
static constexpr BareStreamMethod methodsOfInputBeforeRef[] = {
    { "on"_s, ""_s, 2 },
    { "addListener"_s, ""_s, 2, true, BareStreamMethod::Kind::SameAsPrevious },
    { "_destroy"_s, ""_s, 2 },
};
// A file that is no terminal has none of them.
static constexpr BareStreamMethod methodsOfInputThatWaits[] = {
    { "ref"_s, ""_s, 0 },
    { "unref"_s, ""_s, 0 },
};
static constexpr BareStreamMethod methodsOfInputAfterRef[] = {
    { "pause"_s, ""_s, 0 },
    { "resume"_s, ""_s, 0 },
    { "read"_s, ""_s, 1 },
    { "_read"_s, "triggerRead"_s, 1 },
};

// What else plain Bun's stream has under a string: accessors and state. The name is there. Its value takes the whole stream.
static constexpr ASCIILiteral stateOfEventEmitter[] = { "_eventsCount"_s };
static constexpr ASCIILiteral stateOfWritable[] = { "_writev"_s, "closed"_s, "destroyed"_s, "writable"_s, "writableFinished"_s, "writableObjectMode"_s, "writableBuffer"_s, "writableEnded"_s, "writableNeedDrain"_s, "writableHighWaterMark"_s, "writableCorked"_s, "writableLength"_s, "errored"_s, "writableAborted"_s };
static constexpr ASCIILiteral stateOfFileStream[] = { "autoClose"_s, "pending"_s };
static constexpr ASCIILiteral stateOfReadable[] = { "readable"_s, "readableDidRead"_s, "readableAborted"_s, "readableHighWaterMark"_s, "readableBuffer"_s, "readableFlowing"_s, "readableLength"_s, "readableObjectMode"_s, "readableEncoding"_s, "errored"_s, "closed"_s, "destroyed"_s, "readableEnded"_s };
static constexpr ASCIILiteral stateOfOutput[] = { "_writev"_s, "flush"_s, "start"_s, "pos"_s, "bytesWritten"_s, "_construct"_s, "_events"_s, "_writableState"_s, "_maxListeners"_s, "readable"_s, "_type"_s, "_isStdio"_s };
static constexpr ASCIILiteral stateOfInput[] = { "start"_s, "end"_s, "pos"_s, "bytesRead"_s, "_events"_s, "_readableState"_s, "_maxListeners"_s, "_eventsCount"_s };
static constexpr ASCIILiteral stateOfTerminalInput[] = { "path"_s, "flags"_s, "mode"_s, "isRaw"_s };

static bool isStateOfBareStream(BareStreamLevel level, const Identifier& name)
{
    auto lists = [&](std::span<const ASCIILiteral> names) {
        return std::ranges::any_of(names, [&](ASCIILiteral listed) { return name.string() == listed; });
    };
    switch (level) {
    case BareStreamLevel::EventEmitter:
        return lists(stateOfEventEmitter);
    case BareStreamLevel::Stream:
    case BareStreamLevel::TerminalReadStream:
        return false;
    case BareStreamLevel::Writable:
        return lists(stateOfWritable);
    case BareStreamLevel::WriteStream:
    case BareStreamLevel::ReadStream:
        return lists(stateOfFileStream);
    case BareStreamLevel::Readable:
        return lists(stateOfReadable);
    case BareStreamLevel::Output:
        return lists(stateOfOutput);
    case BareStreamLevel::Input:
        return lists(stateOfInput) || (bun_stdio_tty[0] && lists(stateOfTerminalInput));
    }
    RELEASE_ASSERT_NOT_REACHED();
}

// The target of each object of a bare stream holds its descriptor and its level under a private name.
static int descriptorOfBareStream(JSC::VM& vm, JSObject* target)
{
    return target->getDirect(vm, WebCore::builtinNames(vm).lightStandardStreamsPrivateName()).asInt32() & 0xff;
}

static BareStreamLevel levelOfBareStream(JSC::VM& vm, JSObject* target)
{
    return static_cast<BareStreamLevel>(target->getDirect(vm, WebCore::builtinNames(vm).lightStandardStreamsPrivateName()).asInt32() >> 8);
}

static bool findsStateInBareStream(JSC::VM& vm, JSObject* target, const Identifier& name)
{
    const Identifier& privateName = WebCore::builtinNames(vm).lightStandardStreamsPrivateName();
    for (JSObject* object = target; object;) {
        if (auto* proxy = dynamicDowncast<JSC::ProxyObject>(object)) {
            object = proxy->target();
            continue;
        }
        if (!object->getDirect(vm, privateName))
            return false;
        if (isStateOfBareStream(levelOfBareStream(vm, object), name))
            return true;
        JSValue prototype = object->getPrototypeDirect();
        object = prototype.isObject() ? asObject(prototype) : nullptr;
    }
    return false;
}

// A method of a prototype that the streams for input and output share
JSC_DEFINE_HOST_FUNCTION(Process_functionMethodOfAnyBareStream, (JSC::JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto* proxy = dynamicDowncast<JSC::ProxyObject>(callFrame->thisValue());
    JSValue kept = proxy && !proxy->isRevoked() ? proxy->target()->getDirect(vm, WebCore::builtinNames(vm).lightStandardStreamsPrivateName()) : JSValue();
    bool isInput = kept && !(kept.asInt32() & 0xff);
    return isInput ? Process_functionNeedsWholeInputStream(globalObject, callFrame) : Process_functionNeedsWholeOutputStream(globalObject, callFrame);
}

static void putMethodsOfBareStream(JSC::JSGlobalObject* globalObject, JSObject* target, std::span<const BareStreamMethod> methods, JSC::NativeFunction refuse, JSFunction* constructor = nullptr)
{
    auto& vm = JSC::getVM(globalObject);
    JSFunction* previous = nullptr;
    for (const BareStreamMethod& method : methods) {
        JSFunction* function = previous;
        if (method.kind == BareStreamMethod::Kind::Constructor)
            function = constructor;
        else if (method.kind == BareStreamMethod::Kind::Method)
            function = JSFunction::create(vm, globalObject, method.length, method.name, refuse, JSC::ImplementationVisibility::Public);
        target->putDirect(vm, Identifier::fromString(vm, method.key), function, method.isEnumerable ? 0 : static_cast<unsigned>(JSC::PropertyAttribute::DontEnum));
        previous = function;
    }
}

// Looks into the bare prototypes themselves. Streams share them, so their traps would refuse in the name of another stream.
static bool findInBareStream(JSC::JSGlobalObject* globalObject, JSObject* target, const Identifier& name, PropertySlot& slot)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    for (JSObject* object = target; object;) {
        if (auto* proxy = dynamicDowncast<JSC::ProxyObject>(object)) {
            object = proxy->target();
            continue;
        }
        bool isOwn = object->methodTable()->getOwnPropertySlot(object, globalObject, name, slot);
        RETURN_IF_EXCEPTION(scope, false);
        if (isOwn)
            return true;
        JSValue prototype = object->getPrototypeDirect();
        object = prototype.isObject() ? asObject(prototype) : nullptr;
    }
    return false;
}

// The `get` trap of a bare stream. Its target holds the members that never change, and the descriptor under a private name.
JSC_DEFINE_HOST_FUNCTION(Process_functionGetOfBareStream, (JSC::JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* target = asObject(callFrame->argument(0));
    int fd = descriptorOfBareStream(vm, target);
    Identifier name = callFrame->argument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    PropertySlot slot(target, PropertySlot::InternalMethodType::Get);
    bool isFound = findInBareStream(globalObject, target, name, slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (isFound)
        RELEASE_AND_RETURN(scope, JSValue::encode(slot.getValue(globalObject, name)));
    if (name.isSymbol() || name == Identifier::fromString(vm, "isTTY"_s))
        return JSValue::encode(jsUndefined());
    bool isColumns = name == Identifier::fromString(vm, "columns"_s);
    if (fd && (isColumns || name == Identifier::fromString(vm, "rows"_s))) {
        if (!bun_stdio_tty[fd])
            return JSValue::encode(jsUndefined());
        JSC::JSArray* size = JSC::constructEmptyArray(globalObject, nullptr, 2);
        RETURN_IF_EXCEPTION(scope, {});
        JSC::MarkedArgumentBuffer args;
        args.append(jsNumber(fd));
        args.append(size);
        JSFunction* getWindowSize = JSFunction::create(vm, globalObject, 2, ""_s, Bun::Process_functionInternalGetWindowSize, JSC::ImplementationVisibility::Private);
        JSValue isKnown = JSC::profiledCall(globalObject, ProfilingReason::API, getWindowSize, JSC::getCallData(getWindowSize), jsUndefined(), args);
        RETURN_IF_EXCEPTION(scope, {});
        if (!isKnown.isTrue())
            return JSValue::encode(jsUndefined());
        RELEASE_AND_RETURN(scope, JSValue::encode(size->getIndex(globalObject, isColumns ? 0 : 1)));
    }
    if (!findsStateInBareStream(vm, target, name))
        return JSValue::encode(jsUndefined());
    RELEASE_AND_RETURN(scope, fd ? Process_functionNeedsWholeOutputStream(globalObject, callFrame) : Process_functionNeedsWholeInputStream(globalObject, callFrame));
}

// Plain Bun has these names on a stream that is a terminal, and on no other.
static bool isNameOfTerminal(JSC::VM& vm, const Identifier& name, int fd)
{
    return name == Identifier::fromString(vm, "isTTY"_s) || (fd && (name == Identifier::fromString(vm, "columns"_s) || name == Identifier::fromString(vm, "rows"_s)));
}

// The `has` trap of a bare stream
JSC_DEFINE_HOST_FUNCTION(Process_functionHasOfBareStream, (JSC::JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* target = asObject(callFrame->argument(0));
    int fd = descriptorOfBareStream(vm, target);
    Identifier name = callFrame->argument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    PropertySlot slot(target, PropertySlot::InternalMethodType::HasProperty);
    bool isFound = findInBareStream(globalObject, target, name, slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (isFound || name.isSymbol())
        return JSValue::encode(jsBoolean(isFound));
    if (isNameOfTerminal(vm, name, fd))
        return JSValue::encode(jsBoolean(bun_stdio_tty[fd]));
    return JSValue::encode(jsBoolean(findsStateInBareStream(vm, target, name)));
}

// The `getOwnPropertyDescriptor` trap of a bare stream
JSC_DEFINE_HOST_FUNCTION(Process_functionGetOwnPropertyDescriptorOfBareStream, (JSC::JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* target = asObject(callFrame->argument(0));
    int fd = descriptorOfBareStream(vm, target);
    Identifier name = callFrame->argument(1).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSC::PropertyDescriptor descriptor;
    bool isOwn = target->getOwnPropertyDescriptor(globalObject, name, descriptor);
    RETURN_IF_EXCEPTION(scope, {});
    if (isOwn)
        RELEASE_AND_RETURN(scope, JSValue::encode(JSC::constructObjectFromPropertyDescriptor(globalObject, descriptor)));
    PropertySlot slot(target, PropertySlot::InternalMethodType::HasProperty);
    bool isInherited = findInBareStream(globalObject, target, name, slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (isInherited || name.isSymbol() || isNameOfTerminal(vm, name, fd) || !isStateOfBareStream(levelOfBareStream(vm, target), name))
        return JSValue::encode(jsUndefined());
    RELEASE_AND_RETURN(scope, fd ? Process_functionNeedsWholeOutputStream(globalObject, callFrame) : Process_functionNeedsWholeInputStream(globalObject, callFrame));
}

// The target of the bare stream, or of the prototype of one, that the receiver is or inherits from
static JSObject* findBareStreamBehind(JSC::VM& vm, JSValue receiver)
{
    for (JSValue value = receiver; value.isObject(); value = asObject(value)->getPrototypeDirect()) {
        auto* proxy = dynamicDowncast<JSC::ProxyObject>(value);
        if (!proxy)
            continue;
        bool isBareStream = !proxy->isRevoked() && proxy->target()->getDirect(vm, WebCore::builtinNames(vm).lightStandardStreamsPrivateName());
        return isBareStream ? proxy->target() : nullptr;
    }
    return nullptr;
}

// write() on a receiver that has no sink: anything but a stream for output. Plain Bun looks at the receiver's `_writableState` and calls its `_write`.
static EncodedJSValue writeWithoutSink(JSC::JSGlobalObject* globalObject, CallFrame* callFrame, JSObject* bareStream)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    BareStreamLevel level = bareStream ? levelOfBareStream(vm, bareStream) : BareStreamLevel::EventEmitter;
    if (level == BareStreamLevel::WriteStream)
        return throwVMTypeError(globalObject, scope, "undefined is not an object (evaluating 'size')"_s);
    if (level == BareStreamLevel::Writable)
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_METHOD_NOT_IMPLEMENTED, "The _write() method is not implemented"_s);
    JSValue thisValue = callFrame->thisValue();
    JSValue state = thisValue.get(globalObject, Identifier::fromString(vm, "_writableState"_s));
    RETURN_IF_EXCEPTION(scope, {});
    if (state.isNull())
        return throwVMTypeError(globalObject, scope, "null is not an object (evaluating 'kWriteMonkeyPatchDefense')"_s);
    bool isOver = false;
    for (ASCIILiteral name : { "ending"_s, "destroyed"_s }) {
        if (state.isUndefined() || isOver)
            break;
        JSValue flag = state.get(globalObject, Identifier::fromString(vm, name));
        RETURN_IF_EXCEPTION(scope, {});
        isOver = flag.toBoolean(globalObject);
    }
    JSValue write = isOver ? JSValue() : thisValue.get(globalObject, Identifier::fromString(vm, "_write"_s));
    RETURN_IF_EXCEPTION(scope, {});
    if (write && !write.isCallable()) {
        String description = JSC::errorDescriptionForValue(globalObject, write);
        RETURN_IF_EXCEPTION(scope, {});
        return throwVMTypeError(globalObject, scope, makeString("this._write is not a function. (In 'this._write(data, encoding, cb)', 'this._write' is "_s, write.isObject() ? "an instance of "_s : ""_s, description, ')'));
    }
    // From here plain Bun needs Writable.prototype.write.
    RELEASE_AND_RETURN(scope, Process_functionNeedsWholeOutputStream(globalObject, callFrame));
}

// write(data, encoding, callback) of a bare stream
JSC_DEFINE_HOST_FUNCTION(Process_functionWriteOfBareStream, (JSC::JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue thisValue = callFrame->thisValue();
    if (thisValue.isUndefinedOrNull())
        return throwVMTypeError(globalObject, scope, makeString(thisValue.isNull() ? "null"_s : "undefined"_s, " is not an object (evaluating 'kWriteMonkeyPatchDefense')"_s));
    // Index 0 of the kept list holds this function and stdin has descriptor 0: only a stream for output has a sink there.
    JSObject* bareStream = findBareStreamBehind(vm, thisValue);
    if (!bareStream || levelOfBareStream(vm, bareStream) != BareStreamLevel::Output)
        RELEASE_AND_RETURN(scope, writeWithoutSink(globalObject, callFrame, bareStream));
    int fd = descriptorOfBareStream(vm, bareStream);
    JSObject* kept = asObject(defaultGlobalObject(globalObject)->processObject()->getDirect(vm, WebCore::builtinNames(vm).lightStandardStreamsPrivateName()));
    JSValue sink = kept->getDirectIndex(globalObject, fd);
    RETURN_IF_EXCEPTION(scope, {});
    // The first write opens the sink. A read of the stream opens nothing, so it cannot throw where the executable was trimmed of what opens a sink.
    if (!sink) {
        sink = openStandardSink(globalObject, fd);
        RETURN_IF_EXCEPTION(scope, {});
        if (writesSynchronously(Bun__Process__getStdinFdType(Bun::vm(vm), fd)))
            Bun__ForceFileSinkToBeSynchronousForProcessObjectStdio(globalObject, JSValue::encode(sink));
        kept->putDirectIndex(globalObject, fd, sink);
        RETURN_IF_EXCEPTION(scope, {});
    }
    JSC::MarkedArgumentBuffer data;
    data.append(callFrame->argument(0));
    JSValue written = callMethod(globalObject, sink, "write"_s, data);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue callback = callFrame->argument(1).isCallable() ? callFrame->argument(1) : callFrame->argument(2);
    JSC::MarkedArgumentBuffer null;
    null.append(jsNull());
    if (!written.inherits<JSC::JSPromise>()) {
        if (callback.isCallable()) {
            JSC::profiledCall(globalObject, ProfilingReason::API, callback, JSC::getCallData(callback), jsUndefined(), null);
            RETURN_IF_EXCEPTION(scope, {});
        }
        return JSValue::encode(jsBoolean(true));
    }
    if (callback.isCallable()) {
        JSC::MarkedArgumentBuffer reactions;
        reactions.append(JSC::JSBoundFunction::create(vm, globalObject, asObject(callback), jsUndefined(), null, 0, nullptr, JSC::SourceTaintedOrigin::Untainted));
        RETURN_IF_EXCEPTION(scope, {});
        reactions.append(callback);
        callMethod(globalObject, written, "then"_s, reactions);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return JSValue::encode(jsBoolean(false));
}

// What code evaluated at run time gets for a standard stream in a program that names none: no function that makes streams is in the executable.
// The object answers `fd`, `isTTY`, `columns`, `rows` and `write`, and has every method of plain Bun's stream. A call of another method, a read of the stream's state
// and every change throw the error that names the function left out. A name that plain Bun's stream lacks is absent.
// Listing its keys, reading what they hold and asking for its prototype do not throw, so code that walks over every object it can reach goes on.
static JSObject* wrapBareStreamObject(JSC::JSGlobalObject* globalObject, int fd, BareStreamLevel level, JSObject* target)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    target->putDirect(vm, WebCore::builtinNames(vm).lightStandardStreamsPrivateName(), jsNumber(fd | static_cast<int>(level) << 8));
    JSObject* handler = JSC::constructEmptyObject(globalObject);
    handler->putDirect(vm, Identifier::fromString(vm, "get"_s), JSFunction::create(vm, globalObject, 3, ""_s, Process_functionGetOfBareStream, JSC::ImplementationVisibility::Private));
    handler->putDirect(vm, Identifier::fromString(vm, "has"_s), JSFunction::create(vm, globalObject, 2, ""_s, Process_functionHasOfBareStream, JSC::ImplementationVisibility::Private));
    handler->putDirect(vm, Identifier::fromString(vm, "getOwnPropertyDescriptor"_s), JSFunction::create(vm, globalObject, 2, ""_s, Process_functionGetOwnPropertyDescriptorOfBareStream, JSC::ImplementationVisibility::Private));
    JSFunction* needsWholeStream = JSFunction::create(vm, globalObject, 0, ""_s, fd ? Process_functionNeedsWholeOutputStream : Process_functionNeedsWholeInputStream, JSC::ImplementationVisibility::Private);
    for (ASCIILiteral trap : { "set"_s, "deleteProperty"_s, "defineProperty"_s, "setPrototypeOf"_s, "preventExtensions"_s })
        handler->putDirect(vm, Identifier::fromString(vm, trap), needsWholeStream);
    RELEASE_AND_RETURN(scope, JSC::ProxyObject::create(globalObject, target, handler));
}

// A prototype of a bare stream says which class it is of and has the methods of that class, as in plain Bun.
static JSObject* constructBareStreamPrototype(JSC::JSGlobalObject* globalObject, int fd, BareStreamLevel level, std::span<const BareStreamMethod> methods, JSObject* parent)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* target = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    target->setPrototypeDirect(vm, parent);
    JSC::NativeFunction refuse = fd ? Process_functionNeedsWholeOutputStream : Process_functionNeedsWholeInputStream;
    if (level == BareStreamLevel::EventEmitter || level == BareStreamLevel::Stream)
        refuse = Process_functionMethodOfAnyBareStream;
    JSFunction* constructor = nullptr;
    for (const BareStreamMethod& method : methods) {
        if (method.kind == BareStreamMethod::Kind::Constructor)
            constructor = JSFunction::create(vm, globalObject, method.length, method.name, refuse, JSC::ImplementationVisibility::Public, JSC::NoIntrinsic, refuse);
    }
    putMethodsOfBareStream(globalObject, target, methods, refuse, constructor);
    JSObject* prototype = wrapBareStreamObject(globalObject, fd, level, target);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (constructor)
        constructor->putDirect(vm, vm.propertyNames->prototype, prototype, JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::DontDelete | JSC::PropertyAttribute::ReadOnly);
    return prototype;
}

// The streams for output have one prototype, and every stream comes to the same two classes in the end.
static JSObject* prototypeOfBareStream(JSC::JSGlobalObject* globalObject, JSC::JSObject* processObject, int fd)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    const Identifier& name = WebCore::builtinNames(vm).bareStandardStreamPrototypesPrivateName();
    JSValue kept = processObject->getDirect(vm, name);
    if (!kept) {
        kept = JSC::constructEmptyArray(globalObject, nullptr, 3);
        RETURN_IF_EXCEPTION(scope, nullptr);
        processObject->putDirect(vm, name, kept);
    }
    auto find = [&](BareStreamLevel level, std::span<const BareStreamMethod> methods, JSObject* parent) -> JSObject* {
        unsigned index = static_cast<unsigned>(level);
        JSValue made = asObject(kept)->getDirectIndex(globalObject, index);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (made && made.isObject())
            return asObject(made);
        JSObject* prototype = constructBareStreamPrototype(globalObject, fd, level, methods, parent);
        RETURN_IF_EXCEPTION(scope, nullptr);
        asObject(kept)->putDirectIndex(globalObject, index, prototype);
        RETURN_IF_EXCEPTION(scope, nullptr);
        return prototype;
    };
    JSObject* emitter = find(BareStreamLevel::EventEmitter, methodsOfEventEmitter, globalObject->objectPrototype());
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSObject* stream = find(BareStreamLevel::Stream, methodsOfStream, emitter);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (!fd) {
        JSObject* readable = find(BareStreamLevel::Readable, methodsOfReadable, stream);
        RETURN_IF_EXCEPTION(scope, nullptr);
        JSObject* prototype = find(BareStreamLevel::ReadStream, methodsOfReadStream, readable);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (bun_stdio_tty[fd])
            RELEASE_AND_RETURN(scope, find(BareStreamLevel::TerminalReadStream, methodsOfTerminalReadStream, prototype));
        return prototype;
    }
    JSObject* writable = find(BareStreamLevel::Writable, methodsOfWritable, stream);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSObject* prototype = find(BareStreamLevel::WriteStream, methodsOfWriteStream, writable);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSObject* target = uncheckedDowncast<JSC::ProxyObject>(prototype)->target();
    if (bun_stdio_tty[fd] && !target->getDirect(vm, Identifier::fromString(vm, methodsOfTerminalWriteStream[0].key)))
        putMethodsOfBareStream(globalObject, target, methodsOfTerminalWriteStream, Process_functionNeedsWholeOutputStream);
    return prototype;
}

static JSValue constructBareStream(JSC::JSGlobalObject* globalObject, JSC::JSObject* processObject, int fd, JSValue write)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* prototype = prototypeOfBareStream(globalObject, processObject, fd);
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* target = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    target->setPrototypeDirect(vm, prototype);
    target->putDirect(vm, Identifier::fromString(vm, "fd"_s), jsNumber(fd));
    if (bun_stdio_tty[fd])
        target->putDirect(vm, Identifier::fromString(vm, "isTTY"_s), jsBoolean(true));
    if (write) {
        putMethodsOfBareStream(globalObject, target, methodsOfOutputBeforeWrite, Process_functionNeedsWholeOutputStream);
        target->putDirect(vm, Identifier::fromString(vm, "write"_s), write);
        putMethodsOfBareStream(globalObject, target, methodsOfOutputAfterWrite, Process_functionNeedsWholeOutputStream);
        RELEASE_AND_RETURN(scope, wrapBareStreamObject(globalObject, fd, BareStreamLevel::Output, target));
    }
    putMethodsOfBareStream(globalObject, target, methodsOfInputBeforeRef, Process_functionNeedsWholeInputStream);
    if (bun_stdio_tty[fd] || Bun__Process__getStdinFdType(Bun::vm(vm), fd) != BunProcessStdinFdType::file)
        putMethodsOfBareStream(globalObject, target, methodsOfInputThatWaits, Process_functionNeedsWholeInputStream);
    putMethodsOfBareStream(globalObject, target, methodsOfInputAfterRef, Process_functionNeedsWholeInputStream);
    RELEASE_AND_RETURN(scope, wrapBareStreamObject(globalObject, fd, BareStreamLevel::Input, target));
}

static JSValue constructBareStdioWriteStream(JSC::JSGlobalObject* globalObject, JSC::JSObject* processObject, int fd)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    const Identifier& name = WebCore::builtinNames(vm).lightStandardStreamsPrivateName();
    JSValue kept = processObject->getDirect(vm, name);
    if (!kept) {
        kept = JSC::constructEmptyArray(globalObject, nullptr, 3);
        RETURN_IF_EXCEPTION(scope, {});
        // Both streams have one function for `write`.
        asObject(kept)->putDirectIndex(globalObject, 0, JSFunction::create(vm, globalObject, 3, "writeFast"_s, Process_functionWriteOfBareStream, JSC::ImplementationVisibility::Public));
        RETURN_IF_EXCEPTION(scope, {});
        processObject->putDirect(vm, name, kept);
    }
    JSValue write = asObject(kept)->getDirectIndex(globalObject, 0);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, constructBareStream(globalObject, processObject, fd, write));
}

static JSValue constructLightStdioWriteStream(JSC::JSGlobalObject* globalObject, JSC::JSObject* processObject, int fd)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (JSC::AOT::isUnreachableLibraryFunction(JSC::JSFunction::create(vm, globalObject, stdioGetLightStdioWriteStreamsCodeGenerator(vm), globalObject)))
        RELEASE_AND_RETURN(scope, constructBareStdioWriteStream(globalObject, processObject, fd));
    JSObject* kept = lightStandardStreamsOf(globalObject, processObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* streams = asObject(kept->getDirectIndex(globalObject, 0));
    JSValue sink = openStandardSink(globalObject, fd);
    RETURN_IF_EXCEPTION(scope, {});
    if (writesSynchronously(Bun__Process__getStdinFdType(Bun::vm(vm), fd)))
        Bun__ForceFileSinkToBeSynchronousForProcessObjectStdio(globalObject, JSValue::encode(sink));
    kept->putDirectIndex(globalObject, fd, sink);
    RETURN_IF_EXCEPTION(scope, {});
    if (bun_stdio_tty[fd]) {
        JSValue listen = streams->get(globalObject, Identifier::fromString(vm, "listenForSizeOfTerminal"_s));
        RETURN_IF_EXCEPTION(scope, {});
        JSC::MarkedArgumentBuffer args;
        args.append(jsNumber(fd));
        JSC::profiledCall(globalObject, ProfilingReason::API, listen, JSC::getCallData(listen), streams, args);
        RETURN_IF_EXCEPTION(scope, {});
    }
    RELEASE_AND_RETURN(scope, streams->get(globalObject, Identifier::fromString(vm, fd == 1 ? "stdout"_s : "stderr"_s)));
}

// What throws here is thrown at whoever reads the property, and the next read tries again.
static JSValue constructStdioWriteStream(JSC::JSGlobalObject* globalObject, JSC::JSObject* processObject, int fd)
{
    auto& vm = JSC::getVM(globalObject);
    if (auto* ports = Bindgen::Generated::JSGlobalScope::stdioPorts(globalObject).getObject())
        return constructNodeWorkerStdioStream(globalObject, processObject, ports, fd);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    JSC::JSFunction* getStdioWriteStream = JSC::JSFunction::create(vm, globalObject, processObjectInternalsGetStdioWriteStreamCodeGenerator(vm), globalObject);
    if (vm.hasCompiledCode() && JSC::AOT::isUnreachableLibraryFunction(getStdioWriteStream)) {
        JSValue stream = constructLightStdioWriteStream(globalObject, processObject, fd);
        RETURN_IF_EXCEPTION(scope, {});
        uncheckedDowncast<Process>(processObject)->setLightStdioWriteStream(vm, fd, stream.getObject());
        return stream;
    }
    JSC::MarkedArgumentBuffer args;
    args.append(processObject);
    args.append(JSC::jsNumber(fd));
    args.append(jsBoolean(bun_stdio_tty[fd]));
    BunProcessStdinFdType fdType = stdioTypeOrClosed(vm, fd);
    args.append(jsNumber(static_cast<int32_t>(fdType)));

    JSC::CallData callData = JSC::getCallData(getStdioWriteStream);

    auto result = JSC::profiledCall(globalObject, ProfilingReason::API, getStdioWriteStream, callData, globalObject->globalThis(), args);
    RETURN_IF_EXCEPTION(scope, {});

    ASSERT_WITH_MESSAGE(JSC::isJSArray(result), "Expected an array from getStdioWriteStream");
    JSC::JSArray* resultObject = uncheckedDowncast<JSC::JSArray>(result);

    // process.stdout and process.stderr differ from other Node.js streams in important ways:
    // 1. They are used internally by console.log() and console.error(), respectively.
    // 2. Writes may be synchronous depending on what the stream is connected to and whether the system is Windows or POSIX:
    // Files: synchronous on Windows and POSIX
    // TTYs (Terminals): asynchronous on Windows, synchronous on POSIX
    // Pipes (and sockets): synchronous on Windows, asynchronous on POSIX
    bool forceSync = false;
#if OS(WINDOWS)
    forceSync = fdType == BunProcessStdinFdType::file || fdType == BunProcessStdinFdType::pipe;
#else
    // Note: files are always sync anyway.
    // forceSync = fdType == BunProcessStdinFdType::file || bun_stdio_tty[fd];

    // TODO: once console.* is wired up to write/read through the same buffering mechanism as FileSink for process.stdout, process.stderr, we can make this non-blocking for sockets on POSIX.
    // Until then, we have to force it to be sync EVEN for sockets or else console.log() may flush at a different time than process.stdout.write.
    forceSync = true;
#endif
    JSValue sink = resultObject->getIndex(globalObject, 1);
    RETURN_IF_EXCEPTION(scope, {});
    if (forceSync)
        Bun__ForceFileSinkToBeSynchronousForProcessObjectStdio(globalObject, JSValue::encode(sink));

    JSValue stream = resultObject->getIndex(globalObject, 0);
    RETURN_IF_EXCEPTION(scope, {});
    if (JSObject* streamObject = stream.getObject()) {
        auto* process = uncheckedDowncast<Process>(processObject);
        process->setStdioWriteStream(vm, fd, streamObject);
        process->m_stdioSink[static_cast<unsigned>(fd) - 1].set(vm, process, sink);
    }
    return stream;
}

void Process::setStdioWriteStream(JSC::VM& vm, int fd, JSObject* stream)
{
    ASSERT(fd == 1 || fd == 2);
    unsigned slot = static_cast<unsigned>(fd) - 1;
    m_stdioWriteStream[slot].set(vm, this, stream);
    m_pristineStdioWrite[slot].set(vm, this, resolveStdioWrite(vm, slot));
}

// The `write` the stream has now, read with getDirect so no user code runs. Empty if none is direct.
JSValue Process::resolveStdioWrite(JSC::VM& vm, unsigned slot)
{
    const Identifier& name = WebCore::builtinNames(vm).writePublicName();
    JSObject* stream = m_stdioWriteStream[slot].get();
    Structure* structure = stream->structure();
    // A dictionary structure renumbers its offsets in place when JSC flattens it.
    if (!structure->isCompiledStructure() && !structure->isDictionary()) {
        PropertyOffset offset = stream->getDirectOffset(vm, name);
        if (offset != invalidOffset) {
            m_stdioWriteStructure[slot].set(vm, this, structure);
            m_stdioWriteOffset[slot] = offset;
            return stream->getDirect(offset);
        }
    }
    m_stdioWriteStructure[slot].clear();
    m_stdioWriteOffset[slot] = invalidOffset;
    for (JSObject* current = stream; current;) {
        if (JSValue value = current->getDirect(vm, name))
            return value;
        JSValue proto = current->getPrototypeDirect();
        if (!proto.isObject())
            return {};
        current = asObject(proto);
    }
    return {};
}

void Process::watchConsoleStreams(JSC::VM& vm, JSObject* console)
{
    if (m_consoleWithStreams)
        return;
    m_consoleWithStreams.set(vm, this, console);
}

JSObject* Process::stdioWriteStream(JSC::VM& vm, int fd)
{
    if (JSObject* console = m_consoleWithStreams.get()) {
        JSValue value = console->getDirect(vm, Identifier::fromString(vm, fd == 1 ? "_stdout"_s : "_stderr"_s));
        if (value && value.isObject() && !value.isGetterSetter())
            return asObject(value);
    }
    return m_stdioWriteStream[static_cast<unsigned>(fd) - 1].get();
}

bool Process::isStdioWriteReplaced(JSC::VM& vm, int fd)
{
    ASSERT(fd == 1 || fd == 2);
    unsigned slot = static_cast<unsigned>(fd) - 1;
    JSObject* stream = m_stdioWriteStream[slot].get();
    if (m_consoleWithStreams && stdioWriteStream(vm, fd) != stream)
        return true;
    JSValue pristine = m_pristineStdioWrite[slot].get();
    if (!stream || !pristine)
        return false;
    JSValue current = stream->structure() == m_stdioWriteStructure[slot].get()
        ? stream->getDirect(m_stdioWriteOffset[slot])
        : resolveStdioWrite(vm, slot);
    return current != pristine;
}

JSValue Process::reifiedStdioProperty(JSC::VM& vm, unsigned slot)
{
    if (m_stdioNames[slot].isNull()) [[unlikely]]
        m_stdioNames[slot] = Identifier::fromString(vm, slot ? "stderr"_s : "stdout"_s);
    return getDirect(vm, m_stdioNames[slot]);
}

bool Process::isStdioStreamUntouched(JSC::VM& vm, int fd)
{
    return !m_consoleWithStreams && !staticPropertiesReified() && !reifiedStdioProperty(vm, static_cast<unsigned>(fd) - 1);
}

extern "C" bool Bun__FileSink__isIdle(JSC::EncodedJSValue);

bool Process::isStdioStreamPristineAndIdle(JSC::VM& vm, int fd)
{
    unsigned slot = static_cast<unsigned>(fd) - 1;
    JSValue sink = m_stdioSink[slot].get();
    JSObject* stream = m_stdioWriteStream[slot].get();
    if (!sink || reifiedStdioProperty(vm, slot) != stream || isStdioWriteReplaced(vm, fd))
        return false;
    // The native console tells nobody of a write that fails.
    if (JSValue events = stream->getDirect(vm, WebCore::builtinNames(vm)._eventsPublicName()); events && events.isObject()) {
        if (JSValue listener = asObject(events)->getDirect(vm, vm.propertyNames->error); listener && !listener.isUndefined())
            return false;
    }
    return Bun__FileSink__isIdle(JSValue::encode(sink));
}

static JSValue constructStdout(VM& vm, JSObject* processObject)
{
    return constructStdioWriteStream(processObject->globalObject(), processObject, 1);
}

static JSValue constructStderr(VM& vm, JSObject* processObject)
{
    return constructStdioWriteStream(processObject->globalObject(), processObject, 2);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsStandardOutputStream, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = callFrame->argument(0);

    auto& keptNames = WebCore::clientData(vm)->standardOutputStreamNames;
    if (keptNames[0].isNull()) [[unlikely]]
        keptNames = { Identifier::fromString(vm, "process"_s), Identifier::fromString(vm, "stdout"_s), Identifier::fromString(vm, "stderr"_s) };
    PropertyName processName(keptNames[0]);
    auto isPlainValue = [](JSValue own) {
        return own && !own.isGetterSetter() && !own.isCustomGetterSetter();
    };

    JSValue holder;
    bool isStreamLeftUnmade = false;
    for (unsigned index : { 1u, 2u }) {
        // Nothing of the program has run since the first read of `process`, unless the first stream was read the long way: the second read finds the same.
        if (!holder) {
            // What lies on the global object as a plain property is what a read finds.
            JSValue own = lexicalGlobalObject->getDirect(vm, processName);
            auto* hostGlobalObject = own ? nullptr : dynamicDowncast<Zig::GlobalObject>(lexicalGlobalObject);
            if (isPlainValue(own)) [[likely]]
                holder = own;
            else if (hostGlobalObject && !hostGlobalObject->staticPropertiesReified())
                holder = hostGlobalObject->processObject();
            else {
                PropertySlot slot(lexicalGlobalObject, PropertySlot::InternalMethodType::Get);
                bool isDeclared = lexicalGlobalObject->getPropertySlot(lexicalGlobalObject, processName, slot);
                RETURN_IF_EXCEPTION(scope, {});
                if (!isDeclared)
                    return throwVMError(lexicalGlobalObject, scope, createUndefinedVariableError(lexicalGlobalObject, keptNames[0]));
                holder = slot.getValue(lexicalGlobalObject, processName);
                RETURN_IF_EXCEPTION(scope, {});
            }
        }

        PropertyName name(keptNames[index]);
        JSValue held;
        if (auto* process = dynamicDowncast<Process>(holder)) {
            JSValue own = process->getDirect(vm, name);
            bool isStillToBeMade = !own && !process->staticPropertiesReified();
            if (isStillToBeMade) {
                isStreamLeftUnmade = true;
                continue;
            }
            // The stream that a read has made lies on the object as a plain property.
            if (isPlainValue(own))
                held = own;
        }
        if (!held) {
            held = holder.get(lexicalGlobalObject, name);
            RETURN_IF_EXCEPTION(scope, {});
            holder = {};
        }
        bool isSame = JSValue::strictEqual(lexicalGlobalObject, held, value);
        RETURN_IF_EXCEPTION(scope, {});
        if (isSame)
            return JSValue::encode(jsBoolean(true));
    }
    return JSValue::encode(isStreamLeftUnmade ? jsUndefined() : jsBoolean(false));
}

#if OS(WINDOWS)
#define STDIN_FILENO 0
#endif

static JSValue constructStdin(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    if (auto* ports = Bindgen::Generated::JSGlobalScope::stdioPorts(globalObject).getObject())
        return constructNodeWorkerStdioStream(globalObject, processObject, ports, 0);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSC::JSFunction* getStdinStream = JSC::JSFunction::create(vm, globalObject, processObjectInternalsGetStdinStreamCodeGenerator(vm), globalObject);
    JSC::MarkedArgumentBuffer args;
    if (vm.hasCompiledCode() && JSC::AOT::isUnreachableLibraryFunction(getStdinStream)) {
        getStdinStream = JSC::JSFunction::create(vm, globalObject, stdioGetLightStdinStreamCodeGenerator(vm), globalObject);
        if (JSC::AOT::isUnreachableLibraryFunction(getStdinStream)) {
            JSValue stream = constructBareStream(globalObject, processObject, STDIN_FILENO, {});
            return scope.exception() ? JSValue() : stream;
        }
        args.append(jsBoolean(bun_stdio_tty[STDIN_FILENO]));
        args.append(JSFunction::create(vm, globalObject, 0, ""_s, Process_functionNeedsWholeInputStream, JSC::ImplementationVisibility::Private));
    } else {
        args.append(processObject);
        args.append(JSC::jsNumber(STDIN_FILENO));
        args.append(jsBoolean(bun_stdio_tty[STDIN_FILENO]));
        BunProcessStdinFdType fdType = stdioTypeOrClosed(vm, STDIN_FILENO);
        args.append(jsNumber(static_cast<int32_t>(fdType)));
    }
    JSC::CallData callData = JSC::getCallData(getStdinStream);

    auto result = JSC::profiledCall(globalObject, ProfilingReason::API, getStdinStream, callData, globalObject, args);
    RETURN_IF_EXCEPTION(scope, {});
    return result;
}

static JSValue constructProcessSend(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    if (Bun__GlobalObject__hasIPC(globalObject)) {
        return JSC::JSFunction::create(vm, globalObject, 1, String("send"_s), JSC::removableFunction<Bun::Feature::ProcessIpc, JSC::RemovedFeatureStub::Throw, Bun::Bindgen::Generated::IpcHost::jsSend>(), ImplementationVisibility::Public);
    } else {
        return jsUndefined();
    }
}

JSC_DEFINE_HOST_FUNCTION(Bun__Process__disconnect, (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto global = uncheckedDowncast<GlobalObject>(globalObject);
    bool isFirstCall = !std::exchange(global->processObject()->m_disconnectWasCalled, true);

    if (!JSC::callRemovable<Bun::Feature::Ipc, JSC::RemovedFeatureStub::ReturnDefault, Bun__GlobalObject__connectedIPC>(globalObject)) {
        if (isFirstCall && global->processObject()->m_isDisconnectingForParent)
            return JSC::JSValue::encode(jsUndefined());
        Process__emitErrorEvent(global, JSValue::encode(createError(globalObject, ErrorCode::ERR_IPC_DISCONNECTED, "IPC channel is already disconnected"_s)));
        return JSC::JSValue::encode(jsUndefined());
    }

    Bun__closeChildIPC(globalObject);
    return JSC::JSValue::encode(jsUndefined());
}

static JSValue constructProcessDisconnect(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    if (Bun__GlobalObject__hasIPC(globalObject)) {
        return JSC::JSFunction::create(vm, globalObject, 1, String("disconnect"_s), JSC::removableFunction<Bun::Feature::ProcessIpc, JSC::RemovedFeatureStub::Throw, Bun__Process__disconnect>(), ImplementationVisibility::Public);
    } else {
        return jsUndefined();
    }
}

static JSValue constructProcessChannel(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    if (Bun__GlobalObject__hasIPC(globalObject)) {
        return callLazyProcessBuilder(vm, globalObject, processObjectInternalsGetChannelCodeGenerator, JSC::ArgList());
    }
    return jsUndefined();
}

#if OS(WINDOWS)
#define getpid _getpid
#define getppid Bun__Process__getParentId
extern "C" int32_t Bun__Process__getParentId();
#endif

static JSValue constructPid(VM& vm, JSObject* processObject)
{
    return jsNumber(getpid());
}

JSC_DEFINE_CUSTOM_GETTER(processPpid, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    // Always call the syscall so the value reflects reparenting
    // (e.g. after the original parent dies and the child is
    // reparented to init). Matches Node.js behavior.
    return JSValue::encode(jsNumber(getppid()));
}

JSC_DEFINE_CUSTOM_SETTER(setProcessPpid, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue encodedValue, JSC::PropertyName propertyName))
{
    // Match Node.js: writing to process.ppid replaces the live
    // accessor with the written value on this object, so
    // subsequent reads return what was written.
    JSC::JSObject* thisObject = dynamicDowncast<JSC::JSObject>(JSValue::decode(thisValue));
    if (!thisObject) {
        return false;
    }
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    RELEASE_AND_RETURN(scope, Bun::defineOwnDataProperty(globalObject, thisObject, propertyName, JSValue::decode(encodedValue), 0));
}

static JSValue constructArgv0(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    return JSValue::decode(Bun__Process__createArgv0(globalObject));
}

static JSValue constructExecPath(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    return JSValue::decode(Bun__Process__getExecPath(globalObject));
}

static JSValue constructArgv(VM& vm, JSObject* processObject)
{
    return JSValue::decode(Bun__Process__createArgv(processObject->globalObject()));
}

static JSValue constructExecArgv(VM& vm, JSObject* processObject)
{
    return JSValue::decode(Bun__Process__createExecArgv(processObject->globalObject()));
}

JSValue Process::getArgv(JSGlobalObject* globalObject)
{
    return get(globalObject, Identifier::fromString(globalObject->vm(), "argv"_s));
}

// argv[1] is the main module, and `bun test --isolate=modules` runs many with one `process`.
extern "C" void Bun__Process__resetArgv(Zig::GlobalObject* globalObject)
{
    auto& vm = globalObject->vm();
    auto* process = globalObject->processObject();
    auto name = Identifier::fromString(vm, "argv"_s);
    // Until it's first read, it's a lazy property that constructArgv() makes.
    if (!process->getDirect(vm, name))
        return;
    JSValue argv = JSValue::decode(Bun__Process__createArgv(globalObject));
    if (!argv) [[unlikely]]
        return;
    process->putDirect(vm, name, argv, 0);
    // Bun.argv is process.argv as of its first read.
    if (auto* bun = globalObject->bunObject(); bun->getDirect(vm, name))
        bun->putDirect(vm, name, argv, PropertyAttribute::DontDelete | 0);
}

JSValue Process::getExecArgv(JSGlobalObject* globalObject)
{
    return get(globalObject, Identifier::fromString(globalObject->vm(), "execArgv"_s));
}

extern "C" EncodedJSValue Bun__Process__getArgv(JSGlobalObject* lexicalGlobalObject)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue argv = globalObject->processObject()->getArgv(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(argv);
}

extern "C" EncodedJSValue Bun__Process__getExecArgv(JSGlobalObject* lexicalGlobalObject)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue execArgv = globalObject->processObject()->getExecArgv(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(execArgv);
}

JSC_DEFINE_CUSTOM_GETTER(processGetEval, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    Process* process = getProcessObject(globalObject, JSValue::decode(thisValue));
    if (!process) {
        return JSValue::encode(jsUndefined());
    }

    return Bun__Process__getEval(globalObject);
}

JSC_DEFINE_CUSTOM_SETTER(setProcessGetEval, (JSGlobalObject * globalObject, EncodedJSValue thisValue, EncodedJSValue encodedValue, PropertyName))
{
    // dont allow setting eval from js
    return true;
}

static JSValue constructBrowser(VM& vm, JSObject* processObject)
{
    return jsBoolean(false);
}

static JSValue constructVersion(VM& vm, JSObject* processObject)
{
    return JSC::jsString(vm, makeString("v"_s, ASCIILiteral::fromLiteralUnsafe(REPORTED_NODEJS_VERSION)));
}

static JSValue constructIsBun(VM& vm, JSObject* processObject)
{
    return jsBoolean(true);
}

static JSValue constructRevision(VM& vm, JSObject* processObject)
{
    return JSC::jsString(vm, makeAtomString(ASCIILiteral::fromLiteralUnsafe(Bun__version_sha)));
}

static JSValue constructEnv(VM& vm, JSObject* processObject)
{
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(processObject->globalObject());
    // Returning empty with an exception pending skips reification, so this read throws and the next read retries.
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSObject* env = globalObject->processEnvObject();
    RETURN_IF_EXCEPTION(scope, {});
    return env;
}

#if !OS(WINDOWS)

JSC_DEFINE_HOST_FUNCTION(Process_functiongetuid, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(jsNumber(getuid()));
}

JSC_DEFINE_HOST_FUNCTION(Process_functiongeteuid, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(jsNumber(geteuid()));
}

JSC_DEFINE_HOST_FUNCTION(Process_functiongetegid, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(jsNumber(getegid()));
}

JSC_DEFINE_HOST_FUNCTION(Process_functiongetgid, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(jsNumber(getgid()));
}

JSC_DEFINE_HOST_FUNCTION(Process_functiongetgroups, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    int ngroups = getgroups(0, nullptr);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    if (ngroups == -1) {
        throwSystemError(throwScope, globalObject, "getgroups"_s, errno);
        return {};
    }
    Vector<gid_t> groupVector(ngroups);
    ngroups = getgroups(ngroups, groupVector.begin());
    if (ngroups == -1) {
        throwSystemError(throwScope, globalObject, "getgroups"_s, errno);
        return {};
    }
    groupVector.shrink(ngroups);
    groupVector.appendIfNotContains(getegid());
    JSArray* groups = constructEmptyArray(globalObject, nullptr, groupVector.size());
    RETURN_IF_EXCEPTION(throwScope, {});
    for (unsigned i = 0; i < groupVector.size(); i++) {
        groups->putDirectIndex(globalObject, i, jsNumber(groupVector[i]));
        RETURN_IF_EXCEPTION(throwScope, {});
    }
    return JSValue::encode(groups);
}

static void throwUnknownCredential(JSC::ThrowScope& throwScope, JSGlobalObject* globalObject, ASCIILiteral prefix, const String& name)
{
    MessageBuilder message;
    message.append(prefix, name);
    throwScope.throwException(globalObject, createError(globalObject, ErrorCode::ERR_UNKNOWN_CREDENTIAL, message));
}

static constexpr ASCIILiteral credentialIdTypes[] = { "number"_s, "string"_s };

// node::ErrnoException
static void throwErrnoException(JSC::ThrowScope& scope, JSGlobalObject* globalObject, ASCIILiteral syscall, int err)
{
    auto code = String::fromLatin1(Bun__errnoName(err));
    scope.throwException(globalObject, createErrnoException(globalObject, makeString(code, ", "_s, String::fromLatin1(strerror(err))), code, syscall, err));
}

static JSValue maybe_uid_by_name(JSC::ThrowScope& throwScope, JSGlobalObject* globalObject, JSValue value)
{
    if (!value.isNumber() && !value.isString()) return JSValue::decode(Bun::ERR::INVALID_ARG_TYPE(throwScope, globalObject, "id"_s, std::span<const ASCIILiteral> { credentialIdTypes }, value));
    if (!value.isString()) return value;

    auto str = value.getString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, {});
    struct passwd pwd;
    struct passwd* pp = nullptr;
    char buf[8192];

    // A name longer than `buf` can't match an entry, and nss-systemd aborts on very long names.
    if (str.length() < sizeof(buf)) {
        auto utf8 = makeUTF8CString(str);
        if (getpwnam_r(utf8.legacyCStringPointer(), &pwd, buf, sizeof(buf), &pp) == 0 && pp != nullptr) {
            return jsNumber(pp->pw_uid);
        }
    }

    throwUnknownCredential(throwScope, globalObject, "User identifier does not exist: "_s, str);
    return {};
}

static JSValue maybe_gid_by_name(JSC::ThrowScope& throwScope, JSGlobalObject* globalObject, JSValue value)
{
    if (!value.isNumber() && !value.isString()) return JSValue::decode(Bun::ERR::INVALID_ARG_TYPE(throwScope, globalObject, "id"_s, std::span<const ASCIILiteral> { credentialIdTypes }, value));
    if (!value.isString()) return value;

    auto str = value.getString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, {});
    struct group pwd;
    struct group* pp = nullptr;
    char buf[8192];

    if (str.length() < sizeof(buf)) {
        auto utf8 = makeUTF8CString(str);
        if (getgrnam_r(utf8.legacyCStringPointer(), &pwd, buf, sizeof(buf), &pp) == 0 && pp != nullptr) {
            return jsNumber(pp->gr_gid);
        }
    }

    throwUnknownCredential(throwScope, globalObject, "Group identifier does not exist: "_s, str);
    return {};
}

// glibc/musl set*id() broadcast a realtime signal to every thread and block on a
// barrier; a thread JSC/libpas has signal-suspended can't ack it and wedges the
// process. Holding the thread-suspend lock guarantees no thread is suspended here.
template<typename Function>
static ALWAYS_INLINE int callWithoutThreadSuspension(Function&& function)
{
#if OS(LINUX)
    WTF::ThreadSuspendLocker suspendLocker;
#endif
    return function();
}

JSC_DEFINE_HOST_FUNCTION(Process_functionsetuid, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto value = callFrame->argument(0);
    uint32_t id = 0;
    auto is_number = value.isNumber();
    value = maybe_uid_by_name(scope, globalObject, value);
    RETURN_IF_EXCEPTION(scope, {});
    if (is_number) Bun::V::validateUint32(scope, globalObject, value, "id"_s, jsUndefined(), &id);
    if (!is_number) id = value.toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto result = callWithoutThreadSuspension([&] { return setuid(id); });
    if (result != 0) throwErrnoException(scope, globalObject, "setuid"_s, errno);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_functionseteuid, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto value = callFrame->argument(0);
    uint32_t id = 0;
    auto is_number = value.isNumber();
    value = maybe_uid_by_name(scope, globalObject, value);
    RETURN_IF_EXCEPTION(scope, {});
    if (is_number) Bun::V::validateUint32(scope, globalObject, value, "id"_s, jsUndefined(), &id);
    if (!is_number) id = value.toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto result = callWithoutThreadSuspension([&] { return seteuid(id); });
    if (result != 0) throwErrnoException(scope, globalObject, "seteuid"_s, errno);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_functionsetegid, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto value = callFrame->argument(0);
    uint32_t id = 0;
    auto is_number = value.isNumber();
    value = maybe_gid_by_name(scope, globalObject, value);
    RETURN_IF_EXCEPTION(scope, {});
    if (is_number) Bun::V::validateUint32(scope, globalObject, value, "id"_s, jsUndefined(), &id);
    if (!is_number) id = value.toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto result = callWithoutThreadSuspension([&] { return setegid(id); });
    if (result != 0) throwErrnoException(scope, globalObject, "setegid"_s, errno);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_functionsetgid, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto value = callFrame->argument(0);
    uint32_t id = 0;
    auto is_number = value.isNumber();
    value = maybe_gid_by_name(scope, globalObject, value);
    RETURN_IF_EXCEPTION(scope, {});
    if (is_number) Bun::V::validateUint32(scope, globalObject, value, "id"_s, jsUndefined(), &id);
    if (!is_number) id = value.toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto result = callWithoutThreadSuspension([&] { return setgid(id); });
    if (result != 0) throwErrnoException(scope, globalObject, "setgid"_s, errno);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_functionsetgroups, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto groups = callFrame->argument(0);
    Bun::V::validateArray(scope, globalObject, groups, "groups"_s, jsUndefined());
    RETURN_IF_EXCEPTION(scope, {});
    auto* groupsArray = dynamicDowncast<JSC::JSArray>(groups);
    if (!groupsArray) [[unlikely]] {
        // validateArray uses JSC::isArray() which accepts Proxy->Array, but jsDynamicCast returns null.
        return Bun::ERR::INVALID_ARG_INSTANCE(scope, globalObject, "groups"_s, "Array"_s, groups);
    }
    auto count = groupsArray->length();
    gid_t groupsStack[64];
    if (count > 64) return Bun::ERR::OUT_OF_RANGE(scope, globalObject, "groups.length"_s, 0, 64, groups);

    for (unsigned i = 0; i < count; i++) {
        auto item = groupsArray->getIndex(globalObject, i);
        RETURN_IF_EXCEPTION(scope, {});
        auto name = makeString("groups["_s, i, "]"_s);

        if (item.isNumber()) {
            Bun::V::validateUint32(scope, globalObject, item, jsString(vm, name), jsUndefined());
            RETURN_IF_EXCEPTION(scope, {});
            groupsStack[i] = JSC::toUInt32(item.asNumber());
            continue;
        } else if (item.isString()) {
            item = maybe_gid_by_name(scope, globalObject, item);
            RETURN_IF_EXCEPTION(scope, {});
            groupsStack[i] = item.toUInt32(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            continue;
        }
        return Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, name, std::span<const ASCIILiteral> { credentialIdTypes }, item);
    }

    auto result = callWithoutThreadSuspension([&] { return setgroups(count, groupsStack); });
    if (result != 0) throwErrnoException(scope, globalObject, "setgroups"_s, errno);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_functioninitgroups, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue user = callFrame->argument(0);
    JSValue extraGroup = callFrame->argument(1);

    // Node's validateId: numeric ids must be valid uint32 values, so NaN,
    // negatives, and non-integers fail deterministically instead of being
    // coerced into an unrelated uid/gid by toUInt32().
    if (!user.isNumber() && !user.isString())
        return Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "user"_s, std::span<const ASCIILiteral> { credentialIdTypes }, user);
    if (user.isNumber()) {
        Bun::V::validateUint32(scope, globalObject, user, "user"_s, jsUndefined());
        RETURN_IF_EXCEPTION(scope, {});
    }
    if (!extraGroup.isNumber() && !extraGroup.isString())
        return Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "extraGroup"_s, std::span<const ASCIILiteral> { credentialIdTypes }, extraGroup);
    if (extraGroup.isNumber()) {
        Bun::V::validateUint32(scope, globalObject, extraGroup, "extraGroup"_s, jsUndefined());
        RETURN_IF_EXCEPTION(scope, {});
    }

    // Node resolves the extra group before the user, so an unknown group name
    // is reported even when the user is also unknown.
    JSValue gidValue = maybe_gid_by_name(scope, globalObject, extraGroup);
    RETURN_IF_EXCEPTION(scope, {});
    gid_t gid = static_cast<gid_t>(gidValue.toUInt32(globalObject));
    RETURN_IF_EXCEPTION(scope, {});

    // initgroups(3) takes a user *name*. Node passes a string user through
    // as-is (initgroups(3) reports EPERM/ENOMEM/etc. itself); only a numeric
    // uid is pre-resolved through passwd so we have a name to pass.
    UTF8CString userNameUTF8;
    const char* userName = nullptr;
    struct passwd pwd;
    struct passwd* pp = nullptr;
    char buf[8192];
    if (user.isString()) {
        auto str = user.getString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        auto utf8 = tryMakeUTF8CString(str);
        if (!utf8) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        userNameUTF8 = WTF::move(*utf8);
        userName = userNameUTF8.legacyCStringPointer();
    } else {
        uid_t uid = static_cast<uid_t>(user.toUInt32(globalObject));
        RETURN_IF_EXCEPTION(scope, {});
        if (getpwuid_r(uid, &pwd, buf, sizeof(buf), &pp) != 0 || pp == nullptr) {
            auto message = makeString("User identifier does not exist: "_s, String::number(uid));
            scope.throwException(globalObject, createError(globalObject, ErrorCode::ERR_UNKNOWN_CREDENTIAL, message));
            return {};
        }
        userName = pp->pw_name;
    }

    auto result = callWithoutThreadSuspension([&] { return initgroups(userName, gid); });
    if (result != 0) {
        throwErrnoException(scope, globalObject, "initgroups"_s, errno);
        return {};
    }
    return JSValue::encode(jsUndefined());
}

#endif

JSC_DEFINE_HOST_FUNCTION(Process_functionAssert, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    JSValue arg0 = callFrame->argument(0);
    bool condition = arg0.toBoolean(globalObject);
    if (condition) {
        return JSValue::encode(jsUndefined());
    }

    auto msg = callFrame->argument(1);
    auto msgb = msg.toBoolean(globalObject);
    if (msgb) {
        return Bun::ERR::ASSERTION(throwScope, globalObject, msg);
    }
    return Bun::ERR::ASSERTION(throwScope, globalObject, "assertion error"_s);
}

extern "C" uint64_t Bun__Os__getFreeMemory(void);
JSC_DEFINE_HOST_FUNCTION(Process_availableMemory, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(jsNumber(Bun__Os__getFreeMemory()));
}

#define PROCESS_BINDING_NOT_IMPLEMENTED(str)                                                                                                                                                                                            \
    {                                                                                                                                                                                                                                   \
        throwScope.throwException(globalObject, createError(globalObject, String("process.binding(\"" str "\") is not implemented in Bun. If that breaks something, please file an issue and include a reproducible code sample."_s))); \
        return JSValue::encode(JSValue {});                                                                                                                                                                                             \
    }

inline JSValue processBindingUtil(Zig::GlobalObject* globalObject, JSC::VM& vm)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue types = BUN_REQUIRE_INTERNAL_MODULE(globalObject, NodeUtilTypes, "process.binding");
    RETURN_IF_EXCEPTION(scope, {});
    // https://github.com/nodejs/node/blob/v26.12.1/lib/internal/legacy/processbinding.js
    auto* binding = JSC::constructEmptyObject(globalObject);
    for (auto name : { "isExternal"_s, "isDate"_s, "isNativeError"_s, "isRegExp"_s, "isAsyncFunction"_s, "isPromise"_s, "isMap"_s, "isSet"_s, "isMapIterator"_s, "isSetIterator"_s, "isArrayBuffer"_s, "isDataView"_s, "isAnyArrayBuffer"_s, "isArrayBufferView"_s, "isTypedArray"_s, "isUint8Array"_s }) {
        auto identifier = Identifier::fromString(vm, name);
        JSValue function = types.get(globalObject, identifier);
        RETURN_IF_EXCEPTION(scope, {});
        binding->putDirect(vm, identifier, function, 0);
    }
    return binding;
}

inline JSValue processBindingConfig(Zig::GlobalObject* globalObject, JSC::VM& vm)
{
    auto config = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 9);
#ifdef BUN_DEBUG
    putDirectNamed(vm, config, "isDebugBuild"_s, jsBoolean(true));
#else
    putDirectNamed(vm, config, "isDebugBuild"_s, jsBoolean(false));
#endif
    putDirectNamed(vm, config, "hasOpenSSL"_s, jsBoolean(true));
    putDirectNamed(vm, config, "fipsMode"_s, jsBoolean(true));
    putDirectNamed(vm, config, "hasIntl"_s, jsBoolean(true));
    putDirectNamed(vm, config, "hasTracing"_s, jsBoolean(true));
    putDirectNamed(vm, config, "hasNodeOptions"_s, jsBoolean(true));
    putDirectNamed(vm, config, "hasInspector"_s, jsBoolean(true));
    putDirectNamed(vm, config, "noBrowserGlobals"_s, jsBoolean(false));
    putDirectNamed(vm, config, "bits"_s, jsNumber(64));
    return config;
}

extern "C" bool Debugger__isEnabled();

JSC_DEFINE_HOST_FUNCTION(jsFunctionInspectorIsEnabled, (JSGlobalObject*, CallFrame*))
{
    return JSValue::encode(jsBoolean(Debugger__isEnabled()));
}

// Only `isEnabled` is exposed: the rest of Node's internal inspector binding
// is reachable as public `node:inspector` API, and a stub that answered for
// methods Bun does not implement would be worse than the missing property.
inline JSValue processBindingInspector(Zig::GlobalObject* globalObject, JSC::VM& vm)
{
    auto* binding = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 1);
    binding->putDirect(vm, JSC::Identifier::fromString(vm, "isEnabled"_s), JSC::JSFunction::create(vm, globalObject, 0, String("isEnabled"_s), jsFunctionInspectorIsEnabled, ImplementationVisibility::Public), 0);
    return binding;
}

JSValue createCryptoX509Object(JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto cryptoX509 = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 1);
    putDirectNamed(vm, cryptoX509, "isX509Certificate"_s, JSC::JSFunction::create(vm, globalObject, 1, String("isX509Certificate"_s), jsIsX509Certificate, ImplementationVisibility::Public));
    return cryptoX509;
}

static bool isCalledByBuiltinModule(JSC::VM& vm, CallFrame* callFrame)
{
    String callerURL;
    JSC::StackVisitor::visit(callFrame, vm, [&](JSC::StackVisitor& visitor) -> WTF::IterationStatus {
        if (Zig::isImplementationVisibilityPrivate(visitor))
            return WTF::IterationStatus::Continue;
        if (visitor->hasLineAndColumnInfo()) {
            callerURL = Zig::sourceURL(visitor);
            return WTF::IterationStatus::Done;
        }
        return WTF::IterationStatus::Continue;
    });
    return callerURL.startsWith("node:"_s) || callerURL.startsWith("bun:"_s) || callerURL.startsWith("internal"_s);
}

extern "C" bool Bun__exposesInternals();

// A script can look like a built-in module, or have one call it, so they only get what gives no access to anything.
static bool isBindingForBuiltinModule(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    JSValue nameValue = callFrame->argument(0);
    if (!nameValue.isString() || !isCalledByBuiltinModule(JSC::getVM(globalObject), callFrame))
        return false;
    if (Bun__exposesInternals())
        return true;
    String name = asString(nameValue)->value(globalObject);
    return name == "uv"_s || name == "constants"_s || name == "http_parser"_s || name == "crypto/x509"_s;
}

JSC_DEFINE_HOST_FUNCTION(Process_functionLinkedBinding, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto name = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::Permission::check(globalObject, Bun::Permission::Scope::Addon, name);
    RETURN_IF_EXCEPTION(scope, {});
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_MODULE, makeString("No such binding was linked: "_s, name));
}

extern "C" void Bun__Permission__publish(JSGlobalObject* globalObject, EncodedJSValue channel, EncodedJSValue permission, EncodedJSValue resource, bool isDrop)
{
    MarkedArgumentBuffer arguments;
    arguments.append(JSValue::decode(channel));
    arguments.append(JSValue::decode(permission));
    arguments.append(JSValue::decode(resource));
    arguments.append(jsBoolean(isDrop));
    callCommandLineModuleExport(globalObject, InternalModuleRegistry::InternalProcessPermission, "publish"_s, arguments);
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(Process_functionBinding, __attribute__((minsize)), (JSGlobalObject * jsGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(jsGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    auto globalObject = uncheckedDowncast<Zig::GlobalObject>(jsGlobalObject);
    auto process = globalObject->processObject();

    bool isDenied = Bun__Permission__isEnabled() && !isBindingForBuiltinModule(globalObject, callFrame);
    RETURN_IF_EXCEPTION(throwScope, {});
    if (isDenied) [[unlikely]] {
        auto* error = createError(globalObject, ErrorCode::ERR_ACCESS_DENIED, "process.binding"_s);
        error->putDirect(vm, Identifier::fromString(vm, "permission"_s), jsEmptyString(vm));
        error->putDirect(vm, Identifier::fromString(vm, "resource"_s), jsEmptyString(vm));
        throwScope.throwException(globalObject, error);
        return {};
    }

    if (Bun__Node__ProcessPendingDeprecation && !process->m_warnedProcessBinding) {
        // Node latches DEP0111 once per Environment via deprecate(). Bun's own builtins call
        // process.binding() too (node uses internalBinding), so internal callers don't warn/latch.
        if (!isCalledByBuiltinModule(vm, callFrame)) {
            process->m_warnedProcessBinding = true;
            Process::emitWarning(globalObject,
                jsString(vm, String("process.binding() is deprecated. Please use public APIs instead."_s)),
                jsString(vm, String("DeprecationWarning"_s)),
                jsString(vm, String("DEP0111"_s)),
                jsUndefined());
            RETURN_IF_EXCEPTION(throwScope, {});
        }
    }

    auto moduleName = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, {});

    if (moduleName == "async_wrap"_s) PROCESS_BINDING_NOT_IMPLEMENTED("async_wrap");
    if (moduleName == "buffer"_s) return JSValue::encode(globalObject->processBindingBuffer());
    if (moduleName == "cares_wrap"_s) PROCESS_BINDING_NOT_IMPLEMENTED("cares_wrap");
    if (moduleName == "config"_s) return JSValue::encode(processBindingConfig(globalObject, vm));
    if (moduleName == "constants"_s) return JSValue::encode(globalObject->processBindingConstants());
    if (moduleName == "contextify"_s) PROCESS_BINDING_NOT_IMPLEMENTED("contextify");
    if (moduleName == "crypto"_s) PROCESS_BINDING_NOT_IMPLEMENTED("crypto");
    if (moduleName == "crypto/x509"_s) return JSValue::encode(createCryptoX509Object(globalObject));
    if (moduleName == "fs"_s) RELEASE_AND_RETURN(throwScope, JSValue::encode(globalObject->processBindingFs()));
    if (moduleName == "fs_event_wrap"_s) PROCESS_BINDING_NOT_IMPLEMENTED("fs_event_wrap");
    if (moduleName == "http_parser"_s) return JSValue::encode(globalObject->processBindingHTTPParser());
    if (moduleName == "icu"_s) PROCESS_BINDING_NOT_IMPLEMENTED("icu");
    if (moduleName == "inspector"_s) return JSValue::encode(processBindingInspector(globalObject, vm));
    if (moduleName == "js_stream"_s) PROCESS_BINDING_NOT_IMPLEMENTED("js_stream");
    if (moduleName == "natives"_s) return JSValue::encode(process->bindingNatives());
    if (moduleName == "os"_s) PROCESS_BINDING_NOT_IMPLEMENTED("os");
    if (moduleName == "pipe_wrap"_s) PROCESS_BINDING_NOT_IMPLEMENTED("pipe_wrap");
    if (moduleName == "process_wrap"_s) PROCESS_BINDING_NOT_IMPLEMENTED("process_wrap");
    if (moduleName == "signal_wrap"_s) PROCESS_BINDING_NOT_IMPLEMENTED("signal_wrap");
    // The compiler takes what a module of the library exports for read by compiled code alone.
    if (moduleName == "spawn_sync"_s) {
        if (vm.hasCompiledCode()) [[unlikely]]
            PROCESS_BINDING_NOT_IMPLEMENTED("spawn_sync");
        RELEASE_AND_RETURN(throwScope, JSValue::encode(DeclaredModuleLoad::requireNamedAtRunTime(globalObject, InternalModuleRegistry::InternalSpawnSync, ErrorCode::MODULE_NOT_FOUND)));
    }
    if (moduleName == "stream_wrap"_s) {
        if (vm.hasCompiledCode()) [[unlikely]]
            PROCESS_BINDING_NOT_IMPLEMENTED("stream_wrap");
        RELEASE_AND_RETURN(throwScope, JSValue::encode(DeclaredModuleLoad::requireNamedAtRunTime(globalObject, InternalModuleRegistry::InternalStreamWrap, ErrorCode::MODULE_NOT_FOUND)));
    }
    if (moduleName == "tcp_wrap"_s) PROCESS_BINDING_NOT_IMPLEMENTED("tcp_wrap");
    if (moduleName == "tls_wrap"_s) PROCESS_BINDING_NOT_IMPLEMENTED("tls_wrap");
    if (moduleName == "tty_wrap"_s) return JSValue::encode(Bun::createNodeTTYWrapObject(globalObject));
    if (moduleName == "udp_wrap"_s) PROCESS_BINDING_NOT_IMPLEMENTED("udp_wrap");
    if (moduleName == "url"_s) PROCESS_BINDING_NOT_IMPLEMENTED("url");
    if (moduleName == "util"_s) RELEASE_AND_RETURN(throwScope, JSValue::encode(processBindingUtil(globalObject, vm)));
    if (moduleName == "uv"_s) return JSValue::encode(process->bindingUV());
    if (moduleName == "v8"_s) PROCESS_BINDING_NOT_IMPLEMENTED("v8");
    if (moduleName == "zlib"_s) PROCESS_BINDING_NOT_IMPLEMENTED("zlib");

    throwScope.throwException(globalObject, createError(globalObject, makeString("No such module: "_s, moduleName)));
    return {};
}

void Process::reallyExit(Zig::GlobalObject* zigGlobal, uint8_t exitCode)
{
    // Node's reallyExit is the raw exit that does not run 'exit' listeners. Arm
    // m_isExiting so dispatchExitInternal (via Bun__Process__exit) skips them
    // while native shutdown (profiles, cleanup hooks, SQLite close) still runs.
    if (!std::exchange(m_isExiting, true)) {
        JSC::Exception* thrown = nullptr;
        if (runWhatRunsWhenProcessExits(zigGlobal, this, thrown) && thrown) [[unlikely]] {
            Bun__setExitCode(bunVM(zigGlobal), exitCode);
            Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(zigGlobal, thrown);
            exitCode = Bun__getExitCode(bunVM(zigGlobal));
        }
    }
    Bun__Process__exit(zigGlobal, exitCode);
}

JSC_DEFINE_HOST_FUNCTION(Process_functionReallyExit, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    uint8_t exitCode = 0;
    JSValue arg0 = callFrame->argument(0);
    if (arg0.isAnyInt()) {
        exitCode = static_cast<uint8_t>(arg0.toInt32(globalObject) % 256);
        RETURN_IF_EXCEPTION(throwScope, {});
    }

    auto* zigGlobal = defaultGlobalObject(globalObject);
    zigGlobal->processObject()->reallyExit(zigGlobal, exitCode);
    // Main-thread Bun__Process__exit is noreturn. In a worker it returns; the
    // WebWorker exit path it called requests JSC termination (guarded so it's a
    // no-op when re-entered from a process.on('exit') handler).
    throwScope.release();
    return JSC::JSValue::encode(jsUndefined());
}

template<typename Visitor>
void Process::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    Process* thisObject = uncheckedDowncast<Process>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_uncaughtExceptionCaptureCallback);
    visitor.append(thisObject->m_auxiliaryCaptureCallbacks);
    visitor.append(thisObject->m_domainErrorHandler);
    visitor.append(thisObject->m_domainWouldHandleError);
    visitor.append(thisObject->m_domainRejectionHandler);
    visitor.append(thisObject->m_nextTickFunction);
    visitor.append(thisObject->m_cachedCwd);
    thisObject->m_cwdProperty.visit(visitor);
    visitor.append(thisObject->m_onWarning);
    visitor.append(thisObject->m_reportSignalHandler);
    visitor.append(thisObject->m_runsWhenProcessExits);
    {
        Locker locker { thisObject->cellLock() };
        for (auto& held : thisObject->m_heldChannelMessages)
            visitor.append(held.value);
        for (auto& pending : thisObject->m_pendingMessages)
            visitor.append(pending.value);
        if (thisObject->m_asyncContextsOfSignals) {
            for (auto& asyncContext : *thisObject->m_asyncContextsOfSignals)
                visitor.append(asyncContext);
        }
    }
    visitor.append(thisObject->m_consoleWithStreams);
    visitor.append(thisObject->m_nodeConsoleMethods);
    for (unsigned i = 0; i < 2; ++i) {
        visitor.append(thisObject->m_stdioWriteStream[i]);
        visitor.append(thisObject->m_pristineStdioWrite[i]);
        visitor.append(thisObject->m_stdioWriteStructure[i]);
        visitor.append(thisObject->m_stdioSink[i]);
    }

    thisObject->m_cpuUsageStructure.visit(visitor);
    thisObject->m_resourceUsageStructure.visit(visitor);
    thisObject->m_memoryUsageStructure.visit(visitor);
    thisObject->m_bindingUV.visit(visitor);
    thisObject->m_bindingNatives.visit(visitor);
    thisObject->m_emitHelperFunction.visit(visitor);
}

DEFINE_VISIT_CHILDREN(Process);

constexpr uint32_t cpuUsageStructureInlineCapacity = std::min<uint32_t>(JSFinalObject::maxInlineCapacity, std::max<uint32_t>(2, JSFinalObject::defaultInlineCapacity));

static Structure* constructCPUUsageStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    JSC::Structure* structure = globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), cpuUsageStructureInlineCapacity);
    PropertyOffset offset;
    structure = structure->addPropertyTransition(
        vm,
        structure,
        JSC::Identifier::fromString(vm, "user"_s),
        0,
        offset);
    structure = structure->addPropertyTransition(
        vm,
        structure,
        JSC::Identifier::fromString(vm, "system"_s),
        0,
        offset);
    return structure;
}

constexpr uint32_t resourceUsageStructureInlineCapacity = std::min<uint32_t>(JSFinalObject::maxInlineCapacity, std::max<uint32_t>(16, JSFinalObject::defaultInlineCapacity));

static Structure* constructResourceUsageStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    JSC::Structure* structure = globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), resourceUsageStructureInlineCapacity);
    PropertyOffset offset;
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "userCPUTime"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "systemCPUTime"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "maxRSS"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "sharedMemorySize"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "unsharedDataSize"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "unsharedStackSize"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "minorPageFault"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "majorPageFault"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "swappedOut"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "fsRead"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "fsWrite"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "ipcSent"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "ipcReceived"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "signalsCount"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "voluntaryContextSwitches"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "involuntaryContextSwitches"_s), 0, offset);
    return structure;
}

constexpr uint32_t memoryUsageStructureInlineCapacity = std::min<uint32_t>(JSFinalObject::maxInlineCapacity, std::max<uint32_t>(5, JSFinalObject::defaultInlineCapacity));

static Structure* constructMemoryUsageStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    JSC::Structure* structure = globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), memoryUsageStructureInlineCapacity);
    PropertyOffset offset;
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "rss"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "heapTotal"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "heapUsed"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "external"_s), 0, offset);
    structure = structure->addPropertyTransition(vm, structure, JSC::Identifier::fromString(vm, "arrayBuffers"_s), 0, offset);
    return structure;
}

static Process* getProcessObject(JSC::JSGlobalObject* lexicalGlobalObject, JSValue thisValue)
{
    Process* process = dynamicDowncast<Process>(thisValue);

    // Handle "var memoryUsage = process.memoryUsage; memoryUsage()"
    if (!process) [[unlikely]] {
        // Handle calling this function from inside a node:vm
        Zig::GlobalObject* zigGlobalObject = defaultGlobalObject(lexicalGlobalObject);

        return zigGlobalObject->processObject();
    }

    return process;
}

JSC_DEFINE_HOST_FUNCTION(Process_functionConstrainedMemory, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    return JSValue::encode(jsNumber(WTF::ramSize()));
}

#if OS(WINDOWS)
// Mirrors ResourceUsage in src/sys/windows/process_info.rs.
struct ResourceUsage {
    CpuUsage cpu;
    uint64_t peakWorkingSetBytes { 0 };
    uint64_t pageFaultCount { 0 };
    uint64_t readOperationCount { 0 };
    uint64_t writeOperationCount { 0 };
};
static_assert(sizeof(ResourceUsage) == 48);

extern "C" int Bun__Process__getResourceUsage(ResourceUsage*);
#endif

JSC_DEFINE_HOST_FUNCTION(Process_functionResourceUsage, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

#if !OS(WINDOWS)
    struct rusage rusage;
    if (getrusage(RUSAGE_SELF, &rusage) != 0) {
        throwSystemError(throwScope, globalObject, "Failed to get resource usage"_s, "getrusage"_s, errno);
        return {};
    }
#else
    ResourceUsage usage;
    if (int err = Bun__Process__getResourceUsage(&usage)) {
        throwSystemError(throwScope, globalObject, "uv_getrusage"_s, err);
        return {};
    }
#endif
    Process* process = getProcessObject(globalObject, callFrame->thisValue());

    Structure* resourceUsageStructure = process->resourceUsageStructure();
    JSObject* result = JSC::constructEmptyObject(vm, resourceUsageStructure);

#if OS(WINDOWS)
    for (PropertyOffset offset = 0; offset < 16; offset++)
        result->putDirectOffset(vm, offset, jsNumber(0));
    result->putDirectOffset(vm, 0, jsNumber(usage.cpu.user));
    result->putDirectOffset(vm, 1, jsNumber(usage.cpu.system));
    result->putDirectOffset(vm, 2, jsNumber(usage.peakWorkingSetBytes / 1024));
    result->putDirectOffset(vm, 7, jsNumber(usage.pageFaultCount));
    result->putDirectOffset(vm, 9, jsNumber(usage.readOperationCount));
    result->putDirectOffset(vm, 10, jsNumber(usage.writeOperationCount));
#else
    result->putDirectOffset(vm, 0, jsNumber(std::chrono::microseconds::period::den * rusage.ru_utime.tv_sec + rusage.ru_utime.tv_usec));
    result->putDirectOffset(vm, 1, jsNumber(std::chrono::microseconds::period::den * rusage.ru_stime.tv_sec + rusage.ru_stime.tv_usec));
#if OS(DARWIN)
    // getPeakRSS and ru_maxrss (the fallback) are bytes on darwin; Node reports kilobytes.
    size_t maxRSS = 0;
    if (getPeakRSS(&maxRSS) != 0)
        maxRSS = static_cast<size_t>(rusage.ru_maxrss);
    result->putDirectOffset(vm, 2, jsNumber(maxRSS / 1024));
#else
    result->putDirectOffset(vm, 2, jsNumber(rusage.ru_maxrss));
#endif
    result->putDirectOffset(vm, 3, jsNumber(rusage.ru_ixrss));
    result->putDirectOffset(vm, 4, jsNumber(rusage.ru_idrss));
    result->putDirectOffset(vm, 5, jsNumber(rusage.ru_isrss));
    result->putDirectOffset(vm, 6, jsNumber(rusage.ru_minflt));
    result->putDirectOffset(vm, 7, jsNumber(rusage.ru_majflt));
    result->putDirectOffset(vm, 8, jsNumber(rusage.ru_nswap));
    result->putDirectOffset(vm, 9, jsNumber(rusage.ru_inblock));
    result->putDirectOffset(vm, 10, jsNumber(rusage.ru_oublock));
    result->putDirectOffset(vm, 11, jsNumber(rusage.ru_msgsnd));
    result->putDirectOffset(vm, 12, jsNumber(rusage.ru_msgrcv));
    result->putDirectOffset(vm, 13, jsNumber(rusage.ru_nsignals));
    result->putDirectOffset(vm, 14, jsNumber(rusage.ru_nvcsw));
    result->putDirectOffset(vm, 15, jsNumber(rusage.ru_nivcsw));
#endif

    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(Process_functionCpuUsage, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
#if !OS(WINDOWS)
    struct rusage rusage;
    if (getrusage(RUSAGE_SELF, &rusage) != 0) {
        throwSystemError(throwScope, globalObject, "Failed to get CPU usage"_s, "getrusage"_s, errno);
        return {};
    }
    double user = std::chrono::microseconds::period::den * rusage.ru_utime.tv_sec + rusage.ru_utime.tv_usec;
    double system = std::chrono::microseconds::period::den * rusage.ru_stime.tv_sec + rusage.ru_stime.tv_usec;
#else
    CpuUsage usage;
    if (int err = Bun__Process__getCpuUsage(&usage)) {
        throwSystemError(throwScope, globalObject, "Failed to get CPU usage"_s, "uv_getrusage"_s, err);
        return {};
    }
    double user = usage.user;
    double system = usage.system;
#endif

    auto* process = getProcessObject(globalObject, callFrame->thisValue());

    Structure* cpuUsageStructure = process->cpuUsageStructure();

    if (callFrame->argumentCount() > 0) {
        JSValue comparatorValue = callFrame->argument(0);
        if (!comparatorValue.isUndefined()) {
            JSC::JSObject* comparator = comparatorValue.getObject();
            if (!comparator) [[unlikely]] {
                return Bun::ERR::INVALID_ARG_TYPE(throwScope, globalObject, "prevValue"_s, "object"_s, comparatorValue);
            }

            JSValue userValue;
            JSValue systemValue;

            if (comparator->structureID() == cpuUsageStructure->id()) [[likely]] {
                userValue = comparator->getDirect(0);
                systemValue = comparator->getDirect(1);
            } else {
                userValue = comparator->getIfPropertyExists(globalObject, JSC::Identifier::fromString(vm, "user"_s));
                RETURN_IF_EXCEPTION(throwScope, {});
                if (userValue.isEmpty()) userValue = jsUndefined();

                systemValue = comparator->getIfPropertyExists(globalObject, JSC::Identifier::fromString(vm, "system"_s));
                RETURN_IF_EXCEPTION(throwScope, {});
                if (systemValue.isEmpty()) systemValue = jsUndefined();
            }

            Bun::V::validateNumber(throwScope, globalObject, userValue, "prevValue.user"_s, jsUndefined(), jsUndefined());
            RETURN_IF_EXCEPTION(throwScope, {});

            Bun::V::validateNumber(throwScope, globalObject, systemValue, "prevValue.system"_s, jsUndefined(), jsUndefined());
            RETURN_IF_EXCEPTION(throwScope, {});

            double userComparator = userValue.toNumber(globalObject);
            RETURN_IF_EXCEPTION(throwScope, {});
            double systemComparator = systemValue.toNumber(globalObject);
            RETURN_IF_EXCEPTION(throwScope, {});

            if (!(userComparator >= 0 && userComparator <= JSC::maxSafeInteger())) {
                return Bun::ERR::INVALID_ARG_VALUE_RangeError(throwScope, globalObject, "prevValue.user"_s, userValue, "is invalid"_s);
            }

            if (!(systemComparator >= 0 && systemComparator <= JSC::maxSafeInteger())) {
                return Bun::ERR::INVALID_ARG_VALUE_RangeError(throwScope, globalObject, "prevValue.system"_s, systemValue, "is invalid"_s);
            }

            user -= userComparator;
            system -= systemComparator;
        }
    }

    JSC::JSObject* result = JSC::constructEmptyObject(vm, cpuUsageStructure);
    RETURN_IF_EXCEPTION(throwScope, JSC::JSValue::encode(JSC::jsUndefined()));

    result->putDirectOffset(vm, 0, JSC::jsNumber(user));
    result->putDirectOffset(vm, 1, JSC::jsNumber(system));

    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(result));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionThreadCpuUsage, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    double userComparator = 0;
    double systemComparator = 0;
    JSValue prevValue = callFrame->argument(0);
    if (!prevValue.isUndefined()) {
        Bun::V::validateObject(throwScope, globalObject, prevValue, "prevValue"_s);
        RETURN_IF_EXCEPTION(throwScope, {});
        JSC::JSObject* comparator = prevValue.getObject();

        JSValue userValue = comparator->getIfPropertyExists(globalObject, JSC::Identifier::fromString(vm, "user"_s));
        RETURN_IF_EXCEPTION(throwScope, {});
        if (userValue.isEmpty()) userValue = jsUndefined();
        JSValue systemValue = comparator->getIfPropertyExists(globalObject, JSC::Identifier::fromString(vm, "system"_s));
        RETURN_IF_EXCEPTION(throwScope, {});
        if (systemValue.isEmpty()) systemValue = jsUndefined();

        if (!(userValue.isNumber() && userValue.asNumber() >= 0 && userValue.asNumber() <= JSC::maxSafeInteger())) {
            if (!userValue.isNumber())
                return Bun::ERR::INVALID_ARG_TYPE(throwScope, globalObject, "prevValue.user"_s, "number"_s, userValue);
            return Bun::ERR::INVALID_ARG_VALUE_RangeError(throwScope, globalObject, "prevValue.user"_s, userValue, "is invalid"_s);
        }
        if (!(systemValue.isNumber() && systemValue.asNumber() >= 0 && systemValue.asNumber() <= JSC::maxSafeInteger())) {
            if (!systemValue.isNumber())
                return Bun::ERR::INVALID_ARG_TYPE(throwScope, globalObject, "prevValue.system"_s, "number"_s, systemValue);
            return Bun::ERR::INVALID_ARG_VALUE_RangeError(throwScope, globalObject, "prevValue.system"_s, systemValue, "is invalid"_s);
        }
        userComparator = userValue.asNumber();
        systemComparator = systemValue.asNumber();
    }

    double user = 0;
    double system = 0;
#if OS(DARWIN)
    mach_msg_type_number_t count = THREAD_BASIC_INFO_COUNT;
    thread_basic_info_data_t info;
    kern_return_t kr = thread_info(pthread_mach_thread_np(pthread_self()), THREAD_BASIC_INFO, reinterpret_cast<thread_info_t>(&info), &count);
    if (kr != KERN_SUCCESS) {
        throwSystemError(throwScope, globalObject, "Failed to get thread CPU usage"_s, "thread_info"_s, kr);
        return {};
    }
    user = 1e6 * info.user_time.seconds + info.user_time.microseconds;
    system = 1e6 * info.system_time.seconds + info.system_time.microseconds;
#elif OS(LINUX) || OS(FREEBSD)
    // FreeBSD has supported RUSAGE_THREAD since 8.1.
    struct rusage threadUsage;
    if (getrusage(RUSAGE_THREAD, &threadUsage) != 0) {
        throwSystemError(throwScope, globalObject, "Failed to get thread CPU usage"_s, "getrusage"_s, errno);
        return {};
    }
    user = 1e6 * threadUsage.ru_utime.tv_sec + threadUsage.ru_utime.tv_usec;
    system = 1e6 * threadUsage.ru_stime.tv_sec + threadUsage.ru_stime.tv_usec;
#else
    CpuUsage threadUsage;
    if (int err = Bun__Process__getThreadCpuUsage(&threadUsage)) {
        throwSystemError(throwScope, globalObject, "Failed to get thread CPU usage"_s, "uv_getrusage_thread"_s, err);
        return {};
    }
    user = threadUsage.user;
    system = threadUsage.system;
#endif

    user -= userComparator;
    system -= systemComparator;

    auto* process = getProcessObject(globalObject, callFrame->thisValue());
    Structure* cpuUsageStructure = process->cpuUsageStructure();
    JSC::JSObject* result = JSC::constructEmptyObject(vm, cpuUsageStructure);
    RETURN_IF_EXCEPTION(throwScope, {});
    result->putDirectOffset(vm, 0, JSC::jsNumber(user));
    result->putDirectOffset(vm, 1, JSC::jsNumber(system));
    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(result));
}

#if defined(__APPLE__)
static bool readTaskVMInfo(task_vm_info_data_t& info)
{
    mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
    return task_info(mach_task_self(), TASK_VM_INFO, reinterpret_cast<task_info_t>(&info), &count) == KERN_SUCCESS;
}
#endif

#if !OS(WINDOWS)
extern "C" int getRSS(size_t* rss)
{
#if defined(__APPLE__)
    // Same as libuv since https://github.com/libuv/libuv/pull/5217 (Node on libuv <= 1.52.1 reports resident_size).
    task_vm_info_data_t info = {};
    if (!readTaskVMInfo(info))
        return -1;
    *rss = static_cast<size_t>(info.phys_footprint);
    return 0;
#elif defined(__linux__)
    // Taken from libuv.
    char buf[1024];
    const char* s;
    ssize_t n;
    long val;
    int opened;
    int i;

    do
        opened = open("/proc/self/stat", O_RDONLY);
    while (opened == -1 && errno == EINTR);

    OwnedFd fd { opened };
    if (!fd)
        return errno;

    do
        n = read(fd.get(), buf, sizeof(buf) - 1);
    while (n == -1 && errno == EINTR);

    if (n == -1)
        return errno;
    buf[n] = '\0';

    s = strchr(buf, ' ');
    if (s == NULL)
        goto err;

    s += 1;
    if (*s != '(')
        goto err;

    s = strchr(s, ')');
    if (s == NULL)
        goto err;

    for (i = 1; i <= 22; i++) {
        s = strchr(s + 1, ' ');
        if (s == NULL)
            goto err;
    }

    errno = 0;
    val = strtol(s, NULL, 10);
    if (errno != 0)
        goto err;
    if (val < 0)
        goto err;

    *rss = val * getpagesize();
    return 0;

err:
    return EINVAL;
#elif defined(__FreeBSD__)
    // ru_maxrss is the high-water mark, not current RSS. Match Node/libuv:
    // sysctl({KERN_PROC_PID, getpid()}) → kinfo_proc.ki_rssize.
    int mib[4] = { CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid() };
    struct kinfo_proc kinfo;
    size_t len = sizeof(kinfo);
    if (sysctl(mib, 4, &kinfo, &len, nullptr, 0) != 0)
        return errno;
    *rss = static_cast<size_t>(kinfo.ki_rssize) * static_cast<size_t>(getpagesize());
    return 0;
#else
#error "Unknown platform"
#endif
}

// High-water mark of the number getRSS() reports, in bytes.
extern "C" int getPeakRSS(size_t* peak)
{
#if defined(__APPLE__)
    // Not Node's ru_maxrss (peak resident_size): with compressed memory that can be lower than getRSS().
    task_vm_info_data_t info = {};
    if (!readTaskVMInfo(info))
        return -1;
    *peak = static_cast<size_t>(info.ledger_phys_footprint_peak);
    return 0;
#else
    struct rusage rusage;
    if (getrusage(RUSAGE_SELF, &rusage) != 0)
        return errno;
    // ru_maxrss is kilobytes on Linux and FreeBSD.
    *peak = static_cast<size_t>(rusage.ru_maxrss) * 1024;
    return 0;
#endif
}
#endif // !OS(WINDOWS)

JSC_DEFINE_HOST_FUNCTION(Process_functionMemoryUsage, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    auto* process = getProcessObject(globalObject, callFrame->thisValue());

    size_t current_rss = 0;
    if (getRSS(&current_rss) != 0) {
        throwSystemError(throwScope, globalObject, "Failed to get memory usage"_s, "memoryUsage"_s, errno);
        return {};
    }

    JSC::JSObject* result = JSC::constructEmptyObject(vm, process->memoryUsageStructure());

    // Node.js:
    // {
    //    rss: 4935680,
    //    heapTotal: 1826816,
    //    heapUsed: 650472,
    //    external: 49879,
    //    arrayBuffers: 9386
    // }

    size_t heapTotal = vm.heap.blockBytesAllocated();
    result->putDirectOffset(vm, 0, JSC::jsNumber(current_rss));
    result->putDirectOffset(vm, 1, JSC::jsNumber(heapTotal));

    // heap.size() walks every block of the heap, so report the size JSC measured
    // at the end of the most recent collection instead. Nothing requests a
    // collection while Bun starts up, and until the first one nothing has been
    // freed either, so the whole heap counts as used. (external is measured by
    // collections too and stays 0 until then.)
    size_t heapUsed = WebCore::clientData(vm)->heapSizeAfterLastCollection();
    result->putDirectOffset(vm, 2, JSC::jsNumber(heapUsed ? heapUsed : heapTotal));

    result->putDirectOffset(vm, 3, JSC::jsNumber(vm.heap.extraMemorySize() + vm.heap.extraMemoryAllocatedThisCycle() + vm.heap.externalMemorySize()));

    // JSC won't count this number until vm.heap.addReference() is called.
    // That will only happen in cases like:
    // - new ArrayBuffer()
    // - new Uint8Array(42).buffer
    // - fs.readFile(path, "utf-8") (sometimes)
    // - ...
    //
    // But it won't happen in cases like:
    // - new Uint8Array(42)
    // - Buffer.alloc(42)
    // - new Uint8Array(42).slice()
    result->putDirectOffset(vm, 4, JSC::jsNumber(vm.heap.arrayBufferSize()));

    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(result));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionMemoryUsageRSS, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    size_t current_rss = 0;
    if (getRSS(&current_rss) != 0) {
        throwSystemError(throwScope, globalObject, "Failed to get memory usage"_s, "memoryUsage"_s, errno);
        return {};
    }

    RELEASE_AND_RETURN(throwScope, JSValue::encode(jsNumber(current_rss)));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionOpenStdin, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    Zig::GlobalObject* global = defaultGlobalObject(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto stdinValue = global->processObject()->getIfPropertyExists(globalObject, Identifier::fromString(vm, "stdin"_s));
    RETURN_IF_EXCEPTION(throwScope, {});
    if (stdinValue) {
        if (!stdinValue.isObject()) {
            throwTypeError(globalObject, throwScope, "stdin is not an object"_s);
            return {};
        }

        JSValue resumeValue = stdinValue.getObject()->getIfPropertyExists(globalObject, Identifier::fromString(vm, "resume"_s));
        RETURN_IF_EXCEPTION(throwScope, {});
        if (resumeValue && !resumeValue.isUndefinedOrNull()) {
            auto resumeFunction = resumeValue.getObject();
            if (!resumeFunction || !resumeFunction->isCallable()) [[unlikely]] {
                throwTypeError(globalObject, throwScope, "stdin.resume is not a function"_s);
                return {};
            }

            auto callData = getCallData(resumeFunction);

            MarkedArgumentBuffer args;
            JSC::profiledCall(globalObject, ProfilingReason::API, resumeFunction, callData, stdinValue, args);
            RETURN_IF_EXCEPTION(throwScope, {});
        }

        RELEASE_AND_RETURN(throwScope, JSValue::encode(stdinValue));
    }

    RELEASE_AND_RETURN(throwScope, JSValue::encode(jsUndefined()));
}

JSC_DEFINE_HOST_FUNCTION(Process_ref, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue maybeRefable = callFrame->argument(0);
    if (maybeRefable.isUndefinedOrNull()) {
        return JSValue::encode(jsUndefined());
    }

    JSValue ref = maybeRefable.get(globalObject, Identifier::fromUid(vm.symbolRegistry().symbolForKey("nodejs.ref"_s)));
    RETURN_IF_EXCEPTION(scope, {});

    auto refBoolean = ref.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (!refBoolean) {
        ref = maybeRefable.get(globalObject, Identifier::fromString(vm, "ref"_s));
        RETURN_IF_EXCEPTION(scope, {});
    }

    if (ref.isCallable()) {
        CallData callData = getCallData(ref);
        JSC::profiledCall(globalObject, ProfilingReason::API, ref, callData, maybeRefable, {});
        RETURN_IF_EXCEPTION(scope, {});
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_unref, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue maybeUnrefable = callFrame->argument(0);
    if (maybeUnrefable.isUndefinedOrNull()) {
        return JSValue::encode(jsUndefined());
    }

    JSValue unref = maybeUnrefable.get(globalObject, Identifier::fromUid(vm.symbolRegistry().symbolForKey("nodejs.unref"_s)));
    RETURN_IF_EXCEPTION(scope, {});

    auto unrefBoolean = unref.toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (!unrefBoolean) {
        unref = maybeUnrefable.get(globalObject, Identifier::fromString(vm, "unref"_s));
        RETURN_IF_EXCEPTION(scope, {});
    }

    if (unref.isCallable()) {
        CallData callData = getCallData(unref);
        JSC::profiledCall(globalObject, ProfilingReason::API, unref, callData, maybeUnrefable, {});
        RETURN_IF_EXCEPTION(scope, {});
    }

    return JSValue::encode(jsUndefined());
}

extern "C" void Debugger__debugEnd();

JSC_DEFINE_HOST_FUNCTION(Process_functionDebugEnd, (JSGlobalObject*, CallFrame*))
{
    Debugger__debugEnd();
    return JSValue::encode(jsUndefined());
}

#if !OS(WINDOWS)
// SIGUSR1 ends `bun` unless it runs as `node` or has --inspect-port.
static bool catchesInspectorSignal(int pid)
{
#if OS(LINUX)
    char path[32];
    snprintf(path, sizeof(path), "/proc/%d/status", pid);
    FILE* status = fopen(path, "re");
    if (!status)
        return false;
    unsigned long long caught = 0;
    char line[256];
    while (fgets(line, sizeof(line), status) && sscanf(line, "SigCgt: %llx", &caught) != 1) {
    }
    fclose(status);
    return caught & (1ull << (SIGUSR1 - 1));
#elif OS(DARWIN)
    struct kinfo_proc info;
    size_t size = sizeof(info);
    int name[] = { CTL_KERN, KERN_PROC, KERN_PROC_PID, pid };
    return sysctl(name, 4, &info, &size, nullptr, 0) == 0 && size && (info.kp_proc.p_sigcatch & (1u << (SIGUSR1 - 1)));
#elif OS(FREEBSD)
    struct kinfo_proc info;
    size_t size = sizeof(info);
    int name[] = { CTL_KERN, KERN_PROC, KERN_PROC_PID, pid };
    return sysctl(name, 4, &info, &size, nullptr, 0) == 0 && size && sigismember(&info.ki_sigcatch, SIGUSR1) == 1;
#endif
}
#else
struct FailedWin32Call {
    ASCIILiteral name;
    DWORD error;
};

static std::optional<FailedWin32Call> runRemoteDebugHandler(int pid)
{
    auto failed = [](ASCIILiteral name) { return FailedWin32Call { name, GetLastError() }; };

    HANDLE mapping = OpenFileMappingW(FILE_MAP_READ, FALSE, debugHandlerMappingName(pid).data());
    if (!mapping) {
        auto failure = failed("OpenFileMappingW"_s);
        // `bun` has a handler only if it runs as `node` or has --inspect-port.
        if (!Bun__killProcess(pid, 0))
            return std::nullopt;
        return failure;
    }
    auto closeMapping = makeScopeExit([&] { CloseHandle(mapping); });

    auto* view = static_cast<LPTHREAD_START_ROUTINE*>(MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, sizeof(LPTHREAD_START_ROUTINE)));
    if (!view)
        return failed("MapViewOfFile"_s);
    LPTHREAD_START_ROUTINE handler = *view;
    UnmapViewOfFile(view);
    if (!handler)
        return FailedWin32Call { "MapViewOfFile"_s, ERROR_INVALID_DATA };

    HANDLE process = OpenProcess(PROCESS_CREATE_THREAD | PROCESS_QUERY_INFORMATION | PROCESS_VM_OPERATION | PROCESS_VM_WRITE | PROCESS_VM_READ, FALSE, pid);
    if (!process)
        return failed("OpenProcess"_s);
    auto closeProcess = makeScopeExit([&] { CloseHandle(process); });

    HANDLE thread = CreateRemoteThread(process, nullptr, 0, handler, nullptr, 0, nullptr);
    if (!thread)
        return failed("CreateRemoteThread"_s);
    auto closeThread = makeScopeExit([&] { CloseHandle(thread); });

    if (WaitForSingleObject(thread, INFINITE) != WAIT_OBJECT_0)
        return failed("WaitForSingleObject"_s);
    return std::nullopt;
}

// WinapiErrnoException
static JSObject* createWin32Error(JSGlobalObject* globalObject, const FailedWin32Call& call)
{
    auto& vm = JSC::getVM(globalObject);
    std::array<wchar_t, 512> text;
    DWORD length = FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, nullptr, call.error, 0, text.data(), text.size(), nullptr);
    while (length && (text[length - 1] == L'\n' || text[length - 1] == L'\r'))
        length--;
    auto* error = JSC::createError(globalObject, length ? String(std::span { reinterpret_cast<const char16_t*>(text.data()), length }) : String("Unknown error"_s));
    auto& names = WebCore::builtinNames(vm);
    error->putDirect(vm, names.errnoPublicName(), jsNumber(static_cast<uint32_t>(call.error)), 0);
    error->putDirect(vm, names.syscallPublicName(), jsString(vm, String(call.name)), 0);
    return error;
}
#endif

JSC_DEFINE_HOST_FUNCTION(Process_functionDebugProcess, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    int pid = callFrame->argument(0).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (pid != getpid()) {
        Bun::Permission::check(globalObject, Bun::Permission::Scope::Inspector);
        RETURN_IF_EXCEPTION(scope, {});
    }
#if OS(WINDOWS)
    if (auto failure = runRemoteDebugHandler(pid)) {
        scope.throwException(globalObject, createWin32Error(globalObject, *failure));
        return {};
    }
#else
    if (kill(pid, catchesInspectorSignal(pid) ? SIGUSR1 : 0) != 0) {
        throwSystemError(scope, globalObject, "kill"_s, errno);
        return {};
    }
#endif
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_stubEmptyFunction, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_setSourceMapsEnabled, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue arg0 = callFrame->argument(0);
    if (!arg0.isBoolean()) {
        return Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "enabled"_s, "boolean"_s, arg0);
    }

    // nodeModules and generatedCode follow enabled, as in process.setSourceMapsEnabled() of Node.js (lib/internal/bootstrap/node.js).
    bool enabled = arg0.asBoolean();
    Bun__VM__setSourceMapsSupport(globalObject->bunVM(), { enabled, enabled, enabled });
    JSC::invalidateEvalOriginCache(globalObject->vm());
    globalObject->m_sourceMapsSupportObject.clear();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_CUSTOM_GETTER(processSourceMapsEnabled, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue, JSC::PropertyName))
{
    return JSValue::encode(jsBoolean(Bun__VM__sourceMapsSupport(bunVM(lexicalGlobalObject)).enabled));
}

static EncodedJSValue listActiveResources(JSGlobalObject* lexicalGlobalObject, ASCIILiteral name)
{
    // The library of a compiled program keeps no list of them.
    if (hasCompiledModules())
        return JSValue::encode(JSC::constructEmptyArray(lexicalGlobalObject, nullptr));
    return JSValue::encode(callCommandLineModuleExport(lexicalGlobalObject, InternalModuleRegistry::InternalProcessActiveResources, name, ArgList()));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionGetActiveHandles, (JSGlobalObject * globalObject, CallFrame*))
{
    return listActiveResources(globalObject, "getActiveHandles"_s);
}

JSC_DEFINE_HOST_FUNCTION(Process_functionGetActiveRequests, (JSGlobalObject * globalObject, CallFrame*))
{
    return listActiveResources(globalObject, "getActiveRequests"_s);
}

JSC_DEFINE_HOST_FUNCTION(Process_functionGetActiveResourcesInfo, (JSGlobalObject * globalObject, CallFrame*))
{
    return listActiveResources(globalObject, "getActiveResourcesInfo"_s);
}

// [key, value, key, value, ...]
JSC_DEFINE_HOST_FUNCTION(jsFunctionGetWeakMapEntries, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    MarkedArgumentBuffer entries;
    if (auto* map = dynamicDowncast<JSWeakMap>(callFrame->argument(0)))
        map->takeSnapshot(entries);
    return JSValue::encode(JSC::constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), entries));
}

// Lazy property builder: exceptions must not propagate into
// reifyStaticProperty, which performs no exception check.
static NEVER_INLINE JSValue reportExceptionAndReturnUndefined(TopExceptionScope& scope, JSGlobalObject* globalObject, JSC::Exception* exception)
{
    (void)scope.tryClearException();
    Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
    RETURN_IF_EXCEPTION(scope, {});
    return JSC::jsUndefined();
}

JSC::JSArray* createModuleLoadList(Zig::GlobalObject*);

static JSValue constructModuleLoadList(VM& vm, JSObject* processObject)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSC::JSArray* list = createModuleLoadList(defaultGlobalObject(processObject->globalObject()));
    if (auto* exception = scope.exception()) [[unlikely]]
        return reportExceptionAndReturnUndefined(scope, processObject->globalObject(), exception);
    return list;
}

static JSValue Process_stubEmptyArray(VM& vm, JSObject* processObject)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSC::JSArray* array = JSC::constructEmptyArray(processObject->globalObject(), nullptr);
    if (auto* exception = scope.exception()) [[unlikely]]
        return reportExceptionAndReturnUndefined(scope, processObject->globalObject(), exception);
    return array;
}

static JSValue constructMemoryUsage(VM& vm, JSObject* processObject)
{
    auto* globalObject = processObject->globalObject();
    JSC::JSFunction* memoryUsage = JSC::JSFunction::create(vm, globalObject, 0, String("memoryUsage"_s), Process_functionMemoryUsage, ImplementationVisibility::Public);

    JSC::JSFunction* rss = JSC::JSFunction::create(vm, globalObject, 0, String("rss"_s), Process_functionMemoryUsageRSS, ImplementationVisibility::Public);

    putDirectNamed(vm, memoryUsage, "rss"_s, rss);
    return memoryUsage;
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionReportUncaughtException, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSValue arg0 = callFrame->argument(0);
    Bun__reportUnhandledError(globalObject, JSValue::encode(arg0));
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionRunWhenProcessExits, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    defaultGlobalObject(globalObject)->processObject()->setRunsWhenProcessExits(callFrame->argument(0).getObject());
    return JSValue::encode(jsUndefined());
}

bool Process::isEnvReplaced(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    JSValue env = getDirect(vm, WebCore::builtinNames(vm).envPublicName());
    return env ? env != globalObject->m_processEnvObject.get() : staticPropertiesReified();
}

static bool hasEnvCopy(Zig::GlobalObject* globalObject)
{
    auto* store = globalObject->m_sharedEnvStore.get();
    return store ? !store->isMainRooted() : WebCore::clientData(JSC::getVM(globalObject))->isWorkerVM();
}

extern "C" bool Bun__Process__usesOSEnv(JSC::JSGlobalObject* lexicalGlobalObject)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    return !globalObject->processObject()->isEnvReplaced(globalObject) && !hasEnvCopy(globalObject);
}

extern "C" JSC::EncodedJSValue Bun__Process__getDriveCwdFromEnv(JSC::JSGlobalObject* globalObject, uint8_t letter)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto name = Identifier::fromString(vm, makeString('=', static_cast<char>(letter), ':'));
    JSValue env = defaultGlobalObject(globalObject)->processObject()->get(globalObject, WebCore::builtinNames(vm).envPublicName());
    RETURN_IF_EXCEPTION(scope, {});
    if (env.isUndefinedOrNull()) {
        throwTypeError(globalObject, scope, makeString("Cannot read properties of "_s, env.isNull() ? "null"_s : "undefined"_s, " (reading '"_s, name.string(), "')"_s));
        return {};
    }
    JSValue cwd = env.get(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(cwd);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionGetEnvOverride, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto* processObject = globalObject->processObject();
    if (processObject->isEnvReplaced(globalObject)) {
        auto* getEnv = JSC::JSFunction::create(vm, globalObject, processObjectInternalsGetEnvAsStringCodeGenerator(vm), globalObject);
        // Left out where nothing can replace process.env, which is then the placeholder of a member that was left out too.
        if (!JSC::AOT::isFunctionDisallowed(getEnv)) {
            JSC::MarkedArgumentBuffer args;
            args.append(processObject);
            args.append(callFrame->argument(0));
            RELEASE_AND_RETURN(scope, JSValue::encode(JSC::profiledCall(globalObject, ProfilingReason::API, getEnv, JSC::getCallData(getEnv), jsUndefined(), args)));
        }
    }
    if (!hasEnvCopy(globalObject))
        return JSValue::encode(jsUndefined());

    auto* copy = globalObject->m_processEnvObject.get();
    if (!copy)
        return JSValue::encode(jsNull());
    auto name = callFrame->argument(0).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue value = copy->get(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    if (!value.toBoolean(globalObject))
        return JSValue::encode(jsNull());
    RELEASE_AND_RETURN(scope, JSValue::encode(value.toStringOrNull(globalObject)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionMakeProcessInheritFrom, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue prototype = callFrame->argument(0);

    [&] {
        JSValue processPrototype = defaultGlobalObject(globalObject)->processObject()->getPrototype(globalObject);
        RETURN_IF_EXCEPTION(scope, void());
        if (!processPrototype.isObject() || processPrototype == globalObject->objectPrototype())
            return;
        bool inheritsAlready = JSObject::defaultHasInstance(globalObject, processPrototype, prototype);
        RETURN_IF_EXCEPTION(scope, void());
        if (!inheritsAlready)
            asObject(processPrototype)->setPrototype(vm, globalObject, prototype, true);
    }();

    // Where the prototype cannot be relinked, process keeps its native chain.
    if (scope.exception()) [[unlikely]]
        (void)scope.tryClearException();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_functionFatalException, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    // Node-compat: process._fatalException(err, fromPromise) runs the uncaught-exception
    // machinery and returns whether a handler claimed the error. fromPromise selects
    // origin 'unhandledRejection' vs 'uncaughtException'.
    int origin = callFrame->argument(1).toBoolean(globalObject) ? static_cast<int>(UncaughtExceptionOrigin::Rejection) : static_cast<int>(UncaughtExceptionOrigin::Exception);
    JSC::EncodedJSValue substitute = JSC::encodedJSValue();
    bool handled = Bun__handleUncaughtException(globalObject, callFrame->argument(0), origin, &substitute) > 0;
    if (!JSValue::decode(substitute).isEmpty())
        Bun__logUnhandledException(substitute);
    return JSValue::encode(jsBoolean(handled));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionDrainMicrotaskQueue, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSC::getVM(globalObject).drainMicrotasks();
    return JSValue::encode(jsUndefined());
}

void Process::queueNextTick(JSC::JSGlobalObject* globalObject, const ArgList& args)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue nextTick;
    if (!this->m_nextTickFunction) {
        nextTick = this->get(globalObject, Identifier::fromString(vm, "nextTick"_s));
        RETURN_IF_EXCEPTION(scope, void());
    }

    ASSERT(!args.isEmpty());
    JSObject* nextTickFn = this->m_nextTickFunction.get();
    if (!nextTickFn) [[unlikely]] {
        if (nextTick && nextTick.isObject())
            nextTickFn = asObject(nextTick);
        else {
            throwVMError(globalObject, scope, "Failed to call nextTick"_s);
            return;
        }
    }
    ASSERT_WITH_MESSAGE(!args.at(0).inherits<AsyncContextFrame>(), "queueNextTick must not pass an AsyncContextFrame. This will cause a crash.");
    JSC::call(globalObject, nextTickFn, args, "Failed to call nextTick"_s);
    RELEASE_AND_RETURN(scope, void());
}

void Process::queueNextTick(JSC::JSGlobalObject* globalObject, JSValue value, JSValue arg1)
{
    ASSERT_WITH_MESSAGE(value.isCallable(), "Must be a function for us to call");
    MarkedArgumentBuffer args;
    if (!value.isEmpty()) {
        args.append(value);
        if (!arg1.isEmpty()) {
            args.append(arg1);
        }
    }
    this->queueNextTick(globalObject, args);
}

template<size_t NumArgs>
void Process::queueNextTick(JSC::JSGlobalObject* globalObject, JSValue func, const JSValue (&args)[NumArgs])
{
    ASSERT_WITH_MESSAGE(func.isCallable() || func.inherits<AsyncContextFrame>(), "Must be a function for us to call");
    MarkedArgumentBuffer argsBuffer;
    argsBuffer.ensureCapacity(NumArgs + 1);
    if (!func.isEmpty()) {
        argsBuffer.append(func);
        for (size_t i = 0; i < NumArgs; i++) {
            argsBuffer.append(args[i]);
        }
    }
    this->queueNextTick(globalObject, argsBuffer);
}

void Process::emitOnNextTick(Zig::GlobalObject* globalObject, ASCIILiteral eventName, JSValue event)
{
    auto& vm = getVM(globalObject);
    auto* function = m_emitHelperFunction.getInitializedOnMainThread(this);
    JSValue args[] = { jsString(vm, String(eventName)), event };
    queueNextTick(globalObject, function, args);
}

extern "C" void Bun__Process__emitWorkerEvent(JSGlobalObject* lexicalGlobalObject, EncodedJSValue worker)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    globalObject->processObject()->emitOnNextTick(globalObject, "worker"_s, JSValue::decode(worker));
}

extern "C" void Bun__Process__queueNextTick1(GlobalObject* globalObject, EncodedJSValue func, EncodedJSValue arg1)
{
    auto process = globalObject->processObject();
    JSValue function = JSValue::decode(func);
    JSValue asyncContext;
    if (auto* wrapper = dynamicDowncast<AsyncContextFrame>(function)) {
        asyncContext = wrapper->context.get();
        if (Bun::shouldDropCallbackOfStoppedModuleGraph(globalObject, asyncContext)) [[unlikely]]
            return;
        function = wrapper->callback.get();
    }

    AsyncContextScope asyncContextScope(globalObject, asyncContext);
    process->queueNextTick(globalObject, function, JSValue::decode(arg1));
}
extern "C" void Bun__Process__queueNextTick2(GlobalObject* globalObject, EncodedJSValue func, EncodedJSValue arg1, EncodedJSValue arg2)
{
    auto process = globalObject->processObject();
    JSValue function = JSValue::decode(func);

    process->queueNextTick<2>(globalObject, function, { JSValue::decode(arg1), JSValue::decode(arg2) });
}

// This does the equivalent of
// return require.cache.get(Bun.main)
static JSValue constructMainModuleProperty(VM& vm, JSObject* processObject)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(processObject->globalObject());
    // No file of an ahead-of-time executable is in the require map.
    if (Bun::hasCompiledModules()) {
        JSValue mainModule = Bun::mainModuleOfExecutable(globalObject);
        if (auto* exception = scope.exception()) [[unlikely]]
            return reportExceptionAndReturnUndefined(scope, globalObject, exception);
        return mainModule;
    }
    auto* bun = globalObject->bunObject();
    auto& builtinNames = Bun::builtinNames(vm);
    JSValue mainValue = bun->get(globalObject, builtinNames.mainPublicName());
    if (auto* exception = scope.exception()) [[unlikely]]
        return reportExceptionAndReturnUndefined(scope, globalObject, exception);
    auto* requireMap = globalObject->requireMap();
    JSValue mainModule = requireMap->get(globalObject, mainValue);
    if (auto* exception = scope.exception()) [[unlikely]]
        return reportExceptionAndReturnUndefined(scope, globalObject, exception);
    return mainModule;
}

// `bun test` runs many main modules in one process, so it doesn't cache what the function above returns.
JSC_DEFINE_CUSTOM_GETTER(processMainModuleOfTestFile, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue, PropertyName))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if (Bun::hasCompiledModules())
        RELEASE_AND_RETURN(scope, JSValue::encode(Bun::mainModuleOfExecutable(globalObject)));
    JSValue main = globalObject->bunObject()->get(globalObject, Bun::builtinNames(vm).mainPublicName());
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(Bun::testFileRequireMap(globalObject)->get(globalObject, main)));
}

JSC_DEFINE_CUSTOM_SETTER(setProcessMainModuleOfTestFile, (JSGlobalObject * globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName propertyName))
{
    auto* thisObject = dynamicDowncast<JSObject>(JSValue::decode(thisValue));
    if (!thisObject)
        return false;
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    RELEASE_AND_RETURN(scope, Bun::defineOwnDataProperty(globalObject, thisObject, propertyName, JSValue::decode(value), 0));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionNextTickInDefaultRealm, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue callback = callFrame->argument(0);
    if (!callback.isCallable())
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "callback"_s, "function"_s, callback);

    auto* globalObject = defaultGlobalObject(vm);
    globalObject->processObject()->queueNextTick(globalObject, ArgList(callFrame));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

extern "C" void Bun__didCreateNextTickQueue(JSC::VM*);

JSValue Process::constructNextTickFn(JSC::VM& vm, Zig::GlobalObject* globalObject)
{
    // Only the thread's default realm drains a tick queue (GlobalObject::drainMicrotasks), so other realms queue their ticks there.
    if (!globalObject->isThreadLocalDefaultGlobalObject) {
        auto* nextTickFunction = JSC::JSFunction::create(vm, globalObject, 1, "nextTick"_s, jsFunctionNextTickInDefaultRealm, ImplementationVisibility::Public);
        this->m_nextTickFunction.set(vm, this, nextTickFunction);
        return nextTickFunction;
    }

    JSNextTickQueue* nextTickQueueObject;
    if (!globalObject->m_nextTickQueue) {
        nextTickQueueObject = JSNextTickQueue::create(globalObject);
        globalObject->m_nextTickQueue.set(vm, globalObject, nextTickQueueObject);
        Bun__didCreateNextTickQueue(&vm);
    } else {
        nextTickQueueObject = globalObject->m_nextTickQueue.get();
    }

    JSC::JSFunction* initializer = JSC::JSFunction::create(vm, globalObject, processObjectInternalsInitializeNextTickQueueCodeGenerator(vm), globalObject);

    JSC::MarkedArgumentBuffer args;
    args.append(this);
    args.append(nextTickQueueObject);
    args.append(JSC::JSFunction::create(vm, globalObject, 1, String(), jsFunctionDrainMicrotaskQueue, ImplementationVisibility::Private));

    // What throws here is thrown at whoever reads the property, and the next read tries again.
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue nextTickFunction = JSC::profiledCall(globalObject, ProfilingReason::API, initializer, JSC::getCallData(initializer), globalObject->globalThis(), args);
    RETURN_IF_EXCEPTION(scope, {});
    if (nextTickFunction && nextTickFunction.isObject()) {
        this->m_nextTickFunction.set(vm, this, nextTickFunction.getObject());
    }

    return nextTickFunction;
}

static JSValue constructProcessNextTickFn(VM& vm, JSObject* processObject)
{
    JSGlobalObject* lexicalGlobalObject = processObject->globalObject();
    Zig::GlobalObject* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    return uncheckedDowncast<Process>(processObject)->constructNextTickFn(JSC::getVM(globalObject), globalObject);
}

static JSValue constructFeatures(VM& vm, JSObject* processObject)
{
    // {
    //     inspector: true,
    //     debug: false,
    //     uv: true,
    //     ipv6: true,
    //     tls_alpn: true,
    //     tls_sni: true,
    //     tls_ocsp: true,
    //     tls: true,
    //     cached_builtins: [Getter]
    // }
    auto* globalObject = processObject->globalObject();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* object = constructEmptyObject(globalObject);

    // node:inspector serves a CDP endpoint, precise coverage and breakpoint
    // pausing; the long tail of CDP domains (Network, NodeWorker, Target,
    // tracing, DOMStorage, permissions) are not implemented yet.
    putDirectNamed(vm, object, "inspector"_s, jsBoolean(true));
#ifdef BUN_DEBUG
    putDirectNamed(vm, object, "debug"_s, jsBoolean(true));
#else
    putDirectNamed(vm, object, "debug"_s, jsBoolean(false));
#endif
    // lying
    putDirectNamed(vm, object, "uv"_s, jsBoolean(true));

    putDirectNamed(vm, object, "ipv6"_s, jsBoolean(true));
    putDirectNamed(vm, object, "tls_alpn"_s, jsBoolean(true));
    putDirectNamed(vm, object, "tls_sni"_s, jsBoolean(true));
    putDirectNamed(vm, object, "tls_ocsp"_s, jsBoolean(true));
    putDirectNamed(vm, object, "tls"_s, jsBoolean(true));
    putDirectNamed(vm, object, "cached_builtins"_s, jsBoolean(true));
    putDirectNamed(vm, object, "openssl_is_boringssl"_s, jsBoolean(true));
    putDirectNamed(vm, object, "dtls"_s, jsBoolean(Bun__isBuiltinGateOpen(BuiltinGate::Dtls)));
    putDirectNamed(vm, object, "quic"_s, jsBoolean(true));
    putDirectNamed(vm, object, "require_module"_s, jsBoolean(requireModuleMode() != RequireModule::Disabled));
    putDirectNamed(vm, object, "typescript"_s, Bun__Node__NoStripTypes ? jsBoolean(false) : JSValue(jsString(vm, String("transform"_s))));

    RETURN_IF_EXCEPTION(scope, {});
    return object;
}

static uint16_t debugPort = 9229;

// The CLI inspector server binds on the debugger thread; once it is listening
// it reports the resolved port here so process.debugPort reflects it, as in
// Node. https://github.com/nodejs/node/blob/v26.3.0/lib/internal/process/pre_execution.js (updates via the inspector)
extern "C" void Bun__setProcessDebugPort(uint16_t port)
{
    debugPort = port;
}

JSC_DEFINE_CUSTOM_GETTER(processDebugPort, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    return JSC::JSValue::encode(jsNumber(debugPort));
}

JSC_DEFINE_CUSTOM_SETTER(setProcessDebugPort, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue encodedValue, JSC::PropertyName))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = JSValue::decode(encodedValue);

    if (value.isSymbol()) {
        throwTypeError(globalObject, scope, "Cannot convert a Symbol value to a number"_s);
        return false;
    }

    double port = value.toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (std::isnan(port) || std::isinf(port)) {
        port = 0;
    }

    if ((port != 0 && port < 1024) || port > 65535) {
        throwNodeRangeError(globalObject, scope, "process.debugPort must be 0 or in range 1024 to 65535"_s);
        return false;
    }

    debugPort = floor(port);
    return true;
}

JSC_DEFINE_CUSTOM_GETTER(processTitle, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* result = jsString(globalObject->vm(), Bun__Process__getTitle(globalObject).transferToWTFString());
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(result));
}

JSC_DEFINE_CUSTOM_SETTER(setProcessTitle, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, JSC::PropertyName))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::JSObject* thisObject = dynamicDowncast<JSC::JSObject>(JSValue::decode(thisValue));
    JSC::JSString* jsString = dynamicDowncast<JSC::JSString>(JSValue::decode(value));
    if (!thisObject || !jsString) {
        return false;
    }
    WTF::String wtfStr = jsString->value(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    BunString str = Bun::toString(wtfStr);
    Bun__Process__setTitle(globalObject, &str);
    return true;
}

extern "C" std::atomic<uint32_t> Bun__cwdGeneration;

JSValue getCachedCwd(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/lib/internal/bootstrap/switches/does_own_process_state.js#L142-L146
    auto* processObject = defaultGlobalObject(globalObject)->processObject();
    uint32_t generation = Bun__cwdGeneration.load(std::memory_order_acquire);
    if (auto* cached = processObject->cachedCwd(generation)) {
        return cached;
    }

    auto cwd = Bun__Process__getCwd(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSString* cwdStr = uncheckedDowncast<JSString>(JSValue::decode(cwd));
    processObject->setCachedCwd(vm, cwdStr, generation);
    RELEASE_AND_RETURN(scope, cwdStr);
}

extern "C" EncodedJSValue Process__getCachedCwd(JSC::JSGlobalObject* globalObject)
{
    return JSValue::encode(getCachedCwd(globalObject));
}

JSC_DEFINE_HOST_FUNCTION(Process_functionCwd, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    return JSValue::encode(getCachedCwd(globalObject));
}

static const Identifier& cwdName(JSC::VM& vm) { return WebCore::builtinNames(vm).cwdPublicName(); }

ALWAYS_INLINE JSValue Process::cwdProperty()
{
    return m_cwdProperty.get(this, this, cwdName);
}

ALWAYS_INLINE bool Process::isCwdReplaced()
{
    JSValue cwd = cwdProperty();
    if (!cwd)
        return staticPropertiesReified();
    auto* function = dynamicDowncast<JSFunction>(cwd);
    return !function || !function->isHostFunction() || function->nativeFunction() != toTagged(Process_functionCwd);
}

extern "C" JSC::EncodedJSValue Bun__Process__cachedCwdUnlessReplaced(JSC::JSGlobalObject* lexicalGlobalObject)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if (!globalObject->hasProcessObject()) [[unlikely]]
        return {};
    auto* processObject = globalObject->processObject();
    if (processObject->isCwdReplaced())
        return JSValue::encode(jsUndefined());
    return JSValue::encode(processObject->cachedCwd(Bun__cwdGeneration.load(std::memory_order_acquire)));
}

extern "C" JSC::EncodedJSValue Bun__Process__callCwd(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* processObject = defaultGlobalObject(globalObject)->processObject();
    if (!processObject->isCwdReplaced())
        RELEASE_AND_RETURN(scope, JSValue::encode(getCachedCwd(globalObject)));

    JSValue cwd = processObject->cwdProperty();
    // An accessor, an inherited property, or not callable.
    if (!cwd || !cwd.isObject()) [[unlikely]] {
        cwd = processObject->get(globalObject, cwdName(vm));
        RETURN_IF_EXCEPTION(scope, {});
    }
    auto callData = JSC::getCallData(cwd);
    if (callData.type == CallData::Type::None) [[unlikely]] {
        throwTypeError(globalObject, scope, "process.cwd is not a function"_s);
        return {};
    }
    JSValue result = JSC::call(globalObject, cwd, callData, processObject, ArgList());
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(result);
}

#if !OS(WINDOWS)
extern "C" bool CrashHandler__isCrashSignal(int signalNumber);
extern "C" void Bun__willSendSignalToSelf(int signalNumber);

// kill(-1) never reaches the caller, not even when the caller's process group is 1, hence pid < -1.
static bool killReachesThisProcess(int pid, int ownPid)
{
    return pid == ownPid || pid == 0 || (pid < -1 && pid == -getpgrp());
}

// Same as process.abort(). forwardSignal as the disposition means a JS listener owns the signal.
static void bypassCrashHandlerForSelfSentSignal(int pid, int ownPid, int signalNumber)
{
    if (!CrashHandler__isCrashSignal(signalNumber) || !killReachesThisProcess(pid, ownPid))
        return;
    struct sigaction current;
    if (Bun::setSignalAction(signalNumber, nullptr, &current) != 0 || current.sa_sigaction == forwardSignal)
        return;
    restoreDefaultSignalDisposition(signalNumber);
}
#endif

// Whether this kill() is sure to end the process: it reaches the process, with one of the signals a program ends itself
// with, left at its default action. Anything else may leave the process running (ignored by default like SIGWINCH or
// SIGTSTP's stop, ignored because the parent said so, handled outside JS, not a signal at all, a pid that is not us).
static bool selfSentSignalEndsProcess(int pid, int ownPid, int signal)
{
#if OS(WINDOWS)
    // The signals for which Bun__killProcess() terminates the process.
    return (pid == ownPid || !pid) && (signal == SIGINT || signal == SIGTERM || signal == SIGKILL || signal == SIGQUIT);
#else
    if (!killReachesThisProcess(pid, ownPid))
        return false;
    if (signal == SIGKILL)
        return true;
    if (signal != SIGHUP && signal != SIGINT && signal != SIGQUIT && signal != SIGTERM)
        return false;
    // Blocked, it stays pending and the process goes on.
    sigset_t blocked;
    if (pthread_sigmask(SIG_SETMASK, nullptr, &blocked) || sigismember(&blocked, signal))
        return false;
    // The default action, or one of Bun's own handlers, which raise the signal again with the default action: one restores
    // the terminal first, and one is there since a build wrote an executable.
    struct sigaction current;
    if (sigaction(signal, nullptr, &current) || (current.sa_flags & SA_SIGINFO))
        return false;
    return current.sa_handler == SIG_DFL || current.sa_handler == onExitSignal || current.sa_handler == Bun__raiseDefaultAction;
#endif
}

JSC_DEFINE_HOST_FUNCTION(Process_functionReallyKill, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));

    if (callFrame->argumentCount() < 2) {
        throwVMError(globalObject, scope, "Not enough arguments"_s);
        return {};
    }

    int pid = callFrame->argument(0).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    int signal = callFrame->argument(1).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    int ownPid = getpid();
    // Node's Kill binding runs RunAtExit for a self-directed unhandled signal, so flush profiles
    // first. `signalsWithListeners` is mutated only on the main thread; workers never set
    // profiler configs, so skipping the flush there avoids a rehash race.
    if (signal > 0 && (pid == 0 || pid == -1 || pid == ownPid || pid == -ownPid)
        && !(Bun__isMainThreadVM() && signalsWithListeners && signalsWithListeners->contains(signal))) {
        Bun__writeProfilesBeforeSelfKill(selfSentSignalEndsProcess(pid, ownPid, signal));
    }

#if !OS(WINDOWS)
    if (signal == SIGUSR1 && pid != ownPid) [[unlikely]] {
        Bun::Permission::check(globalObject, Bun::Permission::Scope::Inspector);
        RETURN_IF_EXCEPTION(scope, {});
    }
    bypassCrashHandlerForSelfSentSignal(pid, ownPid, signal);
    if (killReachesThisProcess(pid, ownPid))
        Bun__willSendSignalToSelf(signal);
    int result = kill(pid, signal);
    if (result < 0)
        result = -errno;
#else
    if (selfSentSignalEndsProcess(pid, ownPid, signal))
        Bun__restoreWindowsStdio();
    int result = Bun__killProcess(pid, signal);
#endif

    RELEASE_AND_RETURN(scope, JSValue::encode(jsNumber(result)));
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(Process_functionKill, __attribute__((minsize)), (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    auto pid_value = callFrame->argument(0);

    // this is mimicking `if (pid != (pid | 0)) {`
    int pid = pid_value.toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto eql = JSC::JSValue::equal(globalObject, pid_value, jsNumber(pid));
    RETURN_IF_EXCEPTION(scope, {});
    if (!eql) {
        return Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "pid"_s, "number"_s, pid_value);
    }

    JSC::JSValue signalValue = callFrame->argument(1);
    int signal = SIGTERM;
    if (signalValue.isInt32AsAnyInt()) {
        signal = signalValue.asInt32AsAnyInt();
    } else if (signalValue.isNumber() && signalValue.asNumber() == 0) {
        signal = 0;
    } else if (signalValue.toBoolean(globalObject)) {
        loadSignalNumberMap();
        String signalName;
        if (!signalValue.isSymbol()) {
            signalName = signalValue.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
        signal = signalName.isEmpty() ? 0 : signalNameToNumberMap->get(signalName);
        if (!signal)
            return Bun::ERR::UNKNOWN_SIGNAL(scope, globalObject, signalValue);
    }

    auto global = uncheckedDowncast<Zig::GlobalObject>(globalObject);
    auto& vm = JSC::getVM(global);
    JSValue _killFn = global->processObject()->get(globalObject, Identifier::fromString(vm, "_kill"_s));
    RETURN_IF_EXCEPTION(scope, {});
    if (!_killFn.isCallable()) {
        throwTypeError(globalObject, scope, "process._kill is not a function"_s);
        return {};
    }

    JSC::MarkedArgumentBuffer args;
    args.append(jsNumber(pid));
    args.append(jsNumber(signal));
    JSC::CallData callData = JSC::getCallData(_killFn);

    auto result = JSC::profiledCall(globalObject, ProfilingReason::API, _killFn, callData, globalObject->globalThis(), args);
    RETURN_IF_EXCEPTION(scope, {});

    auto err = result.toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (err) {
#if OS(WINDOWS)
        const char* name = Bun__errnoName(err);
#else
        const char* name = Bun__errnoName(-err);
#endif
        auto code = name ? String::fromLatin1(name) : makeString("Unknown system error "_s, err);
        scope.throwException(globalObject, createErrnoException(globalObject, makeString("kill "_s, code), code, "kill"_s, err));
        return {};
    }

    return JSValue::encode(jsBoolean(true));
}

extern "C" bool Bun__Node__ExposeInternals;

JSC_DEFINE_HOST_FUNCTION(Process_functionLoadBuiltinModule, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* zigGlobalObject = uncheckedDowncast<Zig::GlobalObject>(globalObject);
    VM& vm = zigGlobalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue id = callFrame->argument(0);
    if (!id.isString()) {
        return Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "moduleName"_s, "string"_s, id);
    }

    Bun::willRequire(globalObject, id);
    RETURN_IF_EXCEPTION(scope, {});

    String idWtfStr = id.toWTFString(zigGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!Bun__Node__ExposeInternals && idWtfStr.startsWith("internal/"_s))
        return JSValue::encode(jsUndefined());
    BunString idStr = Bun::toString(idWtfStr);

    JSValue fetchResult = Bun::resolveAndFetchBuiltinModule(zigGlobalObject, &idStr);
    RETURN_IF_EXCEPTION(scope, {});
    if (fetchResult) {
        return JSC::JSValue::encode(fetchResult);
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(Process_functionEmitHelper, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    auto* process = zigGlobalObject->processObject();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto emit = process->get(globalObject, Identifier::fromString(vm, "emit"_s));
    RETURN_IF_EXCEPTION(scope, {});
    auto callData = JSC::getCallData(emit);
    if (callData.type == CallData::Type::None) {
        scope.throwException(globalObject, createNotAFunctionError(globalObject, emit));
        return {};
    }
    auto ret = JSC::call(globalObject, emit, callData, process, callFrame);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(ret);
}

static constexpr auto kInternalIpcPrefix = "NODE_"_s;

static bool isInternalIpcMessage(VM& vm, JSValue message)
{
    auto* object = message ? message.getObject() : nullptr;
    if (!object)
        return false;
    JSValue cmd = object->getDirect(vm, WebCore::builtinNames(vm).cmdPublicName());
    if (!cmd || !cmd.isString())
        return false;
    auto cmdString = JSC::asString(cmd)->tryGetValue();
    return cmdString->length() > kInternalIpcPrefix.length() && cmdString->startsWith(kInternalIpcPrefix);
}

extern "C" void Process__emitMessageEvent(Zig::GlobalObject* global, EncodedJSValue value, EncodedJSValue handle)
{
    auto* process = global->processObject();
    auto& vm = JSC::getVM(global);

    JSValue message = JSValue::decode(value);
    auto ident = isInternalIpcMessage(vm, message) ? WebCore::builtinNames(vm).internalMessagePublicName() : vm.propertyNames->message;

    if (process->wrapped().hasEventListeners(ident)) {
        JSC::MarkedArgumentBuffer args;
        args.append(message);
        args.append(JSValue::decode(handle));
        if (ident == vm.propertyNames->message)
            process->willEmitMessage();
        process->wrapped().emit(ident, args);
    } else if (ident == vm.propertyNames->message) {
        process->addPendingMessage(global, message, JSValue::decode(handle));
    }
}

extern "C" void Process__emitDisconnectEvent(Zig::GlobalObject* global)
{
    auto* process = global->processObject();
    process->dropPendingMessages();
    if (process->holdDisconnect())
        return;
    auto& vm = JSC::getVM(global);
    auto ident = Identifier::fromString(vm, "disconnect"_s);
    // When the parent closes the channel, Node.js calls process.disconnect(), which the program may have replaced.
    if (JSValue disconnect = process->getDirect(vm, ident); disconnect && !process->m_disconnectWasCalled) {
        if (auto callData = JSC::getCallData(disconnect); callData.type != CallData::Type::None) {
            SetForScope isDisconnecting(process->m_isDisconnectingForParent, true);
            NakedPtr<JSC::Exception> exception;
            JSC::call(global, disconnect, callData, process, ArgList(), exception);
            if (exception) [[unlikely]] {
                Bun__reportUnhandledError(global, JSValue::encode(exception.get()));
                return;
            }
        }
    }
    if (process->wrapped().hasEventListeners(ident)) {
        JSC::MarkedArgumentBuffer args;
        process->wrapped().emit(ident, args);
    }
}

static bool isConnectedToParent(Zig::GlobalObject* global)
{
    return JSC::callRemovable<Bun::Feature::Ipc, JSC::RemovedFeatureStub::ReturnDefault, Bun__GlobalObject__connectedIPC>(global);
}

void Process::addPendingMessage(Zig::GlobalObject* global, JSValue message, JSValue handle)
{
    if (m_tasksLeftInFlush || wrapped().didRemoveAllNewListeners || !isConnectedToParent(global) || Bun__isClusterWorkerYetToBeSetUp(global))
        return;
    Locker locker { cellLock() };
    m_pendingMessages.append({ WriteBarrier<Unknown>(vm(), this, message) });
    m_pendingMessages.append({ WriteBarrier<Unknown>(vm(), this, handle) });
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionFlushPendingMessages, (JSGlobalObject * globalObject, CallFrame*))
{
    auto* global = defaultGlobalObject(globalObject);
    global->processObject()->flushPendingMessages(global);
    return JSValue::encode(jsUndefined());
}

// Node.js does this from a 'newListener' listener: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/child_process.js#L772-L788
void Process::schedulePendingMessages(Zig::GlobalObject* global)
{
    m_nextReadIsFlush = JSC::callRemovable<Bun::Feature::Ipc, JSC::RemovedFeatureStub::ReturnDefault, Bun__isProcessIPCReadOverdue>(global, Bun::hasCompiledModules());
    if (m_nextReadIsFlush) {
        wrapped().scriptExecutionContext()->postTaskAfterYield([](ScriptExecutionContext& context) {
            defaultGlobalObject(context.globalObject())->processObject()->m_nextReadIsFlush = false;
        });
    }
    if ((m_pendingMessages.isEmpty() && m_heldChannelMessages.isEmpty()) || wrapped().didRemoveAllNewListeners)
        return;
    queueNextTick(global, JSFunction::create(vm(), global, 0, String(), jsFunctionFlushPendingMessages, ImplementationVisibility::Private), JSValue());
}

// All of them, even past a once() listener.
void Process::flushPendingMessages(Zig::GlobalObject* global)
{
    auto& vm = JSC::getVM(global);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!wrapped().hasEventListeners(vm.propertyNames->message) || !isConnectedToParent(global))
        return;
    if (!m_heldChannelMessages.isEmpty())
        m_tasksLeftInFlush = m_heldChannelMessages.size() / 2 + 1;
    while (!m_pendingMessages.isEmpty()) {
        MarkedArgumentBuffer args;
        {
            Locker locker { cellLock() };
            args.append(m_pendingMessages.takeFirst().value.get());
            args.append(m_pendingMessages.takeFirst().value.get());
        }
        wrapped().emit(vm.propertyNames->message, args);
        RETURN_IF_EXCEPTION(scope, );
    }
}

void Process::willEmitMessage()
{
    if (!std::exchange(m_nextReadIsFlush, false)) [[likely]]
        return;
    m_tasksLeftInFlush = m_heldChannelMessages.size() / 2 + 1;
    if (m_holdsChannelEvents)
        return;
    wrapped().scriptExecutionContext()->postTask([](ScriptExecutionContext& context) {
        defaultGlobalObject(context.globalObject())->processObject()->m_tasksLeftInFlush = 0;
    });
}

void Process::dropPendingMessages()
{
    Locker locker { cellLock() };
    m_pendingMessages.clear();
}

void Process::openChannelToParent(Zig::GlobalObject* global)
{
    // An executable holds what a channel runs only if its program names one.
    if (Bun::hasCompiledModules() || JSC::isFeatureRemoved(Bun::Feature::ProcessIpc))
        return;
    m_holdsChannelEvents = true;
    JSC::callRemovable<Bun::Feature::Ipc, JSC::RemovedFeatureStub::ReturnDefault, Bun__openProcessIPCIfValid>(global);
}

bool Process::holdMessage(JSValue message, JSValue fd)
{
    if (!m_holdsChannelEvents) [[likely]]
        return false;
    // An 'internalMessage' does not wait for a 'message' listener.
    if (isInternalIpcMessage(vm(), fd.isUndefined() ? message : asObject(message)->getDirect(vm(), Identifier::fromString(vm(), "msg"_s))))
        return false;
    Locker locker { cellLock() };
    m_heldChannelMessages.append({ WriteBarrier<Unknown>(vm(), this, message) });
    m_heldChannelMessages.append({ WriteBarrier<Unknown>(vm(), this, fd) });
    return true;
}

extern "C" bool Process__holdMessage(Zig::GlobalObject* global, EncodedJSValue message, EncodedJSValue fd)
{
    return global->processObject()->holdMessage(JSValue::decode(message), JSValue::decode(fd));
}

// One event a task, so that ticks and microtasks run between them as they do between the messages of a read.
void Process::releaseChannelEvents()
{
    if (!m_holdsChannelEvents) [[likely]]
        return;
    wrapped().scriptExecutionContext()->postTask([](ScriptExecutionContext& context) {
        auto* global = defaultGlobalObject(context.globalObject());
        auto* process = global->processObject();
        if (process->m_tasksLeftInFlush)
            process->m_tasksLeftInFlush--;
        if (process->m_heldChannelMessages.isEmpty()) {
            process->m_holdsChannelEvents = false;
            if (std::exchange(process->m_heldDisconnect, false))
                Process__emitDisconnectEvent(global);
            return;
        }
        JSValue message, fd;
        {
            Locker locker { process->cellLock() };
            message = process->m_heldChannelMessages.takeFirst().value.get();
            fd = process->m_heldChannelMessages.takeFirst().value.get();
        }
        process->releaseChannelEvents();
        JSC::callRemovable<Bun::Feature::Ipc, JSC::RemovedFeatureStub::ReturnDefault, Bun__deliverHeldIPCMessage>(global, JSValue::encode(message), JSValue::encode(fd));
    });
}

extern "C" void Process__emitMemoryPressureEvent(Zig::GlobalObject* global, int level)
{
    auto* process = global->processObject();
    auto& vm = JSC::getVM(global);
    auto ident = Identifier::fromString(vm, "memoryPressure"_s);
    if (process->wrapped().hasEventListeners(ident)) {
        JSC::MarkedArgumentBuffer args;
        // Level values match NOTE_MEMORYSTATUS_PRESSURE_WARN (2) / _CRITICAL (4).
        args.append(jsString(vm, level == 2 ? String("warning"_s) : String("critical"_s)));
        process->wrapped().emit(ident, args);
    }
}

extern "C" void Process__emitErrorEvent(Zig::GlobalObject* global, EncodedJSValue value)
{
    auto* process = global->processObject();
    auto& vm = JSC::getVM(global);
    JSC::MarkedArgumentBuffer args;
    args.append(JSValue::decode(value));
    auto errorMonitor = vm.symbolRegistry().symbolForKey("events.errorMonitor"_s);
    for (const auto& event : { Identifier::fromUid(vm, errorMonitor.ptr()), vm.propertyNames->error }) {
        if (process->wrapped().hasEventListeners(event))
            process->wrapped().emit(event, args);
    }
}

/* Source for Process.lut.h
@begin processObjectTable
  _eval                            processGetEval                                      CustomAccessor
  _getActiveHandles                Process_functionGetActiveHandles                    Function 0
  _getActiveRequests               Process_functionGetActiveRequests                   Function 0
  _kill                            Process_functionReallyKill                          Function 2
  _linkedBinding                   Process_functionLinkedBinding                       Function 1
  _preload_modules                 Process_stubEmptyArray                              PropertyCallback
  _rawDebug                        constructRawDebug                                   PropertyCallback
  _tickCallback                    Process_stubEmptyFunction                           Function 0
  abort                            Process_functionAbort                               Function 1
  addUncaughtExceptionCaptureCallback Process_addUncaughtExceptionCaptureCallback      Function 1
  allowedNodeEnvironmentFlags      constructAllowedNodeEnvironmentFlags                PropertyCallback
  loadEnvFile                      constructLoadEnvFile                                PropertyCallback
  finalization                     constructFinalization                               PropertyCallback
  arch                             constructArch                                       PropertyCallback
  argv                             constructArgv                                       PropertyCallback
  argv0                            constructArgv0                                      PropertyCallback
  assert                           Process_functionAssert                              Function 1
  availableMemory                  Process_availableMemory                             Function 0
  binding                          Process_functionBinding                             Function 1
  browser                          constructBrowser                                    PropertyCallback
  channel                          constructProcessChannel                             PropertyCallback
  chdir                            Process_functionChdir                               Function 1
  config                           constructProcessConfigObject                        PropertyCallback
  connected                        processConnected                                    CustomAccessor
  constrainedMemory                Process_functionConstrainedMemory                   Function 0
  cpuUsage                         Process_functionCpuUsage                            Function 1
  threadCpuUsage                   Process_functionThreadCpuUsage                      Function 1
  cwd                              Process_functionCwd                                 Function 1
  debugPort                        processDebugPort                                    CustomAccessor
  disconnect                       constructProcessDisconnect                          PropertyCallback
  dlopen                           Process_functionDlopen                              Function 0
  emitWarning                      Process_emitWarning                                 Function 1
  env                              constructEnv                                        PropertyCallback
  execArgv                         constructExecArgv                                   PropertyCallback
  execPath                         constructExecPath                                   PropertyCallback
  execve                           Process_functionExecve                              Function 3
  exit                             Process_functionExit                                Function 1
  exitCode                         processExitCode                                     CustomAccessor|DontDelete
  _fatalException                  Process_functionFatalException                      Function 1
  features                         constructFeatures                                   PropertyCallback
  getActiveResourcesInfo           Process_functionGetActiveResourcesInfo              Function 0
  getBuiltinModule                 Process_functionLoadBuiltinModule                   Function 1
  hasUncaughtExceptionCaptureCallback Process_hasUncaughtExceptionCaptureCallback      Function 0
  hrtime                           constructProcessHrtimeObject                        PropertyCallback
  isBun                            constructIsBun                                      PropertyCallback
  kill                             Process_functionKill                                Function 2
  mainModule                       constructMainModuleProperty                         PropertyCallback
  memoryUsage                      constructMemoryUsage                                PropertyCallback
  moduleLoadList                   constructModuleLoadList                             PropertyCallback
  nextTick                         constructProcessNextTickFn                          PropertyCallback
  openStdin                        Process_functionOpenStdin                           Function 0
  pid                              constructPid                                        PropertyCallback
  platform                         constructPlatform                                   PropertyCallback
  ppid                             processPpid                                         CustomAccessor
  reallyExit                       Process_functionReallyExit                          Function 1
  ref                              Process_ref                                         Function 1
  release                          constructProcessReleaseObject                       PropertyCallback
  report                           constructProcessReportObject                        PropertyCallback
  resourceUsage                    Process_functionResourceUsage                       Function 0
  revision                         constructRevision                                   PropertyCallback
  send                             constructProcessSend                                PropertyCallback
  setSourceMapsEnabled             Process_setSourceMapsEnabled                           Function 1
  setUncaughtExceptionCaptureCallback Process_setUncaughtExceptionCaptureCallback      Function 1
  sourceMapsEnabled                processSourceMapsEnabled                            CustomAccessor|ReadOnly
  stderr                           constructStderr                                     PropertyCallback
  stdin                            constructStdin                                      PropertyCallback
  stdout                           constructStdout                                     PropertyCallback
  title                            processTitle                                        CustomAccessor
  umask                            Process_functionUmask                               Function 1
  unref                            Process_unref                                       Function 1
  uptime                           Process_functionUptime                              Function 1
  version                          constructVersion                                    PropertyCallback
  versions                         constructVersions                                   PropertyCallback

#if !OS(WINDOWS)
  getegid                          Process_functiongetegid                             Function 0
  geteuid                          Process_functiongeteuid                             Function 0
  getgid                           Process_functiongetgid                              Function 0
  getgroups                        Process_functiongetgroups                           Function 0
  getuid                           Process_functiongetuid                              Function 0

  setegid                          Process_functionsetegid                             Function 1
  seteuid                          Process_functionseteuid                             Function 1
  setgid                           Process_functionsetgid                              Function 1
  setgroups                        Process_functionsetgroups                           Function 1
  initgroups                       Process_functioninitgroups                          Function 2
  setuid                           Process_functionsetuid                              Function 1
#endif
@end
*/
#include "BunProcess.lut.h"

const JSC::ClassInfo Process::s_info
    = { "Process"_s, &Base::s_info, &processObjectTable, nullptr,
          CREATE_METHOD_TABLE(Process) };

void Process::finishCreation(JSC::VM& vm)
{
    Base::finishCreation(vm);

    // Before the hook below: onDidChangeListeners loads the signal tables on any add.
    installDefaultWarningListener(vm);
    wrapped().onDidChangeListener = &onDidChangeListeners;

    m_cpuUsageStructure.initLater([](const JSC::LazyProperty<Process, JSC::Structure>::Initializer& init) {
        init.set(constructCPUUsageStructure(init.vm, init.owner->globalObject()));
    });

    m_resourceUsageStructure.initLater([](const JSC::LazyProperty<Process, JSC::Structure>::Initializer& init) {
        init.set(constructResourceUsageStructure(init.vm, init.owner->globalObject()));
    });

    m_memoryUsageStructure.initLater([](const JSC::LazyProperty<Process, JSC::Structure>::Initializer& init) {
        init.set(constructMemoryUsageStructure(init.vm, init.owner->globalObject()));
    });

    m_bindingUV.initLater([](const JSC::LazyProperty<Process, JSC::JSObject>::Initializer& init) {
        init.set(Bun::ProcessBindingUV::create(init.vm, init.owner->globalObject()));
    });
    m_bindingNatives.initLater([](const JSC::LazyProperty<Process, JSC::JSObject>::Initializer& init) {
        init.set(Bun::ProcessBindingNatives::create(init.vm, ProcessBindingNatives::createStructure(init.vm, init.owner->globalObject())));
    });
    m_emitHelperFunction.initLater([](const JSC::LazyProperty<Process, JSFunction>::Initializer& init) {
        init.set(JSFunction::create(init.vm, init.owner->globalObject(), 2, "emit"_s, Process_functionEmitHelper, ImplementationVisibility::Private));
    });

    putDirect(vm, vm.propertyNames->toStringTagSymbol, jsString(vm, String("process"_s)), 0);
    putDirect(vm, Identifier::fromString(vm, "_exiting"_s), jsBoolean(false), 0);
    if (isBunTest)
        putDirectCustomAccessor(vm, Identifier::fromString(vm, "mainModule"_s), CustomGetterSetter::create(vm, processMainModuleOfTestFile, setProcessMainModuleOfTestFile), PropertyAttribute::CustomAccessor | 0);

    // Node only has these on the main thread; a worker_threads Worker's process lacks them.
    if (!WebCore::clientData(vm)->isNodeWorkerVM()) {
        putDirectNativeFunction(vm, globalObject(), Identifier::fromString(vm, "_debugEnd"_s), 0, Process_functionDebugEnd, ImplementationVisibility::Public, NoIntrinsic, 0);
        putDirectNativeFunction(vm, globalObject(), Identifier::fromString(vm, "_debugProcess"_s), 0, Process_functionDebugProcess, ImplementationVisibility::Public, NoIntrinsic, 0);
        putDirectNativeFunction(vm, globalObject(), Identifier::fromString(vm, "_startProfilerIdleNotifier"_s), 0, Process_stubEmptyFunction, ImplementationVisibility::Public, NoIntrinsic, 0);
        putDirectNativeFunction(vm, globalObject(), Identifier::fromString(vm, "_stopProfilerIdleNotifier"_s), 0, Process_stubEmptyFunction, ImplementationVisibility::Public, NoIntrinsic, 0);
    }

    // Node's addReadOnlyProcessAlias: read-only so `process.noDeprecation = false`
    // is ignored, but a per-Process property — a Worker must not flip the main
    // thread. Unflagged it stays an ordinary undefined slot user code can set.
    constexpr unsigned readOnlyAlias = JSC::PropertyAttribute::ReadOnly | 0;
    auto warningOptions = WarningOptions::of(defaultGlobalObject(globalObject()));
    if (warningOptions.traceWarnings)
        putDirect(vm, Identifier::fromString(vm, "traceProcessWarnings"_s), jsBoolean(true), readOnlyAlias);
    if (warningOptions.traceDeprecation)
        putDirect(vm, Identifier::fromString(vm, "traceDeprecation"_s), jsBoolean(true), readOnlyAlias);
    if (warningOptions.throwDeprecation)
        putDirect(vm, Identifier::fromString(vm, "throwDeprecation"_s), jsBoolean(true), readOnlyAlias);
    if (warningOptions.noDeprecation)
        putDirect(vm, Identifier::fromString(vm, "noDeprecation"_s), jsBoolean(true), readOnlyAlias);
    if (warningOptions.pendingDeprecation)
        putDirect(vm, Identifier::fromString(vm, "pendingDeprecation"_s), jsBoolean(true), readOnlyAlias);
    if (warningOptions.noWarnings)
        putDirect(vm, Identifier::fromString(vm, "noProcessWarnings"_s), jsBoolean(true), readOnlyAlias);
}

} // namespace Bun
