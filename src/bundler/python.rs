//! A Python module is bundled as JavaScript that loads it. See `src/runtime/python/lib/_bun_build.py`.

use crate::chunk::{QueryKind, UniqueKey};
use crate::mal_prelude::*;
use crate::options::{Loader, OutputFile, OutputFileValue, PackagesOption};
use crate::{BundleV2, Index};
use bun_ast::python::{HOST, is_generated, name_of_site};
use bun_ast::{Data, E, Expr, ImportKind, ImportRecord, Kind, Loc, Location, Log, Msg, Range};
use bun_collections::VecExt;
use bun_core::strings;
use bun_paths::fs::Path;
use bun_spawn::process::sync::{Options, SyncStdio, spawn};

pub(crate) struct Build<'a> {
    /// There is none for a program that runs in place.
    pub(crate) root: &'a [u8],
    pub(crate) bundle: &'a BundleV2<'static>,
}

/// Where a module pretends to be that has no file.
pub(crate) fn path_of(namespace: &[u8], path: &[u8], is_written: bool) -> Vec<u8> {
    if namespace == b"file" || !is_written {
        return path.to_vec();
    }
    let directory = crate::bun_fs::FileSystem::get().top_level_dir();
    let mut result = [strings::without_trailing_slash(directory), b"/"].concat();
    for &byte in [namespace, b":", path].into_iter().flatten() {
        match byte {
            b'/' | b'%' | b'?' | ..b' ' => result.extend(format!("%{byte:02X}").bytes()),
            _ => result.push(byte),
        }
    }
    result
}

/// Of the input.
pub(crate) fn item(key: &[u8], value: &[u8]) -> Vec<u8> {
    let len = |it: &[u8]| (it.len() as u32).to_le_bytes();
    [b"s", &len(key)[..], key, b"s", &len(value), value].concat()
}

fn file_with(contents: &[u8]) -> Option<bun_sys::CloseOnDrop> {
    use crate::bun_fs::{FileSystem, RealFS};
    let directory = bun_sys::Dir::open(RealFS::tmpdir_path()).ok()?;
    let mut buffer = [0; 64];
    let name = FileSystem::tmpname(b"py", &mut buffer, 0).ok()?;
    let file = bun_sys::Tmpfile::create_with_mode(directory.fd(), name, 0o600).ok()?;
    bun_sys::File::borrow(&file.file.fd())
        .write_all(contents)
        .ok()?;
    let flags = bun_sys::O::RDONLY | bun_sys::O::CLOEXEC;
    let reader = bun_sys::openat(directory.fd(), name, flags, 0).ok()?;
    Some(bun_sys::CloseOnDrop::new(reader))
}

/// An empty one stands for all packages.
fn externals(options: &crate::options::BundleOptions<'_>) -> Vec<u8> {
    let external = &options.external;
    let patterns = external.patterns[crate::options::DEFAULT_WILDCARD_PATTERNS.len()..].iter();
    let names = external.node_modules.keys().iter();
    let lines = (names.chain(external.abs_paths.keys()).map(|it| it.to_vec()))
        .chain(patterns.map(|it| [&it.prefix[..], b"*", &it.suffix].concat()))
        .chain((options.packages == PackagesOption::External).then(Vec::new));
    lines.flat_map(|it| [b"\n", &it[..]].concat()).collect()
}

fn run(
    build: &Build<'_>,
    what: &[u8],
    module: &[u8],
    input: &[u8],
    log: &mut Log,
) -> Option<Vec<u8>> {
    let options = &build.bundle.transpiler().options;
    let directory = crate::bun_fs::FileSystem::get().top_level_dir();
    let entry_points = match options.framework {
        Some(_) => vec![[directory, b"/-"].concat().into()],
        None => options.entry_points.to_vec(),
    };
    let command: [&[u8]; 10] = [
        bun_core::self_exe_path().ok()?.as_bytes(),
        b"python",
        b"-P",
        b"-Wignore",
        b"-m",
        b"_bun_build",
        what,
        build.root,
        &externals(options),
        module,
    ];
    // SAFETY: what `spawn` counts on when the child inherits the environment.
    let inherited = unsafe { bun_sys::environ() }.iter().copied();
    let inherited =
        inherited.filter(|it| !it.to_cstr().to_bytes().starts_with(b"BUN_PYTHON_PRELOAD="));
    let mut environment: Vec<_> = inherited
        .chain([c"BUN_BE_BUN=1".into()])
        .map(Some)
        .collect();
    let files = build.bundle.file_map.iter().flat_map(|it| it.map.iter());
    let files = files.flat_map(|(path, text)| match path.ends_with(b".py") {
        true => item(path, text),
        false => item(path, b""),
    });
    let input: Vec<u8> = files.chain(input.iter().copied()).collect();
    let input = match input.is_empty() {
        true => None,
        false => Some(file_with(&input).or_else(|| {
            log.add_error(None, Loc::EMPTY, b"Failed to write a temporary file");
            None
        })?),
    };
    let result = spawn(&Options {
        stdin: (input.as_ref()).map_or(SyncStdio::Ignore, |it| SyncStdio::Pipe(it.fd())),
        envp: Some(bun_core::CStrList::from_unterminated(&mut environment)),
        cwd: Box::from(directory),
        stdout: SyncStdio::Buffer,
        stderr: SyncStdio::Buffer,
        argv: [command.map(Box::from).into(), entry_points].concat(),
        ..Default::default()
    });
    let message = match result {
        Ok(Ok(result)) if result.is_ok() => return Some(result.stdout),
        Ok(Ok(result)) => result.stderr,
        _ => b"Failed to start Python".to_vec(),
    };
    let message = bstr::BStr::new(message.trim_ascii());
    log.add_error_fmt(None, Loc::EMPTY, format_args!("{message}"));
    None
}

fn message(kind: &[u8], file: &[u8], rest: &[u8], line_text: &[u8]) -> Option<Msg> {
    let (line, rest) = strings::split_once_char(rest, b'\t')?;
    let (column, text) = strings::split_once_char(rest, b'\t')?;
    let location = Location {
        file: file.into(),
        line_text: Some(line_text.into()),
        line: bun_core::fmt::parse_int(line, 10).unwrap_or(0),
        column: bun_core::fmt::parse_int(column, 10).unwrap_or(0),
        ..Default::default()
    };
    Some(Msg {
        kind: if kind == b"warn" {
            Kind::Warn
        } else {
            Kind::Err
        },
        data: Data {
            text: text.to_vec().into(),
            location: Some(location),
        },
        ..Default::default()
    })
}

/// `module` is a path, or starts with `python:`. `resolve` gets a directory, a specifier and whether it is for `require()`.
pub(crate) fn stub(
    build: &Build<'_>,
    module: &[u8],
    written: Option<&[u8]>,
    form: &[u8],
    log: &mut Log,
    mut resolve: impl FnMut(&[u8], &[u8], bool) -> Option<Vec<u8>>,
    has_load_plugin: impl Fn(&[u8]) -> bool,
) -> Option<Vec<u8>> {
    let options = &build.bundle.transpiler().options;
    let mut defined = options
        .define
        .dots
        .get(&b"python"[..])
        .into_iter()
        .flatten();
    if options.define.identifiers.contains_key(&b"Bun"[..])
        || defined.any(|it| matches!(&it.parts[..], [object, _] if **object == *b"Bun"))
        || options.loader(b".pyarchive") != Loader::File
    {
        let message = b"Python modules need Bun.python() and .pyarchive files as they are.";
        log.add_error(None, Loc::EMPTY, message);
        return None;
    }
    if module == HOST {
        return Some(b"Bun.python('', false, [], {}, 0, false);\nexport {};".to_vec());
    }
    let mut input = written.map_or_else(Vec::new, |text| item(module, text));
    if has_load_plugin(module) {
        input.extend(item(&[b"load\0\0", module].concat(), module));
    }
    loop {
        let output = run(build, form, module, &input, log)?;
        let (stub, questions) = strings::split_once(&output, b"\0\0")?;
        let fields: Vec<&[u8]> = strings::split(questions, b"\0").collect();
        let mut messages = Vec::new();
        let answer = |&[how, directory, specifier, guess]: &[&[u8]; 4]| {
            let answer = match how {
                b"load" if has_load_plugin(specifier) => specifier.to_vec(),
                b"load" => Vec::new(),
                b"error" | b"warn" => {
                    messages.extend(message(how, directory, specifier, guess));
                    return None;
                }
                b"watch" => build.bundle.watch_python(specifier)?,
                _ => resolve(directory, specifier, how == b"require")?,
            };
            (answer != guess).then(|| item(&[how, directory, specifier].join(&0), &answer))
        };
        let len = input.len();
        input.extend(fields.as_chunks().0.iter().filter_map(answer).flatten());
        if input.len() > len {
            continue;
        }
        let has_failed = messages.iter().any(|it| it.kind == Kind::Err);
        *(if has_failed {
            &mut log.errors
        } else {
            &mut log.warnings
        }) += messages.len() as u32;
        messages.into_iter().for_each(|it| log.add_msg(it));
        return (!has_failed).then(|| stub.to_vec());
    }
}

/// Running programs read it on demand.
pub(crate) fn save_archive(root: &bun_sys::Dir, file: &mut OutputFile) -> Option<()> {
    let OutputFileValue::Buffer { bytes } = &file.value else {
        return None;
    };
    let parent = bun_paths::dirname(&file.dest_path).unwrap_or(b".");
    let directory = root.make_open_path(parent, Default::default()).ok()?;
    let mut buffer = [0; 64];
    let name = crate::bun_fs::FileSystem::tmpname(b"py", &mut buffer, 0).ok()?;
    let draft = bun_sys::Tmpfile::create(directory.fd(), name).ok()?;
    bun_sys::File::borrow(&draft.file.fd())
        .write_all(bytes)
        .ok()?;
    let name = bun_paths::Path::from(bun_paths::basename(&file.dest_path));
    draft.finish(&name).ok()?;
    (file.size, file.value) = (bytes.len(), OutputFileValue::Saved(Default::default()));
    Some(())
}

pub(crate) fn has_await(stub: &[u8]) -> bool {
    stub.starts_with(b"// await")
}

pub(crate) fn machine_code(build: &Build<'_>, input: &[u8], log: &mut Log) -> Option<Vec<u8>> {
    run(build, b"code", b"", input, log)
}

impl BundleV2<'_> {
    /// When the file was written. That may have been after it was read.
    fn watch_python(&self, file: &[u8]) -> Option<Vec<u8>> {
        let watcher = self.bun_watcher.as_ref()?;
        let _ = self.should_add_watcher(file) && watcher.add_file_by_path_slow(file);
        let status = bun_sys::stat(&bun_paths::Path::from(file)).ok()?;
        let time = bun_sys::PosixStat::init(&status).mtime();
        let time = i128::from(time.sec) * 1_000_000_000 + i128::from(time.nsec);
        Some(time.to_string().into_bytes())
    }

    /// A process that Python starts needs all that the bundle has for Python, and must not run the program.
    pub(crate) fn add_host_of_python(&mut self) -> Result<(), crate::Error> {
        let loaders = self.graph.input_files.items_loader();
        let files = (0..loaders.len()).filter(|&it| loaders[it] == Loader::Python);
        let files: Vec<usize> = files.collect();
        let records = self.graph.ast.items_import_records();
        if files.iter().all(|&it| records[it].is_empty()) {
            return Ok(());
        }
        let host = match self.graph.entry_points[..] {
            [main]
                if !self.transpiler().options.code_splitting
                    && loaders[main.get() as usize] == Loader::Python =>
            {
                main.get()
            }
            _ => self.add_entry_point_that_needs(&files)?,
        };
        let key = UniqueKey {
            prefix: self.unique_key,
            kind: QueryKind::Scb,
            index: host,
        };
        let arena = self.arena();
        let sources = self.graph.input_files.items_source().iter();
        let archives = sources.filter(|it| it.path.text.ends_with(b".pyarchive"));
        let site = name_of_site(archives.map(|it| it.contents())).unwrap_or_default();
        let key = E::String::init(arena.alloc_slice_copy(format!("{site}:{key}").as_bytes()));
        let key = Expr::allocate(arena, key, Loc::EMPTY);
        let mut hashes = vec![(0, None); self.graph.input_files.len()];
        for file in files {
            let version = format!("@{:016x}", self.hash_of_imports(file, &mut hashes));
            let parts = self.graph.ast.items_parts()[file].as_slice();
            let mut stmts = parts.iter().flat_map(|part| part.stmts.slice());
            let call = stmts.find_map(|stmt| stmt.data.s_expr()?.value.data.e_call());
            let mut call = call.expect("_bun_build.py writes the call");
            let name = call.args.slice()[0].data.e_string().expect("and the name");
            let name = arena.alloc_slice_copy(&[version.as_bytes(), name.string(arena)?].concat());
            let name = Expr::allocate(
                arena,
                E::String::init_re_encode_utf8(name, arena),
                Loc::EMPTY,
            );
            call.args.slice_mut()[..2].copy_from_slice(&[name, key]);
        }
        Ok(())
    }

    /// A process can load many builds of a program. `hashes` also has the last `root` that has led to a file.
    fn hash_of_imports(&self, root: usize, hashes: &mut [(usize, Option<u64>)]) -> u64 {
        let (mut pending, mut sum) = (vec![root], 0u64);
        while let Some(file) = pending.pop() {
            if core::mem::replace(&mut hashes[file].0, root) == root {
                continue;
            }
            let source = &self.graph.input_files.items_source()[file];
            let hash = || match self.graph.input_files.items_loader()[file] {
                Loader::Python => 0,
                _ if is_generated(source.path.text) => bun_wyhash::hash(source.path.name().base),
                _ => bun_wyhash::hash(source.contents()),
            };
            sum = sum.wrapping_add(*hashes[file].1.get_or_insert_with(hash));
            let records = self.graph.ast.items_import_records()[file].iter();
            let records = records.filter(|it| it.source_index.is_valid());
            pending.extend(records.map(|it| it.source_index.get() as usize));
        }
        sum
    }

    fn add_entry_point_that_needs(&mut self, files: &[usize]) -> Result<u32, crate::Error> {
        let mut found = bun_resolver::Result::default();
        found.path_pair.primary = Path::init_with_namespace(HOST, b"python");
        let target = self.graph.ast.items_target()[files[0]];
        let host = self.enqueue_entry_item(&found, true, target, Some(Loader::Python))?;
        let host = host.ok_or(crate::Error::BuildFailed)?;
        self.graph.entry_point_original_names.put(host, b"python")?;
        self.wait_for_parse();
        let sources = self.graph.input_files.items_source();
        let ast = self.graph.ast.split_mut();
        let mut parts = ast.parts[host as usize].as_mut_slice().iter_mut();
        let part = parts.find(|it| it.stmts.slice().iter().any(|it| it.data.s_expr().is_some()));
        let part = part.expect("`stub` writes it");
        let mut records = bun_ast::import_record::List::new_in(self.graph.heap);
        for &file in files {
            part.import_record_indices.push(records.len() as u32);
            records.push(ImportRecord {
                range: Range::NONE,
                path: sources[file].path,
                kind: ImportKind::Require,
                tag: Default::default(),
                loader: None,
                source_index: Index::init(file as u32),
                original_path: sources[file].path.text,
                flags: Default::default(),
            });
        }
        ast.import_records[host as usize] = records;
        Ok(host)
    }
}
