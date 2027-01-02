#pragma once

#include "root.h"
#include "BunStaticTierLikeness.h"

#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/WeakInlines.h>
#include <wtf/StackPointer.h>

namespace Bun {

// Holds the traps of the static tier's wrappers once there are several realms. The traps are of the main realm, and any error
// or descriptor that one makes has a constructor that leads out of a context of node:vm. Only this lookup knows the caller's realm.
class StaticTierGuard final : public JSC::JSNonFinalObject {
public:
    using Base = JSC::JSNonFinalObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags | JSC::OverridesGetOwnPropertySlot | JSC::ProhibitsPropertyCaching;
    template<typename, JSC::SubspaceAccess> static JSC::CompleteSubspace* subspaceFor(JSC::VM& vm) { return &vm.cellSpace(); }

    DECLARE_INFO;

    // Of the engine's stack.
    static constexpr size_t roomForRequest = (ASSERT_ENABLED || ASAN_ENABLED ? 256 : 24) * KB;
    static constexpr size_t roomForTrap = 2 * roomForRequest;
    static constexpr size_t roomForCall = 3 * roomForRequest;

    // As in engine.js.
    static inline double reparentings = 0;

    // Takes the traps away from the prototype of all handlers. `inherited` is INHERITED of engine.js. There is only one guard, and it is never collected.
    static void install(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSObject* traps, JSObject* inherited)
    {
        auto* structure = JSC::Structure::create(vm, globalObject, JSC::jsNull(), JSC::TypeInfo(JSC::ObjectType, StructureFlags), info());
        auto* guard = new (NotNull, JSC::allocateCell<StaticTierGuard>(vm)) StaticTierGuard(vm, structure);
        guard->finishCreation(vm);
        tables = new Tables { globalObject, traps, inherited, {}, {}, {} };
        for (unsigned n = 0; n < std::size(names); n++) {
            tables->keys[n] = JSC::Identifier::fromString(vm, names[n]);
            JSC::gcProtect(tables->methods[n] = asObject(traps->getDirect(vm, tables->keys[n])));
        }
        traps->setPrototypeDirect(vm, guard);
        for (unsigned n = 0; n < TrapCount; n++)
            RELEASE_ASSERT(JSC::JSCell::deleteProperty(traps, globalObject, tables->keys[n]));
    }

    static bool getOwnPropertySlot(JSObject* self, JSC::JSGlobalObject* caller, JSC::PropertyName name, JSC::PropertySlot& slot)
    {
        auto& vm = caller->vm();
        unsigned trap = 0;
        while (tables->keys[trap].impl() != name.uid()) {
            if (++trap == TrapCount)
                return false;
        }
        JSObject* function = tables->methods[trap];
        bool isForeign = caller != tables->main;
        // A call needs more room than the requests that it leads to.
        if ((isForeign || trap == Apply) && !slot.isVMInquiry()) {
            if (!hasRoom(vm, isForeign ? roomForTrap : roomForCall)) [[unlikely]] {
                auto scope = DECLARE_THROW_SCOPE(vm);
                JSC::throwStackOverflowError(caller, scope);
                return false;
            }
            if (isForeign)
                function = foreignTrap(caller, trap, slot.thisValue());
        }
        slot.setValue(self, 0, function);
        return true;
    }

    // The engine takes a name for a property of an array's own cell, also behind a proxy, unless it follows each step of the specification.
    static bool store(JSC::JSGlobalObject* caller, JSObject* holder, JSC::PropertyName key, JSC::JSValue value, JSC::JSValue receiver)
    {
        JSObject* inner = receiver.getObject();
        while (inner && inner->type() == JSC::ProxyObjectType)
            inner = uncheckedDowncast<JSC::ProxyObject>(inner)->target();
        if (inner && inner->type() == JSC::DerivedArrayType && Bun__StaticTier__isWrapper(JSC::JSValue::encode(inner)) && holder->type() != JSC::ProxyObjectType)
            return JSC::ordinarySetSlow(caller, holder, key, value, receiver, false);
        JSC::PutPropertySlot slot(receiver, false, JSC::PutPropertySlot::ReflectSet);
        return holder->methodTable()->put(holder, caller, key, value, slot);
    }

    // True if a wrapper has a property of its own, and otherwise its prototype.
    static JSC::EncodedJSValue ownOrPrototype(JSC::JSGlobalObject* caller, JSObject* wrapper, JSObject* handler, JSC::PropertyName name)
    {
        using JSC::JSValue;
        auto& vm = caller->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        bool isOwn;
        // This saves making a descriptor.
        if (tables && !name.isPrivateName() && !wrapper->isCallable() && hasRoom(vm, roomForTrap)) {
            JSC::MarkedArgumentBuffer args;
            args.append(JSC::jsUndefined());
            args.append(JSC::identifierToSafePublicJSValue(vm, JSC::Identifier::fromUid(vm, name.uid())));
            JSObject* method = tables->methods[HasOwn];
            JSValue flags = JSValue::decode(Bun__StaticTier__peekFlags(wrapper, JSValue::encode(args.at(1))));
            JSValue found = flags ? JSC::jsBoolean(flags.asNumber() >= 0) : JSC::call(tables->main, method, JSC::getCallData(method), handler, args);
            RETURN_IF_EXCEPTION(scope, rethrow(caller, tables->main, scope));
            isOwn = found.isTrue();
            if (JSValue known = knownPrototype(handler); known && !isOwn)
                return JSValue::encode(known);
        } else {
            isOwn = wrapper->hasOwnProperty(caller, name);
            RETURN_IF_EXCEPTION(scope, {});
        }
        RELEASE_AND_RETURN(scope, JSValue::encode(isOwn ? JSC::jsBoolean(true) : wrapper->getPrototype(caller)));
    }

private:
    StaticTierGuard(JSC::VM& vm, JSC::Structure* structure)
        : Base(vm, structure)
    {
    }

    // Members of Wrapper in engine.js.
    // clang-format off
    enum : unsigned { Has, Get, Set, Apply, DefineProperty = 8, TrapCount = 13, HasOwn = TrapCount };
    static constexpr ASCIILiteral names[] = {
        "has"_s, "get"_s, "set"_s, "apply"_s, "getPrototypeOf"_s, "getOwnPropertyDescriptor"_s, "construct"_s, "ownKeys"_s, "defineProperty"_s, "deleteProperty"_s,
        "isExtensible"_s, "setPrototypeOf"_s, "preventExtensions"_s, "hasOwn"_s, "getOwn"_s, "setOwn"_s,
    };
    // clang-format on
    struct Tables {
        JSC::JSGlobalObject* main;
        JSObject *traps, *inherited;
        JSC::Identifier keys[std::size(names)];
        JSObject* methods[std::size(names)];
        // By the hash of their realm, which they must not keep alive.
        JSC::Weak<JSC::JSFunction> foreign[31][TrapCount];
    };
    static inline Tables* tables;

    static bool hasRoom(JSC::VM& vm, size_t room) { return static_cast<char*>(currentStackPointer()) >= static_cast<char*>(vm.softStackLimit()) + room; }

    static bool isHandler(JSC::JSValue value) { return value.isObject() && asObject(value)->getPrototypeDirect() == tables->traps; }

    // What the trap would answer without a request, or nothing.
    static JSC::JSValue knownPrototype(JSObject* handler)
    {
        JSC::JSValue prototype = handler->getDirect(2), count = handler->getDirect(3);
        return !prototype.isUndefined() && count.asNumber() == reparentings ? prototype : JSC::JSValue();
    }

    // Follows the prototypes as far as that runs no code. Null if it gets to their end without meeting the main realm's Object.prototype.
    static JSC::JSValue knownTop(JSC::JSValue top)
    {
        for (int n = 0; top && top.isObject() && top != tables->main->objectPrototype() && n < 32; n++) {
            if (!asObject(top)->structure()->typeInfo().overridesGetPrototype())
                top = asObject(top)->getPrototypeDirect();
            else if (asObject(top)->type() == JSC::ProxyObjectType && isHandler(uncheckedDowncast<JSC::ProxyObject>(top)->handler()))
                top = knownPrototype(asObject(uncheckedDowncast<JSC::ProxyObject>(top)->handler()));
            else
                break;
        }
        return top;
    }

    NEVER_INLINE static JSObject* foreignTrap(JSC::JSGlobalObject* caller, unsigned trap, JSC::JSValue handler)
    {
        auto& vm = caller->vm();
        // This is all that `access` would do.
        if (trap <= Set && isHandler(handler) && knownTop(knownPrototype(asObject(handler))) == tables->main->objectPrototype())
            return tables->methods[trap];
        auto& entry = tables->foreign[reinterpret_cast<uintptr_t>(caller) % std::size(tables->foreign)][trap];
        if (auto* known = entry.get(); known && known->realm() == caller)
            return known;
        static constexpr decltype(&access) functions[TrapCount] = { access, access, access, otherTrap<3>, otherTrap<4>, otherTrap<5>, otherTrap<6>, otherTrap<7>, otherTrap<8>, otherTrap<9>, otherTrap<10>, otherTrap<11>, otherTrap<12> };
        auto* function = JSC::JSFunction::create(vm, caller, 0, tables->keys[trap].string(), functions[trap], JSC::ImplementationVisibility::Private);
        entry = JSC::Weak<JSC::JSFunction>(function);
        return function;
    }

    static JSC::JSValue forward(JSC::JSGlobalObject* realm, JSC::JSValue method, JSC::CallFrame* frame)
    {
        return JSC::call(realm, method, JSC::getCallData(method), frame->thisValue(), JSC::ArgList(frame));
    }

    // Replaces a pending error of the main realm by one of the caller's.
    static JSC::EncodedJSValue rethrow(JSC::JSGlobalObject* caller, JSC::JSGlobalObject* main, JSC::ThrowScope& scope)
    {
        auto& vm = caller->vm();
        JSObject* error = scope.exception()->value().getObject();
        if (!error || error->structure()->realm() != main || !scope.tryClearException())
            return {};
        auto read = [&](JSC::PropertyName key) {
            JSC::JSValue value = scope.exception() ? JSC::JSValue() : error->get(main, key);
            return scope.exception() ? String() : value.getString(main);
        };
        String name = read(JSC::Identifiers::nameAtom()), message = read(JSC::Identifiers::messageAtom());
        if (!scope.tryClearException())
            return {};
        if (message.isEmpty())
            return JSC::throwStackOverflowError(caller, scope), JSC::EncodedJSValue();
        return name == "RangeError"_s ? JSC::throwVMRangeError(caller, scope, message.impl()) : JSC::throwVMTypeError(caller, scope, message.impl());
    }

    template<unsigned index> static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES otherTrap(JSC::JSGlobalObject* caller, JSC::CallFrame* frame)
    {
        auto& vm = caller->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSObject* handler = asObject(frame->thisValue());
        auto* main = handler->realm();
        // A new descriptor, which would inherit the script's getters.
        if constexpr (index == DefineProperty)
            asObject(frame->argument(2))->setPrototypeDirect(vm, JSC::jsNull());
        JSC::JSValue trap = index == Apply ? handler->get(main, tables->keys[Apply]) : tables->methods[index];
        RETURN_IF_EXCEPTION(scope, rethrow(caller, main, scope));
        JSC::JSValue result = forward(caller, trap, frame);
        RETURN_IF_EXCEPTION(scope, rethrow(caller, main, scope));
        return JSC::JSValue::encode(result);
    }

    // The traps that go on to a prototype or a receiver, which a script can choose. "has", "get" and "set" take 2, 3 and 4 arguments.
    static JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES access(JSC::JSGlobalObject* caller, JSC::CallFrame* frame)
    {
        using JSC::JSValue;
        auto& vm = caller->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        size_t count = frame->argumentCount();
        JSObject* handler = asObject(frame->thisValue());
        JSObject* wrapper = asObject(handler->getDirect(1));
        auto* main = handler->realm();
        JSValue prototype = knownPrototype(handler) ?: wrapper->getPrototype(main);
        RETURN_IF_EXCEPTION(scope, rethrow(caller, main, scope));
        JSObject* holder = prototype.getObject();
        JSObject* top = knownTop(prototype) == JSC::jsNull() ? nullptr : holder;
        for (int n = 0; top && top != main->objectPrototype() && n < 32; n++) {
            if (top->structure()->typeInfo().overridesGetPrototype() && !Bun__StaticTier__isWrapper(JSValue::encode(top)))
                break;
            prototype = top->getPrototype(main);
            RETURN_IF_EXCEPTION(scope, rethrow(caller, main, scope));
            top = prototype.getObject();
        }
        // The script has the main realm already.
        if (top == main->objectPrototype())
            RELEASE_AND_RETURN(scope, JSValue::encode(forward(caller, tables->methods[count - 2], frame)));
        JSValue found = forward(main, tables->methods[HasOwn + count - 2], frame);
        RETURN_IF_EXCEPTION(scope, rethrow(caller, main, scope));
        if (found != tables->inherited)
            return JSValue::encode(found);
        found = tables->inherited->getIndexQuickly(0);
        if (found.isObject()) {
            JSC::MarkedArgumentBuffer args;
            if (count == 4)
                args.append(frame->argument(2));
            JSValue result = JSC::call(caller, found, frame->argument(count - 1), args, "An accessor is not a function"_s);
            RETURN_IF_EXCEPTION(scope, {});
            return JSValue::encode(count == 4 ? JSC::jsBoolean(true) : result);
        }
        if (found.isNull() && !holder && count < 4)
            return JSValue::encode(count == 2 ? JSC::jsBoolean(false) : JSC::jsUndefined());
        auto key = frame->argument(1).toPropertyKey(caller);
        RETURN_IF_EXCEPTION(scope, {});
        JSC::PropertyDescriptor own;
        bool isOwn = !found.isNull() && wrapper->getOwnPropertyDescriptor(main, key, own);
        RETURN_IF_EXCEPTION(scope, rethrow(caller, main, scope));
        if (isOwn || !holder)
            holder = JSC::constructEmptyObject(vm, caller->nullPrototypeObjectStructure());
        if (isOwn) {
            JSObject::defineOwnProperty(holder, caller, key, own, false);
            RETURN_IF_EXCEPTION(scope, {});
        }
        scope.release();
        if (count == 2)
            return JSValue::encode(JSC::jsBoolean(holder->hasProperty(caller, key)));
        if (count == 3) {
            JSC::PropertySlot slot(frame->argument(2), JSC::PropertySlot::InternalMethodType::Get);
            return JSValue::encode(JSValue(holder).get(caller, key, slot));
        }
        return JSValue::encode(JSC::jsBoolean(store(caller, holder, key, frame->argument(2), frame->argument(3))));
    }
};

} // namespace Bun
