// The file is the engine's: Source/JavaScriptCore/aot/builtins/generator/check.ts. This one hands on what it exports.
import { engineFile } from "../engine-directory.ts";

export type * from "../../../vendor/jsc/Source/JavaScriptCore/aot/builtins/generator/check.ts";

const engineModule: typeof import("../../../vendor/jsc/Source/JavaScriptCore/aot/builtins/generator/check.ts") =
  await import(engineFile("builtins/generator/check.ts"));

export const {
  checkFieldsHoldingOnlyWhatIsStored,
  checkModel,
  checkMutability,
  checkPlacesHoldingWhatIsThrown,
  checkResultAdmitsWhatRecordsBring,
  checkSchemaWords,
} = engineModule;
