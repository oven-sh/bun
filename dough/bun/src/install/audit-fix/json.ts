"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { displayed } from "../../../rust/formatting.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { formatJsonStringUtf8, jsonFormatterUTF8OptionsDefault, redactedNpmUrl } from "../../bun-core/fmt.ts";
import type { FixOutcome, FixPlan } from "../audit-fix.ts";
import { EditSiteKind, type PackageJsonEdit } from "./package-json-edits.ts";
import { flush, writer } from "../../model/core/output.ts";

export function write(plan: Pinned<FixPlan>, outcome: FixOutcome | null, dryRun: boolean): void {
  let fixed: u32;
  let remaining: u32;
  if (outcome !== null) {
    fixed = outcome.fixedVulnerabilities;
    remaining = outcome.remainingVulnerabilities;
  } else {
    fixed = plan.fixedVulnerabilities;
    remaining = plan.remainingVulnerabilities;
  }
  const out = pinned(new Buf());
  out.addText('{"dryRun":');
  out.addText(String(dryRun));
  out.addText(',"fixed":');
  out.addDigits(fixed);
  out.addText(',"remaining":');
  out.addDigits(remaining);
  out.addText(',"fixes":[');
  const all = plan.fixes.all();
  for (let i = 0; i < all.length; i++) {
    const fix = all[i];
    comma(out, i);
    out.addShort(0x3a22656d616e227bn, 8);
    s(out, fix.name);
    out.addShort(0x3a226d6f7266222cn, 8);
    s(out, fix.from);
    out.addShort(0x3a226f74222cn, 6);
    s(out, fix.to);
    out.addText(',"downgrade":');
    out.addText(String(fix.downgrade));
    out.addText(',"newerThanMinimumReleaseAge":');
    out.addText(String(fix.tooRecent));
    out.addText(',"packageJson":[');
    const packageJsonEdits = fix.edits.all();
    for (let j = 0; j < packageJsonEdits.length; j++) {
      const edit = packageJsonEdits[j];
      comma(out, j);
      writeEdit(out, edit);
    }
    out.addShort(0x7d5dn, 2);
  }
  out.addText('],"blocked":[');
  const blockedFixs = plan.blocked.all();
  for (let i = 0; i < blockedFixs.length; i++) {
    const blocked = blockedFixs[i];
    comma(out, i);
    out.addShort(0x3a22656d616e227bn, 8);
    s(out, blocked.name);
    out.addShort(0x3a226d6f7266222cn, 8);
    s(out, blocked.from);
    out.addShort(0x3a226f74222cn, 6);
    s(out, blocked.needs);
    const blockers = blocked.blockers.all();
    out.addText(',"downgrade":');
    out.addText(String(blocked.needsIsDowngrade));
    out.addText(',"latestFixes":');
    out.addText(String(blockers.some(x => x.latestFixes)));
    out.addText(',"blockers":[');
    const blockedBlockers = blocked.blockers.all();
    for (let j = 0; j < blockedBlockers.length; j++) {
      const blocker = blockedBlockers[j];
      comma(out, j);
      out.addText('{"dependent":');
      s(out, blocker.dependent);
      out.addText(',"range":');
      s(out, blocker.range);
      out.addText(',"bundled":');
      out.addText(String(blocker.bundled));
      out.addText(',"override":');
      const rule = blocker.overrideRule;
      if (rule === null) out.addShort(0x6c6c756en, 4);
      else s(out, rule);
      out.push(ch("}"));
    }
    out.addShort(0x7d5dn, 2);
  }
  out.addText('],"unfixable":[');
  const unfixableFixs = plan.unfixable.all();
  for (let i = 0; i < unfixableFixs.length; i++) {
    const unfixable = unfixableFixs[i];
    comma(out, i);
    nameAdvisories(out, letters("from"), unfixable.name, unfixable.from, unfixable.ignoreTokens.all());
  }
  out.addText('],"manifestUnavailable":[');
  const manifestUnavailables = plan.manifestUnavailable.all();
  for (let i = 0; i < manifestUnavailables.length; i++) {
    const unavailable = manifestUnavailables[i];
    comma(out, i);
    out.addShort(0x3a22656d616e227bn, 8);
    s(out, unavailable.name);
    out.addShort(0x3a226d6f7266222cn, 8);
    s(out, unavailable.from);
    out.addText(',"error":');
    s(out, unavailable.error);
    out.push(ch("}"));
  }
  out.addText('],"unmatched":[');
  const unmatchedAdvisorys = plan.unmatched.all();
  for (let i = 0; i < unmatchedAdvisorys.length; i++) {
    const unmatched = unmatchedAdvisorys[i];
    comma(out, i);
    out.addShort(0x3a22656d616e227bn, 8);
    s(out, unmatched.name);
    out.addText(',"range":');
    s(out, unmatched.range);
    out.push(ch("}"));
  }
  out.addText('],"unaudited":[');
  const unauditedRegistrys = plan.unaudited.all();
  for (let i = 0; i < unauditedRegistrys.length; i++) {
    const group = unauditedRegistrys[i];
    comma(out, i);
    const registry = pinned(new Buf());
    registry.addText(displayed(redactedNpmUrl(group.registry)));
    out.addText('{"registry":');
    s(out, registry.bytes());
    out.addText(',"packages":[');
    const bytess = group.packages.all();
    for (let j = 0; j < bytess.length; j++) {
      const package_ = bytess[j];
      comma(out, j);
      s(out, package_);
    }
    out.addText('],"reason":');
    if (group.reason.length === 0) out.addShort(0x6c6c756en, 4);
    else s(out, group.reason);
    out.push(ch("}"));
  }
  out.addText('],"vulnerableAfterInstall":[');
  if (outcome !== null) {
    const stillVulnerables = outcome.stillVulnerable.all();
    for (let i = 0; i < stillVulnerables.length; i++) {
      const stillVulnerable = stillVulnerables[i];
      comma(out, i);
      nameAdvisories(out, letters("version"), stillVulnerable.name, stillVulnerable.version, stillVulnerable.advisories.all());
    }
  }
  out.addShort(0xa7d5dn, 3);
  let result: true | ThrownErrorError;
  try {
    writer().writeAll(out.bytes());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
  flush();
}

function writeEdit(out: Pinned<Buf>, edit: Pinned<PackageJsonEdit>): void {
  out.addShort(0x3a22656c6966227bn, 8);
  s(out, edit.file);
  out.addText(',"catalog":');
  const site = edit.site;
  switch (site.kind) {
    case EditSiteKind.Catalog: {
      const catalog = site.value;
      if (catalog.length === 0) {
        out.addText('"default"');
        break;
      }
      const siteCatalog = site.value;
      s(out, siteCatalog);
      break;
    }
    case EditSiteKind.Dependencies:
    case EditSiteKind.Override:
      out.addShort(0x6c6c756en, 4);
      break;
  }
  out.addText(',"override":');
  const editSite = edit.site;
  if (editSite.kind === EditSiteKind.Override) {
    const selector = editSite.value;
    s(out, selector.key(edit.key));
  } else {
    out.addShort(0x6c6c756en, 4);
  }
  out.addShort(0x3a2279656b222cn, 7);
  s(out, edit.key);
  out.addShort(0x3a226d6f7266222cn, 8);
  s(out, edit.oldLiteral);
  out.addShort(0x3a226f74222cn, 6);
  s(out, edit.newLiteral);
  out.push(ch("}"));
}

function nameAdvisories(out: Pinned<Buf>, secondKey: Bytes, name: Bytes, second: Bytes, advisories: Lasting<Bytes[]>): void {
  out.addShort(0x3a22656d616e227bn, 8);
  s(out, name);
  out.addShort(0x222cn, 2);
  out.add(secondKey);
  out.addShort(0x3a22n, 2);
  s(out, second);
  out.addText(',"advisories":[');
  for (let j = 0; j < advisories.length; j++) {
    const token = advisories[j];
    comma(out, j);
    s(out, token);
  }
  out.addShort(0x7d5dn, 2);
}

function comma(out: Pinned<Buf>, index: usize): void {
  "use inline";
  if (index > 0) out.push(ch(","));
}

function s(out: Pinned<Buf>, bytes: Bytes): void {
  "use inline";
  out.addText(displayed(formatJsonStringUtf8(bytes, jsonFormatterUTF8OptionsDefault())));
}
