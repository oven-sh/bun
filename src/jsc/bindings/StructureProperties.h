#pragma once

#include "root.h"
#include <JavaScriptCore/Structure.h>

namespace Bun {

// The Structure lists every own property of the object, and none of them runs code when it is read. An ordinary object
// that lost many properties is a dictionary whose Structure lists them as well.
inline bool listsOwnProperties(JSC::Structure* structure)
{
    if (structure->hasNonReifiedStaticProperties())
        return false;
    if (structure->canPerformFastPropertyEnumeration())
        return true;
    return structure->isUncacheableDictionary()
        && structure->typeInfo().type() == JSC::FinalObjectType
        && !structure->typeInfo().overridesGetOwnPropertySlot()
        && !JSC::hasIndexedProperties(structure->indexingType())
        && !structure->hasAnyKindOfGetterSetterProperties()
        && !structure->hasUnderscoreProtoPropertyExcludingOriginalProto();
}

} // namespace Bun
