#pragma once

#include "root.h"
#include "JSDOMGlobalObject.h"
#include "JSDOMWrapper.h"
#include "BunClientData.h"

namespace WebCore {

// What `Blob__sharedView` found in a value. Rust: `BlobBytes` (Blob.rs).
enum class BlobBytes : uint8_t {
    // The value holds no Blob.
    NotABlob = 0,
    InMemory = 1,
    // A file- or S3-backed Blob, which has to be read first.
    NotInMemory = 2,
};

// Borrows the bytes of the Blob that `value` holds: a Blob, or a `Bun.build()` output. Writes `ptr` and `len` only for `InMemory`. `ptr` is only valid while `value` is alive.
extern "C" BlobBytes Blob__sharedView(JSC::EncodedJSValue value, const uint8_t** ptr, size_t* len);
// A new Blob with one ref, made under the lock of `value`, which is a JSBlob.
extern "C" void* Blob__snapshot(JSC::EncodedJSValue value);
extern "C" void Blob__ref(void* impl);
extern "C" void Blob__deref(void* impl);

// False means that `value` holds no Blob, without a call into Rust: every wrapper that holds one has this cell type.
inline bool mayHoldBlob(JSC::JSValue value)
{
    return value.isCell() && value.asCell()->type() == JSC::JSType(JSDOMWrapperType);
}

// Opaque type corresponding to `bun.webcore.Blob`.
class BlobImpl;

struct BlobImplRefDerefTraits {
    static ALWAYS_INLINE BlobImpl* refIfNotNull(BlobImpl* ptr)
    {
        if (ptr) [[likely]]
            Blob__ref(ptr);
        return ptr;
    }

    static ALWAYS_INLINE BlobImpl& ref(BlobImpl& ref)
    {
        Blob__ref(&ref);
        return ref;
    }

    static ALWAYS_INLINE void derefIfNotNull(BlobImpl* ptr)
    {
        if (ptr) [[likely]]
            Blob__deref(ptr);
    }
};

}
