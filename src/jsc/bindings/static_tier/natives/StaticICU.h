// For the natives that call ICU.
#pragma once

#include "Natives.h"
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/unicode/icu/ICUHelpers.h>

extern "C" void Bun__ensureICUDefaultLocale();

namespace Bun::StaticTier::Natives {

inline UErrorCode startICU()
{
#ifdef BUN_SYSTEM_ICU
    [[maybe_unused]] static bool isDone = (Bun__ensureICUDefaultLocale(), true);
#endif
    return U_ZERO_ERROR;
}
// Keeps the latest objects of one kind, so that none needs a finalizer. Null on a failure.
template<auto close> auto* cached(const String& key, auto open)
{
    UErrorCode error = startICU();
    using Kept = std::unique_ptr<std::remove_pointer_t<decltype(open(&error))>, ICUDeleter<close>>;
    static NeverDestroyed<HashMap<String, Kept>> all;
    // It grows when it is asked for one that it has dropped, since the program then has more in use.
    static NeverDestroyed<HashSet<unsigned>> dropped;
    constexpr unsigned least = 32, most = 1024;
    if (auto found = all->find(key); found != all->end())
        return found->value.get();
    if (all->size() >= (dropped->remove(key.hash()) ? most : least)) {
        auto victim = all->random();
        if (dropped->size() >= most)
            dropped->clear();
        dropped->add(victim->key.hash());
        all->remove(victim);
    }
    auto make = [&] {
        Kept made(open(&error));
        return U_SUCCESS(error) ? std::move(made) : nullptr;
    };
    return all->ensure(key, make).iterator->value.get();
}
Value produced(auto f, auto... arguments)
{
    Vector<char16_t, 64> out;
    return U_SUCCESS(callBufferProducingFunction(f, arguments..., out)) ? Value(String(StringImpl::create8BitIfPossible(out.span()))) : Value();
}

} // namespace Bun::StaticTier::Natives
