#pragma once
#include "root.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/IteratorOperations.h>
#include <utility>

namespace Bun {

/**
 * This is `JSObject::getIfPropertyExists`, except it stops when it reaches globalObject->objectPrototype().
 *
 * This means that for a prototype pollution attack to work, they would need to modify the specific prototype instead of the generic one shared by most objects.
 *
 * This method also does not support index properties.
 */
JSC::JSValue getIfPropertyExistsPrototypePollutionMitigation(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSObject* object, const JSC::PropertyName& name);
/**
 * Same as `getIfPropertyExistsPrototypePollutionMitigation`, but uses
 * JSValue::ValueDeleted instead of `JSC::jsUndefined` to encode the lack of a
 * property. This is used by some JS bindings that want to distinguish between
 * the property not existing and the property being undefined.
 */
JSC::JSValue getIfPropertyExistsPrototypePollutionMitigationUnsafe(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSObject* object, const JSC::PropertyName& name);

ALWAYS_INLINE JSC::JSValue getIfPropertyExistsPrototypePollutionMitigation(JSC::JSGlobalObject* globalObject, JSC::JSObject* object, const JSC::PropertyName& name)
{
    return getIfPropertyExistsPrototypePollutionMitigation(JSC::getVM(globalObject), globalObject, object, name);
}

// Does [[DefineOwnProperty]] for a non-index data property and throws if the object rejects it. Plain objects use a direct store.
ALWAYS_INLINE bool defineOwnDataProperty(JSC::JSGlobalObject* globalObject, JSC::JSObject* object, JSC::PropertyName propertyName, JSC::JSValue value, unsigned attributes)
{
    auto& vm = JSC::getVM(globalObject);
    JSC::Structure* structure = object->structure();
    if (object->type() == JSC::FinalObjectType && structure->isStructureExtensible() && !JSC::isValidOffset(structure->get(vm, propertyName))) [[likely]] {
        if (object->putDirect(vm, propertyName, value, attributes)) [[likely]]
            return true;
    }
    JSC::PropertyDescriptor descriptor(value, attributes);
    return object->methodTable()->defineOwnProperty(object, globalObject, propertyName, descriptor, true);
}

// putDirect() that throws if the object rejects the store, as a read-only built-in object in a compiled executable does.
ALWAYS_INLINE bool putDirectOrThrow(JSC::JSGlobalObject* globalObject, JSC::JSObject* object, JSC::PropertyName propertyName, JSC::JSValue value, unsigned attributes)
{
    if (object->putDirect(JSC::getVM(globalObject), propertyName, value, attributes)) [[likely]]
        return true;
    JSC::PropertyDescriptor descriptor(value, attributes);
    return object->methodTable()->defineOwnProperty(object, globalObject, propertyName, descriptor, true);
}

// For a handle that is native in Node.js. It is uncloneable, and a v8.Serializer gives it to _writeHostObject().
JSC_DECLARE_HOST_FUNCTION(jsFunctionMarkAsHostObject);
inline JSC::JSValue hostObjectMark() { return JSC::jsNull(); }

// worker_threads.markAsUncloneable() and markAsUntransferable().
void markAsUncloneable(JSC::VM&, JSC::JSObject&);
void markAsUntransferable(JSC::VM&, JSC::JSObject&);

// Whether a name gets a place in the cache of identifiers. What it replaces can run the finalizer of an addon.
enum class NameIs : uint8_t {
    Common,
    Rare,
};

JSC::Identifier toIdentifier(JSC::VM&, const EncodedSlice&, NameIs);

// The structure that adding an ordinary data property leads to. Null if there is none yet.
JSC::Structure* existingTransitionLatin1(JSC::VM&, JSC::Structure*, std::span<const Latin1Character> name);

// Whether `getIteratorResult` runs `get(value)` on a result whose `done` is true. IteratorStepValue never does.
enum class IteratorDoneValue : uint8_t {
    Read,
    Skip,
};

// `{ done, value }` of an iterator result: the inline slots when `result` has the realm's iteratorResultObjectStructure, else `get(done)` then `get(value)` (both empty if either throws).
ALWAYS_INLINE std::pair<JSC::JSValue, JSC::JSValue> getIteratorResult(JSC::JSGlobalObject* globalObject, JSC::JSObject* result, IteratorDoneValue doneValue = IteratorDoneValue::Read)
{
    if (result->structureID() == globalObject->iteratorResultObjectStructure()->id()) [[likely]]
        return { result->getDirect(JSC::iteratorResultObjectDonePropertyOffset), result->getDirect(JSC::iteratorResultObjectValuePropertyOffset) };

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::JSValue done = result->get(globalObject, vm.propertyNames->done);
    RETURN_IF_EXCEPTION(scope, {});
    if (doneValue == IteratorDoneValue::Skip && done.toBoolean(globalObject))
        return { done, JSC::jsUndefined() };
    JSC::JSValue value = result->get(globalObject, vm.propertyNames->value);
    RETURN_IF_EXCEPTION(scope, {});
    return { done, value };
}

}
