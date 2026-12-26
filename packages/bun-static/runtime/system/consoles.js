// The class of consoles that write to streams.
// Spelled: \bConsole\b

$provideLazily("console.Console", () => require("builtins/ConsoleObject").createConsoleConstructor(console));
