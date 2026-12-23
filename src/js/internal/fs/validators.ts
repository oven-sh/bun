// Not in internal/validators: each export of that module adds a function to nearly every compiled program.
const RegExpPrototypeExec = RegExp.prototype.exec;

const octalReg = /^[0-7]+$/;
function parseFileMode(value: unknown, name: string, def?: number): number {
  value ??= def;
  if (typeof value === "string") {
    if (RegExpPrototypeExec.$call(octalReg, value) === null) {
      throw $ERR_INVALID_ARG_VALUE(name, value, "must be a 32-bit unsigned integer or an octal string");
    }
    value = Number.parseInt(value, 8);
  }

  $bindgen("node_validators.bind.ts", "validateUint32")(value, name);
  return (value as number) + 0;
}

let nonPortableTemplateWarn = true;
function warnOnNonPortableTemplate(template: unknown): void {
  if (!nonPortableTemplateWarn) return;
  if (
    typeof template === "string"
      ? template.endsWith("X")
      : $isTypedArrayView(template) && template[(template as Uint8Array).length - 1] === 0x58
  ) {
    nonPortableTemplateWarn = false;
    process.emitWarning(
      "mkdtemp() templates ending with X are not portable. For details see: https://nodejs.org/api/fs.html",
    );
  }
}

export default {
  parseFileMode,
  warnOnNonPortableTemplate,
};
