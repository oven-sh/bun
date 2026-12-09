"use on demand";
import { bytesOf } from "../../rust/bytes.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { type ExecutableSettings, OptionRequirement } from "./model.ts";
import { Feature } from "./removable-features/index.ts";
import { RuntimeRequirementKind } from "./removable-features/requirement.ts";

export function collectRequirements(settings: ExecutableSettings): Vec<OptionRequirement> {
  const { autoloadsBunfig, autoloadsPackageJson, autoloadsTsconfig, embedsSourceMaps, execArgv } = settings;
  const settingFeatures: [[boolean, Feature, string], [boolean, Feature, string], [boolean, Feature, string], [boolean, Feature, string]] =
    [
      [autoloadsBunfig, Feature.Bunfig, "autoloading bunfig.toml"],
      [autoloadsPackageJson, Feature.PackageFiles, "autoloading package.json"],
      [autoloadsTsconfig, Feature.PackageFiles, "autoloading tsconfig.json"],
      [embedsSourceMaps, Feature.SourceMaps, "the embedded source maps"],
    ];
  const requirements = pinned(new Vec<OptionRequirement>());
  for (const [isEnabled, feature, label] of [settingFeatures[0], settingFeatures[1], settingFeatures[2], settingFeatures[3]] as const) {
    if (isEnabled) requirements.push(new OptionRequirement({ kind: RuntimeRequirementKind.Feature, value: feature }, bytesOf(label)));
  }
  for (const item of execArgv.all()) {
    if (item.requirement.kind === RuntimeRequirementKind.Nothing) continue;
    requirements.push(item.clone());
  }
  return requirements.moved();
}
