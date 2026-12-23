#pragma once

#include "root.h"
#include "GeneratedBlob.h"

namespace Bun {

class JSFile : public Bun::Bindgen::Generated::JSBlob {
    using Base = Bun::Bindgen::Generated::JSBlob;

public:
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    DECLARE_INFO;

    // They take the caller's ref on `blob`.
    static JSFile* create(JSC::VM&, JSC::Structure*, void* blob);
    static JSFile* create(JSC::JSGlobalObject*, void* blob);
    static JSC::Structure* createStructure(JSC::JSGlobalObject*);

private:
    JSFile(JSC::VM& vm, JSC::Structure* structure, void* blob)
        : Base(vm, structure, blob)
    {
    }
};

JSC::JSObject* createJSDOMFileConstructor(JSC::VM&, JSC::JSGlobalObject*);
}
