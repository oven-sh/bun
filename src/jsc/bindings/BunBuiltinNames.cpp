#include "root.h"
#include "BunBuiltinNames.h"
#include <algorithm>
#include <mutex>
#include <string_view>

namespace WebCore {

// Only for AtomStringImpl::add(): where the process already has an atom of the text, that one is the name, not this one.
static constinit WTF::StringImpl::StaticStringImpl builtinNameStrings[BunBuiltinNames::count] = {
#define BUN_BUILTIN_NAME_STRING(name) WTF::StringImpl::StaticStringImpl { #name ""_s, WTF::StringImpl::StringAtom },
    BUN_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(BUN_BUILTIN_NAME_STRING)
#undef BUN_BUILTIN_NAME_STRING
};

static constexpr std::string_view namesThatPassThroughProxies[] = {
#define BUN_MODULE_PRIVATE_NAME_STRING(name) #name,
    BUN_MODULE_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(BUN_MODULE_PRIVATE_NAME_STRING)
#undef BUN_MODULE_PRIVATE_NAME_STRING
};

static consteval bool passesThroughProxies(std::string_view name)
{
    return std::ranges::find(namesThatPassThroughProxies, name) != std::end(namesThatPassThroughProxies);
}

static consteval WTF::SymbolImpl::Flags flagsOfPrivateName(std::string_view name)
{
    return WTF::SymbolImpl::s_flagIsPrivate | (passesThroughProxies(name) ? WTF::SymbolImpl::s_flagPassesThroughProxies : WTF::SymbolImpl::s_flagDefault);
}

#define BUN_COUNT_NAME_THAT_PASSES(name) +passesThroughProxies(#name)
static_assert(std::size(namesThatPassThroughProxies) == 0 BUN_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(BUN_COUNT_NAME_THAT_PASSES));
#undef BUN_COUNT_NAME_THAT_PASSES

// The private names are static symbols, like JavaScriptCore's own builtin names: one immortal SymbolImpl per name shared
// by every VM, whose hash is its contents' hash rather than the next value of the process-wide symbol counter -- so the
// bytecode generated for a builtin does not depend on how many symbols the process made before this VM's names.
#define BUN_BUILTIN_PRIVATE_NAME(name) static WTF::SymbolImpl::StaticSymbolImpl name##PrivateName { #name ""_s, flagsOfPrivateName(#name) };
BUN_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(BUN_BUILTIN_PRIVATE_NAME)
#undef BUN_BUILTIN_PRIVATE_NAME
static WTF::SymbolImpl::StaticSymbolImpl* const builtinPrivateNames[BunBuiltinNames::count] = {
#define BUN_BUILTIN_PRIVATE_NAME(name) &name##PrivateName,
    BUN_COMMON_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME(BUN_BUILTIN_PRIVATE_NAME)
#undef BUN_BUILTIN_PRIVATE_NAME
};

LazyNeverDestroyed<std::array<JSC::Identifier, BunBuiltinNames::count>> BunBuiltinNames::s_publicNames;
LazyNeverDestroyed<std::array<JSC::Identifier, BunBuiltinNames::count>> BunBuiltinNames::s_privateNames;

BunBuiltinNames::BunBuiltinNames(JSC::VM& vm)
{
    // The private names are the same symbols in every VM, so the VMs look them up in one set. The engine fills it with
    // its own tables, at the first lookup of a name by its text: a start that looks none up adds none.
    static LazyNeverDestroyed<JSC::BuiltinNames::PrivateNameSet> privateNameSet;
    static std::once_flag onceFlag;
    std::call_once(onceFlag, [&] {
        s_publicNames.construct();
        s_privateNames.construct();
        for (size_t i = 0; i < count; ++i) {
            s_publicNames.get()[i] = JSC::Identifier::fromString(vm, WTF::AtomStringImpl::add(builtinNameStrings[i]).releaseNonNull());
            s_privateNames.get()[i] = JSC::Identifier::fromUid(*builtinPrivateNames[i]);
        }

        privateNameSet.construct();
        privateNameSet->reserveInitialCapacity(2 * count);
        JSC::BuiltinNames::singleton().registerExternalNames(privateNameSet.get(), builtinPrivateNames);
    });
    vm.setExternalPrivateNameSet(privateNameSet.get());
}

BunBuiltinNames::~BunBuiltinNames() = default;

} // namespace WebCore
