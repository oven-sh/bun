// Copyright (c) 2017-2023 Apple Inc. All rights reserved.
// Copyright (C) 2026 Anthropic PBC.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.

// WTF/Scripts/GeneratePreferences.rb --frontend JavaScriptCore, together with PreferencesTemplates/JSCWebPreferenceOptions.h.erb.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

type Hash = Record<string, unknown>;
type Reject = (message: string) => void;

interface JSCOption {
  jscOptionName: string;
  jscDefault: string;
  jscDescription: string;
  isExperimental: boolean;
}

// The frontends a preference can carry a default value for, in the order they
// have to be listed in. A preference is in all of them unless "excludeFrom" says
// otherwise.
const FRONTENDS = ["WebKitLegacy", "WebKit", "WebCore"];

const KEYS = new Set(
  `category comment condition defaultValue defaultsOverridable disableInLockdownMode
  excludeFrom getter hidden humanReadableDescription humanReadableName
  inspectorOverride jscOptionName mediaPlaybackRelated refinedType richJavaScript
  securityOverridableValues sharedPreferenceForWebProcess status type webKitLegacyBinding
  webKitLegacyExposed webKitLegacyPreferenceKey webcoreDeprecatedGlobalSettings
  webcoreExcludeFromInternalSettings webcoreGetter webcoreImplementation webcoreName
  webcoreOnChange`.split(/\s+/),
);

// Corresponds to WebFeatureCategory enum cases.
const CATEGORIES: unknown[] = ["animation", "css", "dom", "extensions", "html", "javascript", "media", "networking", "privacy", "security"];

const EXPERIMENTAL_STATUSES: unknown[] = ["developer", "testable", "preview", "stable"];
const VISIBLE_STATUSES = ["unstable", "internal", ...EXPERIMENTAL_STATUSES];

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

function isHash(value: unknown): value is Hash {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Ruby's truthiness, by which "" and 0 are set. */
function isSet(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false;
}

function isFrontend(name: string): boolean {
  return FRONTENDS.includes(name);
}

function isInFrontendOrder(names: string[]): boolean {
  return names.every((name, index) => index === 0 || FRONTENDS.indexOf(names[index - 1]!) < FRONTENDS.indexOf(name));
}

function frontendsFor({ excludeFrom }: Hash): string[] {
  return Array.isArray(excludeFrom) ? FRONTENDS.filter(frontend => !excludeFrom.includes(frontend)) : FRONTENDS;
}

// JSC feature-flag options carry no JavaScriptCore default of their own; their
// default is the WebKit default. Build conditions do not count.
function defaultValueFor({ defaultValue }: Hash): unknown {
  const value = isHash(defaultValue) ? (defaultValue.WebKit ?? defaultValue) : defaultValue;
  return isHash(value) ? value.default : value;
}

function securityOverridableValueFilter(type: unknown): ((value: unknown) => boolean) | undefined {
  switch (type) {
    case "bool":
      return value => typeof value === "boolean";
    case "uint32_t":
      return value => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
    case "double":
      return value => typeof value === "number";
    case "String":
      return value => typeof value === "string";
  }
}

function validate(opts: Hash, reject: Reject): void {
  for (const key in opts) {
    if (!KEYS.has(key)) reject(`"${key}" is not a known key (KEYS in ${import.meta.file}).`);
  }
  if ("webcoreDeprecatedGlobalSettings" in opts && opts.webcoreDeprecatedGlobalSettings !== true)
    reject(`"webcoreDeprecatedGlobalSettings" is only ever true, so leave it out instead.`);

  if ("securityOverridableValues" in opts) {
    const allowed = opts.securityOverridableValues;
    const valid = securityOverridableValueFilter(opts.type);
    if (!valid) reject(`"securityOverridableValues" is not supported for type ${opts.type ?? ""}.`);
    else if (!Array.isArray(allowed) || !allowed.length || !allowed.every(valid) || new Set(allowed).size !== allowed.length)
      reject(`"securityOverridableValues" must be a non-empty list of distinct ${opts.type} values.`);
  }

  const excluded = opts.excludeFrom;
  if (isSet(excluded)) {
    if (!Array.isArray(excluded) || !excluded.length || !excluded.every(isFrontend))
      return reject(`"excludeFrom" must be a non-empty list of ${FRONTENDS.join(", ")}.`);
    if (!isInFrontendOrder(excluded)) reject(`"excludeFrom" must be listed in the order ${FRONTENDS.join(", ")}.`);
    else if (excluded.length === FRONTENDS.length)
      reject(`"excludeFrom" excludes every frontend, so the preference would not exist anywhere.`);
  }

  if ("webKitLegacyExposed" in opts && opts.webKitLegacyExposed !== false)
    reject(`"webKitLegacyExposed" is only ever false, so leave it out instead.`);
  if (opts.webKitLegacyExposed === false && !frontendsFor(opts).includes("WebKitLegacy"))
    reject(`"webKitLegacyExposed" says nothing when WebKitLegacy is excluded.`);

  const specification = opts.defaultValue;
  if (specification === undefined || specification === null) return reject(`"defaultValue" is required and cannot be empty.`);
  if (!isHash(specification)) return;

  const keys = Object.keys(specification);
  const defaultIndex = keys.indexOf("default");
  if (defaultIndex < 0) return reject(`"defaultValue" needs a "default", the value the frontends share.`);

  const conditions = keys.slice(0, defaultIndex);
  const overrides = keys.slice(defaultIndex + 1);
  if (conditions.some(isFrontend) || !overrides.every(isFrontend))
    return reject(`"defaultValue" must list build conditions before "default" and frontends after it.`);
  if (!isInFrontendOrder(overrides)) reject(`"defaultValue" must list frontends in the order ${FRONTENDS.join(", ")}.`);

  const base = Object.entries(specification).slice(0, defaultIndex + 1);
  for (const [key, leaf] of base) {
    if (leaf === null) reject(`"defaultValue" has no value for "${key}".`);
  }
  if (keys.length === 1 && specification.default !== null)
    reject(`"defaultValue" is only a "default", so it should be written as "defaultValue: ${specification.default}".`);

  for (const frontend of overrides) {
    if (!frontendsFor(opts).includes(frontend)) reject(`${frontend} is excluded, so it cannot have a default value of its own.`);
    const value = specification[frontend];
    if (isHash(value)) {
      const valueKeys = Object.keys(value);
      if (valueKeys.some(isFrontend)) reject(`${frontend} must not list frontends under itself.`);
      if (valueKeys.at(-1) !== "default") reject(`${frontend}'s build conditions must end in "default".`);
      else if (valueKeys.length === 1 && value.default !== null)
        reject(`${frontend} is only a "default", so it should be written as "${frontend}: ${value.default}".`);
    }
    const entries = Object.entries(isHash(value) ? value : { default: value });
    for (const [key, leaf] of entries) {
      if (leaf === null) reject(`${frontend} has no value for "${key}".`);
    }
    if (Bun.deepEquals(entries, base)) reject(`${frontend}'s value is the shared default, so it should be left out.`);
  }
}

/** The checks of initializeParsedPreferences. */
function validateExposure(opts: Hash, reject: Reject): void {
  if (isSet(opts.jscOptionName)) {
    if (opts.sharedPreferenceForWebProcess !== true) reject("has jscOptionName, so it must set sharedPreferenceForWebProcess: true.");
    if (!frontendsFor(opts).includes("WebKit")) reject("has jscOptionName, so it must not be excluded from WebKit.");
    for (const key of ["jscOptionName", "humanReadableName", "humanReadableDescription"]) {
      if (isSet(opts[key]) && typeof opts[key] !== "string") reject(`"${key}" must be a string.`);
    }
  }

  if (VISIBLE_STATUSES.includes(opts.status)) {
    if (!isSet(opts.humanReadableName)) reject("has no humanReadableName, which is required.");
    if (!isSet(opts.webcoreDeprecatedGlobalSettings) && frontendsFor(opts).join() === "WebCore")
      reject(
        "is visible in client UI and has a default value bound to WebCore::Settings, so it must have default values for all frontends",
      );
  }

  if (EXPERIMENTAL_STATUSES.includes(opts.status)) {
    if (!isSet(opts.category)) reject("has no category, which is required.");
    else if (!CATEGORIES.includes(opts.category))
      reject(`category "${opts.category}" is not one of the known categories: ${CATEGORIES.join(", ")}`);
  }
}

/** Bun's errors have no position. */
function firstPreferenceThatDoesNotParse(text: string): string | undefined {
  for (const preference of text.split(/^(?=\w)/m)) {
    try {
      Bun.YAML.parse(preference);
    } catch {
      return /^\w+/.exec(preference)?.[0];
    }
  }
}

function load(path: string): Record<string, Hash> {
  if (Bun.semver.order(Bun.version, "1.4.0") < 0) fail(`This needs bun 1.4 or later. ${process.execPath} is ${Bun.version}.`);
  const text = readFileSync(path, "utf8");
  // Ruby rejects `!A && B`. Bun takes `!A` for a tag and `&&` for an anchor, and leaves `B`.
  const negation = text.search(/^ +(?:defaultValue|default|WebKit):(?: +#.*$)?\s+!\S+\s+&&/m);
  if (negation >= 0) fail(`${path}:${text.slice(0, negation).split("\n").length}: a default that starts with "!" has to be quoted.`);
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(text) ?? {};
  } catch (error) {
    fail(`Could not parse ${firstPreferenceThatDoesNotParse(text) ?? "the preferences"} in ${path}: ${error}`);
  }
  if (!isHash(parsed)) fail(`Input file ${path} is not a map of preferences.`);

  let failed = false;
  let previousName = "";
  for (const name in parsed) {
    if (previousName > name) fail(`Input file ${path} is not sorted. First out of order name found is '${name}'.`);
    previousName = name;

    const opts = parsed[name];
    if (!isHash(opts)) fail(`${path}: ${name} is not a map.`);
    // Only JSC options are checked, and what looks like a mistyped one: upstream keeps giving the others new keys.
    if (!/(?:"jsc\w*|OptionName)":/i.test(JSON.stringify(opts))) continue;
    const reject: Reject = message => {
      console.error(`error: ${path}: ${name}: ${message}`);
      failed = true;
    };
    validate(opts, reject);
    validateExposure(opts, reject);
    // These are booleans to Ruby, and strings to Bun.
    if (/^(?:yes|no|on|off)$/i.test(String(defaultValueFor(opts)))) reject("write the default as true or false.");
  }
  if (failed) process.exit(1);
  return parsed as Record<string, Hash>;
}

function jscOptionFor(opts: Hash): JSCOption {
  const description = String(opts.humanReadableDescription || "");
  return {
    jscOptionName: String(opts.jscOptionName),
    jscDefault: String(defaultValueFor(opts)),
    jscDescription: !description ? "nullptr" : description.startsWith("WebKitAdditions") ? `${description}_s` : `"${description}"_s`,
    isExperimental: EXPERIMENTAL_STATUSES.includes(opts.status),
  };
}

function loadJSCOptions(preferenceFiles: string[]): JSCOption[] {
  const jscOptions: JSCOption[] = [];
  const definingFileByName = new Map<string, string>();
  for (const file of preferenceFiles) {
    for (const [name, opts] of Object.entries(load(file))) {
      if (definingFileByName.has(name)) fail(`${file}: ${name} is already defined in ${definingFileByName.get(name)}.`);
      definingFileByName.set(name, file);
      if (isSet(opts.jscOptionName)) jscOptions.push(jscOptionFor(opts));
    }
  }
  return jscOptions.sort((a, b) => (a.jscOptionName < b.jscOptionName ? -1 : a.jscOptionName > b.jscOptionName ? 1 : 0));
}

function renderTemplate(jscOptions: JSCOption[]): string {
  const all = jscOptions.map(pref => `    v(Bool, ${pref.jscOptionName}, ${pref.jscDefault}, Normal, ${pref.jscDescription}) \\\n`);
  const experimental = jscOptions.filter(pref => pref.isExperimental).map(pref => `    v(${pref.jscOptionName}) \\\n`);
  return `\
/*
 * THIS FILE WAS AUTOMATICALLY GENERATED, DO NOT EDIT.
 *
 * Copyright (C) 2026 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS \`\`AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

// JSC feature-flag options whose source of truth is
// Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml. This macro is
// spliced into FOR_EACH_JSC_OPTION() in runtime/OptionsList.h so these options
// are declared exactly as if written there directly. Feature flags are always
// Normal availability.

#define FOR_EACH_JSC_WEB_PREFERENCE_OPTION(v) \\
${all.join("")}

// The subset of the above whose feature status is "experimental" (developer/testable/preview/
// stable)
#define FOR_EACH_JSC_EXPERIMENTAL_WEB_PREFERENCE_OPTION(v) \\
${experimental.join("")}
`;
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { outputDir: { type: "string", default: "." } } });
if (!positionals.length) fail(`usage: ${import.meta.file} [--outputDir <output>] <preferences> [<preferences>...]`);

const output = renderTemplate(loadJSCOptions(positionals));
// Absolute, because on Windows Bun's mkdirSync() throws for ".".
const outputDir = resolve(values.outputDir);
const resultFile = join(outputDir, "JSCWebPreferenceOptions.h");
// Nearly all of JavaScriptCore includes the result, and few changes of the preferences reach it.
if (!existsSync(resultFile) || readFileSync(resultFile, "utf8") !== output) {
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(resultFile, output);
}
