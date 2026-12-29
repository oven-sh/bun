if (ENABLE_MALLOC_HEAP_BREAKDOWN AND NOT APPLE)
    include(MallocHeapBreakdown.cmake)
endif ()

set(WTF_PUBLIC_HEADERS
    AbstractCanMakeCheckedPtr.h
    AbstractRefCounted.h
    AbstractRefCountedAndCanMakeWeakPtr.h
    AbstractThreadSafeRefCountedAndCanMakeWeakPtr.h
    AllocSpanMixin.h
    ASCIICType.h
    AccessibleAddress.h
    AggregateLogger.h
    AlignedStorage.h
    AnsiColors.h
    ApproximateTime.h
    ArgumentCoder.h
    Assertions.h
    Atomics.h
    AutodrainedPool.h
    AutomaticThread.h
    AvailableMemory.h
    BackwardsGraph.h
    Bag.h
    BagToHashMap.h
    BitSet.h
    BitVector.h
    BlockObjCExceptions.h
    BlockPtr.h
    BloomFilter.h
    BooleanLattice.h
    Borrow.h
    Box.h
    BoxPtr.h
    Brigand.h
    BubbleSort.h
    BumpPointerAllocator.h
    ButterflyArray.h
    ByteOrder.h
    CPUTime.h
    CagedPtr.h
    CagedUniquePtr.h
    CallbackAggregator.h
    CanBorrow.h
    CanMakeWeakPtr.h
    CancellableTask.h
    CheckedArithmetic.h
    CheckedPtr.h
    CheckedRef.h
    ClockType.h
    CodePtr.h
    CommaPrinter.h
    CompactPointerTuple.h
    CompactPtr.h
    CompactRefPtr.h
    CompactRefPtrTuple.h
    CompactUniquePtrTuple.h
    CompactVariant.h
    CompactVariantOperations.h
    CompilationThread.h
    Compiler.h
    CompletionHandler.h
    CompletionHandlerSwiftSupport.h
    ConcurrentBuffer.h
    ConcurrentPtrHashSet.h
    ConcurrentVector.h
    Condition.h
    ContinuousApproximateTime.h
    ContinuousTime.h
    CoroutineUtilities.h
    CountingLock.h
    CrossThreadCopier.h
    CrossThreadQueue.h
    CrossThreadTask.h
    CrossThreadTaskHandler.h
    CryptographicUtilities.h
    CryptographicallyRandomNumber.h
    CurrentThread.h
    CycleForest.h
    DataLog.h
    DataMutex.h
    DataRef.h
    DateMath.h
    DebugHeap.h
    DebugUtilities.h
    DeferrableRefCounted.h
    Deque.h
    Dominators.h
    DoublyLinkedList.h
    EmbeddedFixedVector.h
    EnumClassOperatorOverloads.h
    EnumSet.h
    EnumTraits.h
    EnumeratedArray.h
    EscapableByteSpan.h
    ExperimentalFeatureNames.h
    ExportMacros.h
    FailureAction.h
    FastBitVector.h
    FastFloat.h
    FastMalloc.h
    FastTLS.h
    FileHandle.h
    FileLockMode.h
    FilePrintStream.h
    FileSystem.h
    FixedBitVector.h
    FixedVector.h
    FixedWidthDouble.h
    FlatteningVariantAdaptor.h
    FlipBytes.h
    Float16.h
    ForbidHeapAllocation.h
    FormattedLogging.h
    Forward.h
    FrequencyEstimator.h
    Function.h
    FunctionDispatcher.h
    FunctionPtr.h
    FunctionTraits.h
    GenerationalSet.h
    GenericTimeMixin.h
    GetPtr.h
    GlobalVersion.h
    GraphNodeWorklist.h
    GraphOrdering.h
    HashCountedSet.h
    HashFunctions.h
    HashIterators.h
    HashMap.h
    HashMethod.h
    HashSet.h
    HashTable.h
    HashTraits.h
    Hasher.h
    HexNumber.h
    Identified.h
    Indenter.h
    IndexedRange.h
    IndexKeyType.h
    IndexMap.h
    IndexSet.h
    IndexSparseSet.h
    IndexedContainerIterator.h
    InlineASM.h
    InlineMap.h
    InlineWeakPtr.h
    InlineWeakRef.h
    Insertion.h
    InstanceCounted.h
    Int128.h
    InterferenceGraph.h
    IntervalSet.h
    IsIncreasing.h
    IterationStatus.h
    IteratorRange.h
    JSONValues.h
    JSValueMalloc.h
    KeyValuePair.h
    LEBDecoder.h
    LEBEncoder.h
    LLVMProfilingUtils.h
    Language.h
    LayeredHashMap.h
    LazyRef.h
    LazyUniqueRef.h
    LikelyDenseUnsignedIntegerSet.h
    ListDump.h
    ListHashSet.h
    Liveness.h
    Lock.h
    LockAlgorithm.h
    LockAlgorithmInlines.h
    LockedPrintStream.h
    Locker.h
    LocklessBag.h
    LogChannels.h
    LogInitialization.h
    Logger.h
    LoggerHelper.h
    Logging.h
    LoggingAccumulator.h
    LoggingHashID.h
    LoggingHashMap.h
    LoggingHashSet.h
    LoggingHashTraits.h
    MachSendRight.h
    MachSendRightAnnotated.h
    MainThread.h
    MainThreadDispatcher.h
    MallocCommon.h
    MallocPtr.h
    MallocSpan.h
    MappedFileData.h
    Markable.h
    MathExtras.h
    MediaTime.h
    MemoryDump.h
    MemoryFootprint.h
    MemoryPressureHandler.h
    MessageQueue.h
    MetaAllocator.h
    MetaAllocatorHandle.h
    MmapSpan.h
    MonotonicObjectIdentifier.h
    MonotonicTime.h
    module.modulemap
    NakedPtr.h
    NativePromise.h
    NaturalLoops.h
    NeverDestroyed.h
    NoLock.h
    NoTailCalls.h
    NoVirtualDestructorBase.h
    NonEscapableBorrow.h
    Nonallocatable.h
    Noncopyable.h
    Nonmovable.h
    NotFound.h
    NumberOfCores.h
    OSAllocator.h
    OSObjectPtr.h
    OSRandomSource.h
    ObjCRuntimeExtras.h
    ObjectIdentifier.h
    Observer.h
    OptionCountedSet.h
    OptionSet.h
    OptionalOrReference.h
    OptionSetHash.h
    OrderMaker.h
    OrderedHashMap.h
    OrderedHashSet.h
    OrderedHashTable.h
    OverflowHandler.h
    OverflowPolicy.h
    Packed.h
    PackedRef.h
    PackedRefPtr.h
    PageAllocation.h
    PageBlock.h
    PageReservation.h
    ParallelHelperPool.h
    ParallelJobs.h
    ParallelJobsGeneric.h
    ParallelJobsLibdispatch.h
    ParallelJobsOpenMP.h
    ParallelVectorIterator.h
    ParkingLot.h
    PlainGregorianDateTime.h
    Platform.h
    PlatformCallingConventions.h
    PlatformCPU.h
    PlatformEnable.h
    PlatformEnableCocoa.h
    PlatformHave.h
    PlatformLegacy.h
    PlatformOS.h
    PlatformRegisters.h
    PlatformUse.h
    PointerComparison.h
    PointerPreparations.h
    PreciseSum.h
    PrintStream.h
    PriorityQueue.h
    ProcessID.h
    ProcessMemoryStatus.h
    ProcessPrivilege.h
    PtrTag.h
    RAMSize.h
    RandomDevice.h
    Range.h
    RangeAdaptors.h
    RangeSet.h
    RawHex.h
    RawPointer.h
    RawPtrTraits.h
    RawValueTraits.h
    ReadWriteLock.h
    RecursableLambda.h
    RecursiveLockAdapter.h
    RedBlackTree.h
    ReducedResolutionSeconds.h
    Ref.h
    RefCountable.h
    RefCountDebugger.h
    RefCounted.h
    RefCountedAndCanMakeWeakPtr.h
    RefCountedFixedVector.h
    RefCountedWithInlineWeakPtr.h
    RefCounter.h
    RefPtr.h
    RefTrackerMixin.h
    RefVector.h
    ReferenceWrapperVector.h
    ResourceUsage.h
    RetainPtr.h
    RetainRef.h
    RobinHoodHashMap.h
    RobinHoodHashSet.h
    RobinHoodHashTable.h
    RunLoop.h
    RuntimeApplicationChecks.h
    SHA1.h
    SIMDHelpers.h
    SIMDUTF.h
    SSACalculator.h
    SafeStrerror.h
    SaturatingArithmetic.h
    SchedulePair.h
    Scope.h
    ScopedLambda.h
    ScopedPrintStream.h
    Seconds.h
    SegmentedVector.h
    SentinelLinkedList.h
    SequenceLocked.h
    SequesteredAllocator.h
    SequesteredAutomaticThread.h
    SequesteredImmortalHeap.h
    SequesteredMalloc.h
    SetForScope.h
    SharedTask.h
    SignedPtr.h
    SimpleStats.h
    SingleRootGraph.h
    SingleThreadIntegralWrapper.h
    SinglyLinkedList.h
    SinglyLinkedListWithTail.h
    UniquelyOwned.h
    UniquelyOwnedPtr.h
    SixCharacterHash.h
    SmallMap.h
    SmallSet.h
    SoftLinking.h
    SortedArrayMap.h
    SpanningTree.h
    SparseBitVector.h
    Spectrum.h
    SpinBackoff.h
    StackAllocation.h
    StackBounds.h
    StackCheck.h
    StackPointer.h
    StackShot.h
    StackShotProfiler.h
    StackStats.h
    StackTrace.h
    StdFilesystem.h
    StdIntExtras.h
    StdLibExtras.h
    StdList.h
    StdMap.h
    StdMultimap.h
    StdSet.h
    StdUnorderedMap.h
    StdUnorderedSet.h
    Stopwatch.h
    StreamBuffer.h
    StringHashDumpContext.h
    StringPrintStream.h
    StructDump.h
    SuspendableWorkQueue.h
    SwiftBridging.h
    SynchronizedFixedQueue.h
    SystemFree.h
    SystemMalloc.h
    SystemTracing.h
    TZoneMalloc.h
    TZoneMallocInlines.h
    TaggedArrayStoragePtr.h
    TaggedPtr.h
    ThreadAssertions.h
    ThreadGroup.h
    ThreadMessage.h
    ThreadSafeLazyUniquePtr.h
    ThreadSafetyAnalysis.h
    ThreadSafeRefCounted.h
    ThreadSafeRefCountedWithSuppressingSaferCPPChecking.h
    ThreadSafeWeakHashSet.h
    ThreadSafeWeakPtr.h
    ThreadSanitizerSupport.h
    ThreadSpecific.h
    Threading.h
    ThreadingEnums.h
    ThreadingPrimitives.h
    TimeWithDynamicClockType.h
    TimeZone.h
    TimingScope.h
    TinyLRUCache.h
    TinyPtrSet.h
    TrailingArray.h
    TranslatedProcess.h
    TriState.h
    TypeCasts.h
    TypeSwitch.h
    TypeTraits.h
    URL.h
    URLEscapeSequences.h
    URLHelpers.h
    URLHash.h
    URLParser.h
    UUID.h
    UnalignedAccess.h
    UnbarrieredMonotonicTime.h
    UniStdExtras.h
    UnionFind.h
    UniqueArray.h
    UniqueRef.h
    UniqueRefVector.h
    VMTags.h
    ValidatedReinterpretCast.h
    ValueCheck.h
    ValueOrReference.h
    Variant.h
    VariantExtras.h
    VariantList.h
    VariantListOperations.h
    Vector.h
    VectorTraits.h
    VersionedField.h
    WTFConfig.h
    WTFProcess.h
    WTFSemaphore.h
    WallTime.h
    WasmSIMD128.h
    WeakHashCountedSet.h
    WeakHashMap.h
    WeakHashSet.h
    WeakListHashSet.h
    WeakObjCPtr.h
    WeakPtr.h
    WeakPtrFactory.h
    WeakPtrImpl.h
    WeakRandom.h
    WeakRandomNumber.h
    WeakRef.h
    WindowsExtras.h
    WordLock.h
    WorkQueue.h
    WorkerPool.h
    ZippedRange.h
    dtoa.h

    dtoa/bignum-dtoa.h
    dtoa/bignum.h
    dtoa/cached-powers.h
    dtoa/diy-fp.h
    dtoa/double-conversion.h
    dtoa/fast-dtoa.h
    dtoa/fixed-dtoa.h
    dtoa/ieee.h
    dtoa/strtod.h
    dtoa/utils.h

    fast_float/fast_float.h

    persistence/PersistentCoders.h
    persistence/PersistentDecoder.h
    persistence/PersistentEncoder.h

    posix/POSIXExtras.h

    simde/simde.h
    simde/arm/neon.h
    simde/arm/sve.h
    simde/wasm/simd128.h

    simdutf/simdutf_impl.h

    text/ASCIIFastPath.h
    text/ASCIILiteral.h
    text/AdaptiveStringSearcher.h
    text/AtomString.h
    text/AtomStringHash.h
    text/AtomStringImpl.h
    text/AtomStringTable.h
    text/Base64.h
    text/CString.h
    text/CharacterProperties.h
    text/CodePointIterator.h
    text/ConversionMode.h
    text/EscapedFormsForJSON.h
    text/ExternalStringImpl.h
    text/FastCharacterComparison.h
    text/IntegerToStringConversion.h
    text/Latin1Character.h
    text/LineEnding.h
    text/MakeString.h
    text/NullTextBreakIterator.h
    text/OrdinalNumber.h
    text/ParsingUtilities.h
    text/RapidHash.h
    text/StringBuffer.h
    text/StringBuilder.h
    text/StringBuilderInternals.h
    text/StringBuilderJSON.h
    text/StringCommon.h
    text/StringConcatenate.h
    text/StringConcatenateNumbers.h
    text/StringHash.h
    text/StringHasher.h
    text/StringHasherInlines.h
    text/SuperFastHash.h
    text/StringImpl.h
    text/StringImplFunctions.h
    text/StringImplMallocWithBackgroundPrefault.h
    text/StringParsingBuffer.h
    text/StringSearch.h
    text/StringToIntegerConversion.h
    text/StringView.h
    text/SymbolImpl.h
    text/SymbolRegistry.h
    text/TextBreakIterator.h
    text/TextBreakIteratorInternalICU.h
    text/TextPosition.h
    text/TextStream.h
    text/UTF8CStringView.h
    text/UTF8ConversionError.h
    text/UniquedStringImpl.h
    text/UniquedStringTable.h
    text/WTFString.h

    text/icu/TextBreakIteratorICU.h
    text/icu/UnicodeExtras.h
    text/icu/UTextProvider.h
    text/icu/UTextProviderLatin1.h
    text/icu/UTextProviderUTF16.h

    threads/BinarySemaphore.h
    threads/Signals.h

    unicode/CharacterNames.h
    unicode/Collator.h
    unicode/ListFormatter.h
    unicode/UTF8Conversion.h

    unicode/icu/ICUHelpers.h

    ForkExtras.h
    # unix/UnixFileDescriptor.h

    # win/DbgHelperWin.h
    # win/GDIObject.h
    # win/PathWalker.h
    # win/SoftLinking.h
    # win/Win32Handle.h
    # text/win/WCharStringExtras.h
)

set(WTF_SOURCES
    ASCIICType.cpp
    ApproximateTime.cpp
    Assertions.cpp
    AutomaticThread.cpp
    AvailableMemory.cpp
    uv_get_constrained_memory.cpp
    BitVector.cpp
    BloomFilter.cpp
    CPUTime.cpp
    ClockType.cpp
    CodePtr.cpp
    CompactPtr.cpp
    CompilationThread.cpp
    ConcurrentBuffer.cpp
    ConcurrentPtrHashSet.cpp
    ContinuousApproximateTime.cpp
    ContinuousTime.cpp
    CountingLock.cpp
    CrossThreadCopier.cpp
    CrossThreadTaskHandler.cpp
    CryptographicUtilities.cpp
    CryptographicallyRandomNumber.cpp
    CurrentThread.cpp
    CurrentTime.cpp
    DataLog.cpp
    DateMath.cpp
    DebugHeap.cpp
    EmbeddedFixedVector.cpp
    FastBitVector.cpp
    FastFloat.cpp
    FastMalloc.cpp
    FileHandle.cpp
    FilePrintStream.cpp
    FileSystem.cpp
    FunctionDispatcher.cpp
    GlobalVersion.cpp
    HashTable.cpp
    HexNumber.cpp
    Int128.cpp
    JSONValues.cpp
    Language.cpp
    LikelyDenseUnsignedIntegerSet.cpp
    Lock.cpp
    LockedPrintStream.cpp
    LogChannels.cpp
    LogInitialization.cpp
    Logger.cpp
    Logging.cpp
    MainThread.cpp
    MainThreadDispatcher.cpp
    MallocCommon.cpp
    MediaTime.cpp
    MemoryPressureHandler.cpp
    MetaAllocator.cpp
    MonotonicTime.cpp
    NativePromise.cpp
    NumberOfCores.cpp
    OSRandomSource.cpp
    ObjectIdentifier.cpp
    PageBlock.cpp
    ParallelHelperPool.cpp
    ParallelJobsGeneric.cpp
    ParkingLot.cpp
    PlainGregorianDateTime.cpp
    PreciseSum.cpp
    PrintStream.cpp
    ProcessPrivilege.cpp
    RAMSize.cpp
    RandomDevice.cpp
    ReadWriteLock.cpp
    RefCountDebugger.cpp
    RefTrackerMixin.cpp
    RunLoop.cpp
    RuntimeApplicationChecks.cpp
    SHA1.cpp
    SIMDUTF.cpp
    SafeStrerror.cpp
    Seconds.cpp
    SegmentedVector.cpp
    SequesteredAllocator.cpp
    SequesteredAutomaticThread.cpp
    SequesteredImmortalHeap.cpp
    SequesteredMalloc.cpp
    SixCharacterHash.cpp
    SmallSet.cpp
    StackBounds.cpp
    StackCheck.cpp
    StackPointer.cpp
    StackStats.cpp
    StackTrace.cpp
    StringPrintStream.cpp
    SuspendableWorkQueue.cpp
    ThreadGroup.cpp
    ThreadMessage.cpp
    Threading.cpp
    TimeWithDynamicClockType.cpp
    TimeZone.cpp
    TimingScope.cpp
    URL.cpp
    URLEscapeSequences.cpp
    URLHelpers.cpp
    URLParser.cpp
    UUID.cpp
    UnbarrieredMonotonicTime.cpp
    UniqueArray.cpp
    Vector.cpp
    WTFAssertions.cpp
    WTFConfig.cpp
    WTFProcess.cpp
    WallTime.cpp
    WeakPtr.cpp
    WeakRandomNumber.cpp
    WordLock.cpp
    WorkQueue.cpp
    WorkerPool.cpp
    Zmij.cpp
    dtoa.cpp

    dtoa/bignum-dtoa.cc
    dtoa/bignum.cc
    dtoa/cached-powers.cc
    dtoa/diy-fp.cc
    dtoa/double-conversion.cc
    dtoa/fast-dtoa.cc
    dtoa/fixed-dtoa.cc
    dtoa/strtod.cc

    persistence/PersistentCoders.cpp
    persistence/PersistentDecoder.cpp
    persistence/PersistentEncoder.cpp

    text/ASCIILiteral.cpp
    text/AtomString.cpp
    text/AtomStringImpl.cpp
    text/AtomStrings.cpp
    text/Base64.cpp
    text/CString.cpp
    text/CharacterProperties.cpp
    text/ExternalStringImpl.cpp
    text/LineEnding.cpp
    text/StringBuffer.cpp
    text/StringBuilder.cpp
    text/StringBuilderJSON.cpp
    text/StringCommon.cpp
    text/StringImpl.cpp
    text/StringImplFunctions.cpp
    text/StringView.cpp
    text/SymbolImpl.cpp
    text/SymbolRegistry.cpp
    text/TextBreakIterator.cpp
    text/TextStream.cpp
    text/UTF8CStringView.cpp
    text/UniquedStringImpl.cpp
    text/WTFString.cpp

    text/icu/UnicodeExtras.cpp
    text/icu/UTextProvider.cpp
    text/icu/UTextProviderLatin1.cpp
    text/icu/UTextProviderUTF16.cpp

    threads/BinarySemaphore.cpp
    threads/Signals.cpp

    unicode/CollatorDefault.cpp
    unicode/UTF8Conversion.cpp

    unicode/icu/CollatorICU.cpp
    unicode/icu/ICUHelpers.cpp
    unicode/icu/ListFormatterICU.cpp
)

if (WIN32)
    list(APPEND WTF_PUBLIC_HEADERS
        text/win/WCharStringExtras.h

        win/DbgHelperWin.h
        win/GDIObject.h
        win/PathWalker.h
        win/SoftLinking.h
        win/Win32Handle.h
    )
elseif (APPLE)
    list(APPEND WTF_SOURCES
        darwin/OSLogPrintStream.mm
    )
    set_source_files_properties(darwin/OSLogPrintStream.mm PROPERTIES COMPILE_OPTIONS -fobjc-arc)

    list(APPEND WTF_PUBLIC_HEADERS
        cf/CFURLExtras.h
        cf/NotificationCenterCF.h
        cf/TypeCastsCF.h
        cf/VectorCF.h

        cocoa/AuditToken.h
        cocoa/CrashReporter.h
        cocoa/Entitlements.h
        cocoa/NSStringExtras.h
        cocoa/NSURLExtras.h
        cocoa/RuntimeApplicationChecksCocoa.h
        cocoa/SoftLinking.h
        cocoa/SpanCocoa.h
        cocoa/TollFreeBridging.h
        cocoa/TypeCastsCocoa.h
        cocoa/VectorCocoa.h

        darwin/DarwinExtras.h
        darwin/DispatchExtras.h
        darwin/DispatchOSObject.h
        darwin/LibraryPathDiagnostics.h
        darwin/MachOExtras.h
        darwin/NetworkOSObject.h
        darwin/OSLogPrintStream.h
        darwin/TypeCastsOSObject.h
        darwin/WeakLinking.h
        darwin/WebKitReasonCode.h
        darwin/XPCExtras.h
        darwin/XPCObjectPtr.h

        spi/cf/CFBundleSPI.h
        spi/cf/CFRunLoopSPI.h
        spi/cf/CFStringSPI.h

        spi/cocoa/BOMSPI.h
        spi/cocoa/CFXPCBridgeSPI.h
        spi/cocoa/CrashReporterClientSPI.h
        spi/cocoa/IOReturnSPI.h
        spi/cocoa/IOSurfaceSPI.h
        spi/cocoa/IOTypesSPI.h
        spi/cocoa/MachVMSPI.h
        spi/cocoa/NSLocaleSPI.h
        spi/cocoa/NSObjCRuntimeSPI.h
        spi/cocoa/OSLogSPI.h
        spi/cocoa/SecuritySPI.h
        spi/cocoa/XTSPI.h
        spi/cocoa/objcSPI.h

        spi/darwin/CodeSignSPI.h
        spi/darwin/DataVaultSPI.h
        spi/darwin/DispatchSPI.h
        spi/darwin/OSVariantSPI.h
        spi/darwin/ProcessMemoryFootprint.h
        spi/darwin/ReasonSPI.h
        spi/darwin/SandboxSPI.h
        spi/darwin/XPCSPI.h
        spi/darwin/dyldSPI.h

        spi/mac/MetadataSPI.h

        text/cf/StringConcatenateCF.h
        text/cf/TextBreakIteratorCF.h
        text/cf/TextBreakIteratorCFCharacterCluster.h
        text/cf/TextBreakIteratorCFStringTokenizer.h

        text/cocoa/ContextualizedCFString.h
        text/cocoa/ContextualizedNSString.h
    )
elseif (CMAKE_SYSTEM_NAME MATCHES "Linux")
    list(APPEND WTF_PUBLIC_HEADERS
        linux/CurrentProcessMemoryStatus.h
        linux/HighPriorityThreads.h
        linux/ProcessMemoryFootprint.h
    )
endif ()

set(WTF_PRIVATE_INCLUDE_DIRECTORIES
    "${CMAKE_BINARY_DIR}"
    "${WTF_DERIVED_SOURCES_DIR}"
    "$<$<NOT:$<COMPILE_LANGUAGE:Swift>>:${WTF_DIR}>"
    "$<$<NOT:$<COMPILE_LANGUAGE:Swift>>:${WTF_DIR}/wtf>"
    "${WTF_DIR}/wtf/dtoa"
    "${WTF_DIR}/wtf/fast_float"
    "${WTF_DIR}/wtf/persistence"
    "${WTF_DIR}/wtf/simdutf"
    "${WTF_DIR}/wtf/text"
    "${WTF_DIR}/wtf/text/icu"
    "${WTF_DIR}/wtf/threads"
    "${WTF_DIR}/wtf/unicode"
)

set(WTF_LIBRARIES
    ${CMAKE_DL_LIBS}
    ICU::data
    ICU::i18n
    ICU::uc
)

set(WTF_FRAMEWORKS bmalloc)
if (USE_APPLE_INTERNAL_SDK)
    list(APPEND WTF_FRAMEWORKS WebKitAdditions)
endif ()

if (ATOMICS_REQUIRE_LIBATOMIC)
    list(APPEND WTF_LIBRARIES atomic)
endif ()

if (USE_OPENSSL)
    list(APPEND WTF_LIBRARIES OpenSSL::Crypto)
endif ()

if (COMPILER_IS_GCC_OR_CLANG)
    if (HAVE_STD_EXPERIMENTAL_FILESYSTEM)
        list(APPEND WTF_LIBRARIES stdc++fs)
    endif ()
endif ()

set(WTF_INTERFACE_LIBRARIES WTF)
set(WTF_INTERFACE_INCLUDE_DIRECTORIES ${WTF_FRAMEWORK_HEADERS_DIR})

add_custom_command(
    OUTPUT ${WTF_DERIVED_SOURCES_DIR}/wtf/text/AtomStrings.h ${WTF_HEADERS_DIR}/text/AtomStrings.h ${WTF_DERIVED_SOURCES_DIR}/AtomStringsData.h
    MAIN_DEPENDENCY ${WTF_DIR}/wtf/text/AtomStrings.yaml
    DEPENDS ${WTF_DIR}/Scripts/GenerateAtomStrings.ts
    COMMAND ${CMAKE_COMMAND} -E make_directory ${WTF_DERIVED_SOURCES_DIR}/wtf/text ${WTF_HEADERS_DIR}/text
    COMMAND ${BUN_EXECUTABLE} ${WTF_DIR}/Scripts/GenerateAtomStrings.ts --input ${WTF_DIR}/wtf/text/AtomStrings.yaml --header ${WTF_DERIVED_SOURCES_DIR}/wtf/text/AtomStrings.h --data ${WTF_DERIVED_SOURCES_DIR}/AtomStringsData.h
    COMMAND ${CMAKE_COMMAND} -E copy ${WTF_DERIVED_SOURCES_DIR}/wtf/text/AtomStrings.h ${WTF_HEADERS_DIR}/text/AtomStrings.h
    VERBATIM)
add_custom_target(WTF_GenerateAtomStrings DEPENDS ${WTF_DERIVED_SOURCES_DIR}/wtf/text/AtomStrings.h ${WTF_HEADERS_DIR}/text/AtomStrings.h ${WTF_DERIVED_SOURCES_DIR}/AtomStringsData.h)
set(WTF_INTERFACE_DEPENDENCIES WTF_CopyHeaders WTF_GenerateAtomStrings)
set(WTF_DEPENDENCIES WTF_GenerateAtomStrings)

WEBKIT_FRAMEWORK_DECLARE(WTF)
WEBKIT_INCLUDE_CONFIG_FILES_IF_EXISTS()
WEBKIT_ADD_TARGET_UNSAFE_BUFFER_WARNINGS(WTF)

WEBKIT_COPY_FILES(WTF_CopyHeaders
    DESTINATION ${WTF_HEADERS_DIR}
    FILES ${WTF_PUBLIC_HEADERS}
)

# Targets that only depend on WTF_CopyHeaders (e.g. LLIntSettingsExtractor) include the generated AtomStrings.h too.
add_dependencies(WTF_CopyHeaders WTF_GenerateAtomStrings)

# module.modulemap's Core submodule has `umbrella "."`, and Swift imports the module on every
# platform that builds Swift.
WEBKIT_ADD_UMBRELLA_INVALIDATION_HEADER(WTF_CopyHeaders
    DESTINATION ${WTF_HEADERS_DIR}
    FILES ${WTF_PUBLIC_HEADERS}
)

if (NOT APPLE AND SWIFT_REQUIRED)
    # module.modulemap has "umbrella spi" for the wtf.SPI submodule; Clang requires
    # the umbrella directory to be non-empty or it fails with "cannot create includes file".
    # Provide a stub header so the directory has at least one entry.
    file(MAKE_DIRECTORY "${WTF_HEADERS_DIR}/spi")
    file(WRITE "${WTF_HEADERS_DIR}/spi/wtf_spi_stub.h" "")

    # module.modulemap declares an explicit `WebCoreThread` submodule referencing
    # ios/WebCoreThread.h, which is Cocoa-only. Clang validates header existence
    # when parsing the modulemap even for unused explicit submodules, so provide
    # an empty stub.
    file(MAKE_DIRECTORY "${WTF_HEADERS_DIR}/ios")
    file(WRITE "${WTF_HEADERS_DIR}/ios/WebCoreThread.h" "")
endif ()

if (SWIFT_REQUIRED)
    target_sources(WTF PRIVATE
        ${WTF_DIR}/wtf/Isolated.swift
        ${WTF_DIR}/wtf/WTFCompletionHandler+Extras.swift
        ${WTF_DIR}/wtf/WTFVector+Extras.swift
        ${WTF_DIR}/wtf/wtf.swift
        ${WTF_DIR}/wtf/text/WTFString+Extras.swift
    )
    if (APPLE)
        target_sources(WTF PRIVATE
            ${WTF_DIR}/wtf/WTFMainThread+Extras.swift
            ${WTF_DIR}/wtf/cocoa/SoftLinking.swift
        )
    endif ()

    # WTF's Swift exposes nothing to C++, so there is no interop header to generate.
    set(WTF_SWIFT_TYPECHECK_SOURCES "")
    WEBKIT_SETUP_SWIFT_AND_GENERATE_SWIFT_CPP_INTEROP_HEADER(WTF wtf
        "${WTF_HEADERS_DIR}"
        "WTFSwift-Generated.h")

    webkit_target_add_swift_options(WTF
        "-Xcc -I${WTF_FRAMEWORK_HEADERS_DIR}"
        "-Xcc -I${bmalloc_FRAMEWORK_HEADERS_DIR}"
        "-Xcc -I${CMAKE_BINARY_DIR}"
    )

    if (APPLE)
        # Match the Swift flags WTF.xcconfig sets.
        webkit_target_add_swift_options(WTF
            "-enable-library-evolution"
            "-library-level spi"
        )
    else ()
        # On Apple platforms the interop macro already adds this; elsewhere WTF's
        # Swift still extends its underlying module and needs it explicitly.
        webkit_target_add_swift_options(WTF -import-underlying-module)
    endif ()
    if (NOT APPLE)
        string(JSON _wtf_swift_arch GET "${WEBKIT_SWIFT_TARGET_INFO}" "target" "arch")
        if (WIN32)
            # The runtime library path has only the runtime's DLLs; the import and static libraries, and
            # swiftrt.obj, are in the SDK. JavaScriptCore, which WTF's objects are linked into, has no Swift of
            # its own, so the C++ linker links it and adds neither.
            cmake_path(CONVERT "$ENV{SDKROOT}" TO_CMAKE_PATH_LIST _wtf_swift_sdkroot)
            cmake_path(APPEND _wtf_swift_sdkroot usr lib swift windows ${_wtf_swift_arch} OUTPUT_VARIABLE _wtf_swift_library_dir)
            set(_wtf_swiftrt_dir "${_wtf_swift_library_dir}")
            set(_wtf_swiftrt swiftrt.obj)
            # WTF's Swift imports headers that include <windows.h>, so its objects autolink the WinSDK overlay.
            set(_wtf_swift_platform_libraries swiftWinSDK)
        else ()
            string(JSON _wtf_swift_library_dir GET "${WEBKIT_SWIFT_TARGET_INFO}" "paths" "runtimeLibraryPaths" 0)
            set(_wtf_swiftrt_dir "${_wtf_swift_library_dir}/${_wtf_swift_arch}")
            set(_wtf_swiftrt swiftrt.o)
            set(_wtf_swift_platform_libraries)
        endif ()
        foreach (_wtf_swift_library IN ITEMS swiftCxxStdlib swiftCxx swift_Concurrency swiftCore ${_wtf_swift_platform_libraries})
            find_library(WTF_${_wtf_swift_library}_LIBRARY ${_wtf_swift_library} PATHS "${_wtf_swift_library_dir}" NO_DEFAULT_PATH REQUIRED)
            list(APPEND WTF_LIBRARIES "${WTF_${_wtf_swift_library}_LIBRARY}")
        endforeach ()
        # Unoptimized (-Onone) Swift code also uses the generic specializations in SwiftOnoneSupport.
        find_library(WTF_swiftSwiftOnoneSupport_LIBRARY swiftSwiftOnoneSupport PATHS "${_wtf_swift_library_dir}" NO_DEFAULT_PATH REQUIRED)
        list(APPEND WTF_LIBRARIES "$<$<CONFIG:Debug>:${WTF_swiftSwiftOnoneSupport_LIBRARY}>")
        find_file(WTF_SWIFTRT_OBJECT ${_wtf_swiftrt} PATHS "${_wtf_swiftrt_dir}" NO_DEFAULT_PATH REQUIRED)
        list(APPEND WTF_LIBRARIES "$<$<NOT:$<LINK_LANGUAGE:Swift>>:${WTF_SWIFTRT_OBJECT}>")
    endif ()
endif ()

if (NOT MSVC)
    set_source_files_properties(FastMalloc.cpp PROPERTIES
        COMPILE_OPTIONS $<$<CONFIG:Debug>:-O3>
        SKIP_PRECOMPILE_HEADERS ON)
endif ()

WEBKIT_FRAMEWORK(WTF)

# WTF is statically linked into JavaScriptCore, so it uses JSC's PGO profile.
if (USE_APPLE_INTERNAL_SDK)
    WEBKIT_TARGET_USE_PGO(WTF PROFILE JavaScriptCore)
endif ()

if (MSVC)
    set(CMAKE_SHARED_LINKER_FLAGS "${CMAKE_SHARED_LINKER_FLAGS} /SUBSYSTEM:WINDOWS")
    set(CMAKE_EXE_LINKER_FLAGS "${CMAKE_EXE_LINKER_FLAGS} /SUBSYSTEM:WINDOWS")
else ()
    # Prior to GCC 13, GCC has a bug that warning suppression pragma cannot be effective on preprocessor itself.
    # We need to disable preprocessor related warnings manually here.
    # https://gcc.gnu.org/bugzilla/show_bug.cgi?id=53431
    set_source_files_properties(
        SIMDUTF.cpp
        text/Base64.cpp
        text/StringImpl.cpp
        unicode/UTF8Conversion.cpp
        text/StringCommon.cpp
        PROPERTIES COMPILE_FLAGS "-Wno-error=undef -Wno-undef")
endif ()

file(MAKE_DIRECTORY ${WTF_SCRIPTS_DIR})

message(STATUS "Copying generate-unified-source-bundles.py to: ${WTF_SCRIPTS_DIR}")

file(COPY
    ../Scripts/generate-unified-source-bundles.py
    DESTINATION ${WTF_SCRIPTS_DIR}
)

set(WTF_PREFERENCES
    ../Scripts/GeneratePreferences.rb
    ../Scripts/GenerateSecurityFlags.rb

    ../Scripts/Preferences/SecurityFlags.yaml
    ../Scripts/Preferences/UnifiedWebPreferences.yaml
)

WEBKIT_COPY_FILES(WTF_CopyPreferences
    DESTINATION ${WTF_SCRIPTS_DIR}
    FILES ${WTF_PREFERENCES}
)
