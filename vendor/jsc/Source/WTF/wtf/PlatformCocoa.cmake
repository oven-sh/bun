find_library(COREFOUNDATION_LIBRARY CoreFoundation)
find_library(READLINE_LIBRARY Readline)
find_library(SECURITY_LIBRARY Security)
list(APPEND WTF_LIBRARIES
    ${COREFOUNDATION_LIBRARY}
    ${READLINE_LIBRARY}
    ${SECURITY_LIBRARY}
)

list(APPEND WTF_SOURCES
    BlockObjCExceptions.mm
    ObjCRuntimeExtras.mm
    PlatformRegisters.cpp
    ProcessPrivilege.cpp
    PtrTag.cpp
    TranslatedProcess.cpp

    cf/CFURLExtras.cpp
    cf/FileSystemCF.cpp
    cf/LanguageCF.cpp
    cf/RunLoopCF.cpp
    cf/SchedulePairCF.cpp
    cf/URLCF.cpp

    cocoa/AuditToken.mm
    cocoa/AutodrainedPool.cpp
    cocoa/CrashReporter.cpp
    cocoa/Entitlements.mm
    cocoa/FileSystemCocoa.mm
    cocoa/LanguageCocoa.mm
    cocoa/LoggingCocoa.mm
    cocoa/MachSendRight.cpp
    cocoa/MainThreadCocoa.mm
    cocoa/MemoryFootprintCocoa.cpp
    cocoa/MemoryPressureHandlerCocoa.mm
    cocoa/NSURLExtras.mm
    cocoa/ResourceUsageCocoa.cpp
    cocoa/RuntimeApplicationChecksCocoa.mm
    cocoa/SchedulePairCocoa.mm
    cocoa/SpanCocoa.mm
    cocoa/SystemTracingCocoa.cpp
    cocoa/TimeZoneCocoa.cpp
    cocoa/URLCocoa.mm
    cocoa/UUIDCocoa.mm
    cocoa/WorkQueueCocoa.mm

    darwin/LibraryPathDiagnostics.mm

    posix/CPUTimePOSIX.cpp
    posix/FileHandlePOSIX.cpp
    posix/FileSystemPOSIX.cpp
    posix/MappedFileDataPOSIX.cpp
    posix/OSAllocatorPOSIX.cpp
    posix/ThreadingPOSIX.cpp

    text/cf/AtomStringImplCF.cpp
    text/cf/StringCF.cpp
    text/cf/StringImplCF.cpp
    text/cf/StringViewCF.cpp

    text/cocoa/ASCIILiteralCocoa.mm
    text/cocoa/ContextualizedCFString.mm
    text/cocoa/ContextualizedNSString.mm
    text/cocoa/StringCocoa.mm
    text/cocoa/StringImplCocoa.mm
    text/cocoa/StringViewCocoa.mm
    text/cocoa/TextBreakIteratorInternalICUCocoa.cpp
    text/cocoa/TextStreamCocoa.mm
)

list(APPEND WTF_PUBLIC_HEADERS
    PlatformEnableCocoa.h

    cf/CFTypeTraits.h
    cf/CFURLExtras.h
    cf/NotificationCenterCF.h
    cf/TypeCastsCF.h
    cf/VectorCF.h

    cocoa/CrashReporter.h
    cocoa/Entitlements.h
    cocoa/NSTypeTraits.h
    cocoa/NSURLExtras.h
    cocoa/RuntimeApplicationChecksCocoa.h
    cocoa/SoftLinking.h
    cocoa/TollFreeBridging.h
    cocoa/TypeCastsCocoa.h
    cocoa/VectorCocoa.h

    darwin/DarwinExtras.h
    darwin/OSLogPrintStream.h
    darwin/WeakLinking.h
    darwin/WebKitReasonCode.h
    darwin/XPCExtras.h

    ios/WebCoreThread.h

    posix/SocketPOSIX.h

    spi/cf/CFBundleSPI.h
    spi/cf/CFStringSPI.h

    spi/cocoa/CFXPCBridgeSPI.h
    spi/cocoa/CrashReporterClientSPI.h
    spi/cocoa/IOSurfaceSPI.h
    spi/cocoa/MachVMSPI.h
    spi/cocoa/NSLocaleSPI.h
    spi/cocoa/NSObjCRuntimeSPI.h
    spi/cocoa/SecuritySPI.h
    spi/cocoa/objcSPI.h

    spi/darwin/CodeSignSPI.h
    spi/darwin/DataVaultSPI.h
    spi/darwin/MemoryStatusSPI.h
    spi/darwin/OSVariantSPI.h
    spi/darwin/ProcessMemoryFootprint.h
    spi/darwin/ReasonSPI.h
    spi/darwin/SandboxSPI.h
    spi/darwin/XPCSPI.h
    spi/darwin/dyldSPI.h

    spi/mac/MetadataSPI.h

    text/cf/StringConcatenateCF.h
    text/cf/TextBreakIteratorCF.h
)

if (CMAKE_SYSTEM_NAME STREQUAL "Darwin" OR USE_APPLE_INTERNAL_SDK)
    file(COPY mac/MachExceptions.defs DESTINATION ${WTF_DERIVED_SOURCES_DIR})

    add_custom_command(
        OUTPUT
        ${WTF_DERIVED_SOURCES_DIR}/MachExceptionsServer.h
        ${WTF_DERIVED_SOURCES_DIR}/mach_exc.h
        ${WTF_DERIVED_SOURCES_DIR}/mach_excServer.c
        ${WTF_DERIVED_SOURCES_DIR}/mach_excUser.c
        MAIN_DEPENDENCY ${CMAKE_CURRENT_SOURCE_DIR}/mac/MachExceptions.defs
        WORKING_DIRECTORY ${WTF_DERIVED_SOURCES_DIR}
        COMMAND ${Mig_EXECUTABLE} -header mach_exc.h -user mach_excUser.c
            -sheader MachExceptionsServer.h -server mach_excServer.c
            -DMACH_EXC_SERVER_TASKIDTOKEN_STATE -isysroot ${CMAKE_OSX_SYSROOT}
            MachExceptions.defs
        VERBATIM)
    list(APPEND WTF_SOURCES
        ${WTF_DERIVED_SOURCES_DIR}/mach_excServer.c
        ${WTF_DERIVED_SOURCES_DIR}/mach_excUser.c
    )
    # MIG emits unchecked indexing into the subsystem routine table, which
    # cannot be annotated because the generator owns the output.
    WEBKIT_ADD_COMPILER_FLAGS(C SOURCE
        ${WTF_DERIVED_SOURCES_DIR}/mach_excServer.c
        -Wno-unsafe-buffer-usage)
endif ()


if (WEBKIT_SDK_IS_MACOS)
    list(APPEND WTF_SOURCES
        mac/FileSystemMac.mm
    )
endif ()

if (WEBKIT_PLATFORM_MAC)
    find_library(COCOA_LIBRARY Cocoa)
    list(APPEND WTF_LIBRARIES
        ${COCOA_LIBRARY}
    )
else ()
    find_library(UIKIT_LIBRARY UIKit)
    list(APPEND WTF_LIBRARIES
        ${UIKIT_LIBRARY}
    )

    list(APPEND WTF_SOURCES
        ios/WebCoreThread.cpp
    )

    list(APPEND WTF_PUBLIC_HEADERS
        ios/WebCoreThread.h
    )
endif ()

# Matches CLANG_ENABLE_OBJC_ARC in the Xcode build. Set before the prefix header below so the
# OBJCXX precompiled header is built with the same flag as the sources that use it.
target_compile_options(WTF PRIVATE $<$<COMPILE_LANGUAGE:OBJC,OBJCXX>:-fobjc-arc>)

WEBKIT_ADD_PREFIX_HEADER(WTF WTFPrefix.h PREFIX_LANGUAGES CXX OBJCXX PREFIX_NO_CODEGEN)

WEBKIT_COPY_FILES(WTF_CopySwiftAvailabilityMacrosScript
    DESTINATION ${WTF_SCRIPTS_DIR}
    FILES ../Scripts/generate-swift-availability-macros
    FLATTENED
)
