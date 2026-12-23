#pragma once

#include "root.h"

#if !OS(WINDOWS)

#include <signal.h>

namespace Bun {

// sigaction() and signal() for the listeners of a program and for the libraries it loads. Compiled code raises access faults
// on purpose, on every thread, and handles those before the action set here runs, whatever that action is.
int setSignalAction(int signalNumber, const struct sigaction* action, struct sigaction* previousAction);
void (*setSignalHandler(int signalNumber, void (*handler)(int)))(int);

#if OS(LINUX) || OS(FREEBSD)
// For compiled code that runs without the engine. The handler returns whether the fault is its own, and may change the address for the others.
using FaultHandler = bool (*)(void*& address, void* context);
void handleAccessFaultsFirstWith(FaultHandler);
// Around the start of the engine, whose action would otherwise come before that handler.
void suspendFirstFaultHandler();
void resumeFirstFaultHandler();
// The program may start the engine later, so a library must not block these signals from now on.
void expectCompiledCode();
#endif

// The place in the executable that a library's function returns to, and so does a tail call of that function.
extern std::atomic<void*> returnAddressOfLibraries;

void setDefaultSignalAction(int signalNumber);
void reportOwnCrash(int signalNumber, siginfo_t*, void* context);
bool mayReportOwnCrash(int signalNumber);

} // namespace Bun

#endif // !OS(WINDOWS)
