// The members of node:util that only Bun's own module has.
// Spelled: \b(callbackify|styleText|convertProcessSignalToExitCode)\b

$provideLazily("node:util.callbackify", () => require("node/util").callbackify);
$provideLazily("node:util.convertProcessSignalToExitCode", () => require("node/util").convertProcessSignalToExitCode);
$provideLazily("node:util.styleText", () => require("node/util").styleText);
