// A Bun.ModuleGraph closes the sockets and drops the answers that belong to it, and only knows those of the engine.
// Spelled: \bModuleGraph\b

module.exports = { isInside: () => $prelude.engineLeads() && !!$inEngine("Bun.ModuleGraph").current };
