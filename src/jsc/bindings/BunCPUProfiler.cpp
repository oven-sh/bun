#include "root.h"
#include "BunCPUProfiler.h"
#include "BunClientData.h"
#include "ZigGlobalObject.h"
#include "helpers.h"
#include "BunString.h"
#include <JavaScriptCore/FrameTracers.h>
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSFunctionWithFields.h>
#include <JavaScriptCore/JSGlobalObjectFunctions.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/JSRemoteFunction.h>
#include <JavaScriptCore/NullGetterFunction.h>
#include <JavaScriptCore/NullSetterFunction.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/ProxyObject.h>
#include <JavaScriptCore/SamplingProfiler.h>
#include <JavaScriptCore/VM.h>
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/ScriptExecutable.h>
#include <JavaScriptCore/FunctionExecutable.h>
#include <JavaScriptCore/SourceProvider.h>
#include <wtf/Box.h>
#include <wtf/Stopwatch.h>
#include <wtf/StringPrintStream.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/JSONValues.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/URL.h>
#include <wtf/WallTime.h>
#include <algorithm>
#include <array>
#include <limits>
#include <ranges>
#include <utility>

extern "C" void Bun__warnThatCPUProfileEndsEarly(uint64_t nanoseconds);

namespace Bun {

RunningCPUProfile::RunningCPUProfile(JSC::VM& vm, uint32_t intervalMicroseconds, uint32_t sampleLimit)
    : m_intervalMicroseconds(intervalMicroseconds ? intervalMicroseconds : 1000)
    , m_sampleLimit(sampleLimit)
    , m_sampler(vm.createSamplingProfiler(WTF::Stopwatch::create()))
{
    // https://github.com/nodejs/node/blob/v26.12.1/deps/v8/src/profiler/tick-sample.h#L79-L80
    static constexpr size_t maximumStackDepth = 255;

    {
        WTF::Locker locker { m_sampler->getLock() };
        m_sampler->setRecordsSamplesWithoutFrames(true);
        m_sampler->setMaximumStackDepth(maximumStackDepth);
    }
    m_sampler->setTimingInterval(Seconds::fromMicroseconds(m_intervalMicroseconds));
    m_sampler->start();
}

RunningCPUProfile::~RunningCPUProfile()
{
    m_sampler->shutdown();
}

void RunningCPUProfile::setOwner(JSC::JSCell* owner)
{
    WTF::Locker locker { m_sampler->getLock() };
    m_sampler->setOwner(owner);
}

bool RunningCPUProfile::wasShutDown(JSC::VM& vm) const
{
    return !vm.samplingProfilers().containsIf([&](auto& sampler) { return sampler.ptr() == m_sampler.ptr(); });
}

SampleTimeline RunningCPUProfile::stop()
{
    JSC::SamplingProfiler::Samples samples;
    MonotonicTime end;
    {
        WTF::Locker locker { m_sampler->getLock() };
        m_sampler->pause();
        // https://github.com/nodejs/node/blob/v26.12.1/deps/v8/src/profiler/profile-generator.cc#L793-L794
        end = MonotonicTime::now();
        samples = m_sampler->releaseSamples();
    }
    if (samples.timestampOfDroppedSample)
        Bun__warnThatCPUProfileEndsEarly((*samples.timestampOfDroppedSample - m_startTime).nanosecondsAs<uint64_t>());
    return { WTF::move(samples), end };
}

static bool passesCallsOn(JSC::JSObject* callee)
{
    return is<JSC::ProxyObject>(callee) || is<JSC::JSRemoteFunction>(callee);
}

// V8 shows none of its built-in functions. One that was made with a name is worth a frame.
static bool isBuiltInWithoutName(JSC::JSObject* callee)
{
    // Not what is bound to one: that has a name, and is all there is of a sample whose stack was read too late.
    if (passesCallsOn(callee))
        return true;
    while (auto* bound = dynamicDowncast<JSC::JSBoundFunction>(callee))
        callee = bound->targetFunction();
    if (is<JSC::FunctionPrototype>(callee) || is<JSC::NullGetterFunction>(callee) || is<JSC::NullSetterFunction>(callee))
        return true;
    auto* function = dynamicDowncast<JSC::JSFunction>(callee);
    if (!function || !function->isHostFunction() || function->isCompiledClosure())
        return false;
    auto* executable = uncheckedDowncast<JSC::NativeExecutable>(function->executable());
    if (executable->function() == toTagged(JSC::globalFuncThrowTypeErrorArgumentsCalleeAndCaller))
        return true;
    return executable->name().isEmpty() && (executable->implementationVisibility() != JSC::ImplementationVisibility::Public || function->inherits<JSC::JSFunctionWithFields>());
}

SampleTimeline::Frames SampleTimeline::framesToShow(const Run& run)
{
    Frames shown;
    if (!run.stackTrace)
        return shown;

    auto show = [&](JSC::SamplingProfiler::StackFrame& frame) {
        if (!isBuiltInWithoutName(frame.callee))
            shown.append(&frame);
    };
    for (auto& frame : run.stackTrace->frames)
        show(frame);
    if (auto* frame = run.stackTrace->frameThatLedHere(); frame && shown.isEmpty())
        show(*frame);
    if (!shown.isEmpty())
        return shown;

    // It may be running JavaScript whose stack was read too late, so this is not (program).
    for (auto& frame : run.stackTrace->frames | std::views::reverse) {
        if (passesCallsOn(frame.callee)) {
            shown.append(&frame);
            break;
        }
    }
    return shown;
}

// https://github.com/nodejs/node/blob/v26.12.1/deps/v8/src/profiler/symbolizer.cc#L25-L45
ASCIILiteral SampleTimeline::functionName(ThreadState state)
{
    switch (state) {
    case ThreadState::Idle:
        return "(idle)"_s;
    case ThreadState::GarbageCollector:
        return "(garbage collector)"_s;
    case ThreadState::Program:
        return "(program)"_s;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

WTF::String SampleTimeline::functionName(JSC::VM& vm, JSC::SamplingProfiler::StackFrame& frame)
{
    // JSC calls these "(program)", which here is ThreadState::Program. They have no name in V8.
    if (frame.frameType == JSC::SamplingProfiler::FrameType::Executable && frame.executable && (frame.executable->isProgramExecutable() || frame.executable->isEvalExecutable()))
        return emptyString();
    return frame.displayName(vm);
}

int SampleTimeline::scriptIdOfCompiledFrame(JSC::SamplingProfiler::StackFrame& frame)
{
    JSC::SourceID sourceID = std::get<1>(frame.sourceProviderAndID());
    return sourceID == JSC::internalSourceID ? 0 : static_cast<int>(sourceID);
}

std::optional<JSC::LineColumn> SampleTimeline::functionStart(JSC::SamplingProfiler::StackFrame& frame)
{
    int line = frame.functionStartLine();
    unsigned column = frame.functionStartColumn();
    if (line <= 0 || column == std::numeric_limits<unsigned>::max())
        return std::nullopt;
    return JSC::LineColumn { static_cast<unsigned>(line), column };
}

SampleTimeline::SampleTimeline(JSC::SamplingProfiler::Samples&& samples, MonotonicTime end)
    : m_samples(WTF::move(samples))
    , m_end(m_samples.timestampOfDroppedSample.value_or(end))
{
    // V8 has no limit. A process that waits for days still has to be able to write its profile.
    static constexpr size_t timestampLimit = 1'000'000;

    size_t countWithoutFrames = 0;
    for (auto& run : m_samples.withoutFrames)
        countWithoutFrames += run.count;
    m_samplesPerTimestamp = countWithoutFrames / timestampLimit + 1;
}

void SampleTimeline::forEachRun(const ScopedLambda<void(const Run&)>& functor)
{
    std::optional<Run> previous;
    auto visit = [&](StackTrace* stackTrace, ThreadState state, MonotonicTime first, MonotonicTime last, size_t count) {
        if (previous) {
            previous->end = first;
            functor(*previous);
        }
        previous = { stackTrace, state, first, last, count, m_end };
    };

    size_t index = 0;
    auto visitWithoutFramesUntil = [&](MonotonicTime time) {
        for (; index < m_samples.withoutFrames.size() && m_samples.withoutFrames[index].last <= time; index++) {
            auto& run = m_samples.withoutFrames[index];
            visit(nullptr, run.state, run.first, run.last, run.count);
        }
    };
    for (StackTrace& stackTrace : m_samples.stackTraces) {
        visitWithoutFramesUntil(stackTrace.timestamp);
        visit(&stackTrace, ThreadState::Program, stackTrace.timestamp, stackTrace.timestamp, 1);
    }
    visitWithoutFramesUntil(MonotonicTime::infinity());
    if (previous)
        functor(*previous);
}

struct ProfileNode {
    int id;
    WTF::String functionName;
    WTF::String url;
    int scriptId;
    // lineNumber/columnNumber are the location where the function is DEFINED
    // (matching Node/Deno/Chrome DevTools), stored as 0-indexed values ready
    // for JSON emission. -1 means "unknown".
    int lineNumber;
    int columnNumber;
    size_t hitCount;
    WTF::Vector<int> children;
    // Per-line sample counts for this node, keyed by 1-indexed source line.
    // Emitted as `positionTicks` in the JSON output when non-empty, matching
    // the Chrome DevTools CPU profile format used by Node and Deno.
    // Lines are guaranteed non-zero, so the default IntHashTraits (which reserve
    // 0 and -1 as empty/deleted sentinels) are safe here.
    WTF::HashMap<int, int, WTF::IntHash<int>> positionTicks;
};

// ============================================================================
// TEXT FORMAT OUTPUT (grep-friendly, designed for LLM analysis)
// ============================================================================

// Structure to hold aggregated function statistics for text output
struct FunctionStats {
    WTF::String functionName;
    WTF::String location; // file:line format
    long long selfTimeUs = 0; // microseconds where this function was at top of stack
    long long totalTimeUs = 0; // microseconds including children
    size_t selfSamples = 0; // samples where this function was at top
    size_t lastSample = 0; // a recursive function appears more than once in a sample
    WTF::HashMap<WTF::String, int> callers; // caller location -> count
    WTF::HashMap<WTF::String, size_t> lastSampleByCaller;
    WTF::HashMap<WTF::String, int> callees; // callee location -> count
};

// Helper to format a function name properly
// - Empty names become "(anonymous)"
// - Async functions get "async " prefix
static WTF::String formatFunctionName(const WTF::String& name, const JSC::SamplingProfiler::StackFrame& frame)
{
    WTF::String displayName = name.isEmpty() ? "(anonymous)"_s : name;

    // Check if this is an async function and add prefix if needed
    if (frame.frameType == JSC::SamplingProfiler::FrameType::Executable && frame.executable) {
        if (auto* functionExecutable = dynamicDowncast<JSC::FunctionExecutable>(frame.executable)) {
            if (JSC::isAsyncFunctionParseMode(functionExecutable->parseMode())) {
                if (!displayName.startsWith("async "_s)) {
                    return makeString("async "_s, displayName);
                }
            }
        }
    }

    return displayName;
}

// Helper to format a location string from URL and line number
static WTF::String formatLocation(const WTF::String& url, int lineNumber)
{
    if (url.isEmpty())
        return "[native code]"_s;

    // Extract path from file:// URL using WTF::URL
    WTF::String path = url;
    WTF::URL parsedUrl { url.impl() };
    if (parsedUrl.isValid() && parsedUrl.protocolIsFile()) {
        // fileSystemPath() returns null if the percent-decoded path isn't valid UTF-8.
        if (WTF::String decoded = parsedUrl.fileSystemPath(); !decoded.isNull())
            path = WTF::move(decoded);
    }

    if (lineNumber >= 0) {
        WTF::StringBuilder sb;
        sb.append(path);
        sb.append(':');
        sb.append(lineNumber);
        return sb.toString();
    }
    return path;
}

// Absolute file path → `file://` URL.
static void normalizeURL(WTF::String& u)
{
    if (u.isEmpty())
        return;
    bool isAbsolutePath = false;
    if (u[0] == '/') {
        isAbsolutePath = true;
    } else if (u.length() >= 2 && u[1] == ':') {
        char firstChar = u[0];
        if ((firstChar >= 'A' && firstChar <= 'Z') || (firstChar >= 'a' && firstChar <= 'z'))
            isAbsolutePath = true;
    } else if (u.length() >= 2 && u[0] == '\\' && u[1] == '\\') {
        isAbsolutePath = true;
    }
    if (isAbsolutePath)
        u = WTF::URL::fileURLWithFileSystemPath(u).string();
}

// Helper to format time in human-readable form
static WTF::String formatTime(double microseconds)
{
    WTF::StringBuilder sb;
    if (microseconds >= 1000000.0) {
        // Format as seconds with 2 decimal places
        double seconds = microseconds / 1000000.0;
        sb.append(static_cast<int>(seconds));
        sb.append('.');
        int frac = static_cast<int>((seconds - static_cast<int>(seconds)) * 100);
        if (frac < 10) sb.append('0');
        sb.append(frac);
        sb.append('s');
        return sb.toString();
    }
    if (microseconds >= 1000.0) {
        // Format as milliseconds with 1 decimal place
        double ms = microseconds / 1000.0;
        sb.append(static_cast<int>(ms));
        sb.append('.');
        int frac = static_cast<int>((ms - static_cast<int>(ms)) * 10);
        sb.append(frac);
        sb.append("ms"_s);
        return sb.toString();
    }
    sb.append(static_cast<int>(microseconds));
    sb.append("us"_s);
    return sb.toString();
}

// Helper to format percentage
static WTF::String formatPercent(double value, double total)
{
    if (total <= 0)
        return "0.0%"_s;
    double pct = (value / total) * 100.0;
    // Cap at 100% for display purposes (can exceed 100% due to rounding or overlapping time accounting)
    if (pct > 100.0)
        pct = 100.0;
    WTF::StringBuilder sb;
    // Format as XX.X% with 1 decimal place
    sb.append(static_cast<int>(pct));
    sb.append('.');
    int frac = static_cast<int>((pct - static_cast<int>(pct)) * 10);
    sb.append(frac);
    sb.append('%');
    return sb.toString();
}

// Key separator for building composite keys (function name + location)
// Using ASCII control character SOH (0x01) which won't appear in function names or URLs
static constexpr auto kKeySeparator = "\x01"_s;

// Helper to escape pipe characters for markdown table cells (non-code cells)
static WTF::String escapeMarkdownTableCell(const WTF::String& str)
{
    bool needsEscape = false;
    for (unsigned i = 0; i < str.length(); i++) {
        if (str[i] == '|') {
            needsEscape = true;
            break;
        }
    }
    if (!needsEscape)
        return str;

    WTF::StringBuilder sb;
    for (unsigned i = 0; i < str.length(); i++) {
        UChar c = str[i];
        if (c == '|')
            sb.append("\\|"_s);
        else
            sb.append(c);
    }
    return sb.toString();
}

// Helper to format a string as an inline code span that handles backticks properly
// Uses the CommonMark spec: use N+1 backticks as delimiter where N is the longest run of backticks in the string
static WTF::String formatCodeSpan(const WTF::String& str)
{
    // Markdown has no empty code span.
    if (str.isEmpty())
        return str;

    // Also escape pipes since this will be used in table cells
    WTF::String escaped = escapeMarkdownTableCell(str);

    // Find the longest run of backticks in the string
    int maxBackticks = 0;
    int currentRun = 0;
    for (unsigned i = 0; i < escaped.length(); i++) {
        if (escaped[i] == '`') {
            currentRun++;
            if (currentRun > maxBackticks)
                maxBackticks = currentRun;
        } else {
            currentRun = 0;
        }
    }

    // If no backticks, use simple single backtick delimiters
    if (maxBackticks == 0) {
        WTF::StringBuilder sb;
        sb.append('`');
        sb.append(escaped);
        sb.append('`');
        return sb.toString();
    }

    // Use N+1 backticks as delimiter
    int delimiterLength = maxBackticks + 1;
    WTF::StringBuilder sb;
    for (int i = 0; i < delimiterLength; i++)
        sb.append('`');

    // Add space padding if content starts or ends with backtick (CommonMark requirement)
    bool startsWithBacktick = !escaped.isEmpty() && escaped[0] == '`';
    bool endsWithBacktick = !escaped.isEmpty() && escaped[escaped.length() - 1] == '`';

    if (startsWithBacktick || endsWithBacktick)
        sb.append(' ');
    sb.append(escaped);
    if (startsWithBacktick || endsWithBacktick)
        sb.append(' ');

    for (int i = 0; i < delimiterLength; i++)
        sb.append('`');

    return sb.toString();
}

// Helper to generate a minimal valid cpuprofile JSON with no samples
static WTF::String generateEmptyProfileJSON(long long timestamp, long long durationUs)
{
    // Return a minimal valid Chrome DevTools CPU profile format
    WTF::StringBuilder sb;
    sb.append("{\"nodes\":[{\"id\":1,\"callFrame\":{\"functionName\":\"(root)\",\"scriptId\":\"0\",\"url\":\"\",\"lineNumber\":-1,\"columnNumber\":-1},\"hitCount\":0,\"children\":[]}],\"startTime\":"_s);
    sb.append(timestamp);
    sb.append(",\"endTime\":"_s);
    sb.append(timestamp + durationUs);
    sb.append(",\"samples\":[],\"timeDeltas\":[]}"_s);
    return sb.toString();
}

// Unified function that stops the profiler and generates requested output formats
static void stopCPUProfiler(JSC::VM& vm, std::unique_ptr<RunningCPUProfile> profile, WTF::String* outJSON, WTF::String* outText)
{
    if (!profile)
        return;

    // Defer GC while we're working with stack traces
    JSC::DeferGC deferGC(vm);

    SampleTimeline timeline = profile->stop();

    auto microsecondsSinceProfileStart = [&](MonotonicTime time) {
        return (time - profile->startTime()).microsecondsAs<long long>();
    };
    long long startTime = profile->startWallTime().secondsSinceEpoch().microsecondsAs<long long>();
    long long totalTimeUs = microsecondsSinceProfileStart(timeline.end());

    if (timeline.isEmpty()) {
        if (outJSON) *outJSON = generateEmptyProfileJSON(startTime, totalTimeUs);
        if (outText) *outText = "No samples collected.\n"_s;
        return;
    }

    // Generate JSON format if requested
    if (outJSON) {
        // Map from stack frame signature to node ID
        WTF::HashMap<WTF::String, int> nodeMap;
        WTF::Vector<ProfileNode> nodes;

        int nextNodeId = 1;
        auto appendNodeWithoutScript = [&](ASCIILiteral functionName) {
            ProfileNode node;
            node.id = nextNodeId;
            node.functionName = functionName;
            node.url = ""_s;
            node.scriptId = 0;
            node.lineNumber = -1;
            node.columnNumber = -1;
            node.hitCount = 0;
            nodes.append(WTF::move(node));
            return nextNodeId++;
        };
        appendNodeWithoutScript("(root)"_s);

        WTF::Vector<int> samples;
        WTF::Vector<long long> timeDeltas;
        long long lastTimeUs = 0;

        std::array<int, SampleTimeline::stateCount> nodeIdByState {};
        auto nodeIdWithoutFrames = [&](SampleTimeline::ThreadState state) {
            int& nodeId = nodeIdByState[std::to_underlying(state)];
            if (!nodeId) {
                nodeId = appendNodeWithoutScript(SampleTimeline::functionName(state));
                nodes[0].children.append(nodeId);
            }
            return nodeId;
        };

        struct Leaf {
            int nodeId { 0 };
            int line { 0 };
        };
        auto appendNodes = [&](const SampleTimeline::Frames& frames) {
            Leaf leaf;
            int currentParentId = 1;

            for (int i = frames.size() - 1; i >= 0; i--) {
                auto& frame = *frames[i];

                WTF::String functionName = SampleTimeline::functionName(vm, frame);
                WTF::String url;
                int scriptId = 0;
                // Function-definition line/column (0-indexed) for callFrame.
                int functionDefLine = -1;
                int functionDefColumn = -1;
                // Current-sample line (1-indexed) for positionTicks.
                int sampleLine = 0;

                if (frame.frameType == JSC::SamplingProfiler::FrameType::Executable && frame.executable) {
                    auto sourceProviderAndID = frame.sourceProviderAndID();
                    auto* provider = std::get<0>(sourceProviderAndID);
                    if (provider) {
                        url = provider->sourceURL();
                        scriptId = static_cast<int>(provider->asID());
                    }

                    // Function definition location. JSC returns these 1-based;
                    // Node/Deno/Chrome DevTools emit them 0-based in the JSON.
                    // The definition (not the sample position) is remapped
                    // through the sourcemap callback so callFrame.url and
                    // callFrame.line/column agree on the function's source.
                    if (auto start = SampleTimeline::functionStart(frame)) {
                        JSC::LineColumn functionStartLineColumn = *start;
                        if (provider) {
#if USE(BUN_JSC_ADDITIONS)
                            auto& fn = vm.computeLineColumnWithSourcemap();
                            if (fn) {
                                // `url` is the out-param — on a successful
                                // remap it becomes the original-source URL.
                                fn(vm, provider, functionStartLineColumn, url);
                            }
#endif
                        }
                        functionDefLine = functionStartLineColumn.line > 0
                            ? static_cast<int>(functionStartLineColumn.line) - 1
                            : 0;
                        functionDefColumn = functionStartLineColumn.column > 0
                            ? static_cast<int>(functionStartLineColumn.column) - 1
                            : 0;
                    }

                    // Normalize `url` to a `file://` URL now that any
                    // sourcemap rewriting is done.
                    normalizeURL(url);

                    if (frame.hasExpressionInfo()) {
                        // Sample position for positionTicks. Use a throwaway
                        // out-param so the sample remap can't clobber `url`
                        // with a different file than the function definition.
                        // We also drop the sample line entirely if the sample
                        // maps back to a DIFFERENT original source file than
                        // the definition (cross-module inlining in bundled
                        // code) — attaching a line number from one file to a
                        // ProfileNode whose callFrame.url is a different file
                        // would mislocate the tick in Chrome DevTools.
                        JSC::LineColumn sourceMappedLineColumn = frame.semanticLocation.lineColumn;
                        // Seed with the raw provider URL (NOT empty). If the
                        // sourcemap callback is a no-op — BUN_JSC_ADDITIONS
                        // off, fn null, or the provider has no sourcemap —
                        // sampleURL stays at this seed, and normalizeURL()
                        // below converts it to the same `file://` form as
                        // `url`, letting the `sampleURL == url` guard pass
                        // for plain .js files. Seeding empty would silently
                        // suppress positionTicks for every non-sourcemapped
                        // script.
                        WTF::String sampleURL = provider ? WTF::String(provider->sourceURL()) : WTF::String();
                        if (provider) {
#if USE(BUN_JSC_ADDITIONS)
                            auto& fn = vm.computeLineColumnWithSourcemap();
                            if (fn) {
                                fn(vm, provider, sourceMappedLineColumn, sampleURL);
                            }
#endif
                        }
                        normalizeURL(sampleURL);
                        if (sourceMappedLineColumn.line > 0 && sampleURL == url)
                            sampleLine = static_cast<int>(sourceMappedLineColumn.line);
                    }
                } else if (frame.isCompiledFrame()) {
                    url = frame.url();
                    normalizeURL(url);
                    scriptId = SampleTimeline::scriptIdOfCompiledFrame(frame);
                    if (auto start = SampleTimeline::functionStart(frame)) {
                        functionDefLine = static_cast<int>(start->line) - 1;
                        functionDefColumn = start->column > 0 ? static_cast<int>(start->column) - 1 : 0;
                    }
                    if (frame.hasExpressionInfo())
                        sampleLine = static_cast<int>(frame.semanticLocation.lineColumn.line);
                }

                // line/column here identify the function's DEFINITION, so all
                // samples of the same function under the same parent collapse.
                WTF::StringBuilder keyBuilder;
                keyBuilder.append(currentParentId);
                keyBuilder.append(':');
                keyBuilder.append(functionName);
                keyBuilder.append(':');
                keyBuilder.append(url);
                keyBuilder.append(':');
                keyBuilder.append(scriptId);
                keyBuilder.append(':');
                keyBuilder.append(functionDefLine);
                keyBuilder.append(':');
                keyBuilder.append(functionDefColumn);

                WTF::String key = keyBuilder.toString();

                int nodeId;
                auto it = nodeMap.find(key);
                if (it == nodeMap.end()) {
                    nodeId = nextNodeId++;
                    nodeMap.add(key, nodeId);

                    ProfileNode node;
                    node.id = nodeId;
                    node.functionName = functionName;
                    node.url = url;
                    node.scriptId = scriptId;
                    node.lineNumber = functionDefLine;
                    node.columnNumber = functionDefColumn;
                    node.hitCount = 0;

                    nodes.append(WTF::move(node));

                    if (currentParentId > 0)
                        nodes[currentParentId - 1].children.append(nodeId);
                } else {
                    nodeId = it->value;
                }

                currentParentId = nodeId;
                // https://github.com/nodejs/node/blob/v26.12.1/deps/v8/src/profiler/symbolizer.cc#L179-L184
                leaf = { nodeId, sampleLine > 0 ? sampleLine : functionDefLine + 1 };
            }
            return leaf;
        };

        timeline.forEachRun([&](const SampleTimeline::Run& run) {
            auto frames = SampleTimeline::framesToShow(run);
            Leaf leaf = frames.isEmpty() ? Leaf { nodeIdWithoutFrames(run.state) } : appendNodes(frames);

            nodes[leaf.nodeId - 1].hitCount += run.count;
            if (leaf.line > 0)
                nodes[leaf.nodeId - 1].positionTicks.add(leaf.line, 0).iterator->value++;

            timeline.forEachTimestamp(run, [&](MonotonicTime timestamp) {
                if (samples.size() >= profile->sampleLimit())
                    return;
                long long timeUs = microsecondsSinceProfileStart(timestamp);
                samples.append(leaf.nodeId);
                timeDeltas.append(timeUs - std::exchange(lastTimeUs, timeUs));
            });
        });

        long long endTime = startTime + totalTimeUs;

        // Build JSON
        using namespace WTF;
        auto nodesArray = JSON::Array::create();
        for (const auto& node : nodes) {
            auto nodeObj = JSON::Object::create();
            nodeObj->setInteger("id"_s, node.id);

            auto callFrame = JSON::Object::create();
            callFrame->setString("functionName"_s, node.functionName.impl());
            callFrame->setString("scriptId"_s, WTF::String::number(node.scriptId).releaseImpl());
            callFrame->setString("url"_s, node.url.impl());
            callFrame->setInteger("lineNumber"_s, node.lineNumber);
            callFrame->setInteger("columnNumber"_s, node.columnNumber);

            nodeObj->setValue("callFrame"_s, callFrame);
            nodeObj->setDouble("hitCount"_s, node.hitCount);

            if (!node.children.isEmpty()) {
                auto childrenArray = JSON::Array::create();
                WTF::HashSet<int> seenChildren;
                for (int childId : node.children) {
                    if (seenChildren.add(childId).isNewEntry)
                        childrenArray->pushInteger(childId);
                }
                nodeObj->setValue("children"_s, childrenArray);
            }

            // Per-line sample counts (Chrome DevTools format). Emit sorted by
            // line for deterministic output.
            if (!node.positionTicks.isEmpty()) {
                WTF::Vector<std::pair<int, int>> sortedTicks;
                sortedTicks.reserveInitialCapacity(node.positionTicks.size());
                for (auto& entry : node.positionTicks)
                    sortedTicks.append({ entry.key, entry.value });
                std::sort(sortedTicks.begin(), sortedTicks.end(), [](const auto& a, const auto& b) {
                    return a.first < b.first;
                });
                auto positionTicksArray = JSON::Array::create();
                for (auto& [line, ticks] : sortedTicks) {
                    auto tickObj = JSON::Object::create();
                    tickObj->setInteger("line"_s, line);
                    tickObj->setInteger("ticks"_s, ticks);
                    positionTicksArray->pushValue(tickObj);
                }
                nodeObj->setValue("positionTicks"_s, positionTicksArray);
            }

            nodesArray->pushValue(nodeObj);
        }

        // A JSON::Array allocates for each number.
        StringBuilder json;
        json.append("{\"nodes\":"_s);
        nodesArray->writeJSON(json);
        json.append(",\"startTime\":"_s, startTime, ",\"endTime\":"_s, endTime);
        json.append(",\"samples\":["_s, interleave(samples, ','), "],\"timeDeltas\":["_s, interleave(timeDeltas, ','), "]}"_s);
        *outJSON = json.toString();
    }

    // Generate text format if requested
    if (outText) {
        WTF::HashMap<WTF::String, FunctionStats> functionStatsMap;

        size_t sample = 0;
        auto appendStats = [&](const SampleTimeline::Frames& frames, long long deltaUs) {
            WTF::String previousKey;
            sample++;

            for (int i = frames.size() - 1; i >= 0; i--) {
                auto& frame = *frames[i];

                WTF::String rawFunctionName = SampleTimeline::functionName(vm, frame);
                WTF::String functionName = formatFunctionName(rawFunctionName, frame);
                WTF::String url;
                int lineNumber = -1;

                if (frame.frameType == JSC::SamplingProfiler::FrameType::Executable && frame.executable) {
                    auto sourceProviderAndID = frame.sourceProviderAndID();
                    auto* provider = std::get<0>(sourceProviderAndID);
                    if (provider) {
                        url = provider->sourceURL();

                        bool isAbsolutePath = false;
                        if (!url.isEmpty()) {
                            if (url[0] == '/')
                                isAbsolutePath = true;
                            else if (url.length() >= 2 && url[1] == ':') {
                                char firstChar = url[0];
                                if ((firstChar >= 'A' && firstChar <= 'Z') || (firstChar >= 'a' && firstChar <= 'z'))
                                    isAbsolutePath = true;
                            } else if (url.length() >= 2 && url[0] == '\\' && url[1] == '\\')
                                isAbsolutePath = true;
                        }
                        if (isAbsolutePath)
                            url = WTF::URL::fileURLWithFileSystemPath(url).string();
                    }

                    if (auto position = frame.hasExpressionInfo() ? frame.semanticLocation.lineColumn : SampleTimeline::functionStart(frame)) {
                        JSC::LineColumn sourceMappedLineColumn = *position;
                        if (provider) {
#if USE(BUN_JSC_ADDITIONS)
                            auto& fn = vm.computeLineColumnWithSourcemap();
                            if (fn)
                                fn(vm, provider, sourceMappedLineColumn, url);
#endif
                        }
                        lineNumber = static_cast<int>(sourceMappedLineColumn.line);
                    }
                } else if (frame.isCompiledFrame()) {
                    url = frame.url();
                    normalizeURL(url);
                    lineNumber = frame.hasExpressionInfo() ? static_cast<int>(frame.semanticLocation.lineColumn.line) : frame.functionStartLine();
                }

                WTF::String location = formatLocation(url, lineNumber);
                // Key uses zero-width space separator internally (not shown in output)
                WTF::StringBuilder keyBuilder;
                keyBuilder.append(functionName);
                keyBuilder.append(kKeySeparator);
                keyBuilder.append(location);
                WTF::String key = keyBuilder.toString();

                auto result = functionStatsMap.add(key, FunctionStats());
                FunctionStats& stats = result.iterator->value;
                if (result.isNewEntry) {
                    stats.functionName = functionName;
                    stats.location = location;
                }

                if (std::exchange(stats.lastSample, sample) != sample)
                    stats.totalTimeUs += deltaUs;

                if (i == 0) {
                    stats.selfSamples++;
                    stats.selfTimeUs += deltaUs;
                }

                if (!previousKey.isEmpty() && std::exchange(stats.lastSampleByCaller.add(previousKey, 0).iterator->value, sample) != sample) {
                    stats.callers.add(previousKey, 0).iterator->value++;

                    auto prevIt = functionStatsMap.find(previousKey);
                    if (prevIt != functionStatsMap.end())
                        prevIt->value.callees.add(key, 0).iterator->value++;
                }

                previousKey = key;
            }
        };

        std::array<FunctionStats, SampleTimeline::stateCount> statsByState;
        size_t totalSamples = 0;
        timeline.forEachRun([&](const SampleTimeline::Run& run) {
            long long deltaUs = microsecondsSinceProfileStart(run.end) - microsecondsSinceProfileStart(run.first);
            totalSamples += run.count;
            if (auto frames = SampleTimeline::framesToShow(run); !frames.isEmpty()) {
                appendStats(frames, deltaUs);
                return;
            }
            FunctionStats& stats = statsByState[std::to_underlying(run.state)];
            stats.functionName = SampleTimeline::functionName(run.state);
            stats.selfTimeUs += deltaUs;
            stats.totalTimeUs += deltaUs;
        });

        // Sort functions by self time
        WTF::Vector<std::pair<WTF::String, FunctionStats*>> sortedBySelf;
        for (auto& entry : functionStatsMap)
            sortedBySelf.append({ entry.key, &entry.value });
        for (FunctionStats& stats : statsByState) {
            if (stats.selfTimeUs)
                sortedBySelf.append({ stats.functionName, &stats });
        }
        std::sort(sortedBySelf.begin(), sortedBySelf.end(), [](const auto& a, const auto& b) {
            return a.second->selfTimeUs > b.second->selfTimeUs;
        });

        // Sort functions by total time
        auto sortedByTotal = sortedBySelf;
        std::sort(sortedByTotal.begin(), sortedByTotal.end(), [](const auto& a, const auto& b) {
            return a.second->totalTimeUs > b.second->totalTimeUs;
        });

        // Build the text output (Markdown format optimized for GitHub rendering + LLM analysis)
        WTF::StringBuilder output;
        int numFunctions = static_cast<int>(functionStatsMap.size());

        // Header with key metrics
        output.append("# CPU Profile\n\n"_s);
        output.append("| Duration | Samples | Interval | Functions |\n"_s);
        output.append("|----------|---------|----------|----------|\n"_s);
        output.append("| "_s);
        output.append(formatTime(totalTimeUs));
        output.append(" | "_s);
        output.append(totalSamples);
        output.append(" | "_s);
        output.append(formatTime(profile->intervalMicroseconds()));
        output.append(" | "_s);
        output.append(numFunctions);
        output.append(" |\n\n"_s);
        if (timeline.endsEarly())
            output.append("**This profile ends early:** there was no room for more samples.\n\n"_s);

        // Top 10 summary for quick orientation
        output.append("**Top 10:** "_s);
        int topCount = 0;
        for (auto& [key, stats] : sortedBySelf) {
            if (stats->selfTimeUs == 0 || topCount >= 10)
                break;
            if (topCount > 0) output.append(", "_s);
            output.append(formatCodeSpan(stats->functionName));
            output.append(' ');
            output.append(formatPercent(stats->selfTimeUs, totalTimeUs));
            topCount++;
        }
        output.append("\n\n"_s);

        // Hot functions by self time (where time is actually spent)
        output.append("## Hot Functions (Self Time)\n\n"_s);
        output.append("| Self% | Self | Total% | Total | Function | Location |\n"_s);
        output.append("|------:|-----:|-------:|------:|----------|----------|\n"_s);

        for (auto& [key, stats] : sortedBySelf) {
            // Skip functions with 0 self time
            if (stats->selfTimeUs == 0)
                continue;
            output.append("| "_s);
            output.append(formatPercent(stats->selfTimeUs, totalTimeUs));
            output.append(" | "_s);
            output.append(formatTime(stats->selfTimeUs));
            output.append(" | "_s);
            output.append(formatPercent(stats->totalTimeUs, totalTimeUs));
            output.append(" | "_s);
            output.append(formatTime(stats->totalTimeUs));
            output.append(" | "_s);
            output.append(formatCodeSpan(stats->functionName));
            output.append(" | "_s);
            output.append(formatCodeSpan(stats->location));
            output.append(" |\n"_s);
        }
        output.append('\n');

        // Call tree (total time) - shows the call hierarchy
        output.append("## Call Tree (Total Time)\n\n"_s);
        output.append("| Total% | Total | Self% | Self | Function | Location |\n"_s);
        output.append("|-------:|------:|------:|-----:|----------|----------|\n"_s);

        for (auto& [key, stats] : sortedByTotal) {
            output.append("| "_s);
            output.append(formatPercent(stats->totalTimeUs, totalTimeUs));
            output.append(" | "_s);
            output.append(formatTime(stats->totalTimeUs));
            output.append(" | "_s);
            output.append(formatPercent(stats->selfTimeUs, totalTimeUs));
            output.append(" | "_s);
            output.append(formatTime(stats->selfTimeUs));
            output.append(" | "_s);
            output.append(formatCodeSpan(stats->functionName));
            output.append(" | "_s);
            output.append(formatCodeSpan(stats->location));
            output.append(" |\n"_s);
        }
        output.append('\n');

        // Function details with call relationships
        output.append("## Function Details\n\n"_s);

        for (auto& [key, stats] : sortedBySelf) {
            // Skip functions with no self time and no interesting relationships
            if (stats->selfTimeUs == 0 && stats->callers.isEmpty() && stats->callees.isEmpty())
                continue;
            if (!functionStatsMap.contains(key))
                continue;

            // Header: ### `functionName`
            output.append("### "_s);
            output.append(formatCodeSpan(stats->functionName));
            output.append("\n"_s);

            // Location and stats on one line for density
            output.append(formatCodeSpan(stats->location));
            output.append(" | Self: "_s);
            output.append(formatPercent(stats->selfTimeUs, totalTimeUs));
            output.append(" ("_s);
            output.append(formatTime(stats->selfTimeUs));
            output.append(") | Total: "_s);
            output.append(formatPercent(stats->totalTimeUs, totalTimeUs));
            output.append(" ("_s);
            output.append(formatTime(stats->totalTimeUs));
            output.append(") | Samples: "_s);
            output.append(stats->selfSamples);
            output.append('\n');

            if (!stats->callers.isEmpty()) {
                output.append("\n**Called by:**\n"_s);
                WTF::Vector<std::pair<WTF::String, int>> sortedCallers;
                for (auto& c : stats->callers)
                    sortedCallers.append({ c.key, c.value });
                std::sort(sortedCallers.begin(), sortedCallers.end(), [](const auto& a, const auto& b) {
                    return a.second > b.second;
                });
                for (auto& [callerKey, count] : sortedCallers) {
                    output.append("- "_s);
                    // Extract just the function name from "funcName<separator>location"
                    size_t sepPos = callerKey.find(kKeySeparator);
                    WTF::String callerName = (sepPos != WTF::notFound) ? callerKey.left(sepPos) : callerKey;
                    output.append(formatCodeSpan(callerName));
                    output.append(" ("_s);
                    output.append(count);
                    output.append(")\n"_s);
                }
            }

            if (!stats->callees.isEmpty()) {
                output.append("\n**Calls:**\n"_s);
                WTF::Vector<std::pair<WTF::String, int>> sortedCallees;
                for (auto& c : stats->callees)
                    sortedCallees.append({ c.key, c.value });
                std::sort(sortedCallees.begin(), sortedCallees.end(), [](const auto& a, const auto& b) {
                    return a.second > b.second;
                });
                for (auto& [calleeKey, count] : sortedCallees) {
                    output.append("- "_s);
                    // Extract just the function name from "funcName<separator>location"
                    size_t sepPos = calleeKey.find(kKeySeparator);
                    WTF::String calleeName = (sepPos != WTF::notFound) ? calleeKey.left(sepPos) : calleeKey;
                    output.append(formatCodeSpan(calleeName));
                    output.append(" ("_s);
                    output.append(count);
                    output.append(")\n"_s);
                }
            }

            output.append('\n');
        }

        // Source files breakdown
        WTF::HashMap<WTF::String, long long> fileTimesUs;
        for (auto& [key, stats] : functionStatsMap) {
            WTF::String file = stats.location;
            size_t colonPos = file.reverseFind(':');
            if (colonPos != WTF::notFound && colonPos > 0) {
                bool isLineNumber = true;
                for (size_t i = colonPos + 1; i < file.length(); i++) {
                    if (file[i] < '0' || file[i] > '9') {
                        isLineNumber = false;
                        break;
                    }
                }
                if (isLineNumber)
                    file = file.left(colonPos);
            }
            fileTimesUs.add(file, 0).iterator->value += stats.selfTimeUs;
        }

        WTF::Vector<std::pair<WTF::String, long long>> sortedFiles;
        for (auto& f : fileTimesUs)
            sortedFiles.append({ f.key, f.value });
        std::sort(sortedFiles.begin(), sortedFiles.end(), [](const auto& a, const auto& b) {
            return a.second > b.second;
        });

        output.append("## Files\n\n"_s);
        output.append("| Self% | Self | File |\n"_s);
        output.append("|------:|-----:|------|\n"_s);

        for (auto& [file, timeUs] : sortedFiles) {
            if (timeUs == 0)
                continue;
            output.append("| "_s);
            output.append(formatPercent(timeUs, totalTimeUs));
            output.append(" | "_s);
            output.append(formatTime(timeUs));
            output.append(" | "_s);
            output.append(formatCodeSpan(file));
            output.append(" |\n"_s);
        }

        *outText = output.toString();
    }
}

static WTF::String stopCPUProfileAsJSON(JSC::VM& vm, std::unique_ptr<RunningCPUProfile> profile)
{
    WTF::String json;
    stopCPUProfiler(vm, WTF::move(profile), &json, nullptr);
    return json;
}

JSC::JSObject* startInspectorCPUProfile(JSC::JSGlobalObject* globalObject, uint32_t intervalMicroseconds)
{
    auto& vm = JSC::getVM(globalObject);
    auto profile = Box<std::unique_ptr<RunningCPUProfile>>::create(makeUnique<RunningCPUProfile>(vm, intervalMicroseconds));
    auto* functions = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    auto add = [&](ASCIILiteral name, JSC::NativeStdFunction&& code) {
        auto* function = JSC::JSNativeStdFunction::create(vm, globalObject, 0, name, WTF::move(code));
        putDirectNamed(vm, functions, name, function);
        return function;
    };

    add("isRunning"_s, [profile](JSC::JSGlobalObject* globalObject, JSC::CallFrame*) {
        return JSC::JSValue::encode(JSC::jsBoolean(*profile && !(*profile)->wasShutDown(JSC::getVM(globalObject))));
    });
    add("discard"_s, [profile](JSC::JSGlobalObject*, JSC::CallFrame*) {
        *profile = nullptr;
        return JSC::JSValue::encode(JSC::jsUndefined());
    });
    auto* stop = add("stop"_s, [profile](JSC::JSGlobalObject* globalObject, JSC::CallFrame*) {
        auto& vm = JSC::getVM(globalObject);
        return JSC::JSValue::encode(JSC::jsString(vm, stopCPUProfileAsJSON(vm, WTF::move(*profile)).releaseImpl()));
    });
    // A function that is sampled may lead to the session. The collection that finds `stop` dead clears the pointer and the samples.
    (*profile)->setOwner(stop);
    return functions;
}

void stopCPUProfilesForTestIsolation(JSC::VM& vm)
{
    auto wasGivenOwner = [](JSC::SamplingProfiler& samplingProfiler) {
        WTF::Locker locker { samplingProfiler.getLock() };
        return samplingProfiler.wasGivenOwner();
    };
    for (auto& samplingProfiler : copyToVector(vm.samplingProfilers())) {
        if (wasGivenOwner(samplingProfiler))
            samplingProfiler->shutdown();
    }
}

} // namespace Bun

extern "C" uint64_t Bun__startCPUProfileOfWorker(JSC::VM* vm, uint32_t intervalMicroseconds, uint32_t sampleLimit)
{
    JSC::JSLockHolder locker(*vm);
    auto& profiles = WebCore::clientData(*vm)->cpuProfilesStartedByParent;
    if (profiles.size() >= Bun::maximumSimultaneousCPUProfiles)
        return 0;
    uint64_t id = ++WebCore::clientData(*vm)->lastCPUProfileId;
    profiles.add(id, makeUnique<Bun::RunningCPUProfile>(*vm, intervalMicroseconds, sampleLimit));
    return id;
}

extern "C" BunString Bun__stopCPUProfileOfWorker(JSC::VM* vm, uint64_t id)
{
    JSC::JSLockHolder locker(*vm);
    return Bun::toStringRef(Bun::stopCPUProfileAsJSON(*vm, WebCore::clientData(*vm)->cpuProfilesStartedByParent.take(id))).leak();
}

extern "C" void Bun__discardCPUProfileOfWorker(JSC::VM* vm, uint64_t id)
{
    JSC::JSLockHolder locker(*vm);
    WebCore::clientData(*vm)->cpuProfilesStartedByParent.remove(id);
}

extern "C" void Bun__startCPUProfiler(JSC::VM* vm, uint32_t intervalMicroseconds)
{
    JSC::JSLockHolder locker(*vm);
    WebCore::clientData(*vm)->commandLineCPUProfile = makeUnique<Bun::RunningCPUProfile>(*vm, intervalMicroseconds);
}

// Only around a poll that may block. Node also counts native code after any callback, so a setImmediate() loop is mostly idle: https://github.com/nodejs/node/blob/v26.12.1/src/api/callback.cc#L156
extern "C" void Bun__CPUProfiler__setIdle(JSC::VM* vm, int isIdle)
{
    vm->setIsIdle(isIdle);
}

extern "C" void Bun__stopCPUProfiler(JSC::VM* vm, BunString* outJSON, BunString* outText)
{
    // JSLock is re-entrant, so always acquiring it handles both JS and shutdown contexts
    JSC::JSLockHolder locker(*vm);

    WTF::String jsonResult;
    WTF::String textResult;
    Bun::stopCPUProfiler(*vm, WTF::move(WebCore::clientData(*vm)->commandLineCPUProfile), outJSON ? &jsonResult : nullptr, outText ? &textResult : nullptr);
    if (outJSON)
        *outJSON = Bun::toStringRef(jsonResult).leak();
    if (outText)
        *outText = Bun::toStringRef(textResult).leak();
}

// Returns the sampling profiler's text report: top functions, then top bytecodes.
extern "C" void Bun__SamplingProfiler__report(JSC::VM* vm, BunString* out)
{
    JSC::SamplingProfiler* profiler = vm->samplingProfiler();
    if (!profiler)
        return;

    WTF::StringPrintStream report;
    {
        JSC::JSLockHolder locker(*vm);
        // A terminated Worker has a pending termination exception, and the report's DeferTermination asserts there isn't one.
        JSC::SuspendExceptionScope suspendExceptions(*vm);
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(*vm);
        profiler->reportTopFunctionsAndBytecodes(report);
        // That DeferTermination throws on its way out if termination was requested, and SuspendExceptionScope expects none to be left.
        ASSERT(!scope.exception() || vm->isTerminationException(scope.exception()));
        scope.clearException();
    }
    *out = Bun::toStringRef(report.toString()).leak();
}
