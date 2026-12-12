#pragma once

#include <cstdint>

namespace WebCore {

// Every wrapper class whose Structure is cached on the global object gets one fixed slot here.
#define FOR_EACH_DOM_STRUCTURE_SLOT(macro)                                                                                   \
    macro(JSByteLengthQueuingStrategy)                                                                                       \
        macro(JSCompressionStream)                                                                                           \
            macro(JSCountQueuingStrategy)                                                                                    \
                macro(JSCryptoKey)                                                                                           \
                    macro(JSDecompressionStream)                                                                             \
                        macro(JSEventEmitter)                                                                                \
                            macro(JSReadableByteStreamController)                                                            \
                                macro(JSReadableStream)                                                                      \
                                    macro(JSReadableStreamAsyncIterator)                                                     \
                                        macro(JSReadableStreamBYOBReader)                                                    \
                                            macro(JSReadableStreamBYOBRequest)                                               \
                                                macro(JSReadableStreamDefaultController)                                     \
                                                    macro(JSReadableStreamDefaultReader)                                     \
                                                        macro(JSSubtleCrypto)                                                \
                                                            macro(JSTextDecoderStream)                                       \
                                                                macro(JSTextEncoderStream)                                   \
                                                                    macro(JSTransformStream)                                 \
                                                                        macro(JSTransformStreamDefaultController)            \
                                                                            macro(JSWasmStreamingCompiler)                   \
                                                                                macro(JSWritableStream)                      \
                                                                                    macro(JSWritableStreamDefaultController) \
                                                                                        macro(JSWritableStreamDefaultWriter)

#define DOM_STRUCTURE_SLOT_FORWARD_DECLARE(name) class name;
FOR_EACH_DOM_STRUCTURE_SLOT(DOM_STRUCTURE_SLOT_FORWARD_DECLARE)
#undef DOM_STRUCTURE_SLOT_FORWARD_DECLARE

enum class DOMStructureSlot : uint8_t {
#define DOM_STRUCTURE_SLOT_ENUMERATE(name) name,
    FOR_EACH_DOM_STRUCTURE_SLOT(DOM_STRUCTURE_SLOT_ENUMERATE)
#undef DOM_STRUCTURE_SLOT_ENUMERATE
        Count,
};

template<typename WrapperClass> struct DOMStructureSlotOf;

#define DOM_STRUCTURE_SLOT_SPECIALIZE(name)                               \
    template<> struct DOMStructureSlotOf<name> {                          \
        static constexpr DOMStructureSlot value = DOMStructureSlot::name; \
    };
FOR_EACH_DOM_STRUCTURE_SLOT(DOM_STRUCTURE_SLOT_SPECIALIZE)
#undef DOM_STRUCTURE_SLOT_SPECIALIZE

} // namespace WebCore
