#include "root.h"
#include "Bindgen/DictionaryMemberReader.h"
#include "ObjectBindings.h"
#include <JavaScriptCore/AOTPropertyWalk.h>
#include <JavaScriptCore/JSCInlines.h>
#include <wtf/UnalignedAccess.h>

namespace Bun::Bindgen {
using namespace JSC;

// `get` stops before Object.prototype.
static ALWAYS_INLINE bool canSkipPrototypeChain(JSGlobalObject* globalObject, JSObject* object)
{
    JSValue prototype = object->getPrototypeDirect();
    return prototype == globalObject->objectPrototype() || prototype.isNull();
}

// Thread.restrict() keeps the type and sets flags. One comparison tests both bytes.
static ALWAYS_INLINE bool isFinalObjectWithoutFlags(JSObject* object)
{
    static_assert(JSCell::typeInfoFlagsOffset() == JSCell::typeInfoTypeOffset() + 1 && std::endian::native == std::endian::little);
    static_assert(!static_cast<TypeInfo::InlineTypeFlags>(JSFinalObject::StructureFlags));
    return WTF::unalignedLoad<uint16_t>(reinterpret_cast<const uint8_t*>(object) + JSCell::typeInfoTypeOffset()) == FinalObjectType;
}

JSValue DictionaryMemberReader::get(unsigned index)
{
    // Asked per member: converting one can run JavaScript.
    if (isFinalObjectWithoutFlags(m_object) && canSkipPrototypeChain(m_globalObject, m_object)) [[likely]] {
        unsigned attributes = 0;
        JSValue value = m_object->getDirect(m_vm, m_memberNames[index], attributes);
        if (!value)
            return jsUndefined();
        if (!(attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue)) [[likely]]
            return value;
    } else if (AOT::PropertyWalk::isCompiledObject(m_object) && canSkipPrototypeChain(m_globalObject, m_object)) {
        JSValue value;
        switch (AOT::PropertyWalk::tryGetOwnValue(m_object, m_memberNames[index].impl(), value)) {
        case AOT::PropertyWalk::Presence::Present:
            return value;
        case AOT::PropertyWalk::Presence::Absent:
            return jsUndefined();
        case AOT::PropertyWalk::Presence::Unknown:
            break;
        }
    }
    return getIfPropertyExistsPrototypePollutionMitigation(m_vm, m_globalObject, m_object, m_memberNames[index]);
}

JSValue DictionaryMemberReader::getAsWebIDL(const Identifier& name)
{
    auto scope = DECLARE_THROW_SCOPE(m_vm);
    JSValue value = m_object->get(m_globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    return value;
}

}
