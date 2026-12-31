// https://github.com/nodejs/node/blob/v26.12.1/src/node_ffi.cc, src/ffi/data.cc and src/ffi/types.cc
#include "NodeFFI.h"

#include "ZigGlobalObject.h"

#if defined(BUN_DISABLE_FFI)

JSC::JSValue Bun::createNodeFFIBinding(Zig::GlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSC::throwTypeError(globalObject, scope, "node:ffi: this build of Bun does not call native functions"_s);
    return {};
}

#else

#include "BunClientData.h"
#include "BunPermission.h"
#include "BunProcess.h"
#include "BunString.h"
#include "ErrorCode.h"
#include "JSBuffer.h"
#include "JSBufferEncodingType.h"
#include "NodeExeImportsWindows.h"
#include "NodeValidator.h"
#include "ObjectBindings.h"
#include <JavaScriptCore/CustomGetterSetter.h>
#include <JavaScriptCore/FFICallbackThunk.h>
#include <JavaScriptCore/FFIConversions.h>
#include <JavaScriptCore/FFIStubs.h>
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/JSArrayBuffer.h>
#include <JavaScriptCore/JSArrayBufferViewInlines.h>
#include <JavaScriptCore/JSBigIntInlines.h>
#include <JavaScriptCore/JSFFIFunction.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSSetInlines.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/LazyClassStructureInlines.h>
#include <JavaScriptCore/Lookup.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/PropertyNameArray.h>
#include <JavaScriptCore/WeakInlines.h>
#include <wtf/Deque.h>
#include <wtf/FileSystem.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>
#include <wtf/UnalignedAccess.h>
#include <wtf/text/MakeString.h>

#if !OS(WINDOWS)
#include <dlfcn.h>
#include <limits.h>
#include <unistd.h>
#endif

extern "C" void* Bun__VirtualMachine__uvLoop(void* bunVM);
extern "C" void* Bun__FFI__replaceSignalFunction(void* function);
extern "C" void JSC__JSGlobalObject__queueMicrotaskCallback(Zig::GlobalObject*, void*, void (*)(void*));
#if OS(WINDOWS)
extern "C" HMODULE Bun__LoadLibraryBunString(BunString*);
#endif

namespace Bun {

using namespace JSC;
using FFI::Type;

// ---- The loader: uv_dlopen(), uv_dlsym(), uv_dlclose()

#if OS(WINDOWS)

__attribute__((minsize)) static String loaderError(DWORD code, const String& path)
{
    LPWSTR buffer = nullptr;
    auto format = [&](DWORD language) {
        return FormatMessageW(FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, nullptr, code, language, reinterpret_cast<LPWSTR>(&buffer), 0, nullptr);
    };
    DWORD length = format(MAKELANGID(LANG_ENGLISH, SUBLANG_ENGLISH_US));
    if (!length)
        length = format(0);
    if (!length)
        return makeString("error: "_s, static_cast<int32_t>(code));
    String message(std::span { reinterpret_cast<const char16_t*>(buffer), length });
    LocalFree(buffer);
    return code == ERROR_BAD_EXE_FORMAT ? makeStringByReplacingAll(message, "%1"_s, path) : message;
}

static void unloadLibrary(void* handle)
{
    NodeExeImports::forget(static_cast<HMODULE>(handle));
    FreeLibrary(static_cast<HMODULE>(handle));
}

__attribute__((minsize)) static std::expected<void*, String> loadLibrary(const String& path, bool)
{
    BunString string = Bun::toString(path);
    NodeExeImports::Scope nodeExeImports;
    HMODULE handle = Bun__LoadLibraryBunString(&string);
    if (!handle)
        return std::unexpected<String>(loaderError(GetLastError(), path));
    if (String unresolved = nodeExeImports.unresolvedImportError(handle); !unresolved.isNull()) {
        unloadLibrary(handle);
        return std::unexpected<String>(WTF::move(unresolved));
    }
    return handle;
}

__attribute__((minsize)) static std::expected<void*, String> findSymbol(void* handle, const char* name)
{
    if (auto address = GetProcAddress(static_cast<HMODULE>(handle), name))
        return reinterpret_cast<void*>(address);
    return std::unexpected<String>(loaderError(GetLastError(), String()));
}

#else

__attribute__((minsize)) static String loaderError(const char* message)
{
    return String::fromUTF8ReplacingInvalidSequences(byteCast<char8_t>(unsafeSpan(message)));
}

static void unloadLibrary(void* handle)
{
    dlclose(handle);
}

extern "C" bool Bun__canLoadLibrary(const char*);

// A null path is the process itself.
__attribute__((minsize)) static std::expected<void*, String> loadLibrary(const String& path, [[maybe_unused]] bool isEmbedded)
{
    UTF8CString utf8 = path.length() < PATH_MAX ? makeUTF8CString(path) : UTF8CString();
    if (path.length() >= PATH_MAX || utf8.length() >= PATH_MAX) [[unlikely]]
        return std::unexpected<String>("File name too long"_s);
    if (!path.isNull() && !Bun__canLoadLibrary(utf8.legacyCStringPointer())) [[unlikely]]
        return std::unexpected<String>("The path of a library must be absolute under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set"_s);
#if OS(LINUX)
    if (String error = path.isNull() || isEmbedded ? String() : glibcOnMuslError(path, utf8); !error.isNull()) [[unlikely]]
        return std::unexpected<String>(WTF::move(error));
#endif
    if (void* handle = dlopen(path.isNull() ? nullptr : utf8.legacyCStringPointer(), RTLD_LAZY))
        return handle;
    const char* message = dlerror();
    return std::unexpected<String>(message ? loaderError(message) : String("no error"_s));
}

__attribute__((minsize)) static std::expected<void*, String> findSymbol(void* handle, const char* name)
{
    dlerror();
    void* address = dlsym(handle, name);
    if (const char* message = address ? nullptr : dlerror())
        return std::unexpected<String>(loaderError(message));
    return address ? Bun__FFI__replaceSignalFunction(address) : nullptr;
}

#endif

__attribute__((minsize)) static void removeFileAndParentDirectory(const String& path)
{
#if OS(WINDOWS)
    if (FileSystem::deleteFile(path.impl()))
        FileSystem::deleteEmptyDirectory(FileSystem::parentPath(path.impl()).get());
#else
    // With musl, what libstdc++.so allocates for FileSystem::parentPath() is freed by another allocator.
    if (!unlink(makeUTF8CString(path).legacyCStringPointer()))
        rmdir(makeUTF8CString(path.left(path.reverseFind('/'))).legacyCStringPointer());
#endif
}

// No thread gets that of another one.
static uint64_t currentThreadIdentifier()
{
    static constinit std::atomic<uint64_t> last { 0 };
    static constinit thread_local uint64_t identifier { 0 };
    if (!identifier) [[unlikely]]
        identifier = ++last;
    return identifier;
}

static Lock closedLibrariesLock;

// Closed while native code was below the script on the stack, and that can be their own. They stay loaded if the thread ends first.
static Vector<std::pair<uint64_t, void*>>& closedLibraries() WTF_REQUIRES_LOCK(closedLibrariesLock)
{
    static NeverDestroyed<Vector<std::pair<uint64_t, void*>>> libraries;
    return libraries;
}

static void* takeClosedLibrary()
{
    Locker locker { closedLibrariesLock };
    void* handle = nullptr;
    closedLibraries().removeFirstMatching([&](auto& library) {
        return library.first == currentThreadIdentifier() && (handle = library.second);
    });
    return handle;
}

static constinit thread_local void* libraryBeingUnloaded { nullptr };

// A handle that a finalizer reopens is invalid once the unload in progress ends.
static bool mustUnloadInFinalizer([[maybe_unused]] void* handle)
{
#if defined(__GLIBC__)
    // Dependencies go too, and glibc unmaps nothing before the finalizers have returned.
    return libraryBeingUnloaded;
#else
    return libraryBeingUnloaded == handle;
#endif
}

static void unloadClosedLibraries()
{
    // A finalizer of a library can call back, and the callback can close another one.
    while (void* handle = takeClosedLibrary()) {
        SetForScope isUnloading(libraryBeingUnloaded, handle);
        unloadLibrary(handle);
    }
}

static void unloadClosedLibrariesSoon(VM& vm)
{
    JSC__JSGlobalObject__queueMicrotaskCallback(defaultGlobalObject(), &vm, [](void* context) {
        auto& vm = *static_cast<VM*>(context);
        if (!FFI::CallbackEntryScope::isActive(vm))
            return unloadClosedLibraries();
        vm.whenIdle([&vm] {
            unloadClosedLibrariesSoon(vm);
        });
    });
}

// ---- Validation

static bool throwIfContainsNullBytes(JSGlobalObject* globalObject, ThrowScope& scope, StringView value, auto... label)
{
    if (!value.contains(static_cast<char16_t>(0))) [[likely]]
        return false;
    throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString(label..., " must not contain null bytes"_s));
    return true;
}

// Messages quote names, and have to fit in a string.
static bool throwIfInvalidName(JSGlobalObject* globalObject, ThrowScope& scope, StringView name, auto... label)
{
    if (name.length() <= 16 * MB) [[likely]]
        return throwIfContainsNullBytes(globalObject, scope, name, label...);
    throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString(label..., " is too long"_s));
    return true;
}

static EncodedJSValue throwLibraryClosed(JSGlobalObject* globalObject, ThrowScope& scope)
{
    return throwError(globalObject, scope, ErrorCode::ERR_FFI_LIBRARY_CLOSED, "Library is closed"_s);
}

static ASCIILiteral describe(Type type)
{
    switch (type) {
    case Type::Int8:
        return "an int8"_s;
    case Type::Uint8:
        return "a uint8"_s;
    case Type::Int16:
        return "an int16"_s;
    case Type::Uint16:
        return "a uint16"_s;
    case Type::Int32:
        return "an int32"_s;
    case Type::Uint32:
        return "a uint32"_s;
    case Type::Int64:
        return "an int64"_s;
    case Type::Uint64:
        return "a uint64"_s;
    case Type::Float:
        return "a float"_s;
    case Type::Double:
        return "a double"_s;
    case Type::Pointer:
        return "a buffer, an ArrayBuffer, a string, or a bigint"_s;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

__attribute__((minsize)) static void throwCallError(JSGlobalObject* globalObject, FFI::StrictError error, const FFI::Signature& signature, unsigned detail)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto throwArgumentError = [&](auto... text) {
        throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString("Argument "_s, detail, text...));
    };
    switch (error) {
    case FFI::StrictError::Closed:
        throwLibraryClosed(globalObject, scope);
        return;
    case FFI::StrictError::ArgumentCount:
        throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString("Invalid argument count: expected "_s, signature.argumentCount(), ", got "_s, detail));
        return;
    case FFI::StrictError::InvalidValue:
        return throwArgumentError(" must be "_s, describe(signature.argumentType(detail)));
    case FFI::StrictError::PointerOutOfRange:
        return throwArgumentError(" must be a non-negative pointer bigint"_s);
    case FFI::StrictError::DetachedView:
        return throwArgumentError(" is an ArrayBufferView backed by a detached ArrayBuffer"_s);
    case FFI::StrictError::DetachedBuffer:
        return throwArgumentError(" is a detached ArrayBuffer"_s);
    case FFI::StrictError::NullInString:
        return throwArgumentError(" must not contain null bytes"_s);
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static std::optional<uint64_t> validatedPointer(JSGlobalObject* globalObject, ThrowScope& scope, JSValue value, ASCIILiteral label)
{
    if (!value.isBigInt()) [[unlikely]] {
        throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, makeString("The "_s, label, " must be a bigint"_s));
        return std::nullopt;
    }
    const JSBigInt* bigInt = value.asHeapBigInt();
    if (bigInt->sign() || bigInt->length() > 1) [[unlikely]] {
        throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString("The "_s, label, " must be a non-negative bigint"_s));
        return std::nullopt;
    }
    return bigInt->length() ? bigInt->digits().front() : 0;
}

static std::optional<uint64_t> validatedSize(JSGlobalObject* globalObject, ThrowScope& scope, JSValue value, ASCIILiteral label)
{
    if (value.isUInt32()) [[likely]]
        return value.asUInt32();
    if (!value.isNumber()) {
        throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, makeString("The "_s, label, " must be a number"_s));
        return std::nullopt;
    }
    double size = value.asNumber();
    if (!std::isfinite(size) || size < 0 || std::floor(size) != size) {
        throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString("The "_s, label, " must be a non-negative integer"_s));
        return std::nullopt;
    }
    if (size > maxSafeInteger()) {
        throwError(globalObject, scope, ErrorCode::ERR_OUT_OF_RANGE, makeString("The "_s, label, " is too large"_s));
        return std::nullopt;
    }
    return static_cast<uint64_t>(size);
}

static bool fitsAddressRange(uint64_t address, uint64_t offset, uint64_t length)
{
    constexpr uint64_t last = std::numeric_limits<uintptr_t>::max();
    return offset <= last - address && (!length || length - 1 <= last - (address + offset));
}

static JSValue pointerToBigInt(JSGlobalObject* globalObject, const void* pointer)
{
    return JSBigInt::createFrom(globalObject, static_cast<uint64_t>(reinterpret_cast<uintptr_t>(pointer)));
}

// ---- Signatures

#if CPU(ARM64) && !OS(DARWIN) && !OS(WINDOWS)
static constexpr Type charType = Type::Uint8;
#else
static constexpr Type charType = Type::Int8;
#endif

static std::optional<Type> typeFromName(JSGlobalObject* globalObject, ThrowScope& scope, StringView name)
{
    static constexpr std::pair<ASCIILiteral, Type> types[] = {
        { "void"_s, Type::Void },
        { "char"_s, charType },
        { "int8"_s, Type::Int8 },
        { "i8"_s, Type::Int8 },
        { "uint8"_s, Type::Uint8 },
        { "u8"_s, Type::Uint8 },
        { "bool"_s, Type::Uint8 },
        { "int16"_s, Type::Int16 },
        { "i16"_s, Type::Int16 },
        { "uint16"_s, Type::Uint16 },
        { "u16"_s, Type::Uint16 },
        { "int32"_s, Type::Int32 },
        { "i32"_s, Type::Int32 },
        { "uint32"_s, Type::Uint32 },
        { "u32"_s, Type::Uint32 },
        { "int64"_s, Type::Int64 },
        { "i64"_s, Type::Int64 },
        { "uint64"_s, Type::Uint64 },
        { "u64"_s, Type::Uint64 },
        { "float32"_s, Type::Float },
        { "f32"_s, Type::Float },
        { "float"_s, Type::Float },
        { "float64"_s, Type::Double },
        { "f64"_s, Type::Double },
        { "double"_s, Type::Double },
        { "pointer"_s, Type::Pointer },
        { "string"_s, Type::Pointer },
        { "buffer"_s, Type::Pointer },
        { "arraybuffer"_s, Type::Pointer },
        { "function"_s, Type::Pointer },
        { "ptr"_s, Type::Pointer },
        { "str"_s, Type::Pointer },
    };
    for (auto [typeName, type] : types) {
        if (name == typeName)
            return type;
    }
    throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString("Unsupported FFI type: "_s, name));
    return std::nullopt;
}

struct ParsedSignature {
    Vector<Type, 8> arguments;
    Type returnType { Type::Void };

    bool hasSameTypes(const ParsedSignature& other) const { return returnType == other.returnType && arguments == other.arguments; }
};

__attribute__((minsize)) static ParsedSignature parseSignature(JSGlobalObject* globalObject, StringView name, JSObject* signature)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    bool hasReturn = signature->hasProperty(globalObject, JSC::Identifiers::returnAtom());
    RETURN_IF_EXCEPTION(scope, {});
    bool hasArguments = signature->hasProperty(globalObject, JSC::Identifiers::argumentsAtom());
    RETURN_IF_EXCEPTION(scope, {});

    ParsedSignature parsed;
    auto parseType = [&](JSValue value, auto... label) -> std::optional<Type> {
        if (!value.isString()) {
            throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, makeString(label..., " must be a string"_s));
            return std::nullopt;
        }
        auto typeName = asString(value)->view(globalObject);
        if (scope.exception() || throwIfInvalidName(globalObject, scope, typeName, label...))
            return std::nullopt;
        return typeFromName(globalObject, scope, typeName);
    };

    if (hasReturn) {
        JSValue value = signature->get(globalObject, JSC::Identifiers::returnAtom());
        RETURN_IF_EXCEPTION(scope, {});
        auto type = parseType(value, "Return value type of function "_s, name);
        RETURN_IF_EXCEPTION(scope, {});
        parsed.returnType = *type;
    }

    if (hasArguments) {
        JSValue value = signature->get(globalObject, JSC::Identifiers::argumentsAtom());
        RETURN_IF_EXCEPTION(scope, {});
        auto* arguments = dynamicDowncast<JSArray>(value);
        if (!arguments) {
            throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, makeString("Arguments list of function "_s, name, " must be an array"_s));
            return {};
        }
        for (unsigned i = 0, length = arguments->length(); i < length; ++i) {
            JSValue argument = arguments->getIndex(globalObject, i);
            RETURN_IF_EXCEPTION(scope, {});
            auto type = parseType(argument, "Argument "_s, i, " of function "_s, name);
            RETURN_IF_EXCEPTION(scope, {});
            if (*type == Type::Void) {
                throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString("Argument "_s, i, " of function "_s, name, " must not be 'void'; use an empty array for no-argument functions"_s));
                return {};
            }
            parsed.arguments.append(*type);
        }
    }
    return parsed;
}

// libffi has no such limit.
static bool throwIfTooManyArguments(JSGlobalObject* globalObject, ThrowScope& scope, StringView name, const ParsedSignature& signature)
{
    if (signature.arguments.size() <= FFI::Signature::maxArguments) [[likely]]
        return false;
    throwError(globalObject, scope, ErrorCode::ERR_FFI_CALL_FAILED, makeString("Function "_s, name, " has "_s, signature.arguments.size(), " arguments, but at most "_s, FFI::Signature::maxArguments, " are supported"_s));
    return true;
}

// ---- DynamicLibrary

class JSDynamicLibrary;

// Native code may call `address` at any time, so neither the entry point nor this is ever freed.
struct Callback {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(Callback);

    static Callback* tryCreate(FFI::Signature&);
    // A call does nothing from now on.
    void disable();
    // The program is done with the address.
    void recycle();

    FFI::Signature& signature;
    void* address { nullptr };
    // Of the thread that may call, and that alone uses what follows. Zero while disabled.
    std::atomic<uint64_t> threadIdentifier { 0 };
    VM* vm { nullptr };
    Weak<JSDynamicLibrary> library {};
    Weak<JSObject> function {};
    WriteBarrier<JSObject> referencedFunction {};
};

class JSDynamicLibrary final : public JSDestructibleObject {
public:
    using Base = JSDestructibleObject;
    DECLARE_INFO;
    DECLARE_VISIT_CHILDREN;

    template<typename, SubspaceAccess mode> static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        if constexpr (mode == SubspaceAccess::Concurrently)
            return nullptr;
        return WebCore::subspaceForImpl<JSDynamicLibrary, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForNodeFFIDynamicLibrary, m_subspaceForNodeFFIDynamicLibrary));
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        return createClassStructure(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    static JSDynamicLibrary* create(VM& vm, Structure* structure, String&& path)
    {
        auto* library = new (NotNull, allocateCell<JSDynamicLibrary>(vm)) JSDynamicLibrary(vm, structure, WTF::move(path));
        library->finishCreation(vm);
        return library;
    }

    static void destroy(JSCell* cell) { static_cast<JSDynamicLibrary*>(cell)->JSDynamicLibrary::~JSDynamicLibrary(); }

    struct Function {
        ParsedSignature signature;
        void* address { nullptr };
        Weak<JSC::JSFFIFunction> object;
    };

    bool isClosed() const { return !m_handle; }
    const String& path() const { return m_path; }
    const HashMap<String, void*>& symbols() const { return m_symbols; }
    Vector<String> functionNames() const { return copyToVector(m_functions.keys()); }

    void didOpen(void* handle) { m_handle = handle; }
    void close(JSGlobalObject*);

    void* resolveSymbol(JSGlobalObject*, const String& name);
    void cacheSymbol(const String& name, void* address) { m_symbols.add(name, address); }
    bool throwIfSignatureMismatch(JSGlobalObject*, ThrowScope&, const String& name, const ParsedSignature&) const;
    Function prepareFunction(JSGlobalObject*, const String& name, JSObject* signature);
    void cacheFunction(const String& name, Function&&);
    JSC::JSFFIFunction* ensureFunctionObject(JSGlobalObject*, const String& name);

    void* registerCallback(JSGlobalObject*, const ParsedSignature&, JSObject* function);
    Callback* findCallback(uint64_t address) const { return address && address != std::numeric_limits<uint64_t>::max() ? m_callbacks.get(address) : nullptr; }
    void unregisterCallback(JSGlobalObject*, uint64_t address);

private:
    JSDynamicLibrary(VM& vm, Structure* structure, String&& path)
        : Base(vm, structure)
        , m_path(WTF::move(path))
    {
    }

    // What the program did not close stays loaded. Callbacks are left only if the realm ends, and their addresses are not used again.
    ~JSDynamicLibrary()
    {
        for (auto* callback : m_callbacks.values())
            callback->disable();
    }

    void* m_handle { nullptr };
    String m_path;
    HashMap<String, void*> m_symbols;
    HashMap<String, Function> m_functions;
    HashMap<uint64_t, Callback*> m_callbacks; // Changed under cellLock().
};

const ClassInfo JSDynamicLibrary::s_info = { "DynamicLibrary"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSDynamicLibrary) };

template<typename Visitor>
void JSDynamicLibrary::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSDynamicLibrary>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    Locker locker { thisObject->cellLock() };
    for (auto* callback : thisObject->m_callbacks.values())
        visitor.append(callback->referencedFunction);
}

DEFINE_VISIT_CHILDREN(JSDynamicLibrary);

// This runs once for a symbol, not for a call.
#pragma clang attribute push(__attribute__((minsize)), apply_to = function)

void* JSDynamicLibrary::resolveSymbol(JSGlobalObject* globalObject, const String& name)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    if (isClosed()) {
        throwLibraryClosed(globalObject, scope);
        return nullptr;
    }
    if (auto existing = m_symbols.find(name); existing != m_symbols.end())
        return existing->value;

    auto address = findSymbol(m_handle, makeUTF8CString(name).legacyCStringPointer());
    if (!address) {
        throwError(globalObject, scope, ErrorCode::ERR_FFI_CALL_FAILED, makeString("dlsym failed: "_s, address.error()));
        return nullptr;
    }
    return *address;
}

bool JSDynamicLibrary::throwIfSignatureMismatch(JSGlobalObject* globalObject, ThrowScope& scope, const String& name, const ParsedSignature& signature) const
{
    auto existing = m_functions.find(name);
    if (existing == m_functions.end() || existing->value.signature.hasSameTypes(signature)) [[likely]]
        return false;
    throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString("Function "_s, name, " was already requested with a different signature"_s));
    return true;
}

auto JSDynamicLibrary::prepareFunction(JSGlobalObject* globalObject, const String& name, JSObject* signature) -> Function
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto parsed = parseSignature(globalObject, name, signature);
    RETURN_IF_EXCEPTION(scope, {});

    if (throwIfSignatureMismatch(globalObject, scope, name, parsed))
        return {};

    void* address = resolveSymbol(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    if (throwIfTooManyArguments(globalObject, scope, name, parsed))
        return {};
    return { WTF::move(parsed), address, {} };
}

void JSDynamicLibrary::cacheFunction(const String& name, Function&& function)
{
    cacheSymbol(name, function.address);
    m_functions.add(name, WTF::move(function));
}

JSC::JSFFIFunction* JSDynamicLibrary::ensureFunctionObject(JSGlobalObject* globalObject, const String& name)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto& function = m_functions.find(name)->value;
    if (auto* object = function.object.get())
        return object;

    Type returnType = function.signature.returnType == Type::Pointer ? Type::Uint64 : function.signature.returnType;
    auto signature = FFI::Signature::tryCreate(function.signature.arguments.span(), returnType);
    auto* object = JSC::JSFFIFunction::createStrict(vm, globalObject, defaultGlobalObject(globalObject)->m_nodeFFIFunctionStructure.getInitializedOnMainThread(defaultGlobalObject(globalObject)), signature.releaseNonNull(), function.address, name, this, throwCallError);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSValue pointer = pointerToBigInt(globalObject, function.address);
    RETURN_IF_EXCEPTION(scope, nullptr);
    object->putDirect(vm, Identifier::fromString(vm, "pointer"_s), pointer);

    function.object = Weak<JSC::JSFFIFunction>(object);
    return object;
}

#pragma clang attribute pop

[[noreturn]] static void abortInCallback(JSGlobalObject* globalObject, const char* message)
{
    fputs(message, stderr);
    abortWithBacktraces(globalObject);
}

static std::optional<uint64_t> slotFromCallbackResult(Type type, JSValue result)
{
    switch (type) {
    case Type::Void:
        return 0;
    case Type::Pointer:
        if (result.isUndefinedOrNull())
            return 0;
        type = Type::Uint64;
        [[fallthrough]];
    case Type::Int64:
    case Type::Uint64:
        if (!result.isBigInt())
            return std::nullopt;
        [[fallthrough]];
    default:
        return FFI::strictSlotFromNumeric(type, result);
    }
}

static void invokeCallback(void* context, std::span<uint64_t> slots)
{
    auto& callback = *static_cast<Callback*>(context);
    uint64_t threadIdentifier = callback.threadIdentifier.load(std::memory_order_relaxed);
    if (!threadIdentifier) [[unlikely]]
        return;
    if (threadIdentifier != currentThreadIdentifier()) [[unlikely]]
        abortInCallback(nullptr, "Callbacks can only be invoked on the system thread they were created on\n");

    auto& vm = *callback.vm;
    if (!vm.currentThreadIsHoldingAPILock() || WebCore::clientData(vm)->isStoppingOrStopped(vm)) [[unlikely]]
        return;

    // A finalizer of native code.
    if (vm.heap.mutatorState() != MutatorState::Running) [[unlikely]]
        return;

    // An idle event loop waits without.
    bool acquiresHeapAccess = !vm.heap.hasAccess();
    if (acquiresHeapAccess) [[unlikely]]
        vm.heap.acquireAccess();
    auto releaseHeapAccess = makeScopeExit([&] {
        if (acquiresHeapAccess) [[unlikely]]
            vm.heap.releaseAccess();
    });

    auto* library = callback.library.get();
    JSObject* function = callback.function.get();
    if (!library || !function || vm.exceptionForInspection()) [[unlikely]]
        return;
    auto* globalObject = library->globalObject();
    if (isRetiredTestIsolationRealm(globalObject)) [[unlikely]]
        return;

    FFI::CallbackEntryScope entryScope(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto& signature = callback.signature;

    MarkedArgumentBuffer arguments;
    for (unsigned i = 0; i < signature.argumentCount() && !scope.exception(); ++i) {
        Type type = signature.argumentType(i);
        arguments.appendWithCrashOnOverflow(FFI::jsValueFromSlot(globalObject, globalObject->ffiContext(), type == Type::Pointer ? Type::Uint64 : type, slots[i]));
    }

    JSValue result;
    if (!scope.exception()) [[likely]]
        result = call(globalObject, function, getCallData(function), jsUndefined(), arguments);
    if (scope.exception()) [[unlikely]] {
        // A termination stays pending for the script below the native caller.
        if (!scope.tryClearException())
            return;
        abortInCallback(globalObject, "Callbacks cannot throw an exception\n");
    }

    if (result.inherits<JSPromise>()) [[unlikely]]
        abortInCallback(globalObject, "Callbacks cannot return promises\n");

    auto slot = slotFromCallbackResult(signature.returnType(), result);
    if (!slot) [[unlikely]]
        abortInCallback(globalObject, "Callback returned invalid value for declared FFI type\n");
    slots.back() = *slot;
}

static Lock recycledCallbacksLock;

// This runs once for a library, a symbol or a callback, not for a call.
#pragma clang attribute push(__attribute__((minsize)), apply_to = function)

static Deque<Callback*>& recycledCallbacks(FFI::Signature& signature) WTF_REQUIRES_LOCK(recycledCallbacksLock)
{
    static NeverDestroyed<HashMap<FFI::Signature*, Deque<Callback*>>> callbacks;
    return callbacks->add(&signature, Deque<Callback*> {}).iterator->value;
}

Callback* Callback::tryCreate(FFI::Signature& signature)
{
    {
        // A native caller that is still running finds the address disabled rather than taken by the next callback.
        constexpr size_t callbackQuarantineSize = 1024;
        Locker locker { recycledCallbacksLock };
        if (auto& recycled = recycledCallbacks(signature); recycled.size() > callbackQuarantineSize)
            return recycled.takeFirst();
    }
    std::unique_ptr<Callback> callback(new Callback { signature });
    callback->address = FFI::tryCreatePermanentCallbackEntry(signature, invokeCallback, callback.get());
    return callback->address ? callback.release() : nullptr;
}

void Callback::disable()
{
    threadIdentifier.store(0, std::memory_order_relaxed);
    library.clear();
    function.clear();
    referencedFunction.clear();
}

void Callback::recycle()
{
    disable();
    Locker locker { recycledCallbacksLock };
    recycledCallbacks(signature).append(this);
}

static JSSet* librariesWithCallbacks(JSDynamicLibrary& library)
{
    auto* globalObject = defaultGlobalObject(library.globalObject());
    return uncheckedDowncast<JSSet>(globalObject->m_nodeFFILibrariesWithCallbacks.getInitializedOnMainThread(globalObject));
}

static NEVER_INLINE void removeFromLibrariesWithCallbacks(JSGlobalObject* globalObject, JSDynamicLibrary& library)
{
    librariesWithCallbacks(library)->remove(globalObject, &library);
}

void* JSDynamicLibrary::registerCallback(JSGlobalObject* globalObject, const ParsedSignature& parsed, JSObject* function)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (FFI::codeSource() == FFI::CodeSource::None) [[unlikely]] {
        throwError(globalObject, scope, ErrorCode::ERR_RX_MEMORY_NOT_SUPPORTED, "Executable memory is not supported in this environment, but is required for FFI callbacks"_s);
        return nullptr;
    }

    // Signatures are interned for good.
    auto* callback = Callback::tryCreate(*FFI::Signature::tryCreate(parsed.arguments.span(), parsed.returnType));
    if (!callback) [[unlikely]] {
        throwError(globalObject, scope, ErrorCode::ERR_FFI_CALL_FAILED, "ffi_closure_alloc failed"_s);
        return nullptr;
    }

    librariesWithCallbacks(*this)->add(globalObject, this);
    if (scope.exception()) [[unlikely]] {
        callback->recycle();
        return nullptr;
    }

    callback->vm = &vm;
    callback->library = Weak<JSDynamicLibrary>(this);
    callback->function = Weak<JSObject>(function);
    callback->threadIdentifier.store(currentThreadIdentifier(), std::memory_order_relaxed);
    {
        Locker locker { cellLock() };
        m_callbacks.add(reinterpret_cast<uintptr_t>(callback->address), callback);
    }
    callback->referencedFunction.set(vm, this, function);
    return callback->address;
}

void JSDynamicLibrary::unregisterCallback(JSGlobalObject* globalObject, uint64_t address)
{
    Callback* callback;
    {
        Locker locker { cellLock() };
        callback = m_callbacks.take(address);
    }
    callback->recycle();
    if (m_callbacks.isEmpty())
        removeFromLibrariesWithCallbacks(globalObject, *this);
}

void JSDynamicLibrary::close(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    void* handle = std::exchange(m_handle, nullptr);
    if (!handle)
        return;

    HashMap<uint64_t, Callback*> callbacks;
    {
        Locker locker { cellLock() };
        callbacks = std::exchange(m_callbacks, {});
    }
    for (auto* callback : callbacks.values())
        callback->recycle();

    for (auto& function : m_functions.values()) {
        if (auto* object = function.object.get())
            object->close(vm);
    }
    m_functions.clear();
    m_symbols.clear();

    if (!callbacks.isEmpty())
        removeFromLibrariesWithCallbacks(globalObject, *this);
    // The library goes even if that was interrupted.
    static_cast<void>(scope.exception());
    scope.release();

    if (mustUnloadInFinalizer(handle))
        return unloadLibrary(handle);
    {
        Locker locker { closedLibrariesLock };
        closedLibraries().append({ currentThreadIdentifier(), handle });
    }
    if (FFI::CallbackEntryScope::isActive(vm))
        unloadClosedLibrariesSoon(vm);
    else
        unloadClosedLibraries();
}

#define DYNAMIC_LIBRARY_OR_THROW(library, thisValue)              \
    auto& vm = getVM(globalObject);                               \
    auto scope = DECLARE_THROW_SCOPE(vm);                         \
    auto* library = dynamicDowncast<JSDynamicLibrary>(thisValue); \
    if (!library) [[unlikely]]                                    \
        return throwVMTypeError(globalObject, scope, "Illegal invocation"_s);

static JSC_DECLARE_CUSTOM_GETTER(dynamicLibraryPath);
static JSC_DECLARE_CUSTOM_GETTER(dynamicLibrarySymbols);

JSC_DEFINE_HOST_FUNCTION(callDynamicLibrary, (JSGlobalObject * globalObject, CallFrame*))
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    return throwError(globalObject, scope, ErrorCode::ERR_CONSTRUCT_CALL_REQUIRED, "Class constructor DynamicLibrary cannot be invoked without 'new'"_s);
}

// (path, copyPath): the second stands in for a library in a virtual file system.
JSC_DEFINE_HOST_FUNCTION(constructDynamicLibrary, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    Structure* structure = structureForNewTarget(globalObject, callFrame->newTarget(), &Zig::GlobalObject::m_JSDynamicLibraryClassStructure);
    RETURN_IF_EXCEPTION(scope, {});

    Permission::check(globalObject, Permission::Scope::Ffi);
    RETURN_IF_EXCEPTION(scope, {});

    JSValue pathValue = callFrame->argument(0);
#if OS(WINDOWS)
    if (!pathValue.isString())
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Library path must be a string"_s);
#else
    if (!pathValue.isString() && !pathValue.isNull())
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Library path must be a string or null"_s);
#endif

    String path = emptyString();
    String pathToLoad;
    bool isEmbedded = false;
    // The script that made the copy does not get to remove it if it is being ended.
    auto removeCopy = makeScopeExit([&] {
        if (callFrame->argument(1).isString())
            removeFileAndParentDirectory(pathToLoad);
    });
    if (pathValue.isString()) {
        path = pathValue.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (throwIfContainsNullBytes(globalObject, scope, path, "Library path"_s))
            return {};
        if (JSValue copyPath = callFrame->argument(1); copyPath.isString()) {
            pathToLoad = copyPath.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        } else {
            pathToLoad = path;
            isEmbedded = resolveEmbeddedLibrary(pathToLoad);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    auto* library = JSDynamicLibrary::create(vm, structure, WTF::move(path));
    constexpr unsigned attributes = PropertyAttribute::CustomAccessor | PropertyAttribute::ReadOnly | PropertyAttribute::DontDelete;
    library->putDirectCustomAccessor(vm, Identifier::fromString(vm, "path"_s), CustomGetterSetter::create(vm, dynamicLibraryPath, nullptr), attributes);
    library->putDirectCustomAccessor(vm, Identifier::fromString(vm, "symbols"_s), CustomGetterSetter::create(vm, dynamicLibrarySymbols, nullptr), attributes);

    if (!FFI::CallbackEntryScope::isActive(vm))
        unloadClosedLibraries();
    RETURN_IF_EXCEPTION(scope, {});
    auto handle = loadLibrary(pathToLoad, isEmbedded);
    if (handle)
        library->didOpen(*handle);
    RETURN_IF_EXCEPTION(scope, {});
    if (!handle)
        return throwError(globalObject, scope, ErrorCode::ERR_FFI_CALL_FAILED, makeString("dlopen failed: "_s, handle.error()));
    return JSValue::encode(library);
}

JSC_DEFINE_HOST_FUNCTION(dynamicLibraryClose, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    DYNAMIC_LIBRARY_OR_THROW(library, callFrame->thisValue())
    library->close(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_CUSTOM_GETTER(dynamicLibraryPath, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    DYNAMIC_LIBRARY_OR_THROW(library, JSValue::decode(thisValue))
    return JSValue::encode(jsString(vm, library->path().impl()));
}

static JSObject* asNonArrayObject(JSValue value)
{
    return value.inherits<JSArray>() ? nullptr : value.getObject();
}

JSC_DEFINE_HOST_FUNCTION(dynamicLibraryGetFunction, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    DYNAMIC_LIBRARY_OR_THROW(library, callFrame->thisValue())
    if (!callFrame->argument(0).isString())
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Function name must be a string"_s);
    JSObject* signature = asNonArrayObject(callFrame->argument(1));
    if (!signature)
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Function signature must be an object"_s);

    String name = callFrame->uncheckedArgument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (throwIfInvalidName(globalObject, scope, name, "Function name"_s))
        return {};

    auto function = library->prepareFunction(globalObject, name, signature);
    RETURN_IF_EXCEPTION(scope, {});
    library->cacheFunction(name, WTF::move(function));
    RELEASE_AND_RETURN(scope, JSValue::encode(library->ensureFunctionObject(globalObject, name)));
}

static EncodedJSValue functionsByName(JSGlobalObject* globalObject, JSDynamicLibrary& library, const Vector<String>& names)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* functions = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    for (auto& name : names) {
        auto* function = library.ensureFunctionObject(globalObject, name);
        RETURN_IF_EXCEPTION(scope, {});
        functions->putDirectMayBeIndex(globalObject, Identifier::fromString(vm, name), function);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return JSValue::encode(functions);
}

JSC_DEFINE_CUSTOM_GETTER(dynamicLibraryFunctions, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    DYNAMIC_LIBRARY_OR_THROW(library, JSValue::decode(thisValue))
    if (library->isClosed())
        return throwLibraryClosed(globalObject, scope);
    RELEASE_AND_RETURN(scope, functionsByName(globalObject, *library, library->functionNames()));
}

JSC_DEFINE_HOST_FUNCTION(dynamicLibraryGetFunctions, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    if (callFrame->argument(0).isUndefined())
        return dynamicLibraryFunctions(globalObject, JSValue::encode(callFrame->thisValue()), {});

    DYNAMIC_LIBRARY_OR_THROW(library, callFrame->thisValue())
    if (library->isClosed())
        return throwLibraryClosed(globalObject, scope);
    JSObject* signatures = asNonArrayObject(callFrame->uncheckedArgument(0));
    if (!signatures)
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Functions signatures must be an object"_s);

    PropertyNameArrayBuilder keys(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    signatures->methodTable()->getOwnPropertyNames(signatures, globalObject, keys, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, {});

    Vector<String> names;
    Vector<JSDynamicLibrary::Function> functions;
    for (const auto& key : keys) {
        const String& name = key.string();
        if (throwIfInvalidName(globalObject, scope, name, "Function name"_s))
            return {};
        JSValue value = signatures->get(globalObject, key);
        RETURN_IF_EXCEPTION(scope, {});
        JSObject* signature = asNonArrayObject(value);
        if (!signature)
            return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, makeString("Signature of function "_s, name, " must be an object"_s));

        auto function = library->prepareFunction(globalObject, name, signature);
        RETURN_IF_EXCEPTION(scope, {});
        names.append(name);
        functions.append(WTF::move(function));
    }

    // By a getter of a later signature.
    for (size_t i = 0; i < names.size(); ++i) {
        if (library->throwIfSignatureMismatch(globalObject, scope, names[i], functions[i].signature))
            return {};
    }
    for (size_t i = 0; i < names.size(); ++i)
        library->cacheFunction(names[i], WTF::move(functions[i]));
    RELEASE_AND_RETURN(scope, functionsByName(globalObject, *library, names));
}

JSC_DEFINE_HOST_FUNCTION(dynamicLibraryGetSymbol, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    DYNAMIC_LIBRARY_OR_THROW(library, callFrame->thisValue())
    if (!callFrame->argument(0).isString())
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Symbol name must be a string"_s);
    String name = callFrame->uncheckedArgument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (throwIfInvalidName(globalObject, scope, name, "Symbol name"_s))
        return {};

    void* address = library->resolveSymbol(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    library->cacheSymbol(name, address);
    RELEASE_AND_RETURN(scope, JSValue::encode(pointerToBigInt(globalObject, address)));
}

JSC_DEFINE_CUSTOM_GETTER(dynamicLibrarySymbols, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    DYNAMIC_LIBRARY_OR_THROW(library, JSValue::decode(thisValue))
    if (library->isClosed())
        return throwLibraryClosed(globalObject, scope);

    JSObject* symbols = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    for (auto& [name, address] : library->symbols()) {
        JSValue pointer = pointerToBigInt(globalObject, address);
        RETURN_IF_EXCEPTION(scope, {});
        symbols->putDirectMayBeIndex(globalObject, Identifier::fromString(vm, name), pointer);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return JSValue::encode(symbols);
}

JSC_DEFINE_HOST_FUNCTION(dynamicLibraryGetSymbols, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return dynamicLibrarySymbols(globalObject, JSValue::encode(callFrame->thisValue()), {});
}

JSC_DEFINE_HOST_FUNCTION(dynamicLibraryRegisterCallback, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    DYNAMIC_LIBRARY_OR_THROW(library, callFrame->thisValue())
    JSValue function = callFrame->argument(0);
    ParsedSignature signature;
    if (!function.isCallable()) {
        JSObject* signatureObject = asNonArrayObject(function);
        if (!signatureObject)
            return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "First argument must be a function or a signature object"_s);
        function = callFrame->argument(1);
        if (!function.isCallable())
            return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Second argument must be a function"_s);
        signature = parseSignature(globalObject, "<callback>"_s, signatureObject);
        RETURN_IF_EXCEPTION(scope, {});
    }

    if (library->isClosed())
        return throwLibraryClosed(globalObject, scope);
    if (throwIfTooManyArguments(globalObject, scope, "<callback>"_s, signature))
        return {};

    void* address = library->registerCallback(globalObject, signature, asObject(function));
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(pointerToBigInt(globalObject, address)));
}

enum class CallbackOperation : uint8_t {
    Unregister,
    Ref,
    Unref,
};

template<CallbackOperation operation>
static EncodedJSValue JSC_HOST_CALL_ATTRIBUTES dynamicLibraryCallbackOperation(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    DYNAMIC_LIBRARY_OR_THROW(library, callFrame->thisValue())
    if (library->isClosed())
        return throwLibraryClosed(globalObject, scope);
    auto address = validatedPointer(globalObject, scope, callFrame->argument(0), "first argument"_s);
    RETURN_IF_EXCEPTION(scope, {});

    auto* callback = library->findCallback(*address);
    JSObject* function = callback ? callback->function.get() : nullptr;
    if (!callback || (!function && operation != CallbackOperation::Unregister))
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "Callback not found"_s);

    switch (operation) {
    case CallbackOperation::Unregister:
        library->unregisterCallback(globalObject, *address);
        RETURN_IF_EXCEPTION(scope, {});
        break;
    case CallbackOperation::Ref:
        callback->referencedFunction.set(vm, library, function);
        break;
    case CallbackOperation::Unref:
        callback->referencedFunction.clear();
        break;
    }
    return JSValue::encode(jsUndefined());
}

#undef DYNAMIC_LIBRARY_OR_THROW

static const HashTableValue JSDynamicLibraryPrototypeTableValues[] = {
    { "functions"_s, static_cast<unsigned>(PropertyAttribute::ReadOnly | PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, dynamicLibraryFunctions, 0 } },
    { "close"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, dynamicLibraryClose, 0 } },
    { "getFunction"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, dynamicLibraryGetFunction, 2 } },
    { "getFunctions"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, dynamicLibraryGetFunctions, 1 } },
    { "getSymbol"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, dynamicLibraryGetSymbol, 0 } },
    { "getSymbols"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, dynamicLibraryGetSymbols, 0 } },
    { "registerCallback"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, dynamicLibraryRegisterCallback, 0 } },
    { "unregisterCallback"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, dynamicLibraryCallbackOperation<CallbackOperation::Unregister>, 0 } },
    { "refCallback"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, dynamicLibraryCallbackOperation<CallbackOperation::Ref>, 0 } },
    { "unrefCallback"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, dynamicLibraryCallbackOperation<CallbackOperation::Unref>, 0 } },
};

class JSDynamicLibraryPrototype final : public JSNonFinalObject {
public:
    using Base = JSNonFinalObject;
    DECLARE_INFO;

    template<typename, SubspaceAccess> static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(JSDynamicLibraryPrototype, Base);
        return &vm.plainObjectSpace();
    }

    static JSDynamicLibraryPrototype* create(VM& vm, JSGlobalObject* globalObject)
    {
        auto* structure = createClassStructure(vm, globalObject, globalObject->objectPrototype(), TypeInfo(ObjectType, StructureFlags), info());
        structure->setMayBePrototype(true);
        auto* prototype = new (NotNull, allocateCell<JSDynamicLibraryPrototype>(vm)) JSDynamicLibraryPrototype(vm, structure);
        prototype->finishCreation(vm);
        return prototype;
    }

private:
    JSDynamicLibraryPrototype(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
    }

    void finishCreation(VM& vm)
    {
        Base::finishCreation(vm);
        reifyStaticProperties(vm, JSDynamicLibrary::info(), JSDynamicLibraryPrototypeTableValues, *this);
        putDirect(vm, JSC::Identifiers::disposeSymbol(), getDirect(vm, Identifier::fromString(vm, "close"_s)));
    }
};

class JSDynamicLibraryConstructor final : public InternalFunction {
public:
    using Base = InternalFunction;
    DECLARE_INFO;

    template<typename, SubspaceAccess> static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(JSDynamicLibraryConstructor, Base);
        return &vm.internalFunctionSpace();
    }

    static JSDynamicLibraryConstructor* create(VM& vm, JSGlobalObject* globalObject, JSObject* prototype)
    {
        auto* structure = createClassStructure(vm, globalObject, globalObject->functionPrototype(), TypeInfo(InternalFunctionType, StructureFlags), info());
        auto* constructor = new (NotNull, allocateCell<JSDynamicLibraryConstructor>(vm)) JSDynamicLibraryConstructor(vm, structure);
        constructor->finishCreation(vm, 0, "DynamicLibrary"_s);
        constructor->putDirect(vm, JSC::Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
        return constructor;
    }

private:
    JSDynamicLibraryConstructor(VM& vm, Structure* structure)
        : Base(vm, structure, callDynamicLibrary, constructDynamicLibrary)
    {
    }
};

const ClassInfo JSDynamicLibraryPrototype::s_info = { "DynamicLibrary"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSDynamicLibraryPrototype) };
const ClassInfo JSDynamicLibraryConstructor::s_info = { "Function"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSDynamicLibraryConstructor) };

void setupJSDynamicLibraryClassStructure(LazyClassStructure::Initializer& init)
{
    auto* prototype = JSDynamicLibraryPrototype::create(init.vm, init.global);
    init.setPrototype(prototype);
    init.setStructure(JSDynamicLibrary::createStructure(init.vm, init.global, prototype));
    init.setConstructor(JSDynamicLibraryConstructor::create(init.vm, init.global, prototype));
}

#pragma clang attribute pop

Structure* createNodeFFIFunctionStructure(VM& vm, JSGlobalObject* globalObject)
{
    return JSC::JSFFIFunction::createStrictStructure(vm, globalObject);
}

// ---- Memory

#define CHECK_PERMISSION()                                   \
    auto& vm = getVM(globalObject);                          \
    auto scope = DECLARE_THROW_SCOPE(vm);                    \
    Permission::check(globalObject, Permission::Scope::Ffi); \
    RETURN_IF_EXCEPTION(scope, {});

enum class Access : bool {
    Read,
    Write,
};

static void* validatedAddress(JSGlobalObject* globalObject, ThrowScope& scope, CallFrame* callFrame, Access access, size_t size)
{
    auto fail = [&](ErrorCode code, ASCIILiteral message) {
        throwError(globalObject, scope, code, message);
        return nullptr;
    };

    auto pointer = validatedPointer(globalObject, scope, callFrame->argument(0), "pointer"_s);
    if (!pointer) [[unlikely]]
        return nullptr;
    if (!*pointer) [[unlikely]]
        return fail(ErrorCode::ERR_FFI_INVALID_POINTER, "Cannot dereference a null pointer"_s);

    std::optional<uint64_t> offset = 0;
    if (JSValue value = callFrame->argument(1); !value.isUndefined())
        offset = validatedSize(globalObject, scope, value, "offset"_s);
    else if (access == Access::Write) [[unlikely]]
        return fail(ErrorCode::ERR_INVALID_ARG_VALUE, "Expected an offset argument"_s);
    if (!offset) [[unlikely]]
        return nullptr;

    if (!fitsAddressRange(*pointer, *offset, 1)) [[unlikely]]
        return fail(ErrorCode::ERR_INVALID_ARG_VALUE, "The pointer and offset exceed the platform address range"_s);
    if (access == Access::Write && callFrame->argument(2).isUndefined()) [[unlikely]]
        return fail(ErrorCode::ERR_INVALID_ARG_VALUE, "Expected a value argument"_s);
    if (!fitsAddressRange(*pointer, *offset, size)) [[unlikely]]
        return fail(ErrorCode::ERR_INVALID_ARG_VALUE, "The accessed range exceeds the platform address range"_s);
    return reinterpret_cast<void*>(*pointer + *offset);
}

template<typename T>
static EncodedJSValue JSC_HOST_CALL_ATTRIBUTES getValue(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    CHECK_PERMISSION()
    void* address = validatedAddress(globalObject, scope, callFrame, Access::Read, sizeof(T));
    RETURN_IF_EXCEPTION(scope, {});
    T value = WTF::unalignedLoad<T>(address);
    if constexpr (std::is_floating_point_v<T>)
        return JSValue::encode(jsNumber(purifyNaN(value)));
    else if constexpr (sizeof(T) == sizeof(uint64_t))
        RELEASE_AND_RETURN(scope, JSValue::encode(JSBigInt::createFrom(globalObject, value)));
    else
        return JSValue::encode(jsNumber(value));
}

template<Type type>
static EncodedJSValue JSC_HOST_CALL_ATTRIBUTES setValue(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    CHECK_PERMISSION()
    void* address = validatedAddress(globalObject, scope, callFrame, Access::Write, FFI::nativeSizeInBytes(type));
    RETURN_IF_EXCEPTION(scope, {});
    JSValue value = callFrame->uncheckedArgument(2);
    auto slot = FFI::strictSlotFromNumeric(type, value);
    if (!slot) [[unlikely]] {
        bool hasWrongKind = (type == Type::Int64 || type == Type::Uint64) && !value.isBigInt() && !value.isNumber();
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, makeString("Value must be "_s, hasWrongKind ? "a bigint or a number"_s : describe(type)));
    }
    memcpy(address, &*slot, FFI::nativeSizeInBytes(type));
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(ffiToString, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    CHECK_PERMISSION()
    auto pointer = validatedPointer(globalObject, scope, callFrame->argument(0), "first argument"_s);
    RETURN_IF_EXCEPTION(scope, {});
    if (!*pointer)
        return JSValue::encode(jsNull());

    auto bytes = byteCast<uint8_t>(unsafeSpan(reinterpret_cast<const char*>(*pointer)));
    if (bytes.size() > Buffer::kStringMaxLength) [[unlikely]]
        return throwError(globalObject, scope, ErrorCode::ERR_STRING_TOO_LONG, "String is too long"_s);
    return jsBufferToStringFromBytes(globalObject, scope, bytes, WebCore::BufferEncodingType::utf8);
}

// (pointer, length, copy = true)
static RefPtr<ArrayBuffer> arrayBufferFromArguments(JSGlobalObject* globalObject, ThrowScope& scope, CallFrame* callFrame, ASCIILiteral nullPointerMessage)
{
    auto fail = [&](ErrorCode code, ASCIILiteral message) {
        throwError(globalObject, scope, code, message);
        return nullptr;
    };

    auto pointer = validatedPointer(globalObject, scope, callFrame->argument(0), "first argument"_s);
    if (!pointer)
        return nullptr;
    auto length = validatedSize(globalObject, scope, callFrame->argument(1), "length"_s);
    if (!length)
        return nullptr;
    if (!*pointer && *length)
        return fail(ErrorCode::ERR_FFI_INVALID_POINTER, nullPointerMessage);
    if (!fitsAddressRange(*pointer, 0, *length))
        return fail(ErrorCode::ERR_INVALID_ARG_VALUE, "The pointer and length exceed the platform address range"_s);
    if (*length > Buffer::kMaxLength)
        return fail(ErrorCode::ERR_BUFFER_TOO_LARGE, "Buffer is too large"_s);
    JSValue copy = callFrame->argument(2);
    if (!copy.isUndefined() && !copy.isBoolean())
        return fail(ErrorCode::ERR_INVALID_ARG_TYPE, "The copy argument must be a boolean"_s);

    auto bytes = unsafeMakeSpan(reinterpret_cast<const uint8_t*>(*pointer), *length);
    // A buffer at null counts as detached.
    if (copy.isFalse() && *pointer)
        return FFI::createBorrowedArrayBuffer(bytes);

    auto buffer = ArrayBuffer::tryCreateUninitialized(bytes.size(), 1);
    if (!buffer) [[unlikely]] {
        ERR::MEMORY_ALLOCATION_FAILED(scope, globalObject);
        return nullptr;
    }
    memcpySpan(buffer->mutableSpan(), bytes);
    return buffer;
}

JSC_DEFINE_HOST_FUNCTION(ffiToBuffer, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    CHECK_PERMISSION()
    auto buffer = arrayBufferFromArguments(globalObject, scope, callFrame, "Cannot create a buffer from a null pointer"_s);
    RETURN_IF_EXCEPTION(scope, {});
    auto* view = WebCore::createBuffer(globalObject, buffer.releaseNonNull());
    RETURN_IF_EXCEPTION(scope, {});
    if (callFrame->argument(2).isFalse()) {
        auto* wrapper = view->possiblySharedJSBuffer(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        Bun::markAsUntransferable(vm, *wrapper);
    }
    return JSValue::encode(view);
}

JSC_DEFINE_HOST_FUNCTION(ffiToArrayBuffer, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    CHECK_PERMISSION()
    auto buffer = arrayBufferFromArguments(globalObject, scope, callFrame, "Cannot create an ArrayBuffer from a null pointer"_s);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(JSArrayBuffer::create(vm, globalObject->arrayBufferStructure(ArrayBufferSharingMode::Default), WTF::move(buffer)));
}

// (source, pointer, len): copies the source, and `terminatorSize` zeros behind it.
static EncodedJSValue exportBytes(JSGlobalObject* globalObject, ThrowScope& scope, CallFrame* callFrame, JSCell* source, size_t terminatorSize = 0)
{
    JSValue lengthValue = callFrame->argument(2);
    ssize_t length = 0;
    V::validateInteger(scope, globalObject, lengthValue, "len"_s, jsNumber(0), jsUndefined(), &length);
    RETURN_IF_EXCEPTION(scope, {});

    auto* view = dynamicDowncast<JSArrayBufferView>(source);
    auto* buffer = view ? nullptr : uncheckedDowncast<JSArrayBuffer>(source)->impl();
    if (view ? view->isDetached() : buffer->isDetached())
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "ArrayBuffer is detached"_s);
    if (view && view->type() == DataViewType && view->isOutOfBounds())
        return throwVMTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);
    auto bytes = view ? view->span() : buffer->span();
    size_t requiredLength = bytes.size() + terminatorSize;
    if (static_cast<size_t>(length) < requiredLength)
        return ERR::OUT_OF_RANGE(scope, globalObject, "len"_s, makeString(">= "_s, requiredLength), lengthValue);

    auto pointer = validatedPointer(globalObject, scope, callFrame->argument(1), "pointer"_s);
    RETURN_IF_EXCEPTION(scope, {});
    if (!*pointer && requiredLength)
        return throwError(globalObject, scope, ErrorCode::ERR_FFI_INVALID_POINTER, "Cannot create a buffer from a null pointer"_s);
    if (!fitsAddressRange(*pointer, 0, length))
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "The pointer and length exceed the platform address range"_s);

    if (requiredLength) {
        auto* target = reinterpret_cast<uint8_t*>(*pointer);
        memmove(target, bytes.data(), bytes.size());
        memset(target + bytes.size(), 0, terminatorSize);
    }
    ensureStillAliveHere(source);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(ffiExportString, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    CHECK_PERMISSION()
    using WebCore::BufferEncodingType;
    JSValue stringValue = callFrame->argument(0);
    V::validateString(scope, globalObject, stringValue, "string"_s);
    RETURN_IF_EXCEPTION(scope, {});

    auto encoding = BufferEncodingType::utf8;
    if (JSValue encodingValue = callFrame->argument(3); !encodingValue.isUndefined()) {
        V::validateString(scope, globalObject, encodingValue, "encoding"_s);
        RETURN_IF_EXCEPTION(scope, {});
        auto parsed = WebCore::parseEnumeration<BufferEncodingType>(*globalObject, encodingValue);
        RETURN_IF_EXCEPTION(scope, {});
        if (parsed)
            encoding = *parsed;
        else if (asString(encodingValue)->length())
            return ERR::UNKNOWN_ENCODING(scope, globalObject, encodingValue);
    }

    auto string = asString(stringValue)->view(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue encoded = JSValue::decode(WebCore::constructFromEncoding(globalObject, string, encoding));
    RETURN_IF_EXCEPTION(scope, {});
    bool isUTF16 = encoding == BufferEncodingType::ucs2 || encoding == BufferEncodingType::utf16le;
    return exportBytes(globalObject, scope, callFrame, encoded.asCell(), isUTF16 ? 2 : 1);
}

JSC_DEFINE_HOST_FUNCTION(ffiExportBuffer, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    CHECK_PERMISSION()
    JSValue source = callFrame->argument(0);
    auto* view = dynamicDowncast<JSUint8Array>(source);
    bool isBuffer = view && JSObject::defaultHasInstance(globalObject, view, defaultGlobalObject(globalObject)->JSBufferPrototype());
    RETURN_IF_EXCEPTION(scope, {});
    if (!isBuffer)
        return ERR::INVALID_ARG_INSTANCE(scope, globalObject, "buffer"_s, "Buffer"_s, source);
    return exportBytes(globalObject, scope, callFrame, view);
}

JSC_DEFINE_HOST_FUNCTION(ffiExportArrayBuffer, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    CHECK_PERMISSION()
    JSValue source = callFrame->argument(0);
    auto* buffer = dynamicDowncast<JSArrayBuffer>(source);
    if (!buffer || buffer->isShared())
        return ERR::INVALID_ARG_INSTANCE(scope, globalObject, "arrayBuffer"_s, "ArrayBuffer"_s, source);
    return exportBytes(globalObject, scope, callFrame, buffer);
}

JSC_DEFINE_HOST_FUNCTION(ffiExportArrayBufferView, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    CHECK_PERMISSION()
    JSValue source = callFrame->argument(0);
    auto* view = dynamicDowncast<JSArrayBufferView>(source);
    if (!view)
        return ERR::INVALID_ARG_INSTANCE(scope, globalObject, "arrayBufferView"_s, "ArrayBufferView"_s, source);
    return exportBytes(globalObject, scope, callFrame, view);
}

JSC_DEFINE_HOST_FUNCTION(ffiGetRawPointer, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    CHECK_PERMISSION()
    std::optional<uint64_t> address;
    JSValue source = callFrame->argument(0);
    if (auto* view = dynamicDowncast<JSArrayBufferView>(source)) {
        if (view->isOutOfBounds())
            return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "ArrayBufferView is backed by a detached ArrayBuffer"_s);
        address = FFI::stableAddress(*view);
    } else if (auto* buffer = dynamicDowncast<JSArrayBuffer>(source)) {
        if (buffer->impl()->isDetached())
            return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "ArrayBuffer is detached"_s);
        address = FFI::stableAddress(*buffer->impl());
    } else
        return throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "The first argument must be a Buffer, ArrayBuffer, SharedArrayBuffer, or ArrayBufferView"_s);

    if (!address) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    if (!*address)
        RELEASE_AND_RETURN(scope, JSValue::encode(pointerToBigInt(globalObject, nullptr)));

    // The source and its pointer keep each other alive. In Node.js a small Buffer lies in a pool that outlives it, so programs get by with the pointer alone.
    auto* pairs = uncheckedDowncast<JSWeakMap>(callFrame->jsCallee()->getDirect(vm, WebCore::builtinNames(vm).dataPrivateName()));
    if (JSValue known = pairs->get(source.asCell()); known.isBigInt() && JSBigInt::toBigUInt64(known) == *address)
        return JSValue::encode(known);
    JSBigInt* pointer = JSBigInt::createFrom(globalObject, *address);
    RETURN_IF_EXCEPTION(scope, {});
    pairs->set(vm, pointer, source);
    pairs->set(vm, source.asCell(), pointer);
    return JSValue::encode(pointer);
}

JSC_DEFINE_HOST_FUNCTION(ffiGetCurrentEventLoop, (JSGlobalObject * globalObject, CallFrame*))
{
    CHECK_PERMISSION()
    RELEASE_AND_RETURN(scope, JSValue::encode(pointerToBigInt(globalObject, Bun__VirtualMachine__uvLoop(bunVM(globalObject)))));
}

#undef CHECK_PERMISSION

static JSFunction* putFunction(VM& vm, JSGlobalObject* globalObject, JSObject* object, ASCIILiteral name, unsigned length, NativeFunction nativeFunction)
{
    auto* function = JSFunction::create(vm, globalObject, length, name, nativeFunction, ImplementationVisibility::Public);
    object->putDirect(vm, Identifier::fromString(vm, name), function);
    return function;
}

__attribute__((minsize)) JSValue createNodeFFIBinding(Zig::GlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    JSObject* binding = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    binding->putDirect(vm, Identifier::fromString(vm, "DynamicLibrary"_s), globalObject->m_JSDynamicLibraryClassStructure.constructor(globalObject));

    const std::pair<ASCIILiteral, NativeFunction> functions[] = {
        { "toString"_s, ffiToString },
        { "toBuffer"_s, ffiToBuffer },
        { "toArrayBuffer"_s, ffiToArrayBuffer },
        { "getCurrentEventLoop"_s, ffiGetCurrentEventLoop },
        { "getInt8"_s, getValue<int8_t> },
        { "getUint8"_s, getValue<uint8_t> },
        { "getInt16"_s, getValue<int16_t> },
        { "getUint16"_s, getValue<uint16_t> },
        { "getInt32"_s, getValue<int32_t> },
        { "getUint32"_s, getValue<uint32_t> },
        { "getInt64"_s, getValue<int64_t> },
        { "getUint64"_s, getValue<uint64_t> },
        { "getFloat32"_s, getValue<float> },
        { "getFloat64"_s, getValue<double> },
        { "setInt8"_s, setValue<Type::Int8> },
        { "setUint8"_s, setValue<Type::Uint8> },
        { "setInt16"_s, setValue<Type::Int16> },
        { "setUint16"_s, setValue<Type::Uint16> },
        { "setInt32"_s, setValue<Type::Int32> },
        { "setUint32"_s, setValue<Type::Uint32> },
        { "setInt64"_s, setValue<Type::Int64> },
        { "setUint64"_s, setValue<Type::Uint64> },
        { "setFloat32"_s, setValue<Type::Float> },
        { "setFloat64"_s, setValue<Type::Double> },
    };
    for (const auto& [name, function] : functions)
        putFunction(vm, globalObject, binding, name, 0, function);
    putFunction(vm, globalObject, binding, "exportString"_s, 3, ffiExportString);
    putFunction(vm, globalObject, binding, "exportBuffer"_s, 3, ffiExportBuffer);
    putFunction(vm, globalObject, binding, "exportArrayBuffer"_s, 3, ffiExportArrayBuffer);
    putFunction(vm, globalObject, binding, "exportArrayBufferView"_s, 3, ffiExportArrayBufferView);
    auto* getRawPointer = putFunction(vm, globalObject, binding, "getRawPointer"_s, 0, ffiGetRawPointer);
    getRawPointer->putDirect(vm, WebCore::builtinNames(vm).dataPrivateName(), JSWeakMap::create(vm, globalObject->weakMapStructure()));
    return binding;
}

} // namespace Bun

#endif // defined(BUN_DISABLE_FFI)
