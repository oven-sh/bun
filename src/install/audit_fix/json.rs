use std::io::Write as _;

use bun_core::Output;
use bun_core::fmt::push_json_string;

use super::{EditSite, FixOutcome, FixPlan, PackageJsonEdit};

pub(super) fn write(plan: &FixPlan, outcome: Option<&FixOutcome>, dry_run: bool) {
    let (fixed, remaining) = match outcome {
        Some(outcome) => (
            outcome.fixed_vulnerabilities,
            outcome.remaining_vulnerabilities,
        ),
        None => (plan.fixed_vulnerabilities, plan.remaining_vulnerabilities),
    };

    let mut out: Vec<u8> = Vec::new();
    let _ = write!(
        out,
        "{{\"dryRun\":{dry_run},\"fixed\":{fixed},\"remaining\":{remaining},\"fixes\":["
    );
    for (i, fix) in plan.fixes.iter().enumerate() {
        comma(&mut out, i);
        out.extend_from_slice(b"{\"name\":");
        push_json_string(&mut out, &fix.name);
        out.extend_from_slice(b",\"from\":");
        push_json_string(&mut out, &fix.from);
        out.extend_from_slice(b",\"to\":");
        push_json_string(&mut out, &fix.to);
        let _ = write!(
            out,
            ",\"downgrade\":{},\"newerThanMinimumReleaseAge\":{},\"packageJson\":[",
            fix.downgrade, fix.too_recent
        );
        for (j, edit) in fix.edits.iter().enumerate() {
            comma(&mut out, j);
            write_edit(&mut out, edit);
        }
        out.extend_from_slice(b"]}");
    }

    out.extend_from_slice(b"],\"blocked\":[");
    for (i, blocked) in plan.blocked.iter().enumerate() {
        comma(&mut out, i);
        out.extend_from_slice(b"{\"name\":");
        push_json_string(&mut out, &blocked.name);
        out.extend_from_slice(b",\"from\":");
        push_json_string(&mut out, &blocked.from);
        out.extend_from_slice(b",\"to\":");
        push_json_string(&mut out, &blocked.needs);
        let _ = write!(
            out,
            ",\"downgrade\":{},\"latestFixes\":{},\"blockers\":[",
            blocked.needs_is_downgrade,
            blocked.latest_fixes()
        );
        for (j, blocker) in blocked.blockers.iter().enumerate() {
            comma(&mut out, j);
            out.extend_from_slice(b"{\"dependent\":");
            push_json_string(&mut out, &blocker.dependent);
            out.extend_from_slice(b",\"range\":");
            push_json_string(&mut out, &blocker.range);
            let _ = write!(out, ",\"bundled\":{},\"override\":", blocker.bundled);
            match &blocker.override_rule {
                None => out.extend_from_slice(b"null"),
                Some(rule) => push_json_string(&mut out, rule),
            }
            out.push(b'}');
        }
        out.extend_from_slice(b"]}");
    }

    out.extend_from_slice(b"],\"unfixable\":[");
    for (i, unfixable) in plan.unfixable.iter().enumerate() {
        comma(&mut out, i);
        name_advisories(
            &mut out,
            b"from",
            &unfixable.name,
            &unfixable.from,
            &unfixable.ignore_tokens,
        );
    }

    out.extend_from_slice(b"],\"manifestUnavailable\":[");
    for (i, unavailable) in plan.manifest_unavailable.iter().enumerate() {
        comma(&mut out, i);
        out.extend_from_slice(b"{\"name\":");
        push_json_string(&mut out, &unavailable.name);
        out.extend_from_slice(b",\"from\":");
        push_json_string(&mut out, &unavailable.from);
        out.extend_from_slice(b",\"error\":");
        match &unavailable.failure {
            Some((error, _)) => push_json_string(&mut out, error.to_string().as_bytes()),
            None => push_json_string(&mut out, b"unknown"),
        }
        out.push(b'}');
    }

    out.extend_from_slice(b"],\"unmatched\":[");
    for (i, unmatched) in plan.unmatched.iter().enumerate() {
        comma(&mut out, i);
        out.extend_from_slice(b"{\"name\":");
        push_json_string(&mut out, &unmatched.name);
        out.extend_from_slice(b",\"range\":");
        push_json_string(&mut out, &unmatched.range);
        out.push(b'}');
    }

    out.extend_from_slice(b"],\"unaudited\":[");
    for (i, group) in plan.unaudited.iter().enumerate() {
        comma(&mut out, i);
        let mut registry: Vec<u8> = Vec::new();
        let _ = write!(
            registry,
            "{}",
            bun_core::fmt::redacted_npm_url(&group.registry)
        );
        out.extend_from_slice(b"{\"registry\":");
        push_json_string(&mut out, &registry);
        out.extend_from_slice(b",\"packages\":[");
        for (j, package) in group.packages.iter().enumerate() {
            comma(&mut out, j);
            push_json_string(&mut out, package);
        }
        out.extend_from_slice(b"],\"reason\":");
        push_json_string(&mut out, group.reason.to_string().as_bytes());
        out.push(b'}');
    }

    out.extend_from_slice(b"],\"vulnerableAfterInstall\":[");
    if let Some(outcome) = outcome {
        for (i, item) in outcome.still_vulnerable.iter().enumerate() {
            comma(&mut out, i);
            name_advisories(
                &mut out,
                b"version",
                &item.name,
                &item.version,
                &item.advisories,
            );
        }
    }
    out.extend_from_slice(b"]}\n");

    Output::writer().write_all(&out);
    Output::flush();
}

fn write_edit(out: &mut Vec<u8>, edit: &PackageJsonEdit) {
    out.extend_from_slice(b"{\"file\":");
    push_json_string(out, &edit.file);
    out.extend_from_slice(b",\"catalog\":");
    match &edit.site {
        EditSite::Catalog(catalog) if catalog.is_empty() => out.extend_from_slice(b"\"default\""),
        EditSite::Catalog(catalog) => push_json_string(out, catalog),
        EditSite::Dependencies | EditSite::Override(_) => out.extend_from_slice(b"null"),
    }
    out.extend_from_slice(b",\"override\":");
    match &edit.site {
        EditSite::Override(selector) => push_json_string(out, &selector.key(&edit.key)),
        EditSite::Dependencies | EditSite::Catalog(_) => out.extend_from_slice(b"null"),
    }
    out.extend_from_slice(b",\"key\":");
    push_json_string(out, &edit.key);
    out.extend_from_slice(b",\"from\":");
    push_json_string(out, &edit.old_literal);
    out.extend_from_slice(b",\"to\":");
    push_json_string(out, &edit.new_literal);
    out.push(b'}');
}

fn name_advisories(
    out: &mut Vec<u8>,
    second_key: &[u8],
    name: &[u8],
    second: &[u8],
    advisories: &[Box<[u8]>],
) {
    out.extend_from_slice(b"{\"name\":");
    push_json_string(out, name);
    out.extend_from_slice(b",\"");
    out.extend_from_slice(second_key);
    out.extend_from_slice(b"\":");
    push_json_string(out, second);
    out.extend_from_slice(b",\"advisories\":[");
    for (j, token) in advisories.iter().enumerate() {
        comma(out, j);
        push_json_string(out, token);
    }
    out.extend_from_slice(b"]}");
}

#[inline]
fn comma(out: &mut Vec<u8>, index: usize) {
    if index > 0 {
        out.push(b',');
    }
}
