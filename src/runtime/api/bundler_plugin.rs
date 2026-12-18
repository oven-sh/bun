//! What `BundlerPlugin.ts` asks about a request, or adds to it, before it answers.

use core::ffi::c_void;
use core::ptr::NonNull;
use core::sync::atomic::{AtomicU32, Ordering};

use bun_ast::{Data, ImportKind, Kind, Location, Log, Msg};
use bun_bundler::bundle_v2::BundleV2;
use bun_bundler::bundle_v2::api::JSBundler::{Load, LoadOwner, Plugin, Resolve, With};
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, LogJsc as _};
use bun_resolver::PluginData;

use crate::api::js_bundler::js_bundler::bv2_ref;
use crate::generated_bindgen::bundler_plugin::{
    PluginLocation, PluginMessageOrText, PluginMessages, PluginResolution, PluginResolved,
};

unsafe extern "C" {
    /// Null once the request is answered or cancelled.
    safe fn JSBundlerPlugin__heldRequest(plugin: JSValue, id: u64, is_load: bool) -> *mut c_void;
    safe fn JSBundlerPlugin__releasePluginData(plugin: JSValue, build_id: u32);
}

enum Request<'r> {
    Resolve(&'r mut Resolve<'static>),
    Load(&'r mut Load<'static>),
}

impl Request<'_> {
    fn bundle(&self) -> &BundleV2<'static> {
        bv2_ref(match self {
            Request::Resolve(resolve) => resolve.bv2,
            Request::Load(load) => load.bv2,
        })
    }
}

/// `f` must not run JavaScript, which can answer the request.
fn with_request<R>(plugin: JsLocal<'_>, id: u64, f: impl FnOnce(Request<'_>) -> R) -> Option<R> {
    let held = |is_load| JSBundlerPlugin__heldRequest(plugin.to_js(), id, is_load);
    // SAFETY: a held request is the box that `dispatch` handed to this thread, and only its answer takes it back.
    let request = unsafe {
        match held(false).cast::<Resolve>().as_mut() {
            Some(resolve) => Request::Resolve(resolve),
            None => Request::Load(held(true).cast::<Load>().as_mut()?),
        }
    };
    Some(f(request))
}

fn bytes(text: Option<&bun_core::String>) -> Vec<u8> {
    text.map(bun_core::String::to_owned_slice)
        .unwrap_or_default()
}

fn data(text: Option<&bun_core::String>, location: Option<&PluginLocation>) -> Data {
    let location = location.map(|location| {
        let line_text = bytes(location.line_text.as_ref());
        // esbuild's columns start at 0. The caret is printed that far to the right.
        let mut column = location.column.unwrap_or(0.0).max(0.0);
        if !line_text.is_empty() {
            column = column.min(line_text.len() as f64);
        }
        Location {
            file: bytes(location.file.as_ref()).into(),
            namespace: bytes(location.path_namespace.as_ref()).into(),
            line_text: Some(line_text.into()),
            length: location.length.unwrap_or(0.0) as u32 as usize,
            offset: 0,
            line: location.line.unwrap_or(0.0).clamp(0.0, 1e9) as i32,
            column: (column + 1.0) as i32,
        }
    });
    Data {
        text: bytes(text).into(),
        location,
    }
}

#[optimize(size)]
fn to_log(messages: &PluginMessages) -> Log {
    let log = Log::init();
    for (kind, list) in [
        (Kind::Warn, &messages.warnings),
        (Kind::Err, &messages.errors),
    ] {
        for message in list.iter().flatten() {
            let (data, notes) = match message {
                PluginMessageOrText::Text(text) => (data(Some(text), None), Box::default()),
                PluginMessageOrText::Message(message) => (
                    data(message.text.as_ref(), message.location.as_ref()),
                    (message.notes.iter().flatten())
                        .map(|note| data(note.text.as_ref(), note.location.as_ref()))
                        .collect(),
                ),
            };
            log.add_and_count(Msg {
                kind,
                data,
                notes,
                ..Default::default()
            });
        }
    }
    log
}

/// What the `onStart` callbacks returned.
pub(crate) fn start_messages(global: &JSGlobalObject, plugin: &Plugin) -> JsResult<Log> {
    Ok(
        match JSValue::from_cell(core::ptr::from_ref(plugin)).get(global, "startMessages")? {
            Some(messages) => to_log(&PluginMessages::from_js(global, messages)?),
            None => Log::init(),
        },
    )
}

/// For a build that failed before it started. For any other, `runOnEndCallbacks` does this.
pub(crate) fn dispose(global: &JSGlobalObject, plugin: JSValue) -> JsResult<()> {
    if let Some(dispose) = plugin.get(global, "dispose")? {
        dispose.call(global, plugin, &[])?;
    }
    Ok(())
}

pub(crate) fn to_build_messages(
    cx: &mut JsScope<'_>,
    messages: &PluginMessages,
) -> JsResult<JSValue> {
    to_log(messages).to_js_array(cx.global())
}

pub(crate) fn add_messages(plugin: JsLocal<'_>, id: u64, messages: &PluginMessages) {
    let mut messages = to_log(messages).msgs.take();
    with_request(plugin, id, |request| match request {
        Request::Resolve(resolve) => resolve.messages.append(&mut messages),
        Request::Load(load) => {
            for message in &mut messages {
                let location = message.data.location.get_or_insert_default();
                if location.file.is_empty() {
                    location.file = load.owner.path().text.into();
                }
            }
            load.messages.append(&mut messages);
        }
    });
}

pub(crate) fn import_attributes(plugin: JsLocal<'_>, id: u64) -> Option<With> {
    with_request(plugin, id, |request| match request {
        Request::Resolve(resolve) => {
            let with = &resolve.import_record.with;
            (!with.is_empty()).then(|| with.clone())
        }
        Request::Load(load) => load.owner.with(),
    })?
}

pub(crate) fn is_redundant_type(plugin: JsLocal<'_>, id: u64, value: &[u8]) -> bool {
    with_request(plugin, id, |request| match request {
        Request::Resolve(_) => false,
        Request::Load(load) => load.is_redundant_type(value),
    })
    .unwrap_or_default()
}

pub(crate) fn has_framework_code(plugin: JsLocal<'_>, id: u64, path: &[u8]) -> bool {
    with_request(plugin, id, |request| {
        request.bundle().has_framework_code(path)
    })
    .unwrap_or_default()
}

pub(crate) fn note_attributes_are_read(plugin: JsLocal<'_>, id: u64) {
    with_request(plugin, id, |request| {
        if let Request::Load(load) = request {
            load.reads_attributes = true;
        }
    });
}

pub(crate) fn suffix(plugin: JsLocal<'_>, id: u64) -> Vec<u8> {
    with_request(plugin, id, |request| match request {
        Request::Resolve(_) => Vec::new(),
        Request::Load(load) => load.owner.path().ignored_suffix().to_vec(),
    })
    .unwrap_or_default()
}

/// `None` unless this is a load of an `--aot` build.
pub(crate) fn absolute_path(plugin: JsLocal<'_>, id: u64) -> Option<Vec<u8>> {
    with_request(plugin, id, |request| match request {
        Request::Load(Load {
            owner: LoadOwner::Waiter { absolute_path, .. },
            ..
        }) => Some(absolute_path.to_vec()),
        _ => None,
    })?
}

pub(crate) fn plugin_data_index(plugin: JsLocal<'_>, id: u64) -> Option<u32> {
    let PluginData(index) = with_request(plugin, id, |request| match request {
        Request::Resolve(it) => it.plugin_data(&bv2_ref(it.bv2).plugin_data),
        Request::Load(it) => it.plugin_data(),
    })??;
    Some(index)
}

/// Where the `pluginData` of the answer goes: in a free place, or else at `end`.
pub(crate) fn place_plugin_data(plugin: JsLocal<'_>, id: u64, end: u32) -> u32 {
    with_request(plugin, id, |request| {
        let data = (request.bundle().plugin_data.take_free()).unwrap_or(PluginData(end));
        match request {
            Request::Resolve(resolve) => resolve.returned_data = Some(data),
            Request::Load(load) => load.returned_data = Some(data),
        }
        data.0
    })
    .unwrap_or(end)
}

/// Bake runs one bundle at a time.
pub(crate) const BAKE_BUILD_ID: u32 = 0;

pub(crate) fn next_build_id() -> u32 {
    static NEXT: AtomicU32 = AtomicU32::new(BAKE_BUILD_ID + 1);
    // Relaxed: an id only has to be unique, and publishes no other memory.
    NEXT.fetch_add(1, Ordering::Relaxed)
}

pub(crate) fn build_id(plugin: JsLocal<'_>, id: u64) -> Option<u32> {
    with_request(plugin, id, |request| {
        (request.bundle().completion).map_or(BAKE_BUILD_ID, |it| it.build_id)
    })
}

/// For the plugins of a server, which outlast its builds.
pub(crate) fn release_plugin_data(plugin: NonNull<Plugin>, build_id: u32) {
    JSBundlerPlugin__releasePluginData(JSValue::from_cell(plugin.as_ptr()), build_id);
}

pub(crate) fn resolve(
    plugin: JsLocal<'_>,
    id: u64,
    path: &[u8],
    resolve_dir: &[u8],
    kind: u8,
) -> PluginResolution {
    let log = Log::init();
    let kind = ImportKind::from_repr(kind).unwrap_or_default();
    let resolved = with_request(plugin, id, |request| {
        let (bundle, target) = match request {
            Request::Resolve(resolve) => (resolve.bv2, resolve.import_record.original_target),
            Request::Load(load) => (load.bv2, load.owner.target()),
        };
        bv2_ref(bundle).resolve_for_plugin(target, resolve_dir, path, kind, &log)
    })
    .flatten();
    if resolved.is_none() && !log.has_errors() {
        let path = bun_core::fmt::quote(path);
        log.add_error_fmt(
            None,
            bun_ast::Loc::EMPTY,
            format_args!("Could not resolve: {path}"),
        );
    }

    let messages = log.msgs.take();
    let texts = |kind| {
        (messages.iter().filter(|message| message.kind == kind))
            .map(|message| bun_core::String::clone_utf8(&message.data.text))
            .collect()
    };
    PluginResolution {
        resolved: resolved.map(|resolved| PluginResolved {
            path: bun_core::String::clone_utf8(&resolved.path),
            path_namespace: bun_core::String::clone_utf8(&resolved.namespace),
            suffix: bun_core::String::clone_utf8(&resolved.suffix),
            external: resolved.external,
            side_effects: !resolved.is_side_effect_free,
        }),
        errors: texts(Kind::Err),
        warnings: texts(Kind::Warn),
    }
}
