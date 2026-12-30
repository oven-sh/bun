use bstr::BStr;
use bun_alloc::Arena;
use bun_aot::load::source_provider::{Failed, Loaded, ModuleName, SourceOrigin};
use bun_ast::{Loader, Loc, Log};
use bun_ptr::{ParentRef, detach_lifetime};
use std::borrow::Cow;

use super::services::{BuildContext, with_ast_scope};
use crate::ParseTask;
use crate::bun_fs as Fs;
use crate::options::Target;
use crate::parse_task::ContentsOrFd;
use crate::parse_task::parse_worker::get_code_for_parse_task;

pub(crate) fn has_before_parse_plugins(context: &BuildContext) -> bool {
    context
        .bundle()
        .plugins()
        .is_some_and(|plugins| plugins.has_on_before_parse_plugins())
}

pub(crate) fn run_before_parse(
    context: &BuildContext,
    module: ModuleName<'_>,
    loaded: Loaded,
    log: &mut Log,
) -> Result<Loaded, Failed> {
    let (contents, loader) = match &loaded {
        Loaded::Source {
            contents,
            loader,
            origin: SourceOrigin::File,
            ..
        } => (&**contents, *loader),
        // The bundler parses what `onLoad` yields as it is.
        Loaded::Source {
            origin: SourceOrigin::Plugin,
            ..
        }
        | Loaded::Deferred
        | Loaded::NotFound => return Ok(loaded),
    };
    if !has_before_parse_plugins(context) {
        return Ok(loaded);
    }

    // `get_code_for_parse_task` blames the plugin for every error that is already in its log.
    let mut plugin_log = Log::init();
    let changed = with_ast_scope(|arena| {
        let mut task = create_task(context, module, contents, loader);
        run_plugins(&mut task, contents, loader, arena, &mut plugin_log)
    });
    plugin_log.append_to(log);
    Ok(changed?.unwrap_or(loaded))
}

fn create_task(
    context: &BuildContext,
    module: ModuleName<'_>,
    contents: &[u8],
    loader: Loader,
) -> ParseTask<'static> {
    // SAFETY: the task is dropped inside `run_before_parse`, which borrows all three slices.
    let (path, namespace, contents) = unsafe {
        (
            detach_lifetime(module.path),
            detach_lifetime(module.namespace),
            detach_lifetime(contents),
        )
    };
    // SAFETY: the carrier outlives the build, and its pointer comes from a mutable reference.
    let carrier = unsafe { ParentRef::from_raw_mut(context.bundle_pointer().as_ptr()) };
    ParseTask {
        path: Fs::Path::init_with_namespace(path, namespace),
        ctx: Some(carrier),
        known_target: Target::Bun,
        contents_or_fd: ContentsOrFd::Contents(contents),
        loader: Some(loader),
        ..Default::default()
    }
}

fn run_plugins(
    task: &mut ParseTask<'static>,
    contents: &[u8],
    default_loader: Loader,
    arena: &Arena,
    log: &mut Log,
) -> Result<Option<Loaded>, Failed> {
    let mut loader = default_loader;
    let mut file_path = task.path;
    let mut from_plugin = false;
    let entry = get_code_for_parse_task(
        task,
        log,
        arena,
        &mut file_path,
        &mut loader,
        &mut from_plugin,
    );

    match entry {
        // The plugin only read the file, so the import's `type` still decides.
        Ok(entry) if loader == default_loader && *entry.contents == *contents => Ok(None),
        Ok(entry) if from_plugin => Ok(Some(Loaded::Source {
            contents: Cow::Owned(entry.contents.to_vec()),
            loader,
            origin: SourceOrigin::Plugin,
            resolve_dir: None,
        })),
        Ok(_) => Ok(None),
        Err(error) => {
            if !log.has_errors() {
                let path = BStr::new(task.path.text);
                log.add_error_fmt(
                    None,
                    Loc::EMPTY,
                    format_args!("{} in a native plugin for \"{path}\"", error.name()),
                );
            }
            Err(Failed)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::services::with_test_context;
    use super::*;

    const MODULE: ModuleName<'static> = ModuleName {
        namespace: b"file",
        path: b"/project/a.ts",
    };

    #[test]
    #[cfg_attr(miri, ignore)]
    fn build_without_native_plugins_changes_nothing() {
        with_test_context(
            |_| {},
            |context| {
                assert!(!has_before_parse_plugins(context));
                let mut log = Log::init();
                let source = Loaded::Source {
                    contents: Cow::Borrowed(b"let a;"),
                    loader: Loader::Ts,
                    origin: SourceOrigin::Plugin,
                    resolve_dir: None,
                };
                assert!(matches!(
                    run_before_parse(context, MODULE, source, &mut log),
                    Ok(Loaded::Source {
                        contents: Cow::Borrowed(b"let a;"),
                        loader: Loader::Ts,
                        origin: SourceOrigin::Plugin,
                        ..
                    })
                ));
                assert!(matches!(
                    run_before_parse(context, MODULE, Loaded::Deferred, &mut log),
                    Ok(Loaded::Deferred)
                ));
                assert!(matches!(
                    run_before_parse(context, MODULE, Loaded::NotFound, &mut log),
                    Ok(Loaded::NotFound)
                ));
                assert!(log.msgs.is_empty());
            },
        );
    }
}
