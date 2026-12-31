/*
 * Copyright (C) 2007-2023 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <JavaScriptCore/ConcurrentJSLock.h>
#include <JavaScriptCore/ConstantMode.h>
#include <JavaScriptCore/InferredValue.h>
#include <JavaScriptCore/JSObject.h>
#include <JavaScriptCore/LineColumn.h>
#include <JavaScriptCore/ScopedArgumentsTable.h>
#include <JavaScriptCore/SourceID.h>
#include <JavaScriptCore/TypeLocation.h>
#include <JavaScriptCore/VarOffset.h>
#include <JavaScriptCore/VariableEnvironment.h>
#include <JavaScriptCore/Watchpoint.h>
#include <memory>
#include <wtf/HashTraits.h>

namespace JSC {

class CodeBlock;
class CachedSymbolTable;
class Decoder;
class SymbolTable;
struct DebuggerLocation;

DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(SymbolTableEntryFatEntry);

static ALWAYS_INLINE int missingSymbolMarker() { return std::numeric_limits<int>::max(); }

// The bit twiddling in this class assumes that every register index is a
// reasonably small positive or negative number, and therefore has its high
// four bits all set or all unset.

// In addition to implementing semantics-mandated variable attributes and
// implementation-mandated variable indexing, this class also implements
// watchpoints to be used for JIT optimizations. Because watchpoints are
// meant to be relatively rare, this class optimizes heavily for the case
// that they are not being used. To that end, this class uses the thin-fat
// idiom: either it is thin, in which case it contains an in-place encoded
// word that consists of attributes, the index, and a bit saying that it is
// thin; or it is fat, in which case it contains a pointer to a malloc'd
// FatEntry and a bit saying that it is fat. The FatEntry holds the encoded
// word plus an InlineWatchpointSet, so that a watchable variable costs one
// extra word until somebody actually adds a Watchpoint to it. CodeBlock
// metadata and DFG nodes point directly at that InlineWatchpointSet, which is
// why it lives out-of-line: the FatEntry's address is stable across rehashing
// of the owning SymbolTable::Map.
//
// SymbolTableEntry --> FatEntry { bits, InlineWatchpointSet }
//
// A SymbolTableEntry is move-only, so the FatEntry is never shared. Read the
// VarOffset and attributes of an entry through SymbolTableEntry::Fast, which
// is what SymbolTable::get() returns, and use SymbolTable::find() when you
// need the watchpoint set of an entry.

struct SymbolTableEntry {
    friend class CachedSymbolTableEntry;

private:
    static VarOffset varOffsetFromBits(intptr_t bits)
    {
        VarKind kind;
        intptr_t kindBits = bits & KindBitsMask;
        if (kindBits == ScopeKindBits)
            kind = VarKind::Scope;
        else if (kindBits == StackKindBits)
            kind = VarKind::Stack;
        else
            kind = VarKind::DirectArgument;
        return VarOffset::assemble(kind, static_cast<int>(bits >> FlagBits));
    }
    
    static ScopeOffset scopeOffsetFromBits(intptr_t bits)
    {
        ASSERT((bits & KindBitsMask) == ScopeKindBits);
        return ScopeOffset(static_cast<int>(bits >> FlagBits));
    }

public:
    
    // Use the SymbolTableEntry::Fast class, either via implicit cast or by calling
    // getFast(), when you (1) only care about isNull(), getIndex(), and isReadOnly(),
    // and (2) you are in a hot path where you need to minimize the number of times
    // that you branch on isFat() when getting the bits().
    class Fast {
    public:
        Fast()
            : m_bits(SlimFlag)
        {
        }
        
        ALWAYS_INLINE Fast(const SymbolTableEntry& entry)
            : m_bits(entry.bits())
        {
        }
    
        bool isNull() const
        {
            return !(m_bits & ~SlimFlag);
        }

        VarOffset varOffset() const
        {
            return varOffsetFromBits(m_bits);
        }
        
        // Asserts if the offset is anything but a scope offset. This structures the assertions
        // in a way that may result in better code, even in release, than doing
        // varOffset().scopeOffset().
        ScopeOffset scopeOffset() const
        {
            return scopeOffsetFromBits(m_bits);
        }
        
        bool isReadOnly() const
        {
            return m_bits & ReadOnlyFlag;
        }
        
        bool isDontEnum() const
        {
            return m_bits & DontEnumFlag;
        }
        
        unsigned getAttributes() const
        {
            unsigned attributes = 0;
            if (isReadOnly())
                attributes |= PropertyAttribute::ReadOnly;
            if (isDontEnum())
                attributes |= PropertyAttribute::DontEnum;
            return attributes;
        }

        bool isFat() const
        {
            return !(m_bits & SlimFlag);
        }
        
    private:
        friend struct SymbolTableEntry;
        intptr_t m_bits;
    };

    SymbolTableEntry()
        : m_bits(SlimFlag)
    {
    }

    SymbolTableEntry(VarOffset offset)
        : m_bits(SlimFlag)
    {
        ASSERT(isValidVarOffset(offset));
        pack(offset, false, false);
    }

    SymbolTableEntry(VarOffset offset, unsigned attributes)
        : m_bits(SlimFlag)
    {
        ASSERT(isValidVarOffset(offset));
        pack(offset, attributes & PropertyAttribute::ReadOnly, attributes & PropertyAttribute::DontEnum);
    }
    
    ~SymbolTableEntry()
    {
        freeFatEntry();
    }
    
    SymbolTableEntry(const SymbolTableEntry&) = delete;
    SymbolTableEntry& operator=(const SymbolTableEntry&) = delete;

    SymbolTableEntry(SymbolTableEntry&& other)
        : m_bits(SlimFlag)
    {
        swap(other);
    }

    SymbolTableEntry& operator=(SymbolTableEntry&& other)
    {
        RELEASE_ASSERT(!isFat());
        swap(other);
        return *this;
    }

    void swap(SymbolTableEntry& other)
    {
        std::swap(m_bits, other.m_bits);
    }

    bool isNull() const
    {
        return !(bits() & ~SlimFlag);
    }

    VarOffset varOffset() const
    {
        return varOffsetFromBits(bits());
    }
    
    bool isWatchable() const
    {
        return (bits() & KindBitsMask) == ScopeKindBits && Options::useJIT();
    }
    
    // Asserts if the offset is anything but a scope offset. This structures the assertions
    // in a way that may result in better code, even in release, than doing
    // varOffset().scopeOffset().
    ScopeOffset scopeOffset() const
    {
        return scopeOffsetFromBits(bits());
    }
    
    ALWAYS_INLINE Fast getFast() const
    {
        return Fast(*this);
    }
    
    ALWAYS_INLINE Fast getFast(bool& wasFat) const
    {
        Fast result;
        wasFat = isFat();
        if (wasFat)
            result.m_bits = fatEntry()->m_bits | SlimFlag;
        else
            result.m_bits = m_bits;
        return result;
    }
    
    unsigned getAttributes() const
    {
        return getFast().getAttributes();
    }

    void setReadOnly()
    {
        bits() |= ReadOnlyFlag;
    }

    bool isReadOnly() const
    {
        return bits() & ReadOnlyFlag;
    }
    
    ConstantMode constantMode() const
    {
        return modeForIsConstant(isReadOnly());
    }
    
    bool isDontEnum() const
    {
        return bits() & DontEnumFlag;
    }
    
    void prepareToWatch()
    {
        if (!isFat() && isWatchable())
            inflate();
    }
    
    // This watchpoint set is initialized clear, and goes through the following state transitions:
    // 
    // First write to this var, in any scope that has this symbol table: Clear->IsWatched.
    //
    // Second write to this var, in any scope that has this symbol table: IsWatched->IsInvalidated.
    //
    // We ensure that we touch the set (i.e. trigger its state transition) after we do the write. This
    // means that if you're in the compiler thread, and you:
    //
    // 1) Observe that the set IsWatched and commit to adding your watchpoint.
    // 2) Load a value from any scope that has this watchpoint set.
    //
    // Then you can be sure that that value is either going to be the correct value for that var forever,
    // or the watchpoint set will invalidate and you'll get fired.
    //
    // It's possible to write a program that first creates multiple scopes with the same var, and then
    // initializes that var in just one of them. This means that a compilation could constant-fold to one
    // of the scopes that still has an undefined value for this variable. That's fine, because at that
    // point any write to any of the instances of that variable would fire the watchpoint.
    //
    // Note that watchpointSet() returns nullptr if JIT is disabled.
    InlineWatchpointSet* watchpointSet()
    {
        if (!isFat())
            return nullptr;
        return &fatEntry()->m_watchpoints;
    }

private:
    static const intptr_t SlimFlag = 0x1;
    static const intptr_t ReadOnlyFlag = 0x2;
    static const intptr_t DontEnumFlag = 0x4;
    static const intptr_t NotNullFlag = 0x8;
    static const intptr_t KindBitsMask = 0x30;
    static const intptr_t ScopeKindBits = 0x00;
    static const intptr_t StackKindBits = 0x20;
    static const intptr_t DirectArgumentKindBits = 0x30;
    static const intptr_t FlagBits = 6;
    
    class FatEntry {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(FatEntry, SymbolTableEntryFatEntry);
    public:
        FatEntry(intptr_t bits)
            : m_bits(bits & ~SlimFlag)
        {
        }
        
        intptr_t m_bits; // always has FatFlag set and exactly matches what the bits would have been if this wasn't fat.

        InlineWatchpointSet m_watchpoints { ClearWatchpoint };
    };

    bool isFat() const
    {
        return !(m_bits & SlimFlag);
    }
    
    const FatEntry* fatEntry() const
    {
        ASSERT(isFat());
        return std::bit_cast<const FatEntry*>(m_bits);
    }
    
    FatEntry* fatEntry()
    {
        ASSERT(isFat());
        return std::bit_cast<FatEntry*>(m_bits);
    }
    
    NODELETE JS_EXPORT_PRIVATE void inflate();
    
    ALWAYS_INLINE intptr_t bits() const
    {
        if (isFat())
            return fatEntry()->m_bits;
        return m_bits;
    }
    
    ALWAYS_INLINE intptr_t& bits()
    {
        if (isFat())
            return fatEntry()->m_bits;
        return m_bits;
    }
    
    void freeFatEntry()
    {
        if (!isFat()) [[likely]]
            return;
        freeFatEntrySlow();
    }

    JS_EXPORT_PRIVATE void freeFatEntrySlow();

    void pack(VarOffset offset, bool readOnly, bool dontEnum)
    {
        ASSERT(!isFat());
        intptr_t& bitsRef = bits();
        bitsRef =
            (static_cast<intptr_t>(offset.rawOffset()) << FlagBits) | NotNullFlag | SlimFlag;
        if (readOnly)
            bitsRef |= ReadOnlyFlag;
        if (dontEnum)
            bitsRef |= DontEnumFlag;
        switch (offset.kind()) {
        case VarKind::Scope:
            bitsRef |= ScopeKindBits;
            break;
        case VarKind::Stack:
            bitsRef |= StackKindBits;
            break;
        case VarKind::DirectArgument:
            bitsRef |= DirectArgumentKindBits;
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
    }
    
    static bool isValidVarOffset(VarOffset offset)
    {
        return ((static_cast<intptr_t>(offset.rawOffset()) << FlagBits) >> FlagBits) == static_cast<intptr_t>(offset.rawOffset());
    }

    intptr_t m_bits;
};

struct SymbolTableIndexHashTraits : HashTraits<SymbolTableEntry> {
    static constexpr DestructionMode needsDestruction = NeedsDestruction;

    using PeekType = SymbolTableEntry::Fast;
    static PeekType peek(const SymbolTableEntry& entry) { return entry; }
};

class SymbolTable final : public JSCell {
    friend class CachedSymbolTable;

public:
    typedef JSCell Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags | StructureIsImmortal;

    typedef HashMap<RefPtr<UniquedStringImpl>, SymbolTableEntry, IdentifierRepHash, HashTraits<RefPtr<UniquedStringImpl>>, SymbolTableIndexHashTraits> Map;
    typedef HashMap<RefPtr<UniquedStringImpl>, GlobalVariableID, IdentifierRepHash> UniqueIDMap;
    typedef HashMap<RefPtr<UniquedStringImpl>, RefPtr<TypeSet>, IdentifierRepHash> UniqueTypeSetMap;
    typedef HashMap<VarOffset, RefPtr<UniquedStringImpl>> OffsetToVariableMap;
    typedef Vector<SymbolTableEntry*> LocalToEntryVec;
    typedef WTF::IteratorRange<typename PrivateNameEnvironment::iterator> PrivateNameIteratorRange;

    template<typename CellType, SubspaceAccess>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return &vm.symbolTableSpace();
    }

    static SymbolTable* create(VM& vm)
    {
        SymbolTable* symbolTable = new (NotNull, allocateCell<SymbolTable>(vm)) SymbolTable(vm);
        symbolTable->finishCreation(vm);
        return symbolTable;
    }
    
    static constexpr DestructionMode needsDestruction = NeedsDestruction;
    static void destroy(JSCell*);

    inline static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    // A table decoded from an owned or persistent bytecode cache payload
    // (Decoder::canDeferIntoPayload), or cloned from one, keeps its entries in the payload until they are first read;
    // until then m_map is empty. They are decoded only on the mutator, outside GC phases, with m_lock held. A compiler
    // thread (or heap analysis during marking) holding m_lock therefore sees either the complete map or no entries; the
    // accessors such a thread may use on a pending table are begin/end/localToEntry (entryFor), and their callers —
    // Graph::tryGetConstantClosureVar ("no entry" = not a constant; a pending entry cannot be watched),
    // JSLexicalEnvironment::analyzeHeap, FTL validation — treat "no entries" conservatively. Every other accessor asserts
    // the entries are in. (DesiredGlobalProperties reads the global lexical environment's table, which never comes from
    // the cache.)
    bool hasCachedEntriesPending() const { return !!m_cachedEntries; }
    void materializeCachedEntriesIfPossible(const ConcurrentJSLockerBase&) const
    {
        if (m_cachedEntries) [[unlikely]]
            const_cast<SymbolTable*>(this)->materializeCachedEntries();
    }
    void materializeCachedEntriesIfNeeded(const ConcurrentJSLockerBase& locker) const
    {
        materializeCachedEntriesIfPossible(locker);
        ASSERT(!m_cachedEntries);
    }

    // You must hold the lock until after you're done with the iterator.
    Map::iterator find(const ConcurrentJSLocker& locker, UniquedStringImpl* key)
    {
        materializeCachedEntriesIfNeeded(locker);
        return m_map.find(key);
    }
    
    Map::iterator find(const GCSafeConcurrentJSLocker& locker, UniquedStringImpl* key)
    {
        materializeCachedEntriesIfNeeded(locker);
        return m_map.find(key);
    }
    
    SymbolTableEntry::Fast get(const ConcurrentJSLocker&, UniquedStringImpl* key);

    SymbolTableEntry::Fast get(UniquedStringImpl* key);

    SymbolTableEntry::Fast inlineGet(const ConcurrentJSLocker&, UniquedStringImpl* key);

    SymbolTableEntry::Fast inlineGet(UniquedStringImpl* key);
    
    Map::iterator begin(const ConcurrentJSLocker& locker)
    {
        materializeCachedEntriesIfPossible(locker);
        return m_map.begin();
    }
    
    Map::iterator end(const ConcurrentJSLocker& locker)
    {
        materializeCachedEntriesIfPossible(locker);
        return m_map.end();
    }
    
    Map::iterator end(const GCSafeConcurrentJSLocker& locker)
    {
        materializeCachedEntriesIfPossible(locker);
        return m_map.end();
    }
    
    size_t size(const ConcurrentJSLocker& locker) const
    {
        materializeCachedEntriesIfNeeded(locker);
        return m_map.size();
    }
    
    size_t size() const
    {
        ConcurrentJSLocker locker(m_lock);
        return size(locker);
    }
    
    ScopeOffset maxScopeOffset() const
    {
        return m_maxScopeOffset;
    }
    
    void didUseScopeOffset(ScopeOffset offset)
    {
        if (!m_maxScopeOffset || m_maxScopeOffset < offset)
            m_maxScopeOffset = offset;
    }
    
    void didUseVarOffset(VarOffset offset)
    {
        if (offset.isScope())
            didUseScopeOffset(offset.scopeOffset());
    }
    
    unsigned scopeSize() const
    {
        ScopeOffset maxScopeOffset = this->maxScopeOffset();
        
        // Do some calculation that relies on invalid scope offset plus one being zero.
        unsigned fastResult = maxScopeOffset.offsetUnchecked() + 1;
        
        // Assert that this works.
        ASSERT(fastResult == (!maxScopeOffset ? 0 : maxScopeOffset.offset() + 1));
        
        return fastResult;
    }
    
    ScopeOffset nextScopeOffset() const
    {
        return ScopeOffset(scopeSize());
    }
    
    ScopeOffset takeNextScopeOffset(const ConcurrentJSLocker&)
    {
        ScopeOffset result = nextScopeOffset();
        m_maxScopeOffset = result;
        return result;
    }
    
    ScopeOffset takeNextScopeOffset()
    {
        ConcurrentJSLocker locker(m_lock);
        return takeNextScopeOffset(locker);
    }
    
    template<typename Entry>
    void add(const ConcurrentJSLocker& locker, UniquedStringImpl* key, Entry&& entry)
    {
        materializeCachedEntriesIfNeeded(locker);
        RELEASE_ASSERT(!m_localToEntry);
        didUseVarOffset(entry.varOffset());
        Map::AddResult result = m_map.add(key, std::forward<Entry>(entry));
        ASSERT_UNUSED(result, result.isNewEntry);
    }
    
    template<typename Entry>
    void add(UniquedStringImpl* key, Entry&& entry)
    {
        ConcurrentJSLocker locker(m_lock);
        add(locker, key, std::forward<Entry>(entry));
    }

    template<typename Entry>
    void set(const ConcurrentJSLocker& locker, UniquedStringImpl* key, Entry&& entry)
    {
        materializeCachedEntriesIfNeeded(locker);
        RELEASE_ASSERT(!m_localToEntry);
        didUseVarOffset(entry.varOffset());
        m_map.set(key, std::forward<Entry>(entry));
    }

    bool hasPrivateNames() const
    {
        if (auto* rareData = m_rareData.get())
            return rareData->m_privateNames.size();
        return false;
    }

    ALWAYS_INLINE PrivateNameIteratorRange privateNames()
    {
        // Use of the IteratorRange must be guarded to prevent ASSERT failures in checkValidity().
        ASSERT(hasPrivateNames());
        auto& rareData = ensureRareData();
        return makeIteratorRange(rareData.m_privateNames.begin(), rareData.m_privateNames.end());
    }

    void addPrivateName(const RefPtr<UniquedStringImpl>& key, PrivateNameEntry value)
    {
        ASSERT(key && !key->isSymbol());
        auto& rareData = ensureRareData();
        ASSERT(rareData.m_privateNames.find(key.get()) == rareData.m_privateNames.end());
        rareData.m_privateNames.add(key, value);
    }

    bool hasPrivateName(const RefPtr<UniquedStringImpl>& key) const
    {
        if (auto* rareData = m_rareData.get())
            return rareData->m_privateNames.contains(key.get());
        return false;
    }

    bool contains(const ConcurrentJSLocker& locker, UniquedStringImpl* key)
    {
        materializeCachedEntriesIfNeeded(locker);
        return m_map.contains(key);
    }
    
    bool contains(UniquedStringImpl* key)
    {
        ConcurrentJSLocker locker(m_lock);
        return contains(locker, key);
    }
    
    // The principle behind ScopedArgumentsTable modifications is that we will create one and
    // leave it unlocked - thereby allowing in-place changes - until someone asks for a pointer to
    // the table. Then, we will lock it. Then both our future changes and their future changes
    // will first have to make a copy. This discipline means that usually when we create a
    // ScopedArguments object, we don't have to make a copy of the ScopedArgumentsTable - instead
    // we just take a reference to one that we already have.
    
    uint32_t argumentsLength() const
    {
        if (!m_arguments)
            return 0;
        return m_arguments->length();
    }
    
    bool trySetArgumentsLength(VM& vm, uint32_t length);

    ScopeOffset argumentOffset(uint32_t i) const
    {
        ASSERT_WITH_SECURITY_IMPLICATION(m_arguments);
        return m_arguments->get(i);
    }
    
    bool trySetArgumentOffset(VM& vm, uint32_t i, ScopeOffset offset);
    
    void prepareToWatchScopedArgument(SymbolTableEntry& entry, uint32_t i);

    ScopedArgumentsTable* arguments() const
    {
        if (!m_arguments)
            return nullptr;
        m_arguments->lock();
        return m_arguments.get();
    }
    
    const LocalToEntryVec& localToEntry(const ConcurrentJSLocker&);
    SymbolTableEntry* entryFor(const ConcurrentJSLocker&, ScopeOffset);
    
    GlobalVariableID uniqueIDForVariable(const ConcurrentJSLocker&, UniquedStringImpl* key, VM&);
    GlobalVariableID uniqueIDForOffset(const ConcurrentJSLocker&, VarOffset, VM&);
    RefPtr<TypeSet> globalTypeSetForOffset(const ConcurrentJSLocker&, VarOffset, VM&);
    RefPtr<TypeSet> globalTypeSetForVariable(const ConcurrentJSLocker&, UniquedStringImpl* key, VM&);

    bool usesSloppyEval() const { return m_usesSloppyEval; }
    void setUsesSloppyEval(bool usesSloppyEval) { m_usesSloppyEval = usesSloppyEval; }

    bool isNestedLexicalScope() const { return m_nestedLexicalScope; }
    void markIsNestedLexicalScope() { ASSERT(scopeType() == LexicalScope); m_nestedLexicalScope = true; }

    enum ScopeType {
        VarScope,
        GlobalLexicalScope,
        LexicalScope,
        CatchScope,
        CatchScopeWithSimpleParameter,
        FunctionNameScope
    };
    void setScopeType(ScopeType type) { m_scopeType = type; }
    ScopeType scopeType() const { return static_cast<ScopeType>(m_scopeType); }

    enum class PropagateCloneInvalidationToOriginal : bool { No, Yes };
    SymbolTable* cloneScopePart(VM&, PropagateCloneInvalidationToOriginal);

    // For a clone, when the code it was made for has been generated or decoded again (CodeBlock::setConstantRegisters):
    // true if cloneScopePart() of `original` would describe the same scope, so environments made by the new code can go
    // on using this clone and keep notifying the watchpoints that code compiled against the old environments holds.
    bool isCloneOfScopePartOf(SymbolTable& original);
    // It is `original`'s clone from then on.
    void adoptOriginal(VM&, SymbolTable& original);
    SymbolTable* clonedFrom() const { return m_clonedFrom.get(); }
    // Otherwise nothing will notify this clone again: whatever was inferred through it is given up.
    void invalidateInferencesOfAbandonedClone(VM&);

    void prepareForTypeProfiling(const ConcurrentJSLocker&);

    NODELETE String inferredName();
    NODELETE DebuggerLocation debuggerLocation();
    void collectDebuggerInfo(CodeBlock*);

    InferredValue<JSScope>& singleton() LIFETIME_BOUND { return m_singleton; }

    void notifyCreation(VM&, JSScope*, const char* reason);

    DECLARE_VISIT_CHILDREN;

    DECLARE_EXPORT_INFO;

#if ASSERT_ENABLED
    bool hasScopedWatchpointSet(InlineWatchpointSet*);
#endif

    void reconcileWeakReferencesAtGCEnd(VM&, CollectionScope);
    bool hasDeadWeakReferenceAtGCEnd(VM&);
    void dump(PrintStream&) const;

    struct SymbolTableRareData {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(SymbolTableRareData);
        UniqueIDMap m_uniqueIDMap;
        OffsetToVariableMap m_offsetToVariableMap;
        UniqueTypeSetMap m_uniqueTypeSetMap;
        String m_inferredName;
        SourceID m_debuggerSourceID { 0 };
        LineColumn m_debuggerLineColumn;
        PrivateNameEnvironment m_privateNames;
    };

private:
    JS_EXPORT_PRIVATE SymbolTable(VM&);
    ~SymbolTable();
    SymbolTableRareData& ensureRareData()
    {
        if (m_rareData) [[likely]]
            return *m_rareData;
        return ensureRareDataSlow();
    }
    
    DECLARE_DEFAULT_FINISH_CREATION;
    JS_EXPORT_PRIVATE SymbolTableRareData& ensureRareDataSlow();

    // `record` is inside decoder's payload; scopePartOnly makes the eventual decode keep only VarKind::Scope entries
    // (what cloneScopePart copies).
    void setCachedEntries(Decoder&, const CachedSymbolTable* record, bool scopePartOnly);
    JS_EXPORT_PRIVATE void materializeCachedEntries(); // Caller holds m_lock.

    Map m_map;
    ScopeOffset m_maxScopeOffset;
public:
    mutable ConcurrentJSLock m_lock;

private:
    unsigned m_usesSloppyEval : 1;
    unsigned m_nestedLexicalScope : 1; // Non-function LexicalScope.
    unsigned m_scopeType : 3; // ScopeType
    PropagateCloneInvalidationToOriginal m_propagateCloneInvalidationToOriginal : 1 { PropagateCloneInvalidationToOriginal::No };
    unsigned m_cachedEntriesScopePartOnly : 1 { 0 };

    std::unique_ptr<SymbolTableRareData> m_rareData;
    RefPtr<Decoder> m_cachedEntriesDecoder;
    const CachedSymbolTable* m_cachedEntries { nullptr }; // See hasCachedEntriesPending().

    WriteBarrier<ScopedArgumentsTable> m_arguments;
    WriteBarrier<SymbolTable> m_clonedFrom;
    InferredValue<JSScope> m_singleton;
    
    std::unique_ptr<LocalToEntryVec> m_localToEntry;
};

} // namespace JSC
