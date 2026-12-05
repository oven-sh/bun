#pragma once

#include "root.h"
#include "headers-handwritten.h"
#include "BunString.h"

extern "C" bool Bun__Permission__isEnabled();
extern "C" bool Bun__Permission__refusesFileSystem();
extern "C" BunString Bun__Permission__pin(const BunString* path);
extern "C" void Bun__Permission__check(JSC::JSGlobalObject*, uint8_t scope, const BunString* resource);

namespace Bun::Permission {

// `bun_sys::permission::Scope`
enum class Scope : uint8_t {
    FileSystem,
    FileSystemRead,
    FileSystemWrite,
    ChildProcess,
    Wasi,
    WorkerThreads,
    Inspector,
    Net,
    Addon,
    Ffi,
    OpenSslStore,
};

// Throws unless the access goes ahead.
inline void check(JSC::JSGlobalObject* globalObject, Scope scope, const WTF::String& resource = emptyString())
{
    if (!Bun__Permission__isEnabled()) [[likely]]
        return;
    BunString string = Bun::toString(resource);
    Bun__Permission__check(globalObject, static_cast<uint8_t>(scope), &string);
}

// Makes `path` what to check and then to hand to the system, so that both mean the same.
inline bool pin(WTF::String& path)
{
    if (!Bun__Permission__isEnabled()) [[likely]]
        return false;
    BunString string = Bun::toString(path);
    BunString pinned = Bun__Permission__pin(&string);
    if (pinned.tag == BunStringTag::Dead)
        return false;
    path = WTF::move(pinned).transferToWTFString();
    return true;
}

// `location` as sqlite3_open_v2() takes it. It becomes the path that was checked.
inline void checkSQLiteLocation(JSC::JSGlobalObject* globalObject, UTF8CString& location, bool isReadOnly)
{
    if (!Bun__Permission__isEnabled()) [[likely]]
        return;
    auto written = WTF::String::fromUTF8(location.span());
    if (written.isEmpty() || written == ":memory:"_s)
        return;
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    auto resource = written.startsWith("file:"_s) ? emptyString() : written;
    if (pin(resource))
        location = makeUTF8CString(resource);
    check(globalObject, Scope::FileSystemRead, resource);
    RETURN_IF_EXCEPTION(scope, );
    if (!isReadOnly)
        RELEASE_AND_RETURN(scope, check(globalObject, Scope::FileSystemWrite, resource));
}

}
