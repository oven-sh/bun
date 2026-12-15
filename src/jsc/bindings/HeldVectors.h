#pragma once

#include "root.h"

namespace JSC {
class ArrayBuffer;
}

// A native job can use the vector of a view that has no ArrayBuffer (PinKind::Held). JavaScript can give the view one
// meanwhile and transfer it. The transfer goes ahead, and the vector is not freed before the job ends.
// `HeldVector` in array_buffer.rs takes and releases the holds, on the view's thread.
namespace Bun::HeldVectors {

// Has to come between the adoption of a vector by `buffer` and whatever moves or drops the contents of `buffer`.
void willBeDetachable(JSC::ArrayBuffer& buffer);

// This thread's VM has no jobs left.
void didDestroyVM();

}
