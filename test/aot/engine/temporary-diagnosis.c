// dbg <map> <look|zero-below|zero-own|zero-all|watch=offset> <function of the test> <command line>
#define WIN32_LEAN_AND_MEAN
#define _CRT_SECURE_NO_WARNINGS
#include <windows.h>
#include <dbghelp.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef unsigned long long u64;
enum { minLength = 12240, maxLength = 13300, finalLength = 212240, minDepth = 40, below = 0x400 };

typedef struct { u64 rva; char* name; int wasPrinted; } Symbol;
typedef struct { DWORD id; HANDLE handle; u64 base, size; int hasLoaded, hasSymbols, isFinal, hits, finalHits, wasSearched; } Process;
typedef struct { DWORD id, process; HANDLE handle; u64 teb, rearm; int isFirst; u64 writes, stackBase, stackLimit; char lastWrite[300], lastWriteOfRope[2400]; } Thread;
typedef struct { u64 rip, rsp; } Frame;

static Symbol* symbols;
static size_t symbolCount;
static Process processes[16];
static Thread threads[512];
static int processCount, threadCount;
static struct { u64 rva; unsigned char byte; const char* name; } breakpoints[32];
static int breakpointCount;
static const char *mode, *testFunction;
static u64 watchOffset;

static int byAddress(const void* a, const void* b)
{
    u64 x = ((const Symbol*)a)->rva, y = ((const Symbol*)b)->rva;
    return x < y ? -1 : x > y;
}

static void loadMap(const char* path)
{
    static char line[1 << 17], name[1 << 17];
    static const char* prefixes[] = { "?callWithCurrentThreadState@JSC@@", "?gatherConservativeRoots@MachineThreads@", "?gatherFromConductor@MachineThreads@",
        "??$genericAddSpan", "?add@ConservativeRoots@", "toyScan", "?collectNow@Heap@JSC@@", "collects", "?checkTextThatIsAddedToGrowsInBuffer@", "checkToy" };
    FILE* file = fopen(path, "r");
    if (!file) { printf("no map\n"); exit(2); }
    u64 preferred = 0, offset, address;
    unsigned section;
    size_t capacity = 0;
    while (fgets(line, sizeof line, file)) {
        char* at = strstr(line, "Preferred load address is ");
        if (at) { preferred = strtoull(at + 26, 0, 16); continue; }
        if (!preferred || sscanf(line, " %x:%llx %s %llx", &section, &offset, name, &address) != 4 || !section || address < preferred) continue;
        if (symbolCount == capacity) symbols = realloc(symbols, (capacity = capacity * 2 + 4096) * sizeof(Symbol));
        symbols[symbolCount++] = (Symbol) { address - preferred, _strdup(name) };
    }
    qsort(symbols, symbolCount, sizeof(Symbol), byAddress);
    for (size_t i = 0; i < symbolCount; i++) {
        for (size_t k = 0; k < sizeof prefixes / sizeof *prefixes; k++) {
            if (strncmp(symbols[i].name, prefixes[k], strlen(prefixes[k])) || breakpointCount == 32) continue;
            if (breakpointCount && breakpoints[breakpointCount - 1].rva == symbols[i].rva) continue;
            breakpoints[breakpointCount].rva = symbols[i].rva;
            breakpoints[breakpointCount++].name = symbols[i].name;
            printf("breakpoint %llx %.90s\n", symbols[i].rva, symbols[i].name);
        }
    }
    printf("%zu symbols\n", symbolCount);
}

static Symbol* symbolAt(Process* process, u64 address)
{
    if (address < process->base || address >= process->base + process->size || !symbolCount) return 0;
    size_t low = 0, high = symbolCount;
    while (high - low > 1) {
        size_t middle = (low + high) / 2;
        if (symbols[middle].rva <= address - process->base) low = middle; else high = middle;
    }
    return &symbols[low];
}

static const char* describe(Process* process, u64 address)
{
    static char text[4][200];
    static int next;
    char* result = text[next++ & 3];
    const Symbol* symbol = symbolAt(process, address);
    if (symbol) snprintf(result, 200, "%.110s+0x%llx", symbol->name, address - process->base - symbol->rva);
    else {
        IMAGEHLP_MODULE64 module = { sizeof module };
        if (process->hasSymbols && SymGetModuleInfo64(process->handle, address, &module)) snprintf(result, 200, "%s+0x%llx", module.ModuleName, address - module.BaseOfImage);
        else snprintf(result, 200, "0x%llx", address);
    }
    return result;
}

static int readAt(Process* process, u64 address, void* into, size_t size)
{
    SIZE_T done = 0;
    return ReadProcessMemory(process->handle, (void*)address, into, size, &done) && done == size;
}

static void writeAt(Process* process, u64 address, const void* from, size_t size)
{
    SIZE_T done = 0;
    if (!WriteProcessMemory(process->handle, (void*)address, from, size, &done)) printf("write at %llx failed: %lu\n", address, GetLastError());
    FlushInstructionCache(process->handle, (void*)address, size);
}

static int ropeAt(Process* process, u64 address, unsigned* length, u64* fiber)
{
    unsigned char cell[24];
    if (!readAt(process, address, cell, sizeof cell) || cell[5] != 2 || !*(uint32_t*)cell) return 0;
    *fiber = *(u64*)(cell + 8);
    *length = *(uint32_t*)(cell + 16);
    return *fiber & 1;
}

// The rope that the word points at or into, and how many hang below it.
static int ropeOf(Process* process, u64 word, u64* cell, unsigned* length, unsigned* depth)
{
    if (word < 0x10000 || word >> 47) return 0;
    for (u64 address = word & ~15ull, tries = 0; tries < 2; address -= 16, tries++) {
        u64 fiber;
        if (!ropeAt(process, address, length, &fiber)) continue;
        *cell = address;
        *depth = 0;
        for (unsigned other; !(fiber & 2) && *depth < 5000; ) {
            ++*depth;
            if (!ropeAt(process, fiber & ~7ull, &other, &fiber)) break;
        }
        return 1;
    }
    return 0;
}

// The last loop adds two characters at a time. An older chain of such lengths adds six.
static int isOfLastLoop(Process* process, u64 cell)
{
    u64 fiber, other;
    unsigned length, lengthBelow;
    if (!ropeAt(process, cell, &length, &fiber) || (fiber & 2) || length <= minLength || length > maxLength) return 0;
    return !ropeAt(process, fiber & ~7ull, &lengthBelow, &other) || lengthBelow + 2 == length;
}

static int walk(Process* process, Thread* thread, const CONTEXT* start, Frame* frames, int capacity)
{
    if (!process->hasSymbols) {
        process->hasSymbols = SymInitialize(process->handle, "", TRUE);
        if (!process->hasSymbols) printf("SymInitialize failed: %lu\n", GetLastError());
    }
    CONTEXT context = *start;
    STACKFRAME64 frame = { 0 };
    frame.AddrPC.Offset = context.Rip;
    frame.AddrStack.Offset = context.Rsp;
    frame.AddrFrame.Offset = context.Rbp;
    frame.AddrPC.Mode = frame.AddrStack.Mode = frame.AddrFrame.Mode = AddrModeFlat;
    int count = 0;
    while (count < capacity && StackWalk64(IMAGE_FILE_MACHINE_AMD64, process->handle, thread->handle, &frame, &context, 0, SymFunctionTableAccess64, SymGetModuleBase64, 0) && frame.AddrPC.Offset)
        frames[count++] = (Frame) { frame.AddrPC.Offset, context.Rsp };
    return count;
}

static void printCode(Process* process, u64 rip)
{
    Symbol* symbol = symbolAt(process, rip);
    if (!symbol || symbol->wasPrinted++) return;
    u64 size = symbol + 1 < symbols + symbolCount ? symbol[1].rva - symbol->rva : 0;
    if (size > 900) size = 900;
    unsigned char code[900];
    if (!readAt(process, process->base + symbol->rva, code, size)) return;
    for (int i = 0; i < breakpointCount; i++) if (breakpoints[i].rva == symbol->rva) code[0] = breakpoints[i].byte;
    printf("code %.70s ", symbol->name);
    for (u64 i = 0; i < size; i++) printf("%02x", code[i]);
    printf("\n");
}

static void lookAtRange(Process* process, u64 begin, u64 end)
{
    if (begin >= end || end - begin > (8 << 20) || ((begin | end) & 7) || begin < 0x10000) return;
    u64* words = malloc(end - begin);
    if (readAt(process, begin, words, end - begin)) {
        printf("  scans %llx..%llx (%llu words)\n", begin, end, (end - begin) / 8);
        for (u64 i = 0; i < (end - begin) / 8; i++) {
            u64 cell, zero = 0;
            unsigned length, depth;
            if (!ropeOf(process, words[i], &cell, &length, &depth) || depth < minDepth) continue;
            printf("    scanned word at %llx = %llx length %u depth %u\n", begin + 8 * i, words[i], length, depth);
            if (!strcmp(mode, "zero-all") && isOfLastLoop(process, cell)) writeAt(process, begin + 8 * i, &zero, 8);
        }
    }
    free(words);
}

static void look(Process* process, Thread* current, CONTEXT* currentContext, const char* name)
{
    process->hits++;
    for (int pass = process->isFinal; pass < 2; pass++) {
        if (pass && !process->isFinal) return;
        if (pass) {
            printf("hit %d of process %lu, thread %lu%s: %.60s rcx %llx rdx %llx r8 %llx r9 %llx\n", process->hits, process->id, current->id, current->isFirst ? " (first)" : "", name,
                currentContext->Rcx, currentContext->Rdx, currentContext->R8, currentContext->R9);
            process->finalHits++;
        }
        for (Thread* thread = threads; thread < threads + threadCount; thread++) {
            if (thread->process != process->id || !thread->handle) continue;
            CONTEXT context = { 0 };
            context.ContextFlags = CONTEXT_FULL;
            if (thread == current) context = *currentContext;
            else if (!GetThreadContext(thread->handle, &context)) continue;
            u64 bounds[2];
            if (!readAt(process, thread->teb + 8, bounds, 16) || context.Rsp >= bounds[0] || context.Rsp < bounds[1]) continue;
            u64 low = context.Rsp - below < bounds[1] ? bounds[1] : (context.Rsp - below) & ~7ull, count = (bounds[0] - low) / 8;
            u64* words = malloc(count * 8);
            if (!readAt(process, low, words, count * 8)) { free(words); continue; }
            Frame frames[128];
            int frameCount = -1, frameOfTest = -1;
            u64* registers = (u64*)&context.Rax;
            for (u64 i = 0; i < count + 16 + 32; i++) {
                u64 word = i < count ? words[i] : i < count + 16 ? registers[i - count] : ((u64*)&context.Xmm0)[i - count - 16], cell, zero = 0;
                unsigned length, depth;
                if (!ropeOf(process, word, &cell, &length, &depth)) continue;
                if (!pass) { process->isFinal |= length == finalLength; continue; }
                if (depth < minDepth && length != finalLength) continue;
                if (frameCount < 0) {
                    frameCount = walk(process, thread, &context, frames, 128);
                    for (int k = frameCount; k--; ) { const Symbol* symbol = symbolAt(process, frames[k].rip); if (symbol && strstr(symbol->name, testFunction)) frameOfTest = k; }
                    if (process->finalHits <= 6) {
                        printf("  thread %lu%s, stack base %llx, frame of the test %d\n", thread->id, thread->isFirst ? " (first)" : "", bounds[0], frameOfTest);
                        for (int k = 0; k < frameCount; k++) printf("    #%d rsp base-0x%llx size 0x%llx %s\n", k, bounds[0] - frames[k].rsp, k + 1 < frameCount ? frames[k + 1].rsp - frames[k].rsp : 0, describe(process, frames[k].rip));
                        if (!strcmp(mode, "look")) for (int k = 0; k < frameCount && k <= frameOfTest; k++) printCode(process, frames[k].rip);
                    }
                }
                int isNew = isOfLastLoop(process, cell);
                if (i >= count) { printf("    register %llu of thread %lu = %llx length %u depth %u%s\n", i - count, thread->id, word, length, depth, isNew ? " NEW" : ""); continue; }
                u64 address = low + 8 * i;
                int owner = -1;
                while (owner + 1 < frameCount && frames[owner + 1].rsp <= address) owner++;
                int isBelow = frameOfTest >= 0 && owner < frameOfTest;
                int zeroes = isNew && (!strcmp(mode, "zero-all") || (!strcmp(mode, "zero-below") && isBelow) || (!strcmp(mode, "zero-own") && !isBelow));
                printf("    word caller-0x%llx = %llx length %u depth %u%s, frame #%d [rsp+0x%llx] %s%s\n", frameOfTest < 0 ? 0 : frames[frameOfTest + 1].rsp - address, word, length, depth, isNew ? " NEW" : "", owner,
                    owner < 0 ? 0 : address - frames[owner].rsp, owner < 0 ? "below the top" : describe(process, frames[owner].rip), zeroes ? " ZEROED" : "");
                if (zeroes) writeAt(process, address, &zero, 8);
            }
            free(words);
        }
        if (pass) {
            lookAtRange(process, currentContext->Rcx, currentContext->Rdx);
            lookAtRange(process, currentContext->Rdx, currentContext->R8);
            lookAtRange(process, currentContext->R8, currentContext->R9);
        }
    }
}

static void noteWrite(Process* process, Thread* thread, CONTEXT* context)
{
    u64 word = 0, cell;
    unsigned length = 0, depth = 0;
    readAt(process, context->Dr0, &word, 8);
    thread->writes++;
    snprintf(thread->lastWrite, sizeof thread->lastWrite, "write %llu of %llx in front of %s", thread->writes, word, describe(process, context->Rip));
    if (!ropeOf(process, word, &cell, &length, &depth) || !isOfLastLoop(process, cell) || depth < minDepth) return;
    Frame frames[9];
    int count = walk(process, thread, context, frames, 9);
    printCode(process, context->Rip);
    size_t used = snprintf(thread->lastWriteOfRope, sizeof thread->lastWriteOfRope, "write %llu of %llx length %u depth %u at rsp+0x%llx\n", thread->writes, word, length, depth, context->Dr0 - context->Rsp);
    for (int k = 0; k < count && used + 200 < sizeof thread->lastWriteOfRope; k++) used += snprintf(thread->lastWriteOfRope + used, sizeof thread->lastWriteOfRope - used, "      %s\n", describe(process, frames[k].rip));
}

static void addThread(Process* process, DWORD id, HANDLE handle, void* teb, int isFirst)
{
    if (threadCount == 512) return;
    Thread* thread = &threads[threadCount++];
    *thread = (Thread) { id, process->id, handle, (u64)teb, 0, isFirst };
    readAt(process, thread->teb + 8, &thread->stackBase, 8);
}

static int compareWords(const void* a, const void* b) { return *(u64*)a < *(u64*)b ? -1 : *(u64*)a > *(u64*)b; }

// Every rope of the last loop that is still there, and everything in the process that refers to one.
static void search(Process* process)
{
    static u64 ropes[4096];
    static unsigned char hasParent[4096];
    size_t count = 0, printed = 0;
    u64 bytes = 0;
    if (!process->isFinal || process->wasSearched++) return;
    memset(hasParent, 0, sizeof hasParent);
    for (int pass = 0; pass < 3; pass++) {
        MEMORY_BASIC_INFORMATION region;
        for (u64 at = 0; VirtualQueryEx(process->handle, (void*)at, &region, sizeof region); at = (u64)region.BaseAddress + region.RegionSize) {
            if (region.State != MEM_COMMIT || (region.Protect & PAGE_GUARD) || !(region.Protect & (PAGE_READWRITE | PAGE_WRITECOPY | PAGE_EXECUTE_READWRITE))) continue;
            for (u64 start = (u64)region.BaseAddress, end = start + region.RegionSize; start < end; start += 1 << 20) {
                static unsigned char data[(1 << 20) + 32];
                u64 size = end - start < 1 << 20 ? end - start : 1 << 20;
                if (!readAt(process, start, data, size)) continue;
                if (!pass) {
                    bytes += size;
                    for (u64 i = 0; i + 24 <= size && count < 4096; i += 16) {
                        unsigned length = *(uint32_t*)(data + i + 16);
                        if (data[i + 5] == 2 && *(uint32_t*)(data + i) && (data[i + 8] & 3) == 1 && length > minLength && length <= maxLength && isOfLastLoop(process, start + i)) ropes[count++] = start + i;
                    }
                    continue;
                }
                for (u64 i = 0; count && i + 8 <= size; i += 4) {
                    u64 word;
                    memcpy(&word, data + i, 8);
                    u64 forms[3] = { i & 7 ? 0 : word & ~15ull, word & 0xffffffffffffull, i & 7 ? 0 : word >> 16 };
                    for (int form = 0; form < 3; form++) {
                        if (forms[form] < ropes[0] || forms[form] > ropes[count - 1] + 16 || (form == 1 && !(i & 7))) continue;
                        u64 inside = forms[form] - 16, owner = start + i - 8;
                        u64* found = bsearch(&forms[form], ropes, count, 8, compareWords);
                        if (!found && !form) found = bsearch(&inside, ropes, count, 8, compareWords);
                        if (!found) continue;
                        int isFiber = !form && bsearch(&owner, ropes, count, 8, compareWords);
                        if (pass == 1) { hasParent[found - ropes] |= isFiber; continue; }
                        if (isFiber || printed++ > 60) continue;
                        u64 cell;
                        unsigned length = 0, depth = 0;
                        ropeOf(process, *found, &cell, &length, &depth);
                        char where[260];
                        snprintf(where, sizeof where, "%s, allocation %p, region %p+0x%llx, type %lx", describe(process, start + i), region.AllocationBase, region.BaseAddress, (u64)region.RegionSize, region.Type);
                        for (Thread* thread = threads; thread < threads + threadCount; thread++)
                            if (thread->process == process->id && thread->stackBase > start + i && thread->stackBase - (start + i) < (16 << 20) && thread->stackBase == (u64)region.BaseAddress + region.RegionSize)
                                snprintf(where, sizeof where, "stack of thread %lu%s, base-0x%llx", thread->id, thread->isFirst ? " (first)" : "", thread->stackBase - (start + i));
                        printf("    refers to %llx (length %u depth %u%s), form %d: %s\n", *found, length, depth, hasParent[found - ropes] ? "" : ", a head", form, where);
                    }
                }
            }
        }
        if (!pass) { qsort(ropes, count, 8, compareWords); printf("  search of %llu MB: %zu ropes of that length are left\n", bytes >> 20, count); }
        if (pass == 1) for (size_t i = 0, heads = 0; i < count; i++) {
            u64 cell;
            unsigned length = 0, depth = 0;
            if (!hasParent[i] && heads++ < 20 && ropeOf(process, ropes[i], &cell, &length, &depth)) printf("    head %llx length %u depth %u\n", ropes[i], length, depth);
        }
    }
}

int main(int argc, char** argv)
{
    if (argc != 5) return 2;
    setvbuf(stdout, 0, _IONBF, 0);
    loadMap(argv[1]);
    mode = argv[2];
    testFunction = argv[3];
    if (!strncmp(mode, "watch=", 6)) watchOffset = strtoull(mode + 6, 0, 16);
    SetEnvironmentVariableA("_NO_DEBUG_HEAP", "1");
    STARTUPINFOA startup = { sizeof startup };
    PROCESS_INFORMATION root;
    if (!CreateProcessA(0, argv[4], 0, 0, TRUE, DEBUG_PROCESS, 0, 0, &startup, &root)) { printf("CreateProcess failed: %lu\n", GetLastError()); return 2; }

    for (DEBUG_EVENT event; WaitForDebugEvent(&event, 120000); ) {
        DWORD status = DBG_CONTINUE;
        Process* process = 0;
        Thread* thread = 0;
        for (int i = 0; i < processCount; i++) if (processes[i].id == event.dwProcessId) process = &processes[i];
        for (int i = 0; i < threadCount; i++) if (threads[i].id == event.dwThreadId && threads[i].handle) thread = &threads[i];
        switch (event.dwDebugEventCode) {
        case CREATE_PROCESS_DEBUG_EVENT: {
            CREATE_PROCESS_DEBUG_INFO* info = &event.u.CreateProcessInfo;
            char path[1024] = "";
            DWORD size = sizeof path;
            QueryFullProcessImageNameA(info->hProcess, 0, path, &size);
            if (info->hFile) CloseHandle(info->hFile);
            if (processCount == 16) break;
            process = &processes[processCount++];
            *process = (Process) { event.dwProcessId, info->hProcess, (u64)info->lpBaseOfImage };
            addThread(process, event.dwThreadId, info->hThread, info->lpThreadLocalBase, 1);
            printf("process %lu %s at %llx\n", process->id, path, process->base);
            if (!strstr(path, "testaot") && !strstr(path, "toy")) break;
            IMAGE_DOS_HEADER dos;
            IMAGE_NT_HEADERS64 headers;
            if (!readAt(process, process->base, &dos, sizeof dos) || !readAt(process, process->base + dos.e_lfanew, &headers, sizeof headers)) break;
            process->size = headers.OptionalHeader.SizeOfImage;
            for (int i = 0; i < breakpointCount; i++) {
                if (!breakpoints[i].byte) readAt(process, process->base + breakpoints[i].rva, &breakpoints[i].byte, 1);
                writeAt(process, process->base + breakpoints[i].rva, "\xcc", 1);
            }
            break;
        }
        case CREATE_THREAD_DEBUG_EVENT:
            if (process) addThread(process, event.dwThreadId, event.u.CreateThread.hThread, event.u.CreateThread.lpThreadLocalBase, 0);
            break;
        case EXIT_THREAD_DEBUG_EVENT:
            if (thread) thread->handle = 0;
            break;
        case LOAD_DLL_DEBUG_EVENT:
            if (event.u.LoadDll.hFile) CloseHandle(event.u.LoadDll.hFile);
            break;
        case EXIT_PROCESS_DEBUG_EVENT:
            if (process) search(process);
            printf("process %lu ended with %lu after %d hits\n", event.dwProcessId, event.u.ExitProcess.dwExitCode, process ? process->hits : 0);
            if (event.dwProcessId == root.dwProcessId) {
                ContinueDebugEvent(event.dwProcessId, event.dwThreadId, status);
                return 0;
            }
            break;
        case EXCEPTION_DEBUG_EVENT: {
            EXCEPTION_RECORD* record = &event.u.Exception.ExceptionRecord;
            u64 address = (u64)record->ExceptionAddress;
            status = DBG_EXCEPTION_NOT_HANDLED;
            if (!process || !thread) break;
            CONTEXT context = { 0 };
            context.ContextFlags = CONTEXT_FULL | CONTEXT_DEBUG_REGISTERS;
            if (record->ExceptionCode == EXCEPTION_BREAKPOINT) {
                int index = -1;
                for (int i = 0; i < breakpointCount; i++) if (process->size && address == process->base + breakpoints[i].rva) index = i;
                if (index < 0) {
                    if (!process->hasLoaded) status = DBG_CONTINUE;
                    process->hasLoaded = 1;
                    break;
                }
                GetThreadContext(thread->handle, &context);
                context.Rip = address;
                int wasFinal = process->isFinal;
                const char* name = breakpoints[index].name;
                if (strstr(name, testFunction)) {
                    // The stack starts at another place each time, so the offset is from the caller of the test.
                    context.Dr0 = context.Rsp + 8 - watchOffset;
                    context.Dr7 = watchOffset ? 1 | 1 << 16 | 2 << 18 : 0;
                } else if (strstr(name, "collectNow") || !strcmp(name, "collects")) {
                    static char zeroes[1 << 16];
                    u64 limit = 0, size;
                    readAt(process, thread->teb + 16, &limit, 8);
                    size = context.Rsp - limit < sizeof zeroes ? context.Rsp - limit : sizeof zeroes;
                    if (!strcmp(mode, "clear")) { writeAt(process, context.Rsp - size, zeroes, size); printf("  CLEARED %llu bytes below the call of collectNow()\n", size); }
                } else
                    look(process, thread, &context, name);
                for (Thread* other = threads; watchOffset && process->isFinal && other < threads + threadCount; other++) {
                    if (other->process != process->id || !other->lastWriteOfRope[0]) continue;
                    printf("  watch on thread %lu: last %s\n", other->id, other->lastWrite);
                    if (!wasFinal) printf("  watch on thread %lu: last of a rope: %s", other->id, other->lastWriteOfRope);
                }
                writeAt(process, address, &breakpoints[index].byte, 1);
                thread->rearm = address;
                context.EFlags |= 0x100;
                SetThreadContext(thread->handle, &context);
                status = DBG_CONTINUE;
            } else if (record->ExceptionCode == EXCEPTION_SINGLE_STEP) {
                GetThreadContext(thread->handle, &context);
                if (watchOffset && (context.Dr6 & 1)) {
                    noteWrite(process, thread, &context);
                    context.Dr6 = 0;
                    SetThreadContext(thread->handle, &context);
                    status = DBG_CONTINUE;
                }
                if (thread->rearm) {
                    writeAt(process, thread->rearm, "\xcc", 1);
                    thread->rearm = 0;
                    status = DBG_CONTINUE;
                }
            } else if (!event.u.Exception.dwFirstChance || record->ExceptionCode == 0xc0000409) {
                printf("process %lu: exception %lx at %s\n", process->id, record->ExceptionCode, describe(process, address));
                search(process);
            }
            break;
        }
        }
        ContinueDebugEvent(event.dwProcessId, event.dwThreadId, status);
    }
    printf("no event for two minutes\n");
    return 3;
}
