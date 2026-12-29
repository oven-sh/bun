//! `bun fmt --doctor`. See [`crate::doctor`].

use super::config::{self, Configs, Flavor};
use super::files::{Expanded, Target};
use crate::doctor::{
    How, Kinds, Modules, Need, Packages, is_for_formatting, is_prettier_plugin, sorted, texts,
    write_count, write_notes,
};
use crate::print_config::write_indented;
use crate::run::{Fatal, Pool};
use crate::{fs, paths};
use bstr::BStr;
use bun_lint::json::{object, text};
use bun_lint::options::Json;
use bun_sema::atom::{Intern, Interner};
use bun_sema::resolve::split_package_name;
use bun_sema::session::Session;
use bun_threading::Guarded;
use std::io::Write;

macro_rules! pretty {
    ($($arg:tt)*) => {
        let _ = bun_core::write_pretty!($($arg)*);
    };
}

/// How a run sorts the files it found, before it formats any of them.
pub(super) struct Sorted<'s> {
    /// Every file, whichever group it ends up in.
    pub(super) found: &'s [Expanded],
    pub(super) formatted: &'s [(usize, &'s Target)],
    /// Sent to the project's own Prettier.
    pub(super) handed_over: &'s [(usize, &'s Target)],
    /// Files in a language `bun fmt` doesn't support that can't go to Prettier either, as (extension, count) pairs.
    pub(super) others: &'s [(&'s [u8], usize)],
    /// Number of files skipped because their config uses plugins that `bun fmt` doesn't include.
    pub(super) left_for_plugins: usize,
    /// Packages to install so that more files can be sent to Prettier.
    pub(super) not_installed: &'s [&'s [u8]],
}

/// The plugins that the config lists for the files in this run.
#[derive(Default)]
struct Plugins {
    built_in: Vec<Vec<u8>>,
    /// Files that need one of them go to the project's own Prettier.
    for_languages: Vec<Vec<u8>>,
    not_supported: Vec<Vec<u8>>,
}

impl Plugins {
    #[optimize(size)]
    fn add(&mut self, name: &[u8], needs_prettier: bool) {
        let list = if config::is_built_in_plugin(name) {
            &mut self.built_in
        } else if config::is_missing_plugin(name) && !needs_prettier {
            &mut self.not_supported
        } else {
            &mut self.for_languages
        };
        if !list.iter().any(|it| it == name) {
            list.push(name.to_vec());
        }
    }
}

/// [`Configs::not_installed_for_code`]
#[optimize(size)]
pub(super) fn not_installed_for_code<'s>(
    configs: &'s Configs,
    Target { scope, path, .. }: &'s Target,
) -> Option<Vec<&'s [u8]>> {
    let resolved = configs.options_for(scope, path).ok()?;
    resolved.options.plugin_languages.as_ref()?;
    let (text, names) = (fs::read(path).ok()?, Session::new());
    let names = (&Interner::new_in(&names) as &dyn Intern, &names);
    super::format(
        path,
        &text,
        &resolved,
        names,
        &mut Default::default(),
        false,
    )
    .ok()?;
    configs.not_installed_for_code((scope, Some(path)), &resolved.options, &text)
}

#[optimize(size)]
pub(super) fn report(
    (configs, cwd): (&Configs, &[u8]),
    pool: &Pool,
    files: &Sorted,
    modules: &Modules,
    how: How,
) -> Result<Vec<u8>, Fatal> {
    let own = configs.for_directory(cwd)?;
    let to_relative = |file: &[u8]| paths::relative(cwd, file);
    let file = configs.config_file_path(&own).map(to_relative);
    let is_oxfmt = configs.is_oxfmt_for(&own);
    let is_svelte_off = configs.turns_svelte_off(&own, cwd);
    let found = files.found.iter().filter_map(|it| match it {
        Expanded::File(target) => Some(target),
        Expanded::Error(_) => None,
    });

    let (mut plugins, mut nested) = (Plugins::default(), Vec::new());
    for target in found {
        let (scope, path) = (&target.scope, &target.path);
        let named = configs.plugin_packages(scope, Some(path));
        let needs_prettier = configs.needs_prettier(scope, Some(path));
        // With `svelte = false`, nothing does the Svelte plugin's job, so it isn't in use.
        let is_in_use = |it: &&[u8]| !(is_svelte_off && config::is_svelte_plugin(it));
        named
            .filter(|it| !paths::is_absolute(&paths::package_of(it)))
            .chain(configs.missing_plugins(scope, Some(path)))
            .filter(is_in_use)
            .for_each(|it| plugins.add(&paths::package_of(it), needs_prettier));
        nested.extend(configs.config_file_path(scope).map(to_relative));
    }
    (plugins.not_supported).retain(|it| !plugins.for_languages.contains(it));
    let mut nested = sorted(nested);
    nested.retain(|it| Some(it) != file.as_ref());
    // Prettier loads every plugin listed in a file's config, so all of them have to stay installed.
    let for_files = files.handed_over.iter().flat_map(|(_, target)| {
        let named = configs.plugin_packages(&target.scope, Some(&target.path));
        std::iter::once(&b"prettier"[..]).chain(named)
    });
    // More files go to Prettier once everything is installed.
    let listed = plugins.built_in.iter().chain(&plugins.for_languages);
    let all = std::iter::once(&b"prettier"[..]).chain(listed.map(|it| &it[..]));
    let for_files = for_files.chain(all.filter(|_| !files.not_installed.is_empty()));
    let for_files = sorted(for_files.map(|it| paths::package_of(it).to_vec()).collect());
    // It may import any other plugin.
    let has_local_plugin = for_files.iter().any(|it| {
        it.starts_with(b".")
            || it.starts_with(b"file:")
            || paths::is_absolute(it)
            || fs::is_file(&paths::resolve(cwd, it))
    });
    let mut by_prettier = Kinds::default();
    (files.handed_over.iter()).for_each(|it| by_prettier.add(&it.1.path));
    let mut not_formatted = Kinds::default();
    (files.others.iter()).for_each(|it| not_formatted.add_ending(it.0, it.1));

    // Resolving each file's options is what fills in `unsupported_options`.
    let mut failure = Guarded::new(None);
    pool.for_each(files.formatted.len(), 16, &|at| {
        let target = files.formatted[at].1;
        if let Err(error) = configs.options_for(&target.scope, &target.path) {
            failure.lock().get_or_insert(error);
        }
    });
    if let Some(error) = failure.get_mut().take() {
        return Err(error);
    }
    let options = sorted(std::mem::take(&mut *configs.unsupported_options.lock()));
    let mut notes = std::mem::take(&mut *configs.warnings.lock());
    notes.extend(configs.note().map(<[u8]>::to_vec));
    if is_svelte_off {
        notes.push(b"Svelte files are not formatted (svelte = false)".to_vec());
    } else if configs.turns_svelte_off_for_some(&own, cwd) {
        notes.push(b"Some Svelte files are not formatted (svelte = false in an override)".to_vec());
    }
    notes.extend(configs.classes.note());

    let loaded = modules.packages();
    let is_not_supported = |name: &[u8]| plugins.not_supported.iter().any(|it| it == name);
    let packages = Packages::new(
        cwd,
        &|name| is_for_formatting(name) && !is_not_supported(name),
        &|name| {
            let is_for_files = for_files.iter().any(|it| split_package_name(it).0 == name)
                || has_local_plugin && is_prettier_plugin(name);
            let is_missing =
                (is_for_files || is_not_supported(name)) && config::is_missing_plugin(name);
            if files.left_for_plugins > 0 && (name == b"prettier" || is_missing) {
                Some(Need::SkippedFiles)
            } else if is_for_files {
                Some(Need::Files)
            } else if let Some(file) = &file {
                let provides_tailwind = name == b"prettier-plugin-tailwindcss"
                    && configs.classes.uses_bundled_tailwind();
                (provides_tailwind || loaded.iter().any(|it| it == name))
                    .then(|| Need::Configuration(file.clone()))
            } else {
                (is_oxfmt && matches!(name, b"oxfmt" | b"vite-plus")).then_some(Need::Defaults)
            }
        },
    );
    let not_installed = sorted(files.not_installed.iter().map(|it| it.to_vec()).collect());
    let kind: &[u8] = match (&file, is_oxfmt) {
        (None, false) => b"none",
        (_, true) => b"oxfmt",
        (Some(_), false) => b"prettier",
    };

    let mut out = Vec::new();
    if how.as_json {
        let number = |count: usize| Json::Number(count as f64);
        let report = object(vec![
            (
                b"config",
                object(vec![
                    (b"path", file.as_ref().map_or(Json::Null, |it| text(it))),
                    (b"kind", text(kind)),
                    (b"nested", texts(&nested)),
                    (b"editorconfig", Json::Bool(own.has_editorconfig())),
                    (b"bunfig", configs.bunfig().map_or(Json::Null, text)),
                ]),
            ),
            (
                b"files",
                object(vec![
                    (b"formatted", number(files.formatted.len())),
                    (b"by_prettier", by_prettier.json()),
                    (b"not_formatted", not_formatted.json()),
                    (b"left_for_plugins", number(files.left_for_plugins)),
                ]),
            ),
            (
                b"plugins",
                object(vec![
                    (b"built_in", texts(&plugins.built_in)),
                    (b"by_prettier", texts(&plugins.for_languages)),
                    (b"not_supported", texts(&plugins.not_supported)),
                    (b"not_installed", texts(&not_installed)),
                ]),
            ),
            (b"options_not_supported", texts(&options)),
            (b"packages", packages.json()),
            (b"notes", texts(&notes)),
        ]);
        write_indented(&mut out, &report, 0);
        out.push(b'\n');
        return Ok(out);
    }

    let colors = how.colors;
    match (&file, configs.flavor()) {
        (Some(file), _) => {
            let kind = if is_oxfmt {
                "oxfmt config"
            } else {
                "Prettier config"
            };
            pretty!(
                &mut out,
                colors,
                "Using <b>{}<r> <d>({})<r>\n",
                BStr::new(file),
                kind
            );
        }
        (None, Flavor::Prettier) if configs.bunfig().is_some() => {}
        (None, Flavor::Prettier) => out.extend_from_slice(
            b"No Prettier or oxfmt config found. Bun formats like Prettier by default.\n",
        ),
        (None, Flavor::Oxfmt) => {
            out.extend_from_slice(b"No config file found. Using oxfmt's defaults.\n");
        }
    }
    if let Some(bunfig) = configs.bunfig() {
        let what = match file.is_none() && !is_oxfmt {
            true => "[fmt], on top of Prettier's defaults",
            false => "[fmt]",
        };
        pretty!(
            &mut out,
            colors,
            "Using <b>{}<r> <d>({})<r>\n",
            BStr::new(bunfig),
            what
        );
    }
    if !nested.is_empty() {
        pretty!(
            &mut out,
            colors,
            "<d>Also {}<r>\n",
            BStr::new(&nested.join(&b", "[..]))
        );
    }
    if own.has_editorconfig() {
        pretty!(&mut out, colors, "<d>Also .editorconfig<r>\n");
    }
    out.push(b'\n');
    let noun = |count: usize, one: &'static str, many: &'static str| match count {
        1 => one,
        _ => many,
    };
    let formatted = files.formatted.len();
    let what = noun(
        formatted,
        "file is formatted natively",
        "files are formatted natively",
    );
    write_count(&mut out, colors, formatted, what);
    if by_prettier.count() > 0 {
        let what = noun(by_prettier.count(), "file goes", "files go");
        let what = format!(
            "{what} to your installed Prettier: {}",
            by_prettier.summary()
        );
        write_count(&mut out, colors, by_prettier.count(), &what);
    }
    if not_formatted.count() > 0 {
        let what = noun(not_formatted.count(), "file", "files");
        let what = format!("{what} cannot be formatted: {}", not_formatted.summary());
        write_count(&mut out, colors, not_formatted.count(), &what);
    }
    if files.left_for_plugins > 0 {
        let what = noun(files.left_for_plugins, "file is", "files are");
        let what = format!("{what} skipped because of a plugin");
        write_count(&mut out, colors, files.left_for_plugins, &what);
        let hint = "Use --allow-unsupported to format them without it";
        pretty!(&mut out, colors, "        <d>{}<r>\n", hint);
    }
    let rows: [(&str, &[Vec<u8>]); 5] = [
        ("Built-in plugins:", &plugins.built_in),
        (
            "Plugins that use your installed Prettier:",
            &plugins.for_languages,
        ),
        ("Plugins that are not supported:", &plugins.not_supported),
        ("Not installed:", &not_installed),
        ("Options that are not supported:", &options),
    ];
    for (at, (label, names)) in rows.iter().filter(|it| !it.1.is_empty()).enumerate() {
        if at == 0 {
            out.push(b'\n');
        }
        pretty!(
            &mut out,
            colors,
            "{} {}\n",
            label,
            BStr::new(&names.join(&b", "[..]))
        );
    }
    packages.write(&mut out, colors);
    if file.is_none() && !is_oxfmt && configs.bunfig().is_none() {
        out.extend_from_slice(b"\nRun bun fmt --init to add a [fmt] section to bunfig.toml\n");
    }
    write_notes(&mut out, colors, &notes);
    Ok(out)
}
