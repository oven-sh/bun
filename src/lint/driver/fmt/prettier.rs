//! A bridge to the project's own Prettier, for files that need a Prettier plugin that isn't built in.
//!
//! If both Prettier and the plugins are installed, the whole file goes to `prettier.format`. That runs in the same VMs that
//! run `bun lint`'s plugins. The result is checked or written like the built-in formatter's output. It's exact, but slow.

use super::Done;
use super::cli::{Options, Precedence};
use super::config::{Configs, Scope, is_prettier_option};
use crate::run::Environment;
use crate::{fs, git, paths};
use bun_lint::js_plugin::{Host, Unformatted};
use bun_lint::linter::write_json;
use bun_lint::options::Json;

/// True if the package that `name` is, or is a file of, resolves from `directory`.
pub(crate) fn is_installed(directory: &[u8], name: &[u8]) -> bool {
    let (package, _) = bun_sema::resolve::split_package_name(name);
    paths::ancestors(directory).any(|it| {
        let package = paths::join(&paths::join(it, b"node_modules"), package);
        fs::is_file(&paths::join(&package, b"package.json"))
    })
}

/// True if Prettier's `importPlugin`, run by Bun in `cwd`, finds the plugin `name`. URLs aren't looked at.
pub(crate) fn finds_plugin(cwd: &[u8], name: &[u8]) -> bool {
    let portable = paths::from_native(name);
    let path = paths::resolve(cwd, &portable);
    let is_file = |ending: &[u8]| fs::is_file(&[&path, ending].concat());
    let is_module = |ending: &[u8]| is_file(ending) || is_file(&[b"/index", ending].concat());
    let endings: [&[u8]; 6] = [b".js", b".cjs", b".mjs", b".ts", b".cts", b".mts"];
    let is_path = name.starts_with(b".") || paths::is_absolute(&portable);
    name.starts_with(b"file:")
        || is_file(b"")
        || match is_path {
            true => is_file(b"/package.json") || endings.into_iter().any(is_module),
            false => is_installed(cwd, name),
        }
}

/// Prettier's own options among `all`.
fn prettier_options<'o>(all: impl Iterator<Item = (&'o [u8], &'o [u8])>) -> Vec<(Vec<u8>, Json)> {
    // A string's value has no quotes, so it isn't valid JSON.
    let value = |text: &[u8]| match bun_lint::json::parse(text) {
        Some(value @ (Json::Bool(_) | Json::Number(_))) => value,
        _ => Json::String(text.to_vec()),
    };
    (all.filter(|it| is_prettier_option(it.0)))
        .map(|it| (it.0.to_vec(), value(it.1)))
        .collect()
}

pub(crate) struct Prettier<'e> {
    host: Host<'e>,
    cwd: Vec<u8>,
    /// The settings shared by all files, in the shape that `formatWithPrettier` in `worker/prettier.js` reads.
    run: Vec<(Vec<u8>, Json)>,
    written_files: fs::WrittenFiles,
}

impl<'e> Prettier<'e> {
    /// `files` and `size` are the number of files that will be handed over and their total size. `threads` is `--threads`.
    pub(crate) fn new(
        environment: &'e Environment,
        options: &Options,
        (files, size): (usize, u64),
        threads: usize,
    ) -> Prettier<'e> {
        let host = Host::with_engine(environment.js_engine, &environment.cwd);
        host.expect(files, size, threads);
        let mut flags = prettier_options(options.format.iter().map(|it| (it.0, &it.1[..])));
        if !options.plugins.is_empty() {
            let plugins = options.plugins.iter().cloned().map(Json::String);
            flags.push((b"plugins".to_vec(), Json::Array(plugins.collect())));
        }
        let precedence: &[u8] = match options.config_precedence {
            Precedence::CliOverride => b"cli-override",
            Precedence::FileOverride => b"file-override",
            Precedence::PreferFile => b"prefer-file",
        };
        let reads_stdin = options.stdin_filepath.is_some() || options.formats_unnamed_stdin();
        let looks_at_stdin = reads_stdin && (options.check || options.list_different);
        let run = vec![
            (b"looksAtStdin".to_vec(), Json::Bool(looks_at_stdin)),
            (
                b"printsStdin".to_vec(),
                Json::Bool(reads_stdin && !looks_at_stdin),
            ),
            (b"debugCheck".to_vec(), Json::Bool(options.debug_check)),
            (b"usesConfig".to_vec(), Json::Bool(options.config_lookup)),
            (b"editorconfig".to_vec(), Json::Bool(options.editorconfig)),
            (b"flags".to_vec(), Json::Object(flags)),
            (b"precedence".to_vec(), Json::String(precedence.to_vec())),
        ];
        Prettier {
            host,
            cwd: environment.cwd.clone(),
            run,
            written_files: fs::WrittenFiles::default(),
        }
    }

    /// [`Host::for_each`]
    pub(crate) fn for_each(
        &self,
        count: usize,
        is_heavy: &dyn Fn(usize) -> bool,
        work: &(dyn Fn(usize) + Sync),
    ) {
        self.host.for_each(count, is_heavy, work);
    }

    /// Formats the file at `path`. With `writes`, the file is written if it changes. Returns whether it changed.
    pub(super) fn format_file(
        &self,
        (path, display_name): (&[u8], &[u8]),
        config: (&Configs, &Scope),
        writes: bool,
        only: Option<&git::Files>,
    ) -> Result<bool, Done> {
        let fail = |what: &[u8], why: &[u8]| {
            Done::Failed([what, b" file \"", display_name, b"\":\n", why].concat())
        };
        let text = git::read(only, path)
            .map_err(|error| fail(b"Unable to read", &fs::describe(&error)))?;
        let formatted = (self.format(Some(path), config, &text)).map_err(Done::NotByPrettier)?;
        if formatted == text {
            return Ok(false);
        }
        if writes {
            fs::write_atomically(&self.written_files, &self.cwd, path, &formatted)
                .map_err(|why| fail(b"Unable to write", &why))?;
        }
        Ok(true)
    }

    /// Returns Prettier's output for `text`, the contents of the file at `path` in `scope`. `path` is `None` if it has no
    /// file name.
    pub(crate) fn format(
        &self,
        path: Option<&[u8]>,
        (configs, scope): (&Configs, &Scope),
        text: &[u8],
    ) -> Result<Vec<u8>, Unformatted> {
        let mut how = self.run.clone();
        let or_null = |it: Option<&[u8]>| it.map_or(Json::Null, |it| Json::String(it.to_vec()));
        how.push((b"path".to_vec(), or_null(path)));
        how.push((b"config".to_vec(), or_null(configs.config_file_path(scope))));
        let overrides = prettier_options(configs.bunfig_overrides_for(path).into_iter());
        how.push((b"overrides".to_vec(), Json::Object(overrides)));
        let mut json = Vec::new();
        write_json(&mut json, &Json::Object(how));
        self.host.format_with_prettier(&json, text)
    }
}

/// The message to print after the file name.
pub(crate) fn describe(why: Unformatted) -> Vec<u8> {
    match why {
        Unformatted::NotInstalled => b"prettier is not installed".to_vec(),
        Unformatted::NotUtf8 => {
            b"not formatted, because Prettier replaces bytes that are not UTF-8".to_vec()
        }
        Unformatted::NoParser => b"your installed Prettier has no parser for this file".to_vec(),
        Unformatted::Unstable => b"prettier(input) !== prettier(prettier(input))".to_vec(),
        Unformatted::Changed => b"ast(input) !== ast(prettier(input))".to_vec(),
        Unformatted::Invalid(why) | Unformatted::Message(why) | Unformatted::Thrown(why) => why,
    }
}
