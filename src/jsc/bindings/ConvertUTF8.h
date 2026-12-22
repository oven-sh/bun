#pragma once

#include <cstdint>
#include <span>

// Defined in src/simdutf_sys/bun-simdutf.cpp. `output` bounds what is written, and `input` can change during the call.
extern "C" {

struct SIMDUTFProgress {
    size_t read;
    size_t written;
};

// These convert whole characters: all of `input` if it is valid and fits, else they stop somewhere before the first that is not or does not.
SIMDUTFProgress simdutf__convert_utf8_prefix_to_utf16le(const uint8_t* input, size_t length, char16_t* output, size_t capacity);
SIMDUTFProgress simdutf__convert_utf8_prefix_to_latin1(const uint8_t* input, size_t length, char* output, size_t capacity);
}

namespace Bun {

// False unless `input` is valid UTF-8 that fills `output` exactly.
template<typename CharacterType>
[[nodiscard]] inline bool convertUTF8Exactly(std::span<const uint8_t> input, std::span<CharacterType> output)
{
    SIMDUTFProgress progress;
    if constexpr (sizeof(CharacterType) == 1)
        progress = simdutf__convert_utf8_prefix_to_latin1(input.data(), input.size(), reinterpret_cast<char*>(output.data()), output.size());
    else
        progress = simdutf__convert_utf8_prefix_to_utf16le(input.data(), input.size(), output.data(), output.size());
    return progress.read == input.size() && progress.written == output.size();
}

} // namespace Bun
