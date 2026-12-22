#pragma once

#include "root.h"

#if !OS(WINDOWS)

#include <signal.h>

namespace Bun {

// sigaction() and signal() for the listeners of a program and for the libraries it loads. Compiled code raises access faults
// on purpose, on every thread, and handles those before the action set here runs, whatever that action is.
int setSignalAction(int signalNumber, const struct sigaction* action, struct sigaction* previousAction);
void (*setSignalHandler(int signalNumber, void (*handler)(int)))(int);

void setDefaultSignalAction(int signalNumber);

// The engine stops optimized code by an access fault, and a fault or trap that nobody serves ends in the report of a crash. A listener
// of the program for SIGSEGV, SIGBUS, SIGILL, SIGTRAP or SIGFPE, as NestJS adds them all, hears the signals that are sent, and leaves
// the faults to the action that was there before it.
// On macOS the engine gets its faults from a Mach port, so there, and for other signals, these three do nothing.
// Returns the flags that the listener's action has to share with the one below.
int keepActionBelowListener(int signalNumber, void (*handlerOfListener)(int, siginfo_t*, void*));
// False if the signal was sent.
bool runActionBelowListener(int signalNumber, siginfo_t*, void* context);
// Once the last listener is gone, a signal that is sent has its default action, and a fault still goes to the action below: the engine
// raises more of them. False if the default action will do for both.
bool setActionBehindLastListener(int signalNumber);
void reportOwnCrash(int signalNumber, siginfo_t*, void* context);
bool mayReportOwnCrash(int signalNumber);

} // namespace Bun

#endif // !OS(WINDOWS)
