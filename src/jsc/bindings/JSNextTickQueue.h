#include "root.h"
#include "headers-handwritten.h"

#include "JavaScriptCore/JSCInlines.h"
#include "BunClientData.h"
#include <JavaScriptCore/JSInternalFieldObjectImpl.h>

namespace Bun {
using namespace JSC;

class JSNextTickQueue : public JSC::JSInternalFieldObjectImpl<3> {
public:
    using Base = JSC::JSInternalFieldObjectImpl<3>;

    template<typename, JSC::SubspaceAccess mode> static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm);

    JS_EXPORT_PRIVATE static JSNextTickQueue* create(VM&, Structure*);
    static JSNextTickQueue* create(JSC::JSGlobalObject* globalObject);
    static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    DECLARE_EXPORT_INFO;
    DECLARE_VISIT_CHILDREN;

    JSNextTickQueue(JSC::VM&, JSC::Structure*);
    void finishCreation(JSC::VM&);

    // Field 0 is the scheduled flag: 1 from process.nextTick(), 0 from processTicksAndRejections when the queue is empty. Another encoding of zero reads as not empty, which only costs a call into JS.
    bool isEmpty()
    {
        JSValue scheduled = internalField(0).get();
        return !scheduled || scheduled == jsNumber(0);
    }
    void drain(JSC::VM& vm, JSC::JSGlobalObject* globalObject);
    // Whether processTicksAndRejections is on the stack.
    bool isRunning() const { return m_isRunning; }
    // Teardown: whatever was queued no longer runs (field 0 = scheduled flag, field 2 = the JS
    // drain function). The queued callbacks go with the heap.
    void discard(JSC::VM& vm);

private:
    bool m_isRunning { false };
};
}
