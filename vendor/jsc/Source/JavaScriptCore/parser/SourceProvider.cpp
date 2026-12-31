/*
 * Copyright (C) 2013-2023 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "SourceProvider.h"

#include <wtf/FileHandle.h>
#include <wtf/FileSystem.h>
#include <wtf/ProcessID.h>
#include <wtf/UnalignedAccess.h>
#include <wtf/text/MakeString.h>

namespace JSC {

DEFINE_ALLOCATOR_WITH_HEAP_IDENTIFIER(StringSourceProvider);

SourceProvider::SourceProvider(const SourceOrigin& sourceOrigin, String&& sourceURL, String&& preRedirectURL, SourceTaintedness taintedness, const TextPosition& startPosition, SourceProviderSourceType sourceType)
    : m_sourceType(sourceType)
    , m_sourceOrigin(sourceOrigin)
    , m_sourceURL(WTF::move(sourceURL))
    , m_preRedirectURL(WTF::move(preRedirectURL))
    , m_startPosition(startPosition)
    , m_taintedness(taintedness)
{
}

#if USE(BUN_JSC_ADDITIONS)
SourceProvider::SourceProvider(const SourceOrigin& sourceOrigin, String&& sourceURL, String&& preRedirectURL, SourceTaintedness taintedness, const TextPosition& startPosition, SourceProviderSourceType sourceType, SourceProvenance provenance)
    : SourceProvider(sourceOrigin, WTF::move(sourceURL), WTF::move(preRedirectURL), taintedness, startPosition, sourceType)
{
    m_provenance = provenance;
}
#endif

SourceProvider::~SourceProvider() = default;

void SourceProvider::lockUnderlyingBuffer()
{
    if (!m_lockingCount++)
        lockUnderlyingBufferImpl();
}

void SourceProvider::unlockUnderlyingBuffer()
{
    if (!--m_lockingCount)
        unlockUnderlyingBufferImpl();
}

CodeBlockHash SourceProvider::codeBlockHashConcurrently(int startOffset, int endOffset, CodeSpecializationKind kind) const
{
    CodeBlockHash result;
    withSourceConcurrently([&](StringView entireSourceCode) {
        result = CodeBlockHash { entireSourceCode.substring(startOffset, endOffset - startOffset), entireSourceCode, kind };
    });
    return result;
}

void SourceProvider::withSourceConcurrently(const ScopedLambda<void(StringView)>& function) const
{
    function(source());
}

void SourceProvider::lockUnderlyingBufferImpl() { }

void SourceProvider::unlockUnderlyingBufferImpl() { }

void SourceProvider::getID()
{
    if (!m_id) {
        static std::atomic<SourceID> nextProviderID = nullID;
        m_id = ++nextProviderID;
        RELEASE_ASSERT(m_id);
    }
}

const String& SourceProvider::sourceURLStripped()
{
    if (m_sourceURL.isNull()) [[unlikely]]
        return m_sourceURLStripped;
    if (!m_sourceURLStripped.isNull()) [[likely]]
        return m_sourceURLStripped;
    m_sourceURLStripped = URL(m_sourceURL.impl()).strippedForUseAsReport();
    return m_sourceURLStripped;
}

UTF8CString SourceProvider::sourceCodeDumpFilePath(const UTF8CString& dumpDirectory)
{
    if (m_sourceCodeDumped.load(std::memory_order_acquire)) {
        Locker locker { m_sourceCodeDumpLock };
        return m_sourceCodeDumpFilePath;
    }

    Locker locker { m_sourceCodeDumpLock };
    if (m_sourceCodeDumped.load(std::memory_order_relaxed))
        return m_sourceCodeDumpFilePath;

    auto tryExtractLocalPath = [](const String& urlString) -> String {
        if (urlString.isNull())
            return { };
        if (urlString.startsWith('/'))
            return urlString;
        if (urlString.startsWith("file://"_s))
            return URL(urlString.impl()).fileSystemPath();
        return { };
    };

    String localPath = tryExtractLocalPath(sourceURL());

    if (!localPath.isNull())
        m_sourceCodeDumpFilePath = FileSystem::fileSystemRepresentation(localPath.impl());
    else {
        auto baseName = makeString("source-"_s, asID(), '-', WTF::getCurrentProcessID());
        String filePath;
        FileSystem::FileHandle handle;
        if (dumpDirectory.isNull()) {
            auto result = FileSystem::openTemporaryFile(baseName, ".js"_s);
            filePath = WTF::move(result.first);
            handle = WTF::move(result.second);
        } else {
            filePath = makeString(dumpDirectory, FileSystem::pathSeparator, baseName, ".js"_s);
            handle = FileSystem::openFile(filePath.impl(), FileSystem::FileOpenMode::Truncate);
        }
        if (handle) {
            auto sourceText = makeUTF8CString(source());
            handle.write(WTF::asByteSpan(sourceText.span()));
            handle.flush();
            m_sourceCodeDumpFilePath = FileSystem::fileSystemRepresentation(filePath.impl());
        }
    }

    m_sourceCodeDumped.store(true, std::memory_order_release);
    return m_sourceCodeDumpFilePath;
}

#if ENABLE(WEBASSEMBLY)
BaseWebAssemblySourceProvider::BaseWebAssemblySourceProvider(const SourceOrigin& sourceOrigin, String&& sourceURL)
    : SourceProvider(sourceOrigin, WTF::move(sourceURL), String(), SourceTaintedOrigin::Untainted, TextPosition(), SourceProviderSourceType::WebAssembly)
{
}
#endif

// Where each line of a text starts, in about one byte per line:
//
//     u32 lineCount
//     { u32 lineStart, u32 streamOffset }   one per block of linesPerBlock lines
//     stream                                for each line but the last of its block: its length, terminator included, as a LEB128
//
// The u32s are in the byte order of the machine, and the bytes need no alignment. The bytecode cache holds these bytes as
// they are: a change to the layout comes with a new cachedTypesFormatRevision.
//
// A lookup is what the first stack trace through a call site pays for each of its frames, so this reads the bytes
// directly. With checked spans and WTF::LEBDecoder such a stack trace of 12 frames executed 20% more instructions than
// when the code had its lines and columns, and it executes 8% more with this.
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

class EncodedLineStarts {
public:
    static constexpr unsigned linesPerBlock = 64;

    struct Line {
        unsigned line0Based;
        unsigned start;
    };

    explicit EncodedLineStarts(std::span<const uint8_t> bytes)
        : m_blocks(bytes.data() + sizeof(uint32_t))
        , m_lineCount(WTF::unalignedLoad<uint32_t>(bytes.data()))
    {
    }

    unsigned lineCount() const { return m_lineCount; }

    // An offset past the end of the text clamps to the last line rather than being refused, because
    // callers reach here from error reporting, where an approximate answer beats none.
    Line lineContaining(unsigned offset) const
    {
        unsigned block = 0;
        for (unsigned count = blockCount(); count > 1;) {
            unsigned half = count / 2;
            block += blockLineStart(block + half) <= offset ? half : 0;
            count -= half;
        }
        return walk(block, [&](Line next) { return next.start <= offset; });
    }

    unsigned startOfLine(unsigned line0Based) const
    {
        ASSERT(line0Based < m_lineCount);
        return walk(line0Based / linesPerBlock, [&](Line next) { return next.line0Based <= line0Based; }).start;
    }

private:
    unsigned blockCount() const { return (m_lineCount + linesPerBlock - 1) / linesPerBlock; }
    unsigned blockLineStart(unsigned block) const { return WTF::unalignedLoad<uint32_t>(m_blocks + 2 * sizeof(uint32_t) * block); }
    unsigned blockStreamOffset(unsigned block) const { return WTF::unalignedLoad<uint32_t>(m_blocks + 2 * sizeof(uint32_t) * block + sizeof(uint32_t)); }

    // The last line of the block that `accepts` takes, from the block's first line on.
    template<typename Functor>
    ALWAYS_INLINE Line walk(unsigned block, const Functor& accepts) const
    {
        Line line { block * linesPerBlock, blockLineStart(block) };
        unsigned end = std::min(line.line0Based + linesPerBlock, m_lineCount);
        const uint8_t* cursor = m_blocks + 2 * sizeof(uint32_t) * blockCount() + blockStreamOffset(block);
        while (line.line0Based + 1 < end) {
            unsigned length = *cursor++;
            if (length & 0x80) [[unlikely]] {
                length &= 0x7f;
                for (unsigned shift = 7;; shift += 7) {
                    unsigned byte = *cursor++;
                    length |= (byte & 0x7f) << shift;
                    if (!(byte & 0x80))
                        break;
                }
            }
            Line next { line.line0Based + 1, line.start + length };
            if (!accepts(next))
                break;
            line = next;
        }
        return line;
    }

    const uint8_t* m_blocks;
    unsigned m_lineCount;
};

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#if CPU(ARM64)
template<typename CharType>
static constexpr size_t lineStartBlockSize = 64 / sizeof(CharType);

// Returns one bit per character of the block, set where a line ends: at every line terminator
// except a CR that begins a CRLF pair. `block` carries one character past the block so that a pair
// split across two blocks is still seen.
template<typename CharType>
ALWAYS_INLINE static uint64_t lineEndBitsInBlock(std::span<const CharType, lineStartBlockSize<CharType> + 1> block)
{
    constexpr uint8_t weightValues[16] = { 1, 2, 4, 8, 16, 32, 64, 128, 1, 2, 4, 8, 16, 32, 64, 128 };
    const auto weights = simde_vld1q_u8(weightValues);
    if constexpr (std::is_same_v<CharType, Latin1Character>) {
        auto weighted = [&](std::span<const CharType, 17> input) ALWAYS_INLINE_LAMBDA {
            auto vector = simde_vld1q_u8(std::bit_cast<const uint8_t*>(input.data()));
            auto nextIsLineFeed = simde_vceqq_u8(simde_vld1q_u8(std::bit_cast<const uint8_t*>(input.template subspan<1>().data())), simde_vdupq_n_u8('\n'));
            auto lineFeed = simde_vceqq_u8(vector, simde_vdupq_n_u8('\n'));
            auto loneCarriageReturn = simde_vbicq_u8(simde_vceqq_u8(vector, simde_vdupq_n_u8('\r')), nextIsLineFeed);
            return simde_vandq_u8(simde_vorrq_u8(lineFeed, loneCarriageReturn), weights);
        };
        auto packed = simde_vpaddq_u8(
            simde_vpaddq_u8(weighted(block.template subspan<0, 17>()), weighted(block.template subspan<16, 17>())),
            simde_vpaddq_u8(weighted(block.template subspan<32, 17>()), weighted(block.template subspan<48, 17>())));
        packed = simde_vpaddq_u8(packed, packed);
        return simde_vgetq_lane_u64(simde_vreinterpretq_u64_u8(packed), 0);
    } else {
        auto narrowed = [&](std::span<const CharType, 9> input) ALWAYS_INLINE_LAMBDA {
            auto vector = simde_vld1q_u16(std::bit_cast<const uint16_t*>(input.data()));
            auto nextIsLineFeed = simde_vceqq_u16(simde_vld1q_u16(std::bit_cast<const uint16_t*>(input.template subspan<1>().data())), simde_vdupq_n_u16('\n'));
            auto lineFeed = simde_vceqq_u16(vector, simde_vdupq_n_u16('\n'));
            auto loneCarriageReturn = simde_vbicq_u16(simde_vceqq_u16(vector, simde_vdupq_n_u16('\r')), nextIsLineFeed);
            auto separator = simde_vceqq_u16(simde_vandq_u16(vector, simde_vdupq_n_u16(0xFFFE)), simde_vdupq_n_u16(0x2028));
            return simde_vmovn_u16(simde_vorrq_u16(simde_vorrq_u16(lineFeed, loneCarriageReturn), separator));
        };
        auto low = simde_vandq_u8(simde_vcombine_u8(narrowed(block.template subspan<0, 9>()), narrowed(block.template subspan<8, 9>())), weights);
        auto high = simde_vandq_u8(simde_vcombine_u8(narrowed(block.template subspan<16, 9>()), narrowed(block.template subspan<24, 9>())), weights);
        auto packed = simde_vpaddq_u8(low, high);
        packed = simde_vpaddq_u8(packed, packed);
        packed = simde_vpaddq_u8(packed, packed);
        return simde_vgetq_lane_u32(simde_vreinterpretq_u32_u8(packed), 0);
    }
}

// Appends the line starts found in the 64-byte blocks at the front of the text and returns how many
// characters were scanned. The final block is left to the caller, so the character after every
// scanned block exists. Writing a block's first two line starts unconditionally leaves a branch only
// for blocks with more line ends, instead of one per line end, which typical source mispredicts.
template<typename CharType>
static size_t appendLineStartsInBlocks(std::span<const CharType> text, Vector<unsigned>& lineStarts)
{
    constexpr size_t blockSize = lineStartBlockSize<CharType>;
    std::array<unsigned, 512> buffer;
    size_t bufferSize = 0;
    size_t index = 0;
    for (; index + blockSize < text.size(); index += blockSize) {
        uint64_t mask = lineEndBitsInBlock(text.subspan(index).template first<blockSize + 1>());
        unsigned count = std::popcount(mask);
        unsigned lineStart = static_cast<unsigned>(index + 1);
        buffer[bufferSize] = lineStart + std::countr_zero(mask);
        mask &= mask - 1;
        buffer[bufferSize + 1] = lineStart + std::countr_zero(mask);
        mask &= mask - 1;
        for (unsigned i = 2; i < count; ++i) {
            buffer[bufferSize + i] = lineStart + std::countr_zero(mask);
            mask &= mask - 1;
        }
        bufferSize += count;
        if (bufferSize > buffer.size() - blockSize) [[unlikely]] {
            lineStarts.append(std::span { buffer }.first(bufferSize));
            bufferSize = 0;
        }
    }
    lineStarts.append(std::span { buffer }.first(bufferSize));
    return index;
}
#endif

template<typename CharType>
Vector<unsigned> LineStartTable::build(std::span<const CharType> text)
{
    Vector<unsigned> lineStarts;
    lineStarts.append(0);

    // A line starts after every terminator except a CR that begins a CRLF pair, whose LF starts it.
    auto addLineStartAfterTerminator = [&](size_t index) {
        if (index + 1 < text.size() && isCRLFPair(text[index], text[index + 1]))
            return;
        lineStarts.append(static_cast<unsigned>(index + 1));
    };

    using UnsignedType = SameSizeUnsignedInteger<CharType>;
    constexpr size_t stride = SIMD::stride<CharType>;
    constexpr uint64_t laneBits = (uint64_t { 1 } << SIMD::bitsPerLaneInMask<CharType>) - 1;
    size_t index = 0;
#if CPU(ARM64)
    index = appendLineStartsInBlocks(text, lineStarts);
#endif
    for (; index + stride <= text.size(); index += stride) {
        auto lanes = lineTerminatorLanes<CharType>(SIMD::load(std::bit_cast<const UnsignedType*>(text.subspan(index, stride).data())));
        for (uint64_t mask = SIMD::laneMask(lanes); mask; ) {
            unsigned bit = std::countr_zero(mask);
            addLineStartAfterTerminator(index + bit / SIMD::bitsPerLaneInMask<CharType>);
            mask &= ~(laneBits << bit);
        }
    }
    for (; index < text.size(); ++index) {
        if (isLineTerminator(text[index]))
            addLineStartAfterTerminator(index);
    }

    return lineStarts;
}

LineStarts LineStartTable::encode(const Vector<unsigned>& lineStarts)
{
    Vector<uint32_t> header { static_cast<uint32_t>(lineStarts.size()) };
    Vector<uint8_t> stream;
    for (size_t line = 0; line < lineStarts.size(); ++line) {
        if (line % EncodedLineStarts::linesPerBlock) {
            unsigned length = lineStarts[line] - lineStarts[line - 1];
            for (; length >= 0x80; length >>= 7)
                stream.append(static_cast<uint8_t>(length | 0x80));
            stream.append(static_cast<uint8_t>(length));
        } else {
            header.append(lineStarts[line]);
            header.append(static_cast<uint32_t>(stream.size()));
        }
    }

    auto headerBytes = asByteSpan(header.span());
    Ref owner = ThreadSafeRefCountedFixedVector<uint8_t>::create(headerBytes.size() + stream.size());
    memcpySpan(owner->span().first(headerBytes.size()), headerBytes);
    memcpySpan(owner->span().subspan(headerBytes.size()), stream.span());
    return { owner->span(), WTF::move(owner) };
}

const LineStarts& LineStartTable::ensureBuilt(StringView text)
{
    if (!m_lineStarts)
        m_lineStarts = encode(text.is8Bit() ? build(text.span8()) : build(text.span16()));
    return m_lineStarts;
}

LineStarts LineStartTable::lineStarts(StringView text)
{
    Locker locker { m_lock };
    return ensureBuilt(text);
}

LineStarts LineStartTable::lineStartsIfBuilt() const
{
    Locker locker { m_lock };
    return m_lineStarts;
}

void LineStartTable::setLineStarts(LineStarts&& lineStarts)
{
    Locker locker { m_lock };
    if (!m_lineStarts)
        m_lineStarts = WTF::move(lineStarts);
}

static unsigned lineEndFor(StringView text, const EncodedLineStarts& lineStarts, unsigned line0Based)
{
    unsigned length = text.length();
    // A non-final line's end comes from the next line's start, which is past the terminator, so the
    // terminator has to be backed over.
    unsigned lineEnd = (line0Based + 1 < lineStarts.lineCount()) ? lineStarts.startOfLine(line0Based + 1) : length;
    if (lineEnd < length) {
        if (lineEnd >= 2 && isCRLFPair(text[lineEnd - 2], text[lineEnd - 1]))
            lineEnd -= 2;
        else
            lineEnd -= 1;
    }
    return lineEnd;
}

LineColumn LineStartTable::lineColumnForOffset(StringView text, unsigned offset)
{
    Locker locker { m_lock };
    auto line = EncodedLineStarts { ensureBuilt(text).bytes }.lineContaining(offset);
    return { line.line0Based, offset - line.start };
}

LineStartTable::PositionInfo LineStartTable::positionInfoForOffset(StringView text, unsigned offset)
{
    Locker locker { m_lock };
    EncodedLineStarts lineStarts { ensureBuilt(text).bytes };
    auto line = lineStarts.lineContaining(offset);
    return {
        line.line0Based,
        offset - line.start,
        line.start,
        lineEndFor(text, lineStarts, line.line0Based),
    };
}

LineColumn LineStartTable::zeroBasedLineColumnForOffset(const SourceProvider& provider, unsigned offset)
{
    Locker locker { m_lock };
    if (!m_lineStarts) {
        provider.withSourceConcurrently([&](StringView text) {
            assertIsHeld(m_lock);
            ensureBuilt(text);
        });
    }
    auto line = EncodedLineStarts { m_lineStarts.bytes }.lineContaining(offset);
    return { line.line0Based, offset - line.start };
}

unsigned LineStartTable::offsetForPosition(StringView text, unsigned line0Based, unsigned column0Based)
{
    Locker locker { m_lock };
    EncodedLineStarts lineStarts { ensureBuilt(text).bytes };

    if (line0Based >= lineStarts.lineCount())
        return text.length();

    return std::min(lineStarts.startOfLine(line0Based) + column0Based, lineEndFor(text, lineStarts, line0Based));
}

// Upstream's SourceCharacters.h had this until the line start table was built in one pass (322425@main).
template<typename CharType>
static ALWAYS_INLINE size_t lineStartAfterTerminator(std::span<const CharType> text, size_t indexOfTerminator)
{
    ASSERT(indexOfTerminator < text.size());
    ASSERT(isLineTerminator(text[indexOfTerminator]));
    if (indexOfTerminator + 1 < text.size() && isCRLFPair(text[indexOfTerminator], text[indexOfTerminator + 1]))
        return indexOfTerminator + 2;
    return indexOfTerminator + 1;
}

LineColumn BuiltinsSourceProvider::lineColumnInTextForOffset(unsigned offset)
{
    StringView wholeSource = source();
    auto allText = wholeSource.span8();
    if (!allText.data())
        return { };
    unsigned start = *(std::ranges::upper_bound(m_starts, offset) - 1);
    auto text = allText.subspan(start, offset - start);
    unsigned line = 0;
    size_t lineStart = 0;
    while (lineStart < text.size()) {
        const Latin1Character* found = findLineTerminator(text.subspan(lineStart));
        if (found == std::to_address(text.end()))
            break;
        lineStart = lineStartAfterTerminator(text, static_cast<size_t>(found - text.data()));
        ++line;
    }
    return { line, static_cast<unsigned>(text.size() - lineStart) };
}

#if USE(BUN_JSC_ADDITIONS)
std::optional<uint32_t> BuiltinsSourceProvider::builtinFunctionAt(unsigned offset) const
{
    return m_firstID + static_cast<uint32_t>(std::ranges::upper_bound(m_starts, offset) - m_starts.begin()) - 1;
}
#endif

} // namespace JSC

