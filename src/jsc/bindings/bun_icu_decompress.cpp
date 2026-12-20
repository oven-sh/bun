// Per-item zstd decompression hook for ICU common data.
//
// src/icu/sys/package.rs calls bun_icu_maybe_decompress for each item it finds.
// Display-name items (curr/ lang/ region/ unit/ zone/, non-en) are stored as
// raw zstd frames; everything else keeps its 0xda27 header and passes through
// after one u32 compare. Decompressed buffers are cached for the process
// lifetime, keyed by their .rodata address.

#include "root.h"

// The repacked ICU data archive is produced by oven-sh/WebKit's Dockerfile / Dockerfile.musl /
// Dockerfile.windows / Dockerfile.freebsd / Dockerfile.android. On macOS ICU is the unmodified system one, so there is
// nothing to decompress and the weak externs below would have no definer —
// gate the implementation to the platforms whose prebuilts carry compressed
// items.
//
// Windows note: COFF has no true weak-undefined symbols — clang lowers each
// declaration to a per-TU weak external with an absolute-0 default, which is
// fine here because this is the only TU referencing the dict symbols and the
// repacked sicudt.lib defines them anyway (an unresolved weak external only
// becomes a problem when two TUs reference it, see the WTFTimer__* notes in
// oven-sh/WebKit).
#if OS(LINUX) || OS(WINDOWS) || OS(FREEBSD)

#include "MimallocWTFMalloc.h"

#include <JavaScriptCore/YarrUnicodeDataVersion.h>
#include <unicode/uchar.h>
#include <unicode/uvernum.h>
#include <wtf/HashMap.h>
#include <wtf/Lock.h>
#include <wtf/NeverDestroyed.h>
#include <string_view>

#include "../../icu_data/icu_data.h"

#ifndef BUN_SYSTEM_ICU
static_assert(U_ICU_VERSION_MAJOR_NUM == 79 && U_ICU_VERSION_MINOR_NUM == 1, "src/icu is for another version of ICU, see src/icu/README.md");

// "18.0" gives 1800. ICU has its version of Unicode as a string only.
static constexpr unsigned unicodeVersion(const char* version)
{
    unsigned parts[2] = { 0, 0 };
    for (unsigned part = 0; *version && part < 2; ++version) {
        if (*version == '.')
            ++part;
        else
            parts[part] = parts[part] * 10 + (*version - '0');
    }
    return parts[0] * 100 + parts[1];
}

// String.prototype.toUpperCase() and process.versions.unicode are ICU's. The properties and the case folding of a
// regular expression are tables that WebKit makes from the files of its Source/JavaScriptCore/ucd. They may be of a
// later version of Unicode than ICU, and not of an earlier one: then a RegExp does not know a character that a string does.
static_assert(unicodeVersion(U_UNICODE_VERSION) <= YARR_UCD_VERSION_MAJOR * 100 + YARR_UCD_VERSION_MINOR, "ICU has a later version of Unicode than Source/JavaScriptCore/ucd of oven-sh/WebKit, see src/icu/README.md");
#endif

namespace Bun {

class ICUDecompressor {
public:
    static ICUDecompressor& get()
    {
        static LazyNeverDestroyed<ICUDecompressor> instance;
        static std::once_flag once;
        std::call_once(once, [] { instance.construct(); });
        return instance.get();
    }

    const void* decompress(const void* p, int32_t* length)
    {
        Locker locker { m_lock };

        int32_t size = Bun__ICUItem__size(p, *length);
        if (size < 0)
            return p;

        if (auto it = m_cache.find(p); it != m_cache.end()) {
            *length = size;
            return it->value;
        }

        // tryAlignedMalloc asserts size is a multiple of alignment in debug
        // builds; ICU item sizes are only 4-aligned, so round up.
        size_t alloc = WTF::roundUpToMultipleOf<16>(static_cast<size_t>(size));
        std::unique_ptr<void, decltype([](void* block) { MimallocMalloc::free(block); })> buf { MimallocMalloc::tryAlignedMalloc(alloc, 16) };
        if (!buf || !decompressICUItem(m_dictionary, p, *length, buf.get(), size))
            return p;

        m_cache.add(p, buf.get());
        *length = size;
        return buf.release();
    }

private:
    ICUDecompressor() = default;

    friend class WTF::LazyNeverDestroyed<ICUDecompressor>;

    WTF::Lock m_lock;
    WTF::HashMap<const void*, void*> m_cache WTF_GUARDED_BY_LOCK(m_lock);
    ICUDictionary* m_dictionary WTF_GUARDED_BY_LOCK(m_lock) { nullptr };
};

} // namespace Bun

extern "C" const void* bun_icu_maybe_decompress(const void* p, int32_t* length, const char* name, size_t nameLength)
{
    if (!p)
        return p;
    uint32_t magic;
    std::memcpy(&magic, p, sizeof(magic));
    // "BUNI": the 16 bytes `--trim` leaves of the items that it removes (src/trim/icu_data.rs).
    constexpr std::string_view removed = "BUNICUREMOVED";
    if (magic == 0x494E5542u && !std::memcmp(p, removed.data(), removed.size())) [[unlikely]] {
        struct {
            uint8_t namesFeature;
            uint8_t feature[2];
        } reason;
        std::memcpy(&reason, static_cast<const char*>(p) + removed.size(), sizeof(reason));
        if (!reason.namesFeature)
            Bun__abortForRemovedLocaleData();
        Bun__abortForRemovedICUData(reason.feature[0] | reason.feature[1] << 8, name, nameLength);
    }
    if (!Bun::isCompressedICUItem(p)) [[likely]]
        return p;
    return Bun::ICUDecompressor::get().decompress(p, length);
}

#endif // OS(LINUX) || OS(WINDOWS) || OS(FREEBSD)
