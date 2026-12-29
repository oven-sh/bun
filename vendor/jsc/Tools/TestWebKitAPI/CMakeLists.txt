set(TESTWEBKITAPI_DIR "${TOOLS_DIR}/TestWebKitAPI")

# Cocoa uses a single TestWebKitAPI binary combining WebCore, WebKitLegacy,
# JavaScriptCore and Misc tests into one executable. The other ports produce
# multiple executables. run-api-tests expects this discrepancy; see
# API_TEST_BINARY_NAMES in webkitpy/port/glib.py and webkitpy/port/win.py.
if (APPLE AND ENABLE_WEBKIT)
    set(TESTWEBKITAPI_MERGED_BINARY ON)
else ()
    set(TESTWEBKITAPI_MERGED_BINARY OFF)
endif ()

set(TestWebKitAPI_DISABLED_WARNINGS
    -Wno-dangling-else
    -Wno-deprecated-declarations
    -Wno-sign-compare
    -Wno-undef
    -Wno-unused-parameter
)

macro(WEBKIT_TEST _target)
    WEBKIT_EXECUTABLE(${_target})
    if (${_target} STREQUAL "TestWTF")
        WEBKIT_ADD_PREFIX_HEADER(TestWTF Helpers/TestWebKitAPIPrefix.h PREFIX_NO_CODEGEN PREFIX_LANGUAGES CXX OBJCXX)
    else ()
        WEBKIT_REUSE_PREFIX_HEADER(${_target} TestWTF Helpers/TestWebKitAPIPrefix.h PREFIX_LANGUAGES CXX OBJCXX)
    endif ()
    add_test(${_target} ${TESTWEBKITAPI_RUNTIME_OUTPUT_DIRECTORY}/${_target})
    set_tests_properties(${_target} PROPERTIES TIMEOUT 60)
    set_target_properties(${_target} PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY ${TESTWEBKITAPI_RUNTIME_OUTPUT_DIRECTORY}
    )

    if (COMPILER_IS_GCC_OR_CLANG)
        WEBKIT_ADD_TARGET_CXX_FLAGS(${_target} ${TestWebKitAPI_DISABLED_WARNINGS})
    endif ()

    if (COMMAND WEBKIT_TEST_ENABLE_SWIFT)
        WEBKIT_TEST_ENABLE_SWIFT(${_target})
    endif ()
endmacro()

# TestWTF definitions
set(TestWTF_SOURCES
    Helpers/Counters.cpp
    Runner/TestsController.cpp
    Helpers/Utilities.cpp

    Tests/WTF/ASCIILiteral.cpp
    Tests/WTF/AtomString.cpp
    Tests/WTF/AutomaticThread.cpp
    Tests/WTF/Base64.cpp
    Tests/WTF/BitSet.cpp
    Tests/WTF/BitVector.cpp
    Tests/WTF/BloomFilter.cpp
    Tests/WTF/Borrow.cpp
    Tests/WTF/BoxPtr.cpp
    Tests/WTF/BumpPointerAllocator.cpp
    Tests/WTF/CString.cpp
    Tests/WTF/CharacterProperties.cpp
    Tests/WTF/CheckedArithmeticOperations.cpp
    Tests/WTF/CheckedPtr.cpp
    Tests/WTF/CheckedRef.cpp
    Tests/WTF/CompactPtr.cpp
    Tests/WTF/CompactRefPtr.cpp
    Tests/WTF/CompactRefPtrTuple.cpp
    Tests/WTF/CompactUniquePtrTuple.cpp
    Tests/WTF/CompactVariant.cpp
    Tests/WTF/CompletionHandlerTests.cpp
    Tests/WTF/ConcurrentPtrHashSet.cpp
    Tests/WTF/Condition.cpp
    Tests/WTF/CrossThreadCopierTests.cpp
    Tests/WTF/CrossThreadTask.cpp
    Tests/WTF/DataMutex.cpp
    Tests/WTF/DateMath.cpp
    Tests/WTF/Deque.cpp
    Tests/WTF/Dominators.cpp
    Tests/WTF/DominatorsTests.cpp
    Tests/WTF/EmbeddedFixedVector.cpp
    Tests/WTF/EnumSet.cpp
    Tests/WTF/EnumTraits.cpp
    Tests/WTF/EnumeratedArray.cpp
    Tests/WTF/EscapableByteSpan.cpp
    Tests/WTF/FastFloat.cpp
    Tests/WTF/FileSystem.cpp
    Tests/WTF/FormattedLogging.cpp
    Tests/WTF/FixedBitVector.cpp
    Tests/WTF/FixedVector.cpp
    Tests/WTF/Function.cpp
    Tests/WTF/GenerationalSet.cpp
    Tests/WTF/HashCountedSet.cpp
    Tests/WTF/HashMap.cpp
    Tests/WTF/HashSet.cpp
    Tests/WTF/HashTable.cpp
    Tests/WTF/Hasher.cpp
    Tests/WTF/HexNumber.cpp
    Tests/WTF/IndexSparseSet.cpp
    Tests/WTF/InlineMap.cpp
    Tests/WTF/Int128.cpp
    Tests/WTF/IntegerToStringConversion.cpp
    Tests/WTF/IntervalSet.cpp
    Tests/WTF/IteratorRange.cpp
    Tests/WTF/JSONValue.cpp
    Tests/WTF/LEBDecoder.cpp
    Tests/WTF/LEBEncoder.cpp
    Tests/WTF/LayeredHashMap.cpp
    Tests/WTF/LazyRef.cpp
    Tests/WTF/LazyUniqueRef.cpp
    Tests/WTF/LifecycleLogger.cpp
    Tests/WTF/LineEnding.cpp
    Tests/WTF/ListFormatter.cpp
    Tests/WTF/ListHashSet.cpp
    Tests/WTF/Liveness.cpp
    Tests/WTF/Lock.cpp
    Tests/WTF/Logger.cpp
    Tests/WTF/LoggingHashMap.cpp
    Tests/WTF/Markable.cpp
    Tests/WTF/MathExtras.cpp
    Tests/WTF/MediaTime.cpp
    Tests/WTF/MemoryDump.cpp
    Tests/WTF/MetaAllocator.cpp
    Tests/WTF/MoveOnlyLifecycleLogger.cpp
    Tests/WTF/NakedPtr.cpp
    Tests/WTF/NativePromise.cpp
    Tests/WTF/NeverDestroyed.cpp
    Tests/WTF/NonEscapableBorrow.cpp
    Tests/WTF/Observer.cpp
    Tests/WTF/OptionCountedSet.cpp
    Tests/WTF/OptionSet.cpp
    Tests/WTF/OrderedHashMap.cpp
    Tests/WTF/OrderedHashSet.cpp
    Tests/WTF/Packed.cpp
    Tests/WTF/PackedRef.cpp
    Tests/WTF/PackedRefPtr.cpp
    Tests/WTF/ParkingLot.cpp
    Tests/WTF/PlainGregorianDateTime.cpp
    Tests/WTF/PreciseSum.cpp
    Tests/WTF/PriorityQueue.cpp
    Tests/WTF/PtrTag.cpp
    Tests/WTF/RapidHash.cpp
    Tests/WTF/ReadWriteLock.cpp
    Tests/WTF/RedBlackTree.cpp
    Tests/WTF/Ref.cpp
    Tests/WTF/RefCountedFixedVector.cpp
    Tests/WTF/RefCountedWithInlineWeakPtr.cpp
    Tests/WTF/RefCounter.cpp
    Tests/WTF/RefLogger.cpp
    Tests/WTF/RefPtr.cpp
    Tests/WTF/RobinHoodHashMap.cpp
    Tests/WTF/RobinHoodHashSet.cpp
    Tests/WTF/RunLoop.cpp
    Tests/WTF/SHA1.cpp
    Tests/WTF/SIMDHelpers.cpp
    Tests/WTF/SSACalculator.cpp
    Tests/WTF/SafeStrerror.cpp
    Tests/WTF/SaturatingArithmeticOperations.cpp
    Tests/WTF/Scope.cpp
    Tests/WTF/ScopedLambda.cpp
    Tests/WTF/SegmentedVector.cpp
    Tests/WTF/SentinelLinkedList.cpp
    Tests/WTF/SequenceLockedTest.cpp
    Tests/WTF/SetForScope.cpp
    Tests/WTF/Signals.cpp
    Tests/WTF/SmallSet.cpp
    Tests/WTF/SortedArrayMap.cpp
    Tests/WTF/SparseBitVector.cpp
    Tests/WTF/StackTraceTest.cpp
    Tests/WTF/StdLibExtrasTests.cpp
    Tests/WTF/Stopwatch.cpp
    Tests/WTF/StringBuilder.cpp
    Tests/WTF/StringCommon.cpp
    Tests/WTF/StringConcatenate.cpp
    Tests/WTF/StringHasher.cpp
    Tests/WTF/SuperFastHash.cpp
    Tests/WTF/StringImpl.cpp
    Tests/WTF/StringImplFunctions.cpp
    Tests/WTF/StringImplPointerSemantics.cpp
    Tests/WTF/StringParsingBuffer.cpp
    Tests/WTF/StringSearch.cpp
    Tests/WTF/StringToIntegerConversion.cpp
    Tests/WTF/StringView.cpp
    Tests/WTF/SuspendableWorkQueueTests.cpp
    Tests/WTF/SynchronizedFixedQueue.cpp
    Tests/WTF/TextBreakIterator.cpp
    Tests/WTF/ThreadAssertionsTest.cpp
    Tests/WTF/ThreadGroup.cpp
    Tests/WTF/ThreadMessages.cpp
    Tests/WTF/Threading.cpp
    Tests/WTF/Time.cpp
    Tests/WTF/TinyLRUCache.cpp
    Tests/WTF/TruncateFloat.cpp
    Tests/WTF/TypeSwitch.cpp
    Tests/WTF/URL.cpp
    Tests/WTF/URLParser.cpp
    Tests/WTF/UTF8CStringView.cpp
    Tests/WTF/UTF8Conversion.cpp
    Tests/WTF/UUID.cpp
    Tests/WTF/UniqueArray.cpp
    Tests/WTF/UniqueRef.cpp
    Tests/WTF/UniqueRefVector.cpp
    Tests/WTF/VariantList.cpp
    Tests/WTF/Vector.cpp
    Tests/WTF/VectorBorrow.cpp
    Tests/WTF/VersionedField.cpp
    Tests/WTF/WTFString.cpp
    Tests/WTF/WeakPtr.cpp
    Tests/WTF/WorkQueue.cpp
    Tests/WTF/WorkerPool.cpp
    Tests/WTF/ZmijTest.cpp
)

set(TestWTF_PRIVATE_INCLUDE_DIRECTORIES
    ${CMAKE_BINARY_DIR}
    ${TESTWEBKITAPI_DIR}
)

set(TestWTF_LIBRARIES
    WebKit::gtest
)

set(TestWTF_FRAMEWORKS
    WTF
    bmalloc
)

# Same as jsc: the static archives leave mi_* unresolved under USE_EXTERNAL_MIMALLOC.
if (USE_EXTERNAL_MIMALLOC)
    list(APPEND TestWTF_SOURCES ${JAVASCRIPTCORE_DIR}/shell/ExternalMimallocShims.cpp)
    list(APPEND TestWTF_LIBRARIES $<TARGET_OBJECTS:mimalloc-obj>)
endif ()

# Same as jsc: the ICU data of the release lanes has a zstd frame per item (Source/JavaScriptCore/shell/CMakeLists.txt).
if (BUN_ICU_ZSTD_SOURCE_DIR)
    file(GLOB TestWTF_ZSTD_DECODER_SOURCES
        ${BUN_ICU_ZSTD_SOURCE_DIR}/common/*.c
        ${BUN_ICU_ZSTD_SOURCE_DIR}/decompress/*.c
    )
    set_source_files_properties(${TestWTF_ZSTD_DECODER_SOURCES} PROPERTIES COMPILE_DEFINITIONS "ZSTD_DISABLE_ASM=1;ZSTD_LEGACY_SUPPORT=0;DEBUGLEVEL=0")
    list(APPEND TestWTF_SOURCES Helpers/CompressedICUData.cpp)
    list(APPEND TestWTF_C_SOURCES ${TestWTF_ZSTD_DECODER_SOURCES})
    list(APPEND TestWTF_PRIVATE_INCLUDE_DIRECTORIES ${BUN_ICU_ZSTD_SOURCE_DIR})
endif ()

WEBKIT_EXECUTABLE_DECLARE(TestWTF)

# It prints with std::cout. From libstdc++ 13 on the library constructs the streams, before that each unit that includes
# <iostream> did. CI runs the tests on a machine whose libstdc++ may be older than the one that this is compiled against.
if (CMAKE_SYSTEM_NAME STREQUAL "Linux" AND COMPILER_IS_GCC_OR_CLANG)
    target_link_options(TestWTF PRIVATE -static-libstdc++)
endif ()

# TestJavaScriptCore definitions
if (ENABLE_JAVASCRIPTCORE)
    set(TestJavaScriptCore_SOURCES
        Runner/TestsController.cpp

        Tests/JavaScriptCore/StaticIdentifiers.cpp
        Tests/JavaScriptCore/BytecodeIndex.cpp
        Tests/JavaScriptCore/DisallowVMEntry.cpp
        Tests/JavaScriptCore/InspectorConsoleMessage.cpp
        Tests/JavaScriptCore/MarkedVector.cpp
        Tests/JavaScriptCore/PropertySlot.cpp
        Tests/JavaScriptCore/RegularExpression.cpp
        Tests/JavaScriptCore/StrongBlock.cpp
        Tests/JavaScriptCore/UnsafeCallerFrame.cpp
        Tests/JavaScriptCore/WeakSet.cpp
    )

    set(TestJavaScriptCore_LIBRARIES
        WebKit::gtest
    )
    set(TestJavaScriptCore_FRAMEWORKS
        JavaScriptCore
        WTF
        bmalloc
    )

    set(TestJavaScriptCore_PRIVATE_INCLUDE_DIRECTORIES
        ${CMAKE_BINARY_DIR}
        ${TESTWEBKITAPI_DIR}
    )

    if (NOT TESTWEBKITAPI_MERGED_BINARY)
        WEBKIT_EXECUTABLE_DECLARE(TestJavaScriptCore)
    endif ()
endif ()

# TestWebCore definitions
if (ENABLE_WEBCORE)
    set(TestWebCore_SOURCES
        Helpers/GraphicsTestUtilities.cpp
        Runner/TestsController.cpp
        Helpers/Utilities.cpp
        Helpers/WebCoreTestUtilities.cpp

        Tests/WebCore/AV1UtilitiesTests.cpp
        Tests/WebCore/AffineTransform.cpp
        Tests/WebCore/AnimationFrameRate.cpp
        Tests/WebCore/ApduTest.cpp
        Tests/WebCore/ApplicationManifestParser.cpp
        Tests/WebCore/AudioSampleFormat.cpp
        Tests/WebCore/BezierUtilitiesTests.cpp
        Tests/WebCore/CARingBufferTest.cpp
        Tests/WebCore/CBORReaderTest.cpp
        Tests/WebCore/CBORValueTest.cpp
        Tests/WebCore/CBORWriterTest.cpp
        Tests/WebCore/CSSParser.cpp
        Tests/WebCore/CSSParserFastPaths.cpp
        Tests/WebCore/CSSTokenizerTests.cpp
        Tests/WebCore/CSSValueAggregates.cpp
        Tests/WebCore/CachedMatchFinder.cpp
        Tests/WebCore/CanvasNoiseInjectionTests.cpp
        Tests/WebCore/ColorTests.cpp
        Tests/WebCore/ComplexTextController.cpp
        Tests/WebCore/ContextMenuAction.cpp
        Tests/WebCore/CookieJar.cpp
        Tests/WebCore/CredentialStorage.cpp
        Tests/WebCore/CryptoDigest.cpp
        Tests/WebCore/CtapPinTest.cpp
        Tests/WebCore/CtapRequestTest.cpp
        Tests/WebCore/CtapResponseTest.cpp
        Tests/WebCore/DFACombiner.cpp
        Tests/WebCore/DFAMinimizer.cpp
        Tests/WebCore/Decimal.cpp
        Tests/WebCore/DigitalCredentialsRequestDataBuilder.cpp
        Tests/WebCore/DisplayListRecorderTests.cpp
        Tests/WebCore/DisplayRefreshMonitorManager.cpp
        Tests/WebCore/DocumentCheckedPtr.cpp
        Tests/WebCore/DocumentOrder.cpp
        Tests/WebCore/FidoHidMessageTest.cpp
        Tests/WebCore/FileMonitor.cpp
        Tests/WebCore/FlexLineBreakerTests.cpp
        Tests/WebCore/FloatPointTests.cpp
        Tests/WebCore/FloatQuadTests.cpp
        Tests/WebCore/FloatRectTests.cpp
        Tests/WebCore/FloatSegmentTest.cpp
        Tests/WebCore/FloatSizeTests.cpp
        Tests/WebCore/FlowModeTests.cpp
        Tests/WebCore/FontCascade.cpp
        Tests/WebCore/FontShadowTests.cpp
        Tests/WebCore/GeolocationPositionData.cpp
        Tests/WebCore/GradientColorStopsTests.cpp
        Tests/WebCore/GridPosition.cpp
        Tests/WebCore/H264UtilitiesTests.cpp
        Tests/WebCore/HEVCUtilitiesTests.cpp
        Tests/WebCore/HTMLParserIdioms.cpp
        Tests/WebCore/HTTPHeaderField.cpp
        Tests/WebCore/HTTPHeaderMap.cpp
        Tests/WebCore/HTTPParsers.cpp
        Tests/WebCore/IDBKeyData.cpp
        Tests/WebCore/IDBSerializationTest.cpp
        Tests/WebCore/IPAddressSpaceTests.cpp
        Tests/WebCore/IPAddressTests.cpp
        Tests/WebCore/ImageBackingStoreTests.cpp
        Tests/WebCore/ImageBufferTests.cpp
        Tests/WebCore/IntPointTests.cpp
        Tests/WebCore/IntRectTests.cpp
        Tests/WebCore/IntSizeTests.cpp
        Tests/WebCore/KeyedCoding.cpp
        Tests/WebCore/LayoutRoundedRectTests.cpp
        Tests/WebCore/LayoutUnitTests.cpp
        Tests/WebCore/LocalNetworkAccess.cpp
        Tests/WebCore/LoginStatus.cpp
        Tests/WebCore/MIMESniffer.cpp
        Tests/WebCore/MIMEType.cpp
        Tests/WebCore/MIMETypeRegistry.cpp
        Tests/WebCore/MediaConstraintsTests.cpp
        Tests/WebCore/MediaQueryListCapacity.cpp
        Tests/WebCore/MediaReorderQueue.cpp
        Tests/WebCore/MeshGradientRendererTests.cpp
        Tests/WebCore/MessagePortChannelRegistry.cpp
        Tests/WebCore/MixedContentChecker.cpp
        Tests/WebCore/MonospaceFontTests.cpp
        Tests/WebCore/NativeImageTests.cpp
        Tests/WebCore/NowPlayingInfoTests.cpp
        Tests/WebCore/ObjectSizeNegotiationTests.cpp
        Tests/WebCore/PODIntervalTree.cpp
        Tests/WebCore/ParsedContentRange.cpp
        Tests/WebCore/PathTests.cpp
        Tests/WebCore/PixelBufferConversionTests.cpp
        Tests/WebCore/PlanarImageConverterTests.cpp
        Tests/WebCore/PlatformDynamicRangeLimitTests.cpp
        Tests/WebCore/PlatformMediaSessionManagerTests.cpp
        Tests/WebCore/PrivateClickMeasurement.cpp
        Tests/WebCore/PublicSuffix.cpp
        Tests/WebCore/PushDatabase.cpp
        Tests/WebCore/PushMessageCrypto.cpp
        Tests/WebCore/PushPullFIFOTest.cpp
        Tests/WebCore/QuirkMatchPattern.cpp
        Tests/WebCore/Quirks.cpp
        Tests/WebCore/RegionTests.cpp
        Tests/WebCore/RegistrableDomain.cpp
        Tests/WebCore/RenderStyleChange.cpp
        Tests/WebCore/ResourceResponsePersistence.cpp
        Tests/WebCore/STUNMessageParsingTest.cpp
        Tests/WebCore/SampleMap.cpp
        Tests/WebCore/SecurityOrigin.cpp
        Tests/WebCore/SerializedScriptValue.cpp
        Tests/WebCore/ServiceWorkerRoutines.cpp
        Tests/WebCore/ShareableBitmap.cpp
        Tests/WebCore/SharedBuffer.cpp
        Tests/WebCore/SharedBufferTest.cpp
        Tests/WebCore/SharedMemoryTests.cpp
        Tests/WebCore/SharedTimebaseTests.cpp
        Tests/WebCore/StaticRangeValidity.cpp
        Tests/WebCore/StringWithDirection.cpp
        Tests/WebCore/StyleGradient.cpp
        Tests/WebCore/TestPlatformStrategies.cpp
        Tests/WebCore/TextCodec.cpp
        Tests/WebCore/TextIterator.cpp
        Tests/WebCore/TextMeasurementCache.cpp
        Tests/WebCore/TimeRanges.cpp
        Tests/WebCore/TrackPrivateChangedCallbacks.cpp
        Tests/WebCore/TransformationMatrix.cpp
        Tests/WebCore/U2fCommandConstructorTest.cpp
        Tests/WebCore/URLParserTextEncoding.cpp
        Tests/WebCore/URLPatternTests.cpp
        Tests/WebCore/WebCodecsBufferTransfer.cpp
        Tests/WebCore/WebGPUFramePacer.cpp
        Tests/WebCore/WebTransportHeaderValidation.cpp
        Tests/WebCore/WellKnownOriginList.cpp
        Tests/WebCore/WritingModeTests.cpp
        Tests/WebCore/XRCompositionLayer.cpp
    )

    if (APPLE)
        list(APPEND TestWebCore_SOURCES
            Tests/WebCore/AdaptiveDarkModeTests.mm
        )
    endif ()

    if (USE_SKIA)
        list(APPEND TestWebCore_SOURCES
            Tests/WebCore/skia/SkiaImageAtlasLayoutBuilderTests.cpp
            Tests/WebCore/skia/SkiaTextureAtlasPackerTests.cpp
        )
    endif ()

    set(TestWebCore_LIBRARIES
        WebKit::WebCoreTestSupport
        WebKit::gtest
    )
    set(TestWebCore_FRAMEWORKS
        JavaScriptCore
        PAL
        WTF
        WebCore
        bmalloc
    )

    set(TestWebCore_PRIVATE_INCLUDE_DIRECTORIES
        ${CMAKE_BINARY_DIR}
        ${TESTWEBKITAPI_DIR}
    )

    if (NOT TESTWEBKITAPI_MERGED_BINARY)
        WEBKIT_EXECUTABLE_DECLARE(TestWebCore)
        webkit_target_compile_definitions(TestWebCore PUBLIC
            "WEBKIT_SRC_DIR=\"${CMAKE_SOURCE_DIR}\"")
    endif ()
endif ()

# TestWebKitLegacy definitions
if (ENABLE_WEBKIT_LEGACY)
    set(TestWebKitLegacy_SOURCES
        Runner/TestsController.cpp
    )

    set(TestWebKitLegacy_LIBRARIES
        WebKit::gtest
    )

    set(TestWebKitLegacy_FRAMEWORKS
        JavaScriptCore
        PAL
        WTF
        WebCore
        bmalloc
    )
    if (NOT APPLE)
        list(APPEND TestWebKitLegacy_FRAMEWORKS WebKitLegacy)
    endif ()

    set(TestWebKitLegacy_PRIVATE_INCLUDE_DIRECTORIES
        ${CMAKE_BINARY_DIR}
        ${TESTWEBKITAPI_DIR}
    )

    if (NOT TESTWEBKITAPI_MERGED_BINARY)
        WEBKIT_EXECUTABLE_DECLARE(TestWebKitLegacy)
    endif ()
endif ()

# TestWebKit definitions
if (ENABLE_WEBKIT)
    set(TestWebKit_SOURCES
        ${TOOLS_DIR}/TestRunnerShared/Bindings/JSBasics.cpp
        ${TOOLS_DIR}/TestRunnerShared/TestCommand.cpp
        ${TOOLS_DIR}/TestRunnerShared/TestFeatures.cpp
        ${TOOLS_DIR}/TestRunnerShared/WPTFunctions.cpp

        Helpers/Utilities.cpp

        Tests/TestRunnerShared/TestFeaturesTests.cpp

        Tests/WebKit/WKPage/AboutBlankLoad.cpp
        Tests/WebKit/WKPage/CanHandleRequest.cpp
        Tests/WebKit/WKPage/CloseFromWithinCreatePage.cpp
        Tests/WebKit/WKPage/CloseThenTerminate.cpp
        Tests/WebKit/WKPage/DOMWindowExtensionBasic.cpp
        Tests/WebKit/WKPage/DOMWindowExtensionNoCache.cpp
        Tests/WebKit/WKPage/DidAssociateFormControls.cpp
        Tests/WebKit/WKPage/DidNotHandleKeyDown.cpp
        Tests/WebKit/WKPage/DocumentStartUserScriptAlertCrash.cpp
        Tests/WebKit/WKPage/DownloadDecideDestinationCrash.cpp
        Tests/WebKit/WKPage/EphemeralSessionPushStateNoHistoryCallback.cpp
        Tests/WebKit/WKPage/EvaluateJavaScript.cpp
        Tests/WebKit/WKPage/EventModifiers.cpp
        Tests/WebKit/WKPage/FailedLoad.cpp
        Tests/WebKit/WKPage/Find.cpp
        Tests/WebKit/WKPage/FirstMeaningfulPaintMilestone.cpp
        Tests/WebKit/WKPage/ForceRepaint.cpp
        Tests/WebKit/WKPage/FrameMIMETypeHTML.cpp
        Tests/WebKit/WKPage/FrameMIMETypePNG.cpp
        Tests/WebKit/WKPage/Geolocation.cpp
        Tests/WebKit/WKPage/GetInjectedBundleInitializationUserDataCallback.cpp
        Tests/WebKit/WKPage/HitTestResultNodeHandle.cpp
        Tests/WebKit/WKPage/InjectedBundleBasic.cpp
        Tests/WebKit/WKPage/InjectedBundleDisableOverrideBuiltinsBehavior.cpp
        Tests/WebKit/WKPage/InjectedBundleFrameHitTest.cpp
        Tests/WebKit/WKPage/InjectedBundleInitializationUserDataCallbackWins.cpp
        Tests/WebKit/WKPage/InjectedBundleMakeAllShadowRootsOpen.cpp
        Tests/WebKit/WKPage/LayoutMilestonesWithAllContentInFrame.cpp
        Tests/WebKit/WKPage/LoadAlternateHTMLStringWithNonDirectoryURL.cpp
        Tests/WebKit/WKPage/LoadCanceledNoServerRedirectCallback.cpp
        Tests/WebKit/WKPage/LoadPageOnCrash.cpp
        Tests/WebKit/WKPage/MouseMoveAfterCrash.cpp
        Tests/WebKit/WKPage/NewFirstVisuallyNonEmptyLayout.cpp
        Tests/WebKit/WKPage/NewFirstVisuallyNonEmptyLayoutFails.cpp
        Tests/WebKit/WKPage/NewFirstVisuallyNonEmptyLayoutForImages.cpp
        Tests/WebKit/WKPage/NewFirstVisuallyNonEmptyLayoutFrames.cpp
        Tests/WebKit/WKPage/PageLoadBasic.cpp
        Tests/WebKit/WKPage/PageLoadDidChangeLocationWithinPageForFrame.cpp
        Tests/WebKit/WKPage/PageLoadEmptyURL.cpp
        Tests/WebKit/WKPage/PageLoadState.cpp
        Tests/WebKit/WKPage/ParentFrame.cpp
        Tests/WebKit/WKPage/PendingAPIRequestURL.cpp
        Tests/WebKit/WKPage/PreventEmptyUserAgent.cpp
        Tests/WebKit/WKPage/PrivateBrowsingPushStateNoHistoryCallback.cpp
        Tests/WebKit/WKPage/ProcessDidTerminate.cpp
        Tests/WebKit/WKPage/ProvisionalURLAfterWillSendRequestCallback.cpp
        Tests/WebKit/WKPage/ReloadPageAfterCrash.cpp
        Tests/WebKit/WKPage/ResizeReversePaginatedWebView.cpp
        Tests/WebKit/WKPage/ResizeWindowAfterCrash.cpp
        Tests/WebKit/WKPage/RestoreSessionStateContainingFormData.cpp
        Tests/WebKit/WKPage/SpacebarScrolling.cpp
        Tests/WebKit/WKPage/TerminateTwice.cpp
        Tests/WebKit/WKPage/TextFieldDidBeginAndEndEditing.cpp
        Tests/WebKit/WKPage/UserMedia.cpp
        Tests/WebKit/WKPage/UserMessage.cpp
        Tests/WebKit/WKPage/WKPageConfiguration.cpp
        Tests/WebKit/WKPage/WKPageCopySessionStateWithFiltering.cpp
        Tests/WebKit/WKPage/WKPageGetScaleFactorNotZero.cpp
        Tests/WebKit/WKPage/WKPreferences.cpp
        Tests/WebKit/WKPage/WKRetainPtr.cpp
        Tests/WebKit/WKPage/WKSecurityOrigin.cpp
        Tests/WebKit/WKPage/WKString.cpp
        Tests/WebKit/WKPage/WKStringJSString.cpp
        Tests/WebKit/WKPage/WKURL.cpp
        Tests/WebKit/WKPage/WillLoad.cpp
        Tests/WebKit/WKPage/WillSendSubmitEvent.cpp
    )

    set(TestWebKit_PRIVATE_INCLUDE_DIRECTORIES
        ${CMAKE_BINARY_DIR}
        ${bmalloc_FRAMEWORK_HEADERS_DIR}
        ${JavaScriptCore_PRIVATE_FRAMEWORK_HEADERS_DIR}
        ${PAL_FRAMEWORK_HEADERS_DIR}
        ${TESTWEBKITAPI_DIR}
        ${TOOLS_DIR}/TestRunnerShared
        ${TOOLS_DIR}/TestRunnerShared/Bindings
        ${WTF_FRAMEWORK_HEADERS_DIR}
        ${WebCore_PRIVATE_FRAMEWORK_HEADERS_DIR}
        ${WebKit_FRAMEWORK_HEADERS_DIR}
        ${WebKit_PRIVATE_FRAMEWORK_HEADERS_DIR}
    )

    set(TestWebKit_LIBRARIES
        TestWebKitAPIBase
        WebKit::gtest
    )
    set(TestWebKit_FRAMEWORKS
        WebKit
    )
    if (APPLE)
        list(APPEND TestWebKit_FRAMEWORKS WebKitLegacy)
    endif ()

    set(TestWebKit_DEPENDENCIES
        TestWebKitAPIInjectedBundle
    )

    add_library(TestWebKitAPIBase STATIC
        Helpers/JavaScriptTest.cpp
        Helpers/PlatformUtilities.cpp
        Runner/TestsController.cpp
    )
    target_compile_definitions(TestWebKitAPIBase PRIVATE BUILDING_TestWebKit)
    target_include_directories(TestWebKitAPIBase PRIVATE ${TestWebKit_PRIVATE_INCLUDE_DIRECTORIES})
    target_link_libraries(TestWebKitAPIBase PRIVATE WebKit::WebKit WebKit::gtest)

    if (COMPILER_IS_GCC_OR_CLANG)
        WEBKIT_ADD_TARGET_CXX_FLAGS(TestWebKitAPIBase ${TestWebKitAPI_DISABLED_WARNINGS} -Wno-deprecated-declarations)
    endif ()

    set(TestWebKitAPIInjectedBundle_SOURCES
        InjectedBundle/InjectedBundleController.cpp
        InjectedBundle/InjectedBundleMain.cpp
        Helpers/PlatformUtilities.cpp
        Helpers/Utilities.cpp

        Tests/WebKit/WKPage/CanHandleRequest_Bundle.cpp
        Tests/WebKit/WKPage/DidAssociateFormControls_Bundle.cpp
        Tests/WebKit/WKPage/DOMWindowExtensionBasic_Bundle.cpp
        Tests/WebKit/WKPage/DOMWindowExtensionNoCache_Bundle.cpp
        Tests/WebKit/WKPage/DocumentStartUserScriptAlertCrash_Bundle.cpp
        Tests/WebKit/WKPage/GetInjectedBundleInitializationUserDataCallback_Bundle.cpp
        Tests/WebKit/WKPage/HitTestResultNodeHandle_Bundle.cpp
        Tests/WebKit/WKPage/InjectedBundleBasic_Bundle.cpp
        Tests/WebKit/WKPage/InjectedBundleDisableOverrideBuiltinsBehavior_Bundle.cpp
        Tests/WebKit/WKPage/InjectedBundleFrameHitTest_Bundle.cpp
        Tests/WebKit/WKPage/InjectedBundleInitializationUserDataCallbackWins_Bundle.cpp
        Tests/WebKit/WKPage/InjectedBundleMakeAllShadowRootsOpen_Bundle.cpp
        Tests/WebKit/WKPage/LoadCanceledNoServerRedirectCallback_Bundle.cpp
        Tests/WebKit/WKPage/MouseMoveAfterCrash_Bundle.cpp
        Tests/WebKit/WKPage/NewFirstVisuallyNonEmptyLayoutFails_Bundle.cpp
        Tests/WebKit/WKPage/NewFirstVisuallyNonEmptyLayoutForImages_Bundle.cpp
        Tests/WebKit/WKPage/NewFirstVisuallyNonEmptyLayoutFrames_Bundle.cpp
        Tests/WebKit/WKPage/NewFirstVisuallyNonEmptyLayout_Bundle.cpp
        Tests/WebKit/WKPage/FirstMeaningfulPaintMilestone_Bundle.cpp
        Tests/WebKit/WKPage/ParentFrame_Bundle.cpp
        Tests/WebKit/WKPage/ProvisionalURLAfterWillSendRequestCallback_Bundle.cpp
        Tests/WebKit/WKPage/ResponsivenessTimerDoesntFireEarly_Bundle.cpp
        Tests/WebKit/WKPage/TextFieldDidBeginAndEndEditing_Bundle.cpp
        Tests/WebKit/WKPage/UserMessage_Bundle.cpp
        Tests/WebKit/WKPage/WebArchive_Bundle.cpp
        Tests/WebKit/WKPage/WillLoad_Bundle.cpp
        Tests/WebKit/WKPage/WillSendSubmitEvent_Bundle.cpp
    )
    if (APPLE)
        list(APPEND TestWebKitAPIInjectedBundle_SOURCES
            Tests/WebKit/WKPage/DOMWindowExtensionBasic_Bundle.cpp

            Helpers/cocoa/UtilitiesCocoa.mm
        )
    endif ()
    # macOS: MODULE + BUNDLE TRUE (PlatformMac) emits a CFBundle matching Xcode's MH_BUNDLE.
    # Other ports: SHARED dylib/so.
    if (APPLE)
        set(TestWebKitAPIInjectedBundle_LIBRARY_TYPE MODULE)
    else ()
        set(TestWebKitAPIInjectedBundle_LIBRARY_TYPE SHARED)
    endif ()
    add_library(TestWebKitAPIInjectedBundle ${TestWebKitAPIInjectedBundle_LIBRARY_TYPE} ${TestWebKitAPIInjectedBundle_SOURCES})
    WEBKIT_ADD_PREFIX_HEADER(TestWebKitAPIInjectedBundle Helpers/TestWebKitAPIPrefix.h PREFIX_LANGUAGES CXX OBJCXX)

    target_compile_definitions(TestWebKitAPIInjectedBundle PRIVATE BUILDING_TestWebKit)
    target_include_directories(TestWebKitAPIInjectedBundle PRIVATE ${TestWebKit_PRIVATE_INCLUDE_DIRECTORIES})
    target_link_libraries(TestWebKitAPIInjectedBundle PRIVATE WebKit::WebKit WebKit::gtest)

    if (COMPILER_IS_GCC_OR_CLANG)
        WEBKIT_ADD_TARGET_CXX_FLAGS(TestWebKitAPIInjectedBundle ${TestWebKitAPI_DISABLED_WARNINGS})
    endif ()

    WEBKIT_EXECUTABLE_DECLARE(TestWebKit)

    if (APPLE OR PORT STREQUAL "GTK" OR PORT STREQUAL "WPE")
        # TestIPC definitions
        set(TestIPC_SOURCES
            Helpers/Utilities.cpp

            Runner/TestsController.cpp

            Tests/IPC/ArgumentCoderTests.cpp
            Tests/IPC/ConnectionTests.cpp
            Tests/IPC/EventTests.cpp
            Tests/IPC/IPCEventTests.cpp
            Tests/IPC/IPCTestUtilities.cpp
            Tests/IPC/MachMessageTests.cpp
            Tests/IPC/MessageLogEndToEndTests.cpp
            Tests/IPC/MessageLogTests.cpp
            Tests/IPC/MessageSenderTests.cpp
            Tests/IPC/StreamConnectionBufferTests.cpp
            Tests/IPC/StreamConnectionEncoderTests.cpp
            Tests/IPC/StreamConnectionTests.cpp
            Tests/IPC/StreamConnectionWorkQueueTests.cpp
            Tests/IPC/ThreadSafeObjectHeapTests.cpp
            Tests/IPC/TransferStringTests.cpp
            Tests/IPC/WebFoundTextRangeTests.cpp
        )

        set(TestIPC_PRIVATE_INCLUDE_DIRECTORIES
            ${CMAKE_BINARY_DIR}
            ${JavaScriptCore_PRIVATE_FRAMEWORK_HEADERS_DIR}
            ${PAL_FRAMEWORK_HEADERS_DIR}
            ${TESTWEBKITAPI_DIR}
            ${WebCore_PRIVATE_FRAMEWORK_HEADERS_DIR}
            ${WebKit_FRAMEWORK_HEADERS_DIR}
            ${WEBKIT_DIR}/Platform
            ${WEBKIT_DIR}/Platform/IPC
            ${WEBKIT_DIR}/Platform/IPC/cocoa
            ${WEBKIT_DIR}/Shared
            ${WEBKIT_DIR}/Shared/API/c
            ${WebKit_DERIVED_SOURCES_DIR}
            ${WebKit_DERIVED_SOURCES_DIR}/IPC
        )

        set(TestIPC_LIBRARIES
            WebKit::gtest
        )

        if (APPLE)
            list(APPEND TestIPC_SOURCES
                ${WEBKIT_DIR}/Shared/WebFoundTextRange.cpp

                $<TARGET_OBJECTS:WebKitPlatform>
                $<TARGET_OBJECTS:WebKitPlatformARC>
            )

            list(APPEND TestIPC_LIBRARIES
                WebKit::JavaScriptCore
                WebKit::WebCore
            )
        else ()
            # TestIPC compiles the IPC implementation directly rather than linking WebKit.
            list(APPEND TestIPC_SOURCES
                generic/main.cpp

                ${WEBKIT_DIR}/Platform/IPC/ArgumentCoders.cpp
                ${WEBKIT_DIR}/Platform/IPC/Connection.cpp
                ${WEBKIT_DIR}/Platform/IPC/Decoder.cpp
                ${WEBKIT_DIR}/Platform/IPC/Encoder.cpp
                ${WEBKIT_DIR}/Platform/IPC/IPCUtilities.cpp
                ${WEBKIT_DIR}/Platform/IPC/MessageLog.cpp
                ${WEBKIT_DIR}/Platform/IPC/MessageReceiveQueueMap.cpp
                ${WEBKIT_DIR}/Platform/IPC/MessageReceiverMap.cpp
                ${WEBKIT_DIR}/Platform/IPC/MessageSender.cpp
                ${WEBKIT_DIR}/Platform/IPC/SharedBufferReference.cpp
                ${WEBKIT_DIR}/Platform/IPC/SharedFileHandle.cpp
                ${WEBKIT_DIR}/Platform/IPC/StreamClientConnection.cpp
                ${WEBKIT_DIR}/Platform/IPC/StreamConnectionBuffer.cpp
                ${WEBKIT_DIR}/Platform/IPC/StreamConnectionWorkQueue.cpp
                ${WEBKIT_DIR}/Platform/IPC/StreamServerConnection.cpp
                ${WEBKIT_DIR}/Platform/IPC/TransferString.cpp
                ${WEBKIT_DIR}/Platform/IPC/glib/ConnectionGLib.cpp
                ${WEBKIT_DIR}/Platform/IPC/unix/ArgumentCodersUnix.cpp
                ${WEBKIT_DIR}/Platform/IPC/unix/IPCSemaphoreUnix.cpp
                ${WEBKIT_DIR}/Platform/IPC/unix/IPCUtilitiesUnix.cpp

                ${WEBCORE_DIR}/platform/SharedMemory.cpp
                ${WEBCORE_DIR}/platform/unix/SharedMemoryUnix.cpp
                ${WEBKIT_DIR}/Platform/EditingRangeClamping.cpp
                ${WEBKIT_DIR}/Platform/Logging.cpp
                ${WEBKIT_DIR}/Shared/WebFoundTextRange.cpp
                ${WebKit_DERIVED_SOURCES_DIR}/MessageNames.cpp
                ${WebKit_DERIVED_SOURCES_DIR}/MessageNamesGPU.cpp
                ${WebKit_DERIVED_SOURCES_DIR}/MessageNamesLookup.cpp
                ${WebKit_DERIVED_SOURCES_DIR}/MessageNamesNetworking.cpp
                ${WebKit_DERIVED_SOURCES_DIR}/WebKitPlatformGeneratedSerializers.cpp
            )

            list(APPEND TestIPC_PRIVATE_INCLUDE_DIRECTORIES
                ${CMAKE_SOURCE_DIR}/Source
                ${WEBCORE_DIR}
                ${WEBCORE_DIR}/platform
                ${WEBCORE_DIR}/platform/graphics
                ${WEBCORE_DIR}/platform/graphics/gstreamer
                ${WEBCORE_DIR}/platform/network
                ${WEBCORE_DIR}/platform/text
                ${GSTREAMER_INCLUDE_DIRS}
                ${GSTREAMER_AUDIO_INCLUDE_DIRS}
                ${GSTREAMER_PBUTILS_INCLUDE_DIRS}
                ${GSTREAMER_VIDEO_INCLUDE_DIRS}
                ${WEBKIT_DIR}
                ${WEBKIT_DIR}/Platform
                ${WEBKIT_DIR}/Platform/IPC
                ${WEBKIT_DIR}/Platform/IPC/glib
                ${WEBKIT_DIR}/Platform/IPC/unix
                ${WEBKIT_DIR}/Shared
                ${WEBKIT_DIR}/Shared/glib
                ${WebKit_DERIVED_SOURCES_DIR}
            )

            list(APPEND TestIPC_LIBRARIES
                WebKit::WTF
                WebKit::WebCore
                ${GLIB_LIBRARIES}
            )

            set(TestIPC_FRAMEWORKS
                WebKit
            )
        endif ()

        WEBKIT_EXECUTABLE_DECLARE(TestIPC)
        target_compile_definitions(TestIPC PRIVATE BUILDING_TEST_IPC)
    endif ()
endif ()

# TestWGSL definitions
if (APPLE AND ENABLE_WEBGPU)
    set(TestWGSL_SOURCES
        Runner/TestsController.cpp

        Tests/WGSL/ASTStringDumperTests.cpp
        Tests/WGSL/ConstLiteralTests.cpp
        Tests/WGSL/LexerTests.cpp
        Tests/WGSL/MetalGenerationTests.cpp
        Tests/WGSL/ParserTests.cpp
        Tests/WGSL/TestWGSLAPI.cpp
    )

    set(TestWGSL_PRIVATE_INCLUDE_DIRECTORIES
        ${CMAKE_BINARY_DIR}
        ${TESTWEBKITAPI_DIR}
        ${JavaScriptCore_PRIVATE_FRAMEWORK_HEADERS_DIR}
    )

    set(TestWGSL_LIBRARIES
        WGSLCore
        WebKit::gtest
    )

    set(TestWGSL_FRAMEWORKS
        JavaScriptCore
        WTF
        bmalloc
    )

    WEBKIT_EXECUTABLE_DECLARE(TestWGSL)
    target_compile_definitions(TestWGSL PRIVATE BUILDING_TEST_WGSL)
endif ()

# Include platform specific files
WEBKIT_INCLUDE_CONFIG_FILES_IF_EXISTS()

if (TESTWEBKITAPI_MERGED_BINARY)
    list(APPEND TestWebKit_SOURCES
        ${TestWebCore_SOURCES}
        ${TestJavaScriptCore_SOURCES}
        ${TestWebKitLegacy_SOURCES}
    )
    list(REMOVE_DUPLICATES TestWebKit_SOURCES)

    # Already in the TestWebKitAPIBase static library that TestWebKit links.
    list(REMOVE_ITEM TestWebKit_SOURCES Runner/TestsController.cpp)

    list(APPEND TestWebKit_FRAMEWORKS
        ${TestWebCore_FRAMEWORKS}
        ${TestJavaScriptCore_FRAMEWORKS}
        ${TestWebKitLegacy_FRAMEWORKS}
    )
    list(REMOVE_DUPLICATES TestWebKit_FRAMEWORKS)

    list(APPEND TestWebKit_LIBRARIES
        ${TestWebCore_LIBRARIES}
        ${TestJavaScriptCore_LIBRARIES}
        ${TestWebKitLegacy_LIBRARIES}
    )
    list(REMOVE_DUPLICATES TestWebKit_LIBRARIES)

    list(APPEND TestWebKit_PRIVATE_INCLUDE_DIRECTORIES
        ${TestWebCore_PRIVATE_INCLUDE_DIRECTORIES}
        ${TestJavaScriptCore_PRIVATE_INCLUDE_DIRECTORIES}
        ${TestWebKitLegacy_PRIVATE_INCLUDE_DIRECTORIES}
    )
    list(REMOVE_DUPLICATES TestWebKit_PRIVATE_INCLUDE_DIRECTORIES)
endif ()

# TestWTF target
WEBKIT_TEST(TestWTF)

# TestJavaScriptCore target
if (ENABLE_JAVASCRIPTCORE AND NOT TESTWEBKITAPI_MERGED_BINARY)
    WEBKIT_TEST(TestJavaScriptCore)
endif ()

# TestWebCore target
if (ENABLE_WEBCORE AND NOT TESTWEBKITAPI_MERGED_BINARY)
    WEBKIT_TEST(TestWebCore)
endif ()

# TestWebKitLegacy target
if (ENABLE_WEBKIT_LEGACY AND NOT TESTWEBKITAPI_MERGED_BINARY)
    WEBKIT_TEST(TestWebKitLegacy)
endif ()

# TestWebKit target
if (ENABLE_WEBKIT)
    if (TestWebKit_UNIFIED_SOURCE_LIST_FILES)
        WEBKIT_COMPUTE_SOURCES(TestWebKit)
    endif ()
    WEBKIT_TEST(TestWebKit)
    if (APPLE OR PORT STREQUAL "GTK" OR PORT STREQUAL "WPE")
        WEBKIT_TEST(TestIPC)
    endif ()
endif ()

# TestWGSL target
if (APPLE AND ENABLE_WEBGPU)
    WEBKIT_TEST(TestWGSL)
endif ()
