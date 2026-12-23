// What the engine has to know of static workers, which are processes. See StaticWorkers.h.
#pragma once

namespace Bun::StaticTier::Natives::Threads {

// Whether some threads of the program are, or will be, other processes.
inline bool hasZygote;
// In the main thread, before it becomes another program.
inline void (*endZygoteAndWorkers)();
// Only in a worker: the process of the main thread, and its parent.
inline int pidOfProgram;
inline int (*findParentOfProgram)();

} // namespace Bun::StaticTier::Natives::Threads
