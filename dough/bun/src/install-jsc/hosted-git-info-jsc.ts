"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { CoreString } from "../bun-core/string/index.ts";
import { HostedGitInfoJscHostedGitInfo } from "../codegen/generated-bindgen-bun-install-jsc.ts";
import { ThrownBindgenError } from "../common/records.ts";
import {
  HostedGitInfo,
  ThrownHostedGitInfoError,
  ThrownParseUrlError,
  hostProviderDomain,
  hostProviderTypeStr,
  strFromHostedGitInfoError,
  strFromParseUrlError,
  strFromRepresentation,
  parseUrl as installHostedGitInfoParseUrl,
} from "../install/hosted-git-info.ts";
import { jsHeapError } from "../jsc/bindgen.ts";
import { cloneUtf8 } from "../model/core/string.ts";
import { urlHref } from "../url/index.ts";

export function parseUrl(url: Bytes): CoreString {
  const parsed = installHostedGitInfoParseUrl(url);
  if (parsed instanceof ThrownParseUrlError) {
    const err = parsed.error;
    throw new ThrownBindgenError(jsHeapError(`Invalid Git URL: ${strFromParseUrlError(err)}`));
  }
  return urlHref(parsed.url);
}

export function fromUrl(url: Bytes): HostedGitInfoJscHostedGitInfo | null {
  // TODO(markovejnovic): The original hosted-git-info actually takes another argument that
  //                      allows you to inject options. Seems untested so we didn't implement
  //                      it.
  const parsed = HostedGitInfo.fromUrl(url);
  if (!(!(parsed instanceof ThrownHostedGitInfoError) && parsed !== null)) {
    if (!(parsed instanceof ThrownHostedGitInfoError) && parsed === null) return null;
    if (!(parsed instanceof ThrownHostedGitInfoError)) unreachable();
    const err = parsed.error;
    throw new ThrownBindgenError(jsHeapError(`Invalid Git URL: ${strFromHostedGitInfoError(err)}`));
  }
  const staticString = CoreString.staticString(hostProviderTypeStr(parsed.hostProvider));
  const cloneUtf82 = cloneUtf8(hostProviderDomain(parsed.hostProvider));
  const project = cloneUtf8(parsed.getProject());
  const user = parsed.getUser();
  const string2 = user !== null ? cloneUtf8(user) : null;
  const committish = parsed.getCommittish();
  return new HostedGitInfoJscHostedGitInfo(
    /* type */ staticString,
    /* domain */ cloneUtf82,
    project,
    /* user */ string2,
    committish !== null ? cloneUtf8(committish) : null,
    CoreString.staticString(strFromRepresentation(parsed.defaultRepresentation)),
  );
}
