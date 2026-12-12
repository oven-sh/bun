// The C++ of `TestMemberFunctions` and `TestNative` in bindgen_test.bind.ts, which only a build with assertions has.
#include "root.h"

#if ASSERT_ENABLED || defined(BUN_DEBUG)

#include "GeneratedBindgenTest.h"
#include <JavaScriptCore/ArgList.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSPromise.h>

namespace Bun::Bindgen::Generated {

using namespace JSC;

JSValue JSTestMemberFunctions::runInCpp(JSGlobalObject* globalObject, JSValue n, bool fail)
{
    auto scope = DECLARE_THROW_SCOPE(vm());
    if (fail) {
        failInRust(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }
    JSValue twiceN = twice(globalObject, n);
    RETURN_IF_EXCEPTION(scope, {});
    static constexpr std::array<uint8_t, 3> bytes { 1, 2, 3 };
    MarkedArgumentBuffer results;
    results.append(twiceN);
    results.append(jsNumber(sum(bytes)));
    results.append(jsNumber(sum({})));
    results.append(jsNumber(callCount()));
    ASSERT(!results.hasOverflowed());
    RELEASE_AND_RETURN(scope, constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), results));
}

void JSTestMemberFunctions::setNoteInCpp(JSValue value)
{
    m_note.set(vm(), this, value);
}

JSValue JSTestMemberFunctions::noteInCpp()
{
    return m_note.get();
}

void JSTestMemberFunctions::failInCpp(JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(vm());
    throwTypeError(globalObject, scope, "thrown in C++"_s);
}

JSValue JSTestMemberFunctions::promiseInCpp(JSGlobalObject* globalObject)
{
    if (!m_promise)
        m_promise.set(vm(), this, JSPromise::create(vm(), globalObject->promiseStructure()));
    return m_promise.get();
}

JSValue JSTestMemberFunctions::measureInCpp(JSGlobalObject* globalObject, JSValue text)
{
    MarkedArgumentBuffer results;
    results.append(jsNumber(lengthOf(globalObject, asString(text))));
    results.append(self(globalObject));
    results.append(jsNumber(calls()));
    ASSERT(!results.hasOverflowed());
    return constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), results);
}

} // namespace Bun::Bindgen::Generated

namespace Bun {

using namespace JSC;

static RefPtr<BindgenTestNative>& sharedNative()
{
    static NeverDestroyed<RefPtr<BindgenTestNative>> shared;
    return shared;
}

BindgenTestNative& BindgenTestNative::shared() { return *sharedNative(); }
void BindgenTestNative::releaseShared() { sharedNative() = nullptr; }

JSValue BindgenTestNative::exercise(JSGlobalObject* globalObject, JSValue value, std::span<const uint8_t> bytes)
{
    if (!value)
        return {};
    MarkedArgumentBuffer results;
    RefPtr first = create("four"_s);
    Weak weak(*first);
    {
        Ref second = *first;
        results.append(jsNumber(first->length()));
        results.append(jsBoolean(first->isSame(second.get())));
        results.append(jsBoolean(first->isSame(create("four"_s).get())));
    }
    results.append(jsBoolean(weak.get() == first.get()));
    first = nullptr;
    results.append(jsBoolean(!weak.get()));
    results.append(jsBoolean(!tryCreate(""_s) && tryCreate("a"_s)));
    sharedNative() = create("shared"_s);
    results.append(jsNumber(shared().outliveHolder(globalObject)));
    results.append(jsNumber(liveCount()));
    results.append(jsBoolean(isObject(globalObject, value)));
    results.append(jsBoolean(realm(globalObject) == globalObject));
    unsigned calls = 0;
    run(globalObject, [&calls, captured = create("ran"_s)](auto&) { calls += captured->length(); });
    discard([&calls, captured = create("did not"_s)](auto&) { calls += captured->length(); });
    results.append(jsNumber(calls));
    results.append(jsNumber(liveCount()));
    results.append(jsNumber(bytes.size() * bytes.back()));
    ASSERT(!results.hasOverflowed());
    return constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), results);
}

}

#endif
