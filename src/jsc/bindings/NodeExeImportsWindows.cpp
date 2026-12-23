#include "root.h"

#if OS(WINDOWS)

#include "NodeExeImportsWindows.h"
#include <windows.h>
#include <wtf/HashSet.h>
#include <wtf/Lock.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/text/MakeString.h>

namespace Bun {

namespace {

// Bounds-checked view of a mapped PE image. Windows doesn't validate the delay-load directory at load time, so read
// everything through at() / cstring(), which only return memory inside the headers or a mapped section.
class MappedImage {
public:
    static bool open(void* base, MappedImage& out)
    {
        auto* bytes = static_cast<BYTE*>(base);
        auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(bytes);
        if (dos->e_magic != IMAGE_DOS_SIGNATURE || dos->e_lfanew <= 0 || dos->e_lfanew > 0x1000000)
            return false;
        auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(bytes + dos->e_lfanew);
        if (nt->Signature != IMAGE_NT_SIGNATURE || nt->OptionalHeader.Magic != IMAGE_NT_OPTIONAL_HDR64_MAGIC)
            return false;
        size_t sectionTableEnd = dos->e_lfanew + offsetof(IMAGE_NT_HEADERS64, OptionalHeader) + nt->FileHeader.SizeOfOptionalHeader
            + size_t(nt->FileHeader.NumberOfSections) * sizeof(IMAGE_SECTION_HEADER);
        if (sectionTableEnd > nt->OptionalHeader.SizeOfHeaders || nt->OptionalHeader.SizeOfHeaders > nt->OptionalHeader.SizeOfImage)
            return false;
        out.m_base = bytes;
        out.m_nt = nt;
        out.m_sections = IMAGE_FIRST_SECTION(nt);
        out.m_sectionCount = nt->FileHeader.NumberOfSections;
        return true;
    }

    const IMAGE_DATA_DIRECTORY* directory(unsigned index) const
    {
        if (index >= nt().OptionalHeader.NumberOfRvaAndSizes)
            return nullptr;
        const IMAGE_DATA_DIRECTORY* dir = &nt().OptionalHeader.DataDirectory[index];
        return dir->VirtualAddress && dir->Size ? dir : nullptr;
    }

    template<typename T> T* at(DWORD rva) const
    {
        return readableFrom(rva) >= sizeof(T) ? reinterpret_cast<T*>(m_base + rva) : nullptr;
    }

    // Returns how many consecutive elements are readable starting at rva.
    size_t countAvailable(DWORD rva, size_t elementSize) const { return readableFrom(rva) / elementSize; }

    const char* cstring(DWORD rva) const
    {
        size_t n = readableFrom(rva);
        auto* s = reinterpret_cast<const char*>(m_base + rva);
        return n && strnlen(s, n) < n ? s : nullptr;
    }

private:
    const IMAGE_NT_HEADERS64& nt() const { return *m_nt; }

    size_t readableFrom(DWORD rva) const
    {
        if (rva >= nt().OptionalHeader.SizeOfImage)
            return 0;
        if (rva < nt().OptionalHeader.SizeOfHeaders)
            return nt().OptionalHeader.SizeOfHeaders - rva;
        for (unsigned i = 0; i < m_sectionCount; ++i) {
            const IMAGE_SECTION_HEADER& s = m_sections[i];
            DWORD size = s.Misc.VirtualSize ? s.Misc.VirtualSize : s.SizeOfRawData;
            if (rva < s.VirtualAddress || rva - s.VirtualAddress >= size)
                continue;
            if (!(s.Characteristics & (IMAGE_SCN_MEM_READ | IMAGE_SCN_MEM_WRITE | IMAGE_SCN_MEM_EXECUTE)))
                return 0;
            if (size > nt().OptionalHeader.SizeOfImage - s.VirtualAddress)
                size = nt().OptionalHeader.SizeOfImage - s.VirtualAddress;
            return size - (rva - s.VirtualAddress);
        }
        return 0;
    }

    BYTE* m_base { nullptr };
    const IMAGE_NT_HEADERS64* m_nt { nullptr };
    const IMAGE_SECTION_HEADER* m_sections { nullptr };
    unsigned m_sectionCount { 0 };
};

static DWORD systemPageSize()
{
    static DWORD size = [] {
        SYSTEM_INFO info;
        GetSystemInfo(&info);
        return info.dwPageSize;
    }();
    return size;
}

// Makes one page writable for this object's lifetime, then restores its protection.
// An import address table is read-only once the loader has snapped it.
class WritablePage {
public:
    explicit WritablePage(void* address)
        : m_page(reinterpret_cast<void*>(reinterpret_cast<uintptr_t>(address) & ~uintptr_t(systemPageSize() - 1)))
    {
        MEMORY_BASIC_INFORMATION info;
        if (!VirtualQuery(m_page, &info, sizeof(info)) || info.State != MEM_COMMIT) {
            m_ok = false;
            return;
        }
        constexpr DWORD writable = PAGE_READWRITE | PAGE_WRITECOPY | PAGE_EXECUTE_READWRITE | PAGE_EXECUTE_WRITECOPY;
        constexpr DWORD executable = PAGE_EXECUTE | PAGE_EXECUTE_READ | PAGE_EXECUTE_READWRITE | PAGE_EXECUTE_WRITECOPY;
        if (info.Protect & writable)
            return;
        m_ok = VirtualProtect(m_page, systemPageSize(), (info.Protect & executable) ? PAGE_EXECUTE_READWRITE : PAGE_READWRITE, &m_previous);
        m_restore = m_ok;
    }
    ~WritablePage()
    {
        DWORD unused;
        if (m_restore)
            VirtualProtect(m_page, systemPageSize(), m_previous, &unused);
    }
    bool ok() const { return m_ok; }
    bool contains(void* address) const { return reinterpret_cast<uintptr_t>(address) - reinterpret_cast<uintptr_t>(m_page) < systemPageSize(); }

private:
    void* m_page;
    DWORD m_previous { 0 };
    bool m_ok { true };
    bool m_restore { false };
};

static bool isNodeExe(const char* name)
{
    return name && !_stricmp(name, "node.exe");
}

static HMODULE hostExecutable()
{
    static HMODULE module = GetModuleHandleW(nullptr);
    return module;
}

// Returns null for a malformed entry or an import by ordinal. node.exe's ordinals are meaningless in this executable.
static const char* importName(const MappedImage& image, const IMAGE_THUNK_DATA64& entry)
{
    if (IMAGE_SNAP_BY_ORDINAL64(entry.u1.Ordinal) || entry.u1.AddressOfData > MAXDWORD - offsetof(IMAGE_IMPORT_BY_NAME, Name))
        return nullptr;
    return image.cstring(DWORD(entry.u1.AddressOfData) + offsetof(IMAGE_IMPORT_BY_NAME, Name));
}

using Unresolved = NodeExeImports::Unresolved;

struct MissingImport {
    Unresolved why { Unresolved::None };
    const char* name { "" };

    explicit operator bool() const { return why != Unresolved::None; }
};

// Rebinds a load-time node.exe import address table from the node.exe the loader found to this executable's exports.
// Returns the first import this executable doesn't export. Slots for missing names aren't rebound.
static MissingImport rebindImportAddressTable(const MappedImage& image, DWORD nameTableRva, DWORD addressTableRva)
{
    auto* names = image.at<const IMAGE_THUNK_DATA64>(nameTableRva);
    auto* slots = image.at<IMAGE_THUNK_DATA64>(addressTableRva);
    if (!names || !slots)
        return { Unresolved::TableOutsideImage };
    size_t limit = std::min(image.countAvailable(nameTableRva, sizeof(*names)), image.countAvailable(addressTableRva, sizeof(*slots)));
    size_t count = 0;
    while (count < limit && names[count].u1.AddressOfData)
        ++count;
    if (count == limit)
        return { Unresolved::UnterminatedTable };

    MissingImport missing;
    for (size_t i = 0; i < count;) {
        WritablePage page(&slots[i]);
        if (!page.ok())
            return { Unresolved::VirtualProtectFailed };
        for (; i < count && page.contains(&slots[i]); ++i) {
            const char* name = importName(image, names[i]);
            FARPROC function = name ? GetProcAddress(hostExecutable(), name) : nullptr;
            if (function)
                slots[i].u1.Function = reinterpret_cast<ULONGLONG>(function);
            else if (!missing)
                missing = name ? MissingImport { Unresolved::NotExported, name } : MissingImport { Unresolved::ByOrdinal };
        }
    }
    return missing;
}

// Returns `base`'s first load-time node.exe import that this executable doesn't export.
static MissingImport redirectNodeExeImports(void* base)
{
    MappedImage image;
    if (!MappedImage::open(base, image))
        return {};
    MissingImport missing;

    if (const IMAGE_DATA_DIRECTORY* dir = image.directory(IMAGE_DIRECTORY_ENTRY_IMPORT)) {
        auto* imports = image.at<const IMAGE_IMPORT_DESCRIPTOR>(dir->VirtualAddress);
        size_t limit = image.countAvailable(dir->VirtualAddress, sizeof(*imports));
        for (size_t i = 0; imports && i < limit && imports[i].Name && imports[i].FirstThunk; ++i) {
            if (!isNodeExe(image.cstring(imports[i].Name)))
                continue;
            // Without a name table there's no way to map bound slots back to names.
            MissingImport result = imports[i].OriginalFirstThunk
                ? rebindImportAddressTable(image, imports[i].OriginalFirstThunk, imports[i].FirstThunk)
                : MissingImport { Unresolved::NoNameTable };
            if (result && !missing)
                missing = result;
        }
    }

    // For a delay-load import, only set the descriptor's cached module handle. As with node-gyp's hook, delayimp then
    // resolves each import against this executable on first call and never calls LoadLibrary("node.exe").
    if (const IMAGE_DATA_DIRECTORY* dir = image.directory(IMAGE_DIRECTORY_ENTRY_DELAY_IMPORT)) {
        auto* delays = image.at<const IMAGE_DELAYLOAD_DESCRIPTOR>(dir->VirtualAddress);
        size_t limit = image.countAvailable(dir->VirtualAddress, sizeof(*delays));
        for (size_t i = 0; delays && i < limit && delays[i].DllNameRVA; ++i) {
            // Attributes.RvaBased == 0 means the VC6 layout, where these fields are virtual addresses.
            if (!delays[i].Attributes.RvaBased || !isNodeExe(image.cstring(delays[i].DllNameRVA)))
                continue;
            auto* handle = delays[i].ModuleHandleRVA ? image.at<HMODULE>(delays[i].ModuleHandleRVA) : nullptr;
            if (!handle)
                continue;
            WritablePage page(handle);
            if (page.ok())
                InterlockedExchangePointer(reinterpret_cast<PVOID volatile*>(handle), hostExecutable());
        }
    }

    return missing;
}

// UNICODE_STRING from <winternl.h>. That header's `STRING` is ambiguous with JSC::STRING in a unified build.
struct NtUnicodeString {
    USHORT Length;
    USHORT MaximumLength;
    PWSTR Buffer;
};

struct LdrDllNotificationData {
    ULONG Flags;
    const NtUnicodeString* FullDllName;
    const NtUnicodeString* BaseDllName;
    PVOID DllBase;
    ULONG SizeOfImage;
};
constexpr ULONG LDR_DLL_NOTIFICATION_REASON_LOADED = 1;
using LdrDllNotificationFunction = VOID(CALLBACK*)(ULONG reason, const LdrDllNotificationData*, PVOID context);
using LdrRegisterDllNotificationFunction = LONG(NTAPI*)(ULONG flags, LdrDllNotificationFunction, PVOID context, PVOID* cookie);

static thread_local NodeExeImports::Scope* t_currentScope = nullptr;

} // namespace

class NodeExeImports::ScopeAccess {
public:
    static void record(Scope& scope, void* base, const NtUnicodeString* moduleName, MissingImport missing)
    {
        // A module past the capacity is treated as unseen and is redirected again after LoadLibrary returns.
        if (scope.m_notifiedCount < std::size(scope.m_notified))
            scope.m_notified[scope.m_notifiedCount++] = base;
        if (!missing || scope.m_unresolved != Unresolved::None)
            return;
        scope.m_unresolved = missing.why;
        strncpy_s(scope.m_symbol, missing.name, _TRUNCATE);
        if (moduleName && moduleName->Buffer)
            wcsncpy_s(scope.m_module, moduleName->Buffer, std::min<size_t>(moduleName->Length / sizeof(wchar_t), std::size(scope.m_module) - 1));
    }
};

namespace {

// Runs under the loader lock on the thread that called LoadLibrary, after the new module's imports are snapped and
// before its DllMain. It must not allocate, lock, or call an API that can load a module.
static VOID CALLBACK onDllNotification(ULONG reason, const LdrDllNotificationData* data, PVOID)
{
    NodeExeImports::Scope* scope = t_currentScope;
    if (reason != LDR_DLL_NOTIFICATION_REASON_LOADED || !scope || !data || !data->DllBase)
        return;
    NodeExeImports::ScopeAccess::record(*scope, data->DllBase, data->BaseDllName, redirectNodeExeImports(data->DllBase));
}

static bool registerDllNotification()
{
    static bool registered = [] {
        // Initialize these here rather than on first use inside the loader callback.
        hostExecutable();
        systemPageSize();
        auto ntdll = GetModuleHandleW(L"ntdll.dll");
        auto registerNotification = ntdll ? reinterpret_cast<LdrRegisterDllNotificationFunction>(GetProcAddress(ntdll, "LdrRegisterDllNotification")) : nullptr;
        PVOID cookie = nullptr;
        return registerNotification && registerNotification(0, onDllNotification, nullptr, &cookie) >= 0;
    }();
    return registered;
}

struct ProcessedModules {
    Lock lock;
    HashSet<void*> modules WTF_GUARDED_BY_LOCK(lock);
};
static ProcessedModules& processedModules()
{
    static NeverDestroyed<ProcessedModules> set;
    return set;
}

} // namespace

NodeExeImports::Scope::Scope()
    : m_previous(t_currentScope)
{
    registerDllNotification();
    t_currentScope = this;
}

NodeExeImports::Scope::~Scope()
{
    t_currentScope = m_previous;
}

bool NodeExeImports::Scope::hasUnresolvedImport(HMODULE loaded)
{
    if (loaded) {
        bool notified = false;
        for (size_t i = 0; !notified && i < m_notifiedCount; ++i)
            notified = m_notified[i] == loaded;
        // There's no notification for a module that was already loaded (by an earlier dlopen, by bun:ffi, or as a dependency).
        // Redirect it once, before this dlopen calls any of its exports.
        auto& processed = processedModules();
        Locker locker { processed.lock };
        if (processed.modules.add(loaded).isNewEntry && !notified) {
            wchar_t path[MAX_PATH];
            DWORD length = GetModuleFileNameW(loaded, path, MAX_PATH);
            const wchar_t* base = path + length;
            while (base > path && base[-1] != L'\\' && base[-1] != L'/')
                --base;
            NtUnicodeString name { USHORT((path + length - base) * sizeof(wchar_t)), USHORT((path + length - base) * sizeof(wchar_t)), const_cast<wchar_t*>(base) };
            ScopeAccess::record(*this, loaded, length ? &name : nullptr, redirectNodeExeImports(loaded));
        }
        if (m_unresolved != Unresolved::None)
            processed.modules.remove(loaded);
    }
    return m_unresolved != Unresolved::None;
}

WTF::String NodeExeImports::Scope::describeUnresolvedImport() const
{
    WTF::String symbol;
    switch (m_unresolved) {
    case Unresolved::None:
    case Unresolved::NotExported:
        symbol = WTF::String::fromLatin1(m_symbol);
        break;
    case Unresolved::ByOrdinal:
        symbol = "<import by ordinal>"_s;
        break;
    case Unresolved::NoNameTable:
        symbol = "<no import name table>"_s;
        break;
    case Unresolved::TableOutsideImage:
        symbol = "<import table outside image>"_s;
        break;
    case Unresolved::UnterminatedTable:
        symbol = "<unterminated import table>"_s;
        break;
    case Unresolved::VirtualProtectFailed:
        symbol = "<VirtualProtect failed>"_s;
        break;
    }
    return makeString(m_module[0] ? WTF::String(m_module) : "it"_s, " imports '"_s, symbol, "' from node.exe, which Bun does not provide"_s);
}

void NodeExeImports::forget(HMODULE module)
{
    auto& processed = processedModules();
    Locker locker { processed.lock };
    processed.modules.remove(module);
}

} // namespace Bun

#endif // OS(WINDOWS)
