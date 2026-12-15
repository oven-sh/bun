#include "config.h"
#include "CryptoAlgorithmXOF.h"

#if ENABLE(WEB_CRYPTO)

#include <array>
#include <bit>
#include <openssl/mem.h>

namespace WebCore {

namespace {

class KeccakSponge {
public:
    explicit KeccakSponge(size_t rate)
        : m_rate(rate)
    {
    }

    ~KeccakSponge() { OPENSSL_cleanse(m_state.data(), sizeof(m_state)); }

    void absorb(std::span<const uint8_t> input)
    {
        while (!input.empty()) {
            if (!m_offset && input.size() >= m_rate) {
                for (size_t lane = 0; lane < m_rate / 8; ++lane) {
                    uint64_t value = 0;
                    for (size_t i = 0; i < 8; ++i)
                        value |= static_cast<uint64_t>(input[lane * 8 + i]) << (8 * i);
                    m_state[lane] ^= value;
                }
                permute();
                input = input.subspan(m_rate);
                continue;
            }
            xorByte(m_offset++, input[0]);
            input = input.subspan(1);
            if (m_offset == m_rate) {
                permute();
                m_offset = 0;
            }
        }
    }

    void squeeze(uint8_t domainSeparation, std::span<uint8_t> output)
    {
        xorByte(m_offset, domainSeparation);
        xorByte(m_rate - 1, 0x80);
        for (size_t i = 0; i < output.size(); ++i) {
            size_t offset = i % m_rate;
            if (!offset)
                permute();
            output[i] = static_cast<uint8_t>(m_state[offset / 8] >> (8 * (offset % 8)));
        }
    }

private:
    void xorByte(size_t offset, uint8_t byte) { m_state[offset / 8] ^= static_cast<uint64_t>(byte) << (8 * (offset % 8)); }

    // Keccak-p[1600, 12]: the last 12 rounds of Keccak-f[1600].
    void permute()
    {
        static constexpr std::array<uint64_t, 12> roundConstants {
            0x000000008000808bULL, 0x800000000000008bULL, 0x8000000000008089ULL, 0x8000000000008003ULL,
            0x8000000000008002ULL, 0x8000000000000080ULL, 0x000000000000800aULL, 0x800000008000000aULL,
            0x8000000080008081ULL, 0x8000000000008080ULL, 0x0000000080000001ULL, 0x8000000080008008ULL
        };
        static constexpr std::array<int, 24> rotations { 1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44 };
        static constexpr std::array<uint8_t, 24> lanes { 10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1 };

        auto& a = m_state;
        for (auto roundConstant : roundConstants) {
            std::array<uint64_t, 5> c;
            for (size_t x = 0; x < 5; ++x)
                c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20];
            for (size_t x = 0; x < 5; ++x) {
                uint64_t d = c[(x + 4) % 5] ^ std::rotl(c[(x + 1) % 5], 1);
                for (size_t y = 0; y < 25; y += 5)
                    a[x + y] ^= d;
            }
            uint64_t carried = a[1];
            for (size_t i = 0; i < 24; ++i) {
                uint64_t next = a[lanes[i]];
                a[lanes[i]] = std::rotl(carried, rotations[i]);
                carried = next;
            }
            for (size_t y = 0; y < 25; y += 5) {
                for (size_t x = 0; x < 5; ++x)
                    c[x] = a[y + x];
                for (size_t x = 0; x < 5; ++x)
                    a[y + x] = c[x] ^ (~c[(x + 1) % 5] & c[(x + 2) % 5]);
            }
            a[0] ^= roundConstant;
        }
    }

    std::array<uint64_t, 25> m_state {};
    size_t m_rate;
    size_t m_offset { 0 };
};

}

static constexpr size_t rate128 = 168;
static constexpr size_t rate256 = 136;

static Vector<uint8_t, 9> lengthEncode(uint64_t value)
{
    Vector<uint8_t, 9> encoded;
    for (; value; value >>= 8)
        encoded.insert(0, static_cast<uint8_t>(value));
    encoded.append(static_cast<uint8_t>(encoded.size()));
    return encoded;
}

// https://www.rfc-editor.org/rfc/rfc9861#section-3.2
static void kangarooTwelve(size_t rate, std::span<const uint8_t> message, std::span<const uint8_t> customization, std::span<uint8_t> output)
{
    constexpr size_t chunkSize = 8192;
    Vector<uint8_t> suffix(customization);
    suffix.appendVector(lengthEncode(customization.size()));
    size_t total = message.size() + suffix.size();

    auto absorbRange = [&](KeccakSponge& sponge, size_t begin, size_t end) {
        if (begin < message.size())
            sponge.absorb(message.subspan(begin, std::min(end, message.size()) - begin));
        if (end > message.size()) {
            size_t suffixBegin = std::max(begin, message.size()) - message.size();
            sponge.absorb(suffix.span().subspan(suffixBegin, end - message.size() - suffixBegin));
        }
    };

    KeccakSponge finalNode { rate };
    absorbRange(finalNode, 0, std::min(total, chunkSize));
    if (total <= chunkSize) {
        finalNode.squeeze(0x07, output);
        return;
    }

    finalNode.absorb(std::array<uint8_t, 8> { 0x03 });
    std::array<uint8_t, 64> chainingValueStorage;
    auto chainingValue = std::span { chainingValueStorage }.first(rate == rate128 ? 32 : 64);
    size_t chunks = 0;
    for (size_t offset = chunkSize; offset < total; offset += chunkSize, ++chunks) {
        KeccakSponge leaf { rate };
        absorbRange(leaf, offset, std::min(total, offset + chunkSize));
        leaf.squeeze(0x0B, chainingValue);
        finalNode.absorb(chainingValue);
    }
    finalNode.absorb(lengthEncode(chunks).span());
    finalNode.absorb(std::array<uint8_t, 2> { 0xFF, 0xFF });
    finalNode.squeeze(0x06, output);
}

void CryptoAlgorithmXOF::digest(CryptoAlgorithmParameters&& parameters, Vector<uint8_t>&& message, VectorCallback&& callback, ExceptionCallback&& exceptionCallback, ScriptExecutionContext& context, WorkQueue& workQueue)
{
    dispatchOperationInWorkQueue(workQueue, context, WTF::move(callback), WTF::move(exceptionCallback),
        [identifier = parameters.identifier, xof = std::get<CryptoAlgorithmXofParams>(WTF::move(parameters.dictionary)), message = WTF::move(message)]() -> ExceptionOr<Vector<uint8_t>> {
            Vector<uint8_t> output;
            if (!output.tryGrow(xof.outputLength / 8))
                return Exception { OperationError };
            bool is128Bit = identifier == CryptoAlgorithmIdentifier::TurboSHAKE128 || identifier == CryptoAlgorithmIdentifier::KT128;
            size_t rate = is128Bit ? rate128 : rate256;
            if (identifier == CryptoAlgorithmIdentifier::KT128 || identifier == CryptoAlgorithmIdentifier::KT256) {
                kangarooTwelve(rate, message.span(), xof.customization.span(), output.mutableSpan());
                return output;
            }
            KeccakSponge sponge { rate };
            sponge.absorb(message.span());
            sponge.squeeze(xof.domainSeparation, output.mutableSpan());
            return output;
        });
}

} // namespace WebCore

#endif // ENABLE(WEB_CRYPTO)
