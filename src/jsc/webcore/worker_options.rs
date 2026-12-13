//! The second argument of `new Worker()`.

use core::ffi::CStr;

use bun_alloc::AllocError;
use bun_core::{SharedString, String as BunString, WTFStringImplStruct};

use super::transfer_list;
use crate::bindgen::{JsLocal, JsScope, Result};
use crate::web_worker::{Options, ResourceLimits, WorkerKind};
use crate::{JSArray, JSObject, JSString, JSValue, JsError, JsResult, MarkedList};

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(super) enum EnvSource {
    /// A copy of `process.env`.
    #[default]
    Parent,
    /// The `env` option.
    Given,
    /// `SHARE_ENV`
    Shared,
}

#[derive(Default)]
pub(super) struct Requested<'a> {
    pub(super) options: Options,
    pub(super) is_unrefed: bool,
    pub(super) preloads: Vec<BunString>,
    pub(super) worker_data: Option<JsLocal<'a>>,
    pub(super) env_source: EnvSource,
    pub(super) env: Option<Vec<[SharedString; 2]>>,
}

fn try_push<T>(list: &mut Vec<T>, item: T) -> JsResult<()> {
    list.try_reserve(1).map_err(|_| JsError::OutOfMemory)?;
    list.push(item);
    Ok(())
}

fn share(string: &WTFStringImplStruct) -> JsResult<SharedString> {
    Ok(SharedString::try_copy(string).ok_or(AllocError)?)
}

fn share_value<'a>(cx: &JsScope<'a>, string: JsLocal<'a, JSString>) -> JsResult<SharedString> {
    share(&*string.resolve(&cx.heap)?)
}

fn read_preloads<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Vec<BunString>> {
    let mut preloads = Vec::new();
    let mut add = |cx: &mut JsScope<'a>, item: JsLocal<'a>| {
        let item = item.to_js().to_bun_string(cx.global())?;
        match item.is_empty() {
            true => Ok(()),
            false => try_push(&mut preloads, item),
        }
    };
    if value.as_string().is_some() {
        add(cx, value)?;
    } else if value.downcast::<JSArray>().is_some() {
        value.try_for_each(cx, add)?;
    } else if !value.is_undefined_or_null() {
        return Err((cx.heap).error(format_args!("preload must be an array or string")));
    }
    Ok(preloads)
}

fn read_resource_limits<'a>(
    cx: &mut JsScope<'a>,
    limits: JsLocal<'a, JSObject>,
) -> JsResult<ResourceLimits> {
    let mut get = |name| -> JsResult<f64> {
        let value = limits.get_named(cx, name)?.to_js();
        Ok(if value.is_number() {
            value.as_number()
        } else {
            0.0
        })
    };
    Ok(ResourceLimits {
        max_old_generation_size: get("maxOldGenerationSizeMb")?,
        max_young_generation_size: get("maxYoungGenerationSizeMb")?,
        stack_size: get("stackSizeMb")?,
    })
}

fn read_env<'a>(
    cx: &mut JsScope<'a>,
    env: JsLocal<'a, JSObject>,
) -> JsResult<Vec<[SharedString; 2]>> {
    let (keys, mut variables) = (env.keys(cx)?, Vec::new());
    for name in keys.names() {
        let value = env.get_by_impl(cx, name)?.to_string(cx)?;
        try_push(&mut variables, [share(name)?, share_value(cx, value)?])?;
    }
    Ok(variables)
}

fn read_arguments<'a>(
    cx: &mut JsScope<'a>,
    value: Option<JsLocal<'a>>,
    name: &'static CStr,
) -> JsResult<Option<Vec<SharedString>>> {
    let is_given = |it: &JsLocal<'a>| it.downcast::<JSObject>().is_some() || it.to_boolean();
    let Some(value) = value.filter(is_given) else {
        return Ok(None);
    };
    cx.validate_array(value, name)?;
    let mut arguments = Vec::new();
    value.try_for_each(cx, |cx, item| {
        let item = item.call_string_constructor(cx)?;
        try_push(&mut arguments, share_value(cx, item)?)
    })?;
    Ok(Some(arguments))
}

impl<'a> Requested<'a> {
    pub(super) fn read(
        cx: &mut JsScope<'a>,
        object: JsLocal<'a, JSObject>,
        kind: WorkerKind,
        transfer_list: MarkedList<'_, JsLocal<'a, JSObject>>,
    ) -> Result<'a, Self> {
        let mut this = Self::default();
        let get = |cx: &mut JsScope<'a>, name| object.get_named_if_exists(cx, name);

        if let Some(name) = get(cx, "name")?.and_then(JsLocal::as_string)
            && !name.is_empty()
        {
            this.options.name = Some(share_value(cx, name)?);
        }
        this.options.mini = get(cx, "smol")?.is_some_and(JsLocal::to_boolean);
        this.is_unrefed = get(cx, "ref")?.is_some_and(|it| !it.to_boolean());
        this.options.eval_mode = get(cx, "eval")?.is_some_and(JsLocal::to_boolean);
        if kind == WorkerKind::Node
            && let Some(limits) = get(cx, "resourceLimits")?.and_then(JsLocal::downcast)
        {
            this.options.resource_limits = read_resource_limits(cx, limits)?;
        }
        if let Some(preload) = get(cx, "preload")? {
            this.preloads = read_preloads(cx, preload)?;
        }
        this.worker_data = match get(cx, "workerData")? {
            None => get(cx, "data")?,
            data => data,
        };
        if let Some(list) = get(cx, "transferList")?.filter(|it| !it.is_undefined_or_null()) {
            transfer_list::read_sequence(cx, list, transfer_list)?;
        }

        let mut shares_env = get(cx, "shareEnv")?.is_some_and(JsLocal::to_boolean);
        let env = get(cx, "env")?.filter(|it| !it.is_undefined_or_null());
        if let Some(symbol) = env.map(JsLocal::to_js).filter(|it| it.is_symbol()) {
            let key = b"nodejs.worker_threads.SHARE_ENV";
            shares_env |= symbol == JSValue::symbol_for(cx.global(), key);
        }
        if shares_env {
            this.env_source = EnvSource::Shared;
        } else {
            if env.is_some() {
                this.env_source = EnvSource::Given;
            }
            let env = match env.map(|it| it.downcast().ok_or(it)) {
                Some(Ok(env)) => Some(env),
                Some(Err(other)) => {
                    let expected = c"object or one of undefined, null, or worker_threads.SHARE_ENV";
                    let cx = cx.default_realm();
                    return Err((cx.throw_invalid_arg_type(c"options.env", expected, other)).into());
                }
                None => cx.heap.process_env_if_created(),
            };
            this.env = env.map(|it| read_env(cx, it)).transpose()?;
        }

        let argv = get(cx, "argv")?;
        this.options.argv = read_arguments(cx, argv, c"options.argv")?.unwrap_or_default();
        let exec_argv = get(cx, "execArgv")?;
        this.options.exec_argv = read_arguments(cx, exec_argv, c"options.execArgv")?;
        Ok(this)
    }
}
