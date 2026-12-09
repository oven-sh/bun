"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { defined } from "../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce } from "../../rust/threads.ts";
import { only } from "../../rust/vec.ts";
import { addressOfElement, catchUp, letters } from "dough";
import { CI } from "./env-var.ts";
import { indexOf } from "./string/immutable.ts";
import {
  DETECT_UNCACHED_GENERATED_Z,
  DETECT_UNCACHED_GENERATED_Z_1,
  DETECT_UNCACHED_GENERATED_Z_2,
  DETECT_UNCACHED_GENERATED_Z_3,
  DETECT_UNCACHED_GENERATED_Z_4,
  DETECT_UNCACHED_GENERATED_Z_5,
  DETECT_UNCACHED_GENERATED_Z_6,
  DETECT_UNCACHED_GENERATED_Z_7,
  DETECT_UNCACHED_GENERATED_Z_8,
  IS_CI_UNCACHED_GENERATED_Z,
  IS_CI_UNCACHED_GENERATED_Z_1,
  IS_CI_UNCACHED_GENERATED_Z_2,
  IS_CI_UNCACHED_GENERATED_Z_3,
  IS_CI_UNCACHED_GENERATED_Z_4,
  IS_CI_UNCACHED_GENERATED_Z_5,
  IS_CI_UNCACHED_GENERATED_Z_6,
  IS_CI_UNCACHED_GENERATED_Z_7,
  IS_CI_UNCACHED_GENERATED_Z_8,
  Z_10,
  Z_11,
  Z_12,
  Z_13,
  Z_14,
  Z_15,
  Z_16,
  Z_17,
  Z_18,
  Z_19,
  Z_20,
  Z_21,
  Z_22,
  Z_23,
  Z_24,
  Z_25,
  Z_26,
  Z_27,
  Z_28,
  Z_29,
  Z_30,
  Z_31,
  Z_32,
  Z_33,
  Z_34,
  Z_35,
  Z_36,
  Z_37,
  Z_38,
  Z_39,
  Z_40,
  Z_41,
  Z_42,
  Z_43,
  Z_44,
  Z_45,
  Z_46,
  Z_47,
  Z_48,
  Z_49,
  Z_50,
  Z_51,
  Z_52,
  Z_53,
  Z_54,
  Z_9,
} from "./util.ts";
import { getenvZ, newOnce, newOnce2 } from "../model/core/util.ts";

const DETECT_CI_ONCE: Lasting<(Bytes | null | undefined)[]> = only<Bytes | null | undefined>(newOnce2<Bytes | null>());
const IS_CI_ONCE: Lasting<(boolean | null)[]> = only<boolean | null>(newOnce<boolean>());

/** returns true if the current process is running in a CI environment */
export function isCi(): boolean {
  makeOnce(IS_CI_ONCE, 0, () => isCiUncached());
  catchUp();
  return IS_CI_ONCE[0]!;
}

/** returns the CI name, or None if the CI name could not be determined. note that this can be None even if `isCi` is true. */
export function detectCiName(): Bytes | null {
  if (DETECT_CI_ONCE[0] === undefined) {
    const turn = beginOnce(addressOfElement(DETECT_CI_ONCE, 0));
    try {
      if (DETECT_CI_ONCE[0] === undefined) {
        DETECT_CI_ONCE[0] = undefined as Bytes | null | undefined;
        DETECT_CI_ONCE[0] = detectUncached();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return defined(DETECT_CI_ONCE[0]);
}

function isCiUncached(): boolean {
  "use inline";
  return (CI.get() ?? isCiUncachedGenerated()) || detectCiName() !== null;
}

function detectUncached(): Bytes | null {
  "use inline";
  if (CI.get() === false) return null;
  return detectUncachedGenerated();
}

function isCiUncachedGenerated(): boolean {
  return (
    getenvZ(IS_CI_UNCACHED_GENERATED_Z) !== null ||
    getenvZ(IS_CI_UNCACHED_GENERATED_Z_1) !== null ||
    getenvZ(IS_CI_UNCACHED_GENERATED_Z_2) !== null ||
    getenvZ(IS_CI_UNCACHED_GENERATED_Z_3) !== null ||
    getenvZ(IS_CI_UNCACHED_GENERATED_Z_4) !== null ||
    getenvZ(IS_CI_UNCACHED_GENERATED_Z_5) !== null ||
    getenvZ(IS_CI_UNCACHED_GENERATED_Z_6) !== null ||
    getenvZ(IS_CI_UNCACHED_GENERATED_Z_7) !== null ||
    getenvZ(IS_CI_UNCACHED_GENERATED_Z_8) !== null
  );
}

function detectUncachedGenerated(): Bytes | null {
  if (getenvZ(DETECT_UNCACHED_GENERATED_Z) !== null) return letters("agola-ci");
  if (getenvZ(DETECT_UNCACHED_GENERATED_Z_1) !== null) return letters("appcircle");
  if (getenvZ(DETECT_UNCACHED_GENERATED_Z_2) !== null) return letters("appveyor");
  if (getenvZ(DETECT_UNCACHED_GENERATED_Z_3) !== null) return letters("aws-codebuild");
  if (getenvZ(DETECT_UNCACHED_GENERATED_Z_4) !== null) return letters("azure-pipelines");
  if (getenvZ(DETECT_UNCACHED_GENERATED_Z_5) !== null) return letters("bamboo");
  if (getenvZ(DETECT_UNCACHED_GENERATED_Z_6) !== null) return letters("bitbucket-pipelines");
  if (getenvZ(DETECT_UNCACHED_GENERATED_Z_7) !== null) return letters("bitrise");
  if (getenvZ(DETECT_UNCACHED_GENERATED_Z_8) !== null) return letters("buddy");
  if (getenvZ(Z_9) !== null) return letters("buildkite");
  if (getenvZ(Z_10) !== null) return letters("circleci");
  if (getenvZ(Z_11) !== null) return letters("cirrus-ci");
  if (getenvZ(Z_12) !== null) return letters("cloudflare-pages");
  if (getenvZ(Z_13) !== null) return letters("cloudflare-workers");
  if (getenvZ(Z_14) !== null) return letters("codefresh");
  if (getenvZ(Z_15) !== null) return letters("codemagic");
  const getenvZ2 = getenvZ(Z_16);
  if (getenvZ2 !== null && isText(getenvZ2, "codeship")) return letters("codeship");
  if (getenvZ(Z_17) !== null) return letters("drone");
  if (getenvZ(Z_18) !== null) return letters("dsari");
  if (getenvZ(Z_19) !== null) return letters("earthly");
  if (getenvZ(Z_20) !== null) return letters("expo-application-services");
  if (getenvZ(Z_21) !== null) return letters("gerrit");
  if (getenvZ(Z_22) !== null) return letters("gitea-actions");
  if (getenvZ(Z_23) !== null) return letters("github-actions");
  if (getenvZ(Z_24) !== null) return letters("gitlab-ci");
  if (getenvZ(Z_25) !== null) return letters("gocd");
  if (getenvZ(Z_26) !== null) return letters("google-cloud-build");
  if (getenvZ(Z_27) !== null) return letters("harness-ci");
  const self_ = getenvZ(Z_28);
  if (self_ !== null && indexOf(self_, letters("/app/.heroku/node/bin/node")) !== null) return letters("heroku");
  if (getenvZ(Z_29) !== null) return letters("hudson");
  if (getenvZ(Z_30) !== null && getenvZ(Z_31) !== null) return letters("jenkins");
  if (getenvZ(Z_32) !== null) return letters("layerci");
  if (getenvZ(Z_33) !== null) return letters("magnum-ci");
  if (getenvZ(Z_34) !== null) return letters("netlify-ci");
  if (getenvZ(Z_35) !== null) return letters("nevercode");
  if (getenvZ(Z_36) !== null) return letters("prow");
  if (getenvZ(Z_37) !== null) return letters("releasehub");
  if (getenvZ(Z_38) !== null) return letters("render");
  if (getenvZ(Z_39) !== null) return letters("sail-ci");
  if (getenvZ(Z_40) !== null) return letters("screwdriver");
  if (getenvZ(Z_41) !== null) return letters("semaphore");
  const getenvZ3 = getenvZ(Z_42);
  if (getenvZ3 !== null && isText(getenvZ3, "sourcehut")) return letters("sourcehut");
  if (getenvZ(Z_43) !== null) return letters("strider-cd");
  if (getenvZ(Z_44) !== null && getenvZ(Z_45) !== null) return letters("taskcluster");
  if (getenvZ(Z_46) !== null) return letters("teamcity");
  if (getenvZ(Z_47) !== null) return letters("travis-ci");
  if (getenvZ(Z_48) !== null) return letters("vela");
  if (getenvZ(Z_49) !== null || getenvZ(Z_50) !== null) return letters("vercel");
  if (getenvZ(Z_51) !== null) return letters("visual-studio-app-center");
  const getenvZ4 = getenvZ(Z_52);
  if (getenvZ4 !== null && isText(getenvZ4, "woodpecker")) return letters("woodpecker");
  if (getenvZ(Z_53) !== null) return letters("xcode-cloud");
  // The first match names the CI.
  if (getenvZ(Z_54) !== null) return letters("xcode-server");
  return null;
}

// From src/bun_core/ci_info.rs:
// CI detection, a port of ci-info@4.0.0 (https://github.com/watson/ci-info) without `isPR`.
