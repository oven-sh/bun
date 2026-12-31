#include "root.h"

#if OS(WINDOWS)

#include "BunProcess.h"
#include "BunString.h"
#include "ZigGlobalObject.h"
#include "FormatStackTraceForJS.h"
#include "headers.h" // For Bun__Process__createExecArgv and other exports
#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/JSString.h"
#include "JavaScriptCore/JSArray.h"
#include "JavaScriptCore/ObjectConstructor.h"
#include "JavaScriptCore/JSGlobalObject.h"
#include "JavaScriptCore/TopExceptionScope.h"
#include "JavaScriptCore/VM.h"
#include "JavaScriptCore/NumberPrototype.h"
#include "wtf-bindings.h"

#include "wtf/text/WTFString.h"
#include "wtf/text/StringView.h"
#include "wtf/text/ASCIILiteral.h"
#include "wtf/Vector.h"
#include "wtf/StdLibExtras.h"
#include "JavaScriptCore/StackFrame.h"
#include "JavaScriptCore/Interpreter.h"
#include "wtf/text/OrdinalNumber.h"
#include <windows.h>
#include <psapi.h>
#include <time.h>

namespace Bun {

using namespace JSC;

// External functions
extern "C" uint64_t Bun__Os__getFreeMemory(void);
extern "C" BunString Bun__Os__releaseString();
extern "C" BunString Bun__Os__version();
extern "C" EncodedJSValue Bun__Os__hostname(JSGlobalObject*);
extern "C" EncodedJSValue Bun__Os__createReportCpus(JSGlobalObject*);
extern "C" EncodedJSValue Bun__Os__createReportNetworkInterfaces(JSGlobalObject*);

JSValue constructReportObjectWindows(VM& vm, Zig::GlobalObject* globalObject, Process* process, const ProcessReportRequest& request)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* report = constructEmptyObject(globalObject, globalObject->objectPrototype());
    RETURN_IF_EXCEPTION(scope, {});

    // Header section
    {
        JSObject* header = constructEmptyObject(globalObject, globalObject->objectPrototype());
        RETURN_IF_EXCEPTION(scope, {});

        putReportHeaderStart(vm, globalObject, header, request);
        RETURN_IF_EXCEPTION(scope, {});

        // Working directory
        {
            WCHAR cwd[MAX_PATH];
            DWORD len = GetCurrentDirectoryW(MAX_PATH, cwd);
            if (len > 0 && len < MAX_PATH) {
                Bun::putDirectNamed(vm, header, "cwd"_s, jsString(vm, String({ reinterpret_cast<const char16_t*>(cwd), static_cast<size_t>(len) }).releaseImpl()));
            } else {
                Bun::putDirectNamed(vm, header, "cwd"_s, jsString(vm, String("."_s).releaseImpl()));
            }
        }

        // OS info
        Bun::putDirectNamed(vm, header, "osName"_s, jsString(vm, String("Windows_NT"_s).releaseImpl()));

        Bun::putDirectNamed(vm, header, "osRelease"_s, jsString(vm, OwnedString::adopt(Bun__Os__releaseString()).transferToWTFString().releaseImpl()));
        Bun::putDirectNamed(vm, header, "osVersion"_s, jsString(vm, OwnedString::adopt(Bun__Os__version()).transferToWTFString().releaseImpl()));
#if CPU(X86_64)
        Bun::putDirectNamed(vm, header, "osMachine"_s, jsString(vm, String("x86_64"_s).releaseImpl()));
#elif CPU(ARM64)
        Bun::putDirectNamed(vm, header, "osMachine"_s, jsString(vm, String("arm64"_s).releaseImpl()));
#endif

        JSValue host = JSValue::decode(Bun__Os__hostname(globalObject));
        RETURN_IF_EXCEPTION(scope, {});
        Bun::putDirectNamed(vm, header, "host"_s, host);

        JSValue cpus = JSValue::decode(Bun__Os__createReportCpus(globalObject));
        RETURN_IF_EXCEPTION(scope, {});
        Bun::putDirectNamed(vm, header, "cpus"_s, cpus);

        if (!process->m_reportSettings.excludeNetwork) {
            JSValue networkInterfaces = JSValue::decode(Bun__Os__createReportNetworkInterfaces(globalObject));
            RETURN_IF_EXCEPTION(scope, {});
            Bun::putDirectNamed(vm, header, "networkInterfaces"_s, networkInterfaces);
        }

        Bun::putDirectNamed(vm, report, "header"_s, header);
        RETURN_IF_EXCEPTION(scope, {});
    }

    JSValue javascriptStack = constructReportJavaScriptStack(vm, globalObject, request);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::putDirectNamed(vm, report, "javascriptStack"_s, javascriptStack);

    if (!request.isWorkerReport)
        Bun::putDirectNamed(vm, report, "javascriptHeap"_s, constructReportJavaScriptHeap(vm, globalObject));

    // Resource usage
    {
        JSObject* resourceUsage = constructEmptyObject(globalObject, globalObject->objectPrototype());
        RETURN_IF_EXCEPTION(scope, {});

        uint64_t freeMemory = Bun__Os__getFreeMemory();
        Bun::putDirectNamed(vm, resourceUsage, "free_memory"_s, jsNumber(freeMemory));
        Bun::putDirectNamed(vm, resourceUsage, "total_memory"_s, jsNumber(WTF::ramSize()));
        Bun::putDirectNamed(vm, resourceUsage, "available_memory"_s, jsNumber(freeMemory));

        HANDLE hProcess = GetCurrentProcess();
        PROCESS_MEMORY_COUNTERS_EX pmc;
        ZeroMemory(&pmc, sizeof(pmc));
        pmc.cb = sizeof(pmc);

        if (GetProcessMemoryInfo(hProcess, (PROCESS_MEMORY_COUNTERS*)&pmc, sizeof(pmc))) {
            Bun::putDirectNamed(vm, resourceUsage, "rss"_s, jsNumber(pmc.WorkingSetSize));
            Bun::putDirectNamed(vm, resourceUsage, "maxRss"_s, jsNumber(pmc.PeakWorkingSetSize));
        } else {
            Bun::putDirectNamed(vm, resourceUsage, "rss"_s, jsNumber(0));
            Bun::putDirectNamed(vm, resourceUsage, "maxRss"_s, jsNumber(0));
        }

        FILETIME createTime, exitTime, kernelTime, userTime;
        if (GetProcessTimes(hProcess, &createTime, &exitTime, &kernelTime, &userTime)) {
            ULARGE_INTEGER ul_user, ul_kernel;
            ul_user.LowPart = userTime.dwLowDateTime;
            ul_user.HighPart = userTime.dwHighDateTime;
            ul_kernel.LowPart = kernelTime.dwLowDateTime;
            ul_kernel.HighPart = kernelTime.dwHighDateTime;

            double userSeconds = ul_user.QuadPart / 10000000.0;
            double kernelSeconds = ul_kernel.QuadPart / 10000000.0;

            putReportCpuUsage(vm, globalObject, resourceUsage, userSeconds, kernelSeconds);
        } else {
            putReportCpuUsage(vm, globalObject, resourceUsage, 0, 0);
        }

        JSObject* pageFaults = constructEmptyObject(globalObject);
        Bun::putDirectNamed(vm, pageFaults, "IORequired"_s, jsNumber(pmc.PageFaultCount));
        Bun::putDirectNamed(vm, pageFaults, "IONotRequired"_s, jsNumber(0));
        Bun::putDirectNamed(vm, resourceUsage, "pageFaults"_s, pageFaults);

        IO_COUNTERS ioCounters;
        ZeroMemory(&ioCounters, sizeof(ioCounters));
        GetProcessIoCounters(hProcess, &ioCounters);
        JSObject* fsActivity = constructEmptyObject(globalObject);
        Bun::putDirectNamed(vm, fsActivity, "reads"_s, jsNumber(ioCounters.ReadOperationCount));
        Bun::putDirectNamed(vm, fsActivity, "writes"_s, jsNumber(ioCounters.WriteOperationCount));
        Bun::putDirectNamed(vm, resourceUsage, "fsActivity"_s, fsActivity);

        Bun::putDirectNamed(vm, report, "resourceUsage"_s, resourceUsage);
        RETURN_IF_EXCEPTION(scope, {});
    }

    // Shared objects
    {
        JSArray* sharedObjects = constructEmptyArray(globalObject, nullptr);
        RETURN_IF_EXCEPTION(scope, {});

        HMODULE modules[1024];
        DWORD needed;
        if (EnumProcessModules(GetCurrentProcess(), modules, sizeof(modules), &needed)) {
            // EnumProcessModules sets *lpcbNeeded to the TOTAL bytes required for all modules,
            // which can exceed sizeof(modules). Clamp so we never read past the buffer.
            DWORD bytes = std::min(needed, static_cast<DWORD>(sizeof(modules)));
            int count = static_cast<int>(bytes / sizeof(HMODULE));
            for (int i = 0; i < count; i++) {
                WCHAR modName[MAX_PATH];
                DWORD len = GetModuleFileNameExW(GetCurrentProcess(), modules[i], modName, static_cast<DWORD>(std::size(modName)));
                if (len > 0) {
                    sharedObjects->push(globalObject, jsString(vm, String({ reinterpret_cast<const char16_t*>(modName), static_cast<size_t>(len) }).releaseImpl()));
                    RETURN_IF_EXCEPTION(scope, {});
                }
            }
        }

        Bun::putDirectNamed(vm, report, "sharedObjects"_s, sharedObjects);
        RETURN_IF_EXCEPTION(scope, {});
    }

    // Native stack (empty for now)
    JSArray* nativeStack = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::putDirectNamed(vm, report, "nativeStack"_s, nativeStack);

    // libuv (empty for now)
    JSArray* libuvArray = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::putDirectNamed(vm, report, "libuv"_s, libuvArray);

    JSValue workers = constructReportWorkers(vm, globalObject, request);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::putDirectNamed(vm, report, "workers"_s, workers);

    if (!process->m_reportSettings.excludeEnv) {
        JSObject* env = globalObject->processEnvObject();
        RETURN_IF_EXCEPTION(scope, {});
        Bun::putDirectNamed(vm, report, "environmentVariables"_s, env);
    }

    return report;
}

} // namespace Bun

#endif // OS(WINDOWS)
