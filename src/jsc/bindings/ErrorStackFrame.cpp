#include "root.h"
#include "ErrorStackFrame.h"
#include "JSCommonJSModule.h"
#include "JavaScriptCore/CodeBlock.h"
#include "headers-handwritten.h"
#include "JavaScriptCore/BytecodeIndex.h"
#include "wtf/Assertions.h"
#include "wtf/text/OrdinalNumber.h"

extern "C" const bool Bun__pretendsToBeNode;

namespace Bun {
using namespace JSC;

/// Adjust a `ZigStackFramePosition` by a number of code units. This accounts for when the adjustment
/// crosses line boundaries, and thus requires the source code in order to properly compute
/// the result.
void adjustPositionBackwards(ZigStackFramePosition& pos, int amount, CodeBlock* code)
{
    if (pos.byte_position - amount < 0) {
        pos.line_zero_based = 0;
        pos.column_zero_based = 0;
        pos.byte_position = 0;
        return;
    }

    pos.column_zero_based = pos.column_zero_based - amount;
    if (pos.column_zero_based < 0) {
        auto* provider = code->source().provider();
        if (!provider) {
            pos.line_zero_based = 0;
            pos.column_zero_based = 0;
            pos.byte_position = 0;
            return;
        }

        auto source = provider->source();
        unsigned length = source.length();

        for (int i = 0; i < amount; i++) {
            // byte_position equals the source length when the callee ends at the end of the source.
            unsigned index = pos.byte_position - i;
            if (index < length && source[index] == '\n') {
                pos.line_zero_based = pos.line_zero_based - 1;
            }
        }

        int columns = 0;
        // Initial -1 to skip the newline that gets counted.
        int i = pos.byte_position - amount - 1;
        while (i > 0 && source[i] != '\n') {
            columns += 1;
            i -= 1;
        }
        pos.column_zero_based = columns;
    }

    pos.byte_position -= amount;
}

bool isOfNodeVM(JSC::CodeBlock* code)
{
    auto* provider = code ? code->source().provider() : nullptr;
    auto* fetcher = provider ? provider->sourceOrigin().fetcher() : nullptr;
    return fetcher && fetcher->fetcherType() == ScriptFetcher::Type::NodeVM;
}

bool isOfNodeVMModule(JSC::CodeBlock* code)
{
    return isOfNodeVM(code) && code->source().provider()->sourceType() == SourceProviderSourceType::Module;
}

static bool isIdentifierPart(char16_t character)
{
    return isASCIIAlphanumeric(character) || character == '_' || character == '$' || character == '#';
}

// How far the source is read back from the position of a frame.
static unsigned lowestIndexToRead(unsigned index)
{
    return index - std::min(index, 1024u);
}

// To V8, the load that a statement begins with is where the statement is.
static unsigned startOfStatementThatBeginsWithLoad(StringView source, unsigned identifierStart)
{
    unsigned tokenStart = identifierStart;
    unsigned lowest = lowestIndexToRead(identifierStart);
    for (unsigned index = identifierStart; index > lowest;) {
        char16_t character = source[index - 1];
        if (isASCIIWhitespace(character)) {
            index--;
            continue;
        }
        if (character == ';' || character == '{' || character == '}')
            return source[tokenStart] == '(' ? identifierStart : tokenStart;
        if (isIdentifierPart(character)) {
            unsigned end = index;
            while (index > lowest && isIdentifierPart(source[index - 1]))
                index--;
            StringView word = source.substring(index, end - index);
            if (word == "return"_s || word == "throw"_s || word == "if"_s || word == "switch"_s)
                return index;
            if (word != "void"_s && word != "new"_s)
                return identifierStart;
        } else if (character == '(' || character == '!' || character == '-' || character == '+' || character == '~')
            index--;
        else
            return identifierStart;
        tokenStart = index;
    }
    return identifierStart;
}

static ZigStackFramePosition computeAdjustedPosition(JSC::CodeBlock* code, JSC::BytecodeIndex bc)
{
    auto expr = code->expressionInfoForBytecodeIndex(bc);
    // Equal texts share the cache of lineColumnForBytecodeIndex(), and the provider of vm.compileFunction() shifts its lines.
    auto lineColumn = isOfNodeVM(code) ? code->source().provider()->documentLineColumnForOffset(expr.divot) : code->lineColumnForBytecodeIndex(bc);

    ZigStackFramePosition pos {
        .line_zero_based = OrdinalNumber::fromOneBasedInt(lineColumn.line).zeroBasedInt(),
        .column_zero_based = OrdinalNumber::fromOneBasedInt(lineColumn.column).zeroBasedInt(),
        .byte_position = (int)expr.divot,
    };

    auto inst = code->instructionAt(bc);

    /// JavaScriptCore places error divots at different places than v8
    // Uncomment to debug this:
    // printf("lc = %d : %d (byte = %d)\n", pos.line.oneBasedInt(), pos.column.oneBasedInt(), expr.divot);
    // printf("off = %d : %d\n", expr.startOffset, expr.endOffset);
    // printf("name = %s\n", inst->name());

    switch (inst->opcodeID()) {
    case op_construct:
    case op_construct_varargs:
    case op_super_construct:
    case op_super_construct_varargs:
        // The divot by default is pointing at the `(` or the end of the class name.
        // We want to point at the `new` keyword, which is conveniently at the
        // expression start.
        adjustPositionBackwards(pos, expr.startOffset, code);
        break;

    default:
        if (Bun__pretendsToBeNode || isOfNodeVM(code)) [[unlikely]] {
            auto source = code->source().provider()->source();
            unsigned index = pos.byte_position;
            if ((inst->opcodeID() == op_resolve_scope || inst->opcodeID() == op_get_from_scope) && expr.startOffset <= index && index <= source.length())
                adjustPositionBackwards(pos, index - startOfStatementThatBeginsWithLoad(source, index - expr.startOffset), code);
            else if (index + 1 < source.length() && source[index] == '.' && source[index + 1] != '.') {
                pos.byte_position++;
                pos.column_zero_based++;
            } else if (index < source.length() && source[index] == '(') {
                unsigned start = index;
                while (start > lowestIndexToRead(index) && isIdentifierPart(source[start - 1]))
                    start--;
                adjustPositionBackwards(pos, index - start, code);
            }
        }
        break;
    }

    return pos;
}

ZigStackFramePosition getAdjustedPositionForBytecode(JSC::CodeBlock* code, JSC::BytecodeIndex bc)
{
    auto* unlinked = code->unlinkedCodeBlock();
    // The initializers of fields all have the source of the function that their classes are in, so the key does not tell them apart.
    if (!Bun__pretendsToBeNode || isOfNodeVM(code) || unlinked->parseMode() == SourceParseMode::ClassFieldInitializerMode)
        return computeAdjustedPosition(code, bc);

    // As node, each frame of each stack comes here. The address of collected code is used again, and the ID of a provider is not.
    struct Key {
        const UnlinkedCodeBlock* unlinked;
        SourceID provider;
        unsigned sourceOffset;
        unsigned instructionsSize;
        unsigned bytecodeIndex;
        SourceParseMode parseMode;
        bool isConstructor;
        bool operator==(const Key&) const = default;
    };
    struct Entry {
        Key key;
        ZigStackFramePosition position;
    };
    static thread_local constinit std::array<Entry, 32> recent {};
    Key key { unlinked, code->source().provider()->asID(), static_cast<unsigned>(code->source().startOffset()), code->instructionsSize(), bc.asBits(), unlinked->parseMode(), code->isConstructor() };
    Entry& entry = recent[pairIntHash(PtrHash<const void*>::hash(unlinked), key.bytecodeIndex) % recent.size()];
    if (entry.key != key)
        entry = { key, computeAdjustedPosition(code, bc) };
    return entry.position;
}

ZigStackFramePosition getPositionOfThrowForBytecode(JSC::CodeBlock* code, JSC::BytecodeIndex bc)
{
    auto pos = getAdjustedPositionForBytecode(code, bc);
    if (code->instructionAt(bc)->opcodeID() == op_throw)
        adjustPositionBackwards(pos, code->expressionInfoForBytecodeIndex(bc).startOffset, code);
    return pos;
}

LineOfSource lineOfSourceAt(JSC::CodeBlock* code, const ZigStackFramePosition& position)
{
    auto isLineTerminator = [](char16_t character) {
        return character == '\n' || character == '\r' || character == 0x2028 || character == 0x2029;
    };
    auto source = code->source().provider()->source();
    unsigned offset = std::min<unsigned>(std::max(position.byte_position, 0), source.length());
    unsigned start = offset;
    while (start && !isLineTerminator(source[start - 1]))
        start--;
    if (!start && offset >= commonJSDefaultWrapperStart.length() && source.startsWith(StringView(commonJSDefaultWrapperStart)))
        start = commonJSDefaultWrapperStart.length();
    unsigned end = offset;
    while (end < source.length() && !isLineTerminator(source[end]))
        end++;
    return { source.substring(start, end - start), offset - start + 1 };
}

} // namespace Bun
