//! Every macro runs on one thread, in a VM of its own. The thread that parses sleeps until it answers.

use core::ptr::NonNull;
use std::sync::OnceLock;
use std::sync::mpsc::{SyncSender, sync_channel};

use bun_ast::{E, Expr, ExprData, ExprNodeList, G, Loc, ToJSError};
use bun_ast::{Log, Range, Source};
use bun_bundler::entry_points::MacroEntryPoint;
use bun_bundler::transpiler::ParserHost;
use bun_collections::{HashMap, VecExt};
use bun_core::Output;
use bun_core::strings;
use bun_dotenv::Loader as DotEnvLoader;
use bun_event_loop::{BoxedTask, ContextId, Task, TaskTag, task_tag};
use bun_options_types::schema::api::TransformOptions;

use crate::Error;

use crate::expr_jsc::ExprJsc;
use crate::generated_bindgen::macros::Bun__Macro__onSettled;
use bun_jsc::ConsoleObject::formatter::Tag;
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::js_promise::Status;
use bun_jsc::js_property_iterator::JSPropertyIteratorOptions;
use bun_jsc::virtual_machine::{
    ErrorOrigin, InitOptions as VirtualMachineInitOptions, VirtualMachine, VmThread, runtime_hooks,
};
use bun_jsc::{
    self as jsc, JSArrayIterator, JSPropertyIterator, JSValue, JsError, ModuleLoader, Strong,
    VmHandle, WebCore,
};
use bun_jsc::{BuildMessage, ResolveMessage};

const NAMESPACE_WITH_COLON: &[u8] = b"macro:";

fn is_macro_path(str: &[u8]) -> bool {
    strings::has_prefix(str, NAMESPACE_WITH_COLON)
}

#[inline(never)] // --trim cuts macros at the call.
fn call_macro(
    host: &mut ParserHost<'_, '_>,
    bump: &bun_alloc::Arena,
    import_record_path: &[u8],
    source_dir: &[u8],
    log: &Log,
    source: &Source,
    import_range: Range,
    caller: Expr,
    function_name: &[u8],
) -> crate::Result<Expr> {
    if bun_jsc::compiled_program::compiled_program()
        .is_some_and(|program| !bun_jsc::compiled_program::admits_unknown_javascript(program))
    {
        log.add_range_error(
            Some(source),
            import_range,
            b"Macros cannot be used in this executable, which only runs code that was compiled into it",
        );
        return Err(crate::Error::MacroFailed);
    }
    // A macro's entry point is text made here, with names in it from the source that imports the macro, which may be a
    // string. The engine would refuse it, but nothing catches that rejection.
    if bun_core::code_generation_from_strings() == bun_core::CodeGenerationFromStrings::Strict {
        log.add_range_error(
            Some(source),
            import_range,
            b"Macros cannot be used with --disallow-code-generation-from-strings=strict",
        );
        return Err(crate::Error::MacroFailed);
    }
    if VirtualMachine::get_or_null().is_some_and(VirtualMachine::runs_macros) {
        log.add_error(
            Some(source),
            caller.loc,
            b"A macro cannot synchronously transpile code that calls a macro: use \"await transpiler.transform()\"",
        );
        return Err(crate::Error::MacroFailed);
    }
    let import_record_path_without_macro_prefix = if is_macro_path(import_record_path) {
        &import_record_path[NAMESPACE_WITH_COLON.len()..]
    } else {
        import_record_path
    };

    debug_assert!(!is_macro_path(import_record_path_without_macro_prefix));

    let input_specifier: &[u8] = 'brk: {
        if let Some(replacement) = ModuleLoader::HardcodedModule::Alias::get(
            import_record_path,
            bun_ast::Target::Bun,
            Default::default(),
        ) {
            break 'brk replacement.path.as_bytes();
        }

        let resolver = &mut *host.resolver;
        let resolve_result = match resolver.log.redirect_to(host.resolver_log, || {
            resolver.resolve(
                source_dir,
                import_record_path_without_macro_prefix,
                bun_ast::ImportKind::Stmt,
            )
        }) {
            Ok(r) => r,
            Err(bun_resolver::Error::ModuleNotFound) => {
                log.add_resolve_error(
                    Some(source),
                    import_range,
                    format_args!(
                        "Macro \"{}\" not found",
                        bstr::BStr::new(import_record_path)
                    ),
                    import_record_path,
                    bun_ast::ImportKind::Stmt,
                    bun_ast::Error::ModuleNotFound,
                );
                return Err(crate::Error::MacroNotFound);
            }
            Err(e) => {
                log.add_range_error_fmt(
                    Some(source),
                    import_range,
                    format_args!(
                        "Could not resolve the macro \"{}\": {}",
                        bstr::BStr::new(import_record_path),
                        e.name(),
                    ),
                );
                return Err(e.into());
            }
        };
        break 'brk resolve_result.path_pair.primary.text;
    };

    let args: &[Expr] = match &caller.data {
        ExprData::ECall(call) => call.args.slice(),
        ExprData::ETemplate(_) => {
            log.add_error_fmt(
                Some(source),
                caller.loc,
                format_args!("template literal macro invocations are not supported"),
            );
            return Err(crate::Error::MacroFailed);
        }
        _ => {
            panic!("Unexpected caller type");
        }
    };

    Output::flush();

    static THREAD: OnceLock<crate::Result<VmHandle>> = OnceLock::new();
    let thread = THREAD.get_or_init(|| {
        let cli_args = TransformOptions::clone(host.options.cli_args());
        start_thread(host.env().clone_loaded(), cli_args)
    });
    let thread = thread.as_ref().map_err(|err| *err)?;

    let last_argument = host.macro_last_argument;
    match Invocation::post_and_wait(thread, input_specifier, function_name, args, last_argument) {
        Ok(nodes) => expr_from_nodes(&nodes, bump, log, caller),
        Err(Failure::Error(err)) => Err(err),
        Err(Failure::Message(text)) => {
            log.add_error(Some(source), caller.loc, text.into_bytes());
            Err(crate::Error::MacroFailed)
        }
    }
}

// `bun_bundler` cannot name JSC types, so it calls this, which is resolved at link time.
#[bun_core::define_linked(bun_bundler)]
fn __bun_call_macro(
    host: &mut ParserHost<'_, '_>,
    bump: &bun_alloc::Arena,
    import_record_path: &[u8],
    source_dir: &[u8],
    log: &Log,
    source: &Source,
    import_range: Range,
    caller: Expr,
    function_name: &[u8],
) -> Result<Expr, bun_js_parser::Error> {
    let caller_loc = caller.loc;
    bun_removable_features::call_removable_or!(
        Macros,
        ReturnDefault,
        {
            log.add_range_error(
                Some(source),
                import_range,
                b"Macros cannot be used in this executable: --trim removed them",
            );
            Err(crate::Error::MacroFailed)
        },
        call_macro,
        host,
        bump,
        import_record_path,
        source_dir,
        log,
        source,
        import_range,
        caller,
        function_name,
    )
    .map_err(|e| {
        // visit_expr only prints a fallback "This macro threw an exception" when
        // nothing was added to the log; record the specific cause here so
        // errors like ToJSError's "Cannot convert argument type to JS"
        // reach the user (03830.test.ts snapshot asserts on this).
        if e.name() != "MacroFailed" {
            log.add_error_fmt(
                Some(source),
                caller_loc,
                format_args!("The macro failed: {}", e.name()),
            );
        }
        bun_js_parser::Error::MacroFailed
    })
}

/// A part of the value that a macro returned. The first is the value itself, and a `usize` is the index of another.
enum Node {
    /// The call stays in the code.
    Caller,
    Undefined,
    Null,
    Boolean(bool),
    Number(f64),
    String(Vec<u16>),
    Array(Vec<usize>),
    Object(Vec<(Vec<u8>, usize)>),
    Blob {
        bytes: Vec<u8>,
        content_type: Vec<u8>,
    },
}

enum Failure {
    Error(Error),
    Message(String),
}

fn start_thread(env: DotEnvLoader, cli_args: TransformOptions) -> crate::Result<VmHandle> {
    let (started, has_started) = sync_channel(1);
    let options = jsc::InitializeOptions::default();
    let prepare = |vm: &VirtualMachine| vm.become_macro_vm();
    spawn_build_vm(
        bun_core::zstr!("Bun Macros"),
        env,
        cli_args,
        options,
        prepare,
        move |vm| {
            let _ = started.send(vm.map(VirtualMachine::handle));
            if let Ok(vm) = vm {
                vm.run_with_api_lock(|| {
                    loop {
                        vm.tick();
                        vm.event_loop().auto_tick_asleep();
                    }
                })
            }
        },
    )?;
    has_started.recv().expect("sent above")
}

/// Starts a thread with a VM of its own, for code that a build runs: the macros, or the bundler plugins of the
/// command line. `prepare` is called before the defines of the VM are made. `serve` gets the VM and keeps the thread.
/// An error that it gets is printed already.
pub fn spawn_build_vm(
    name: &'static bun_core::ZStr,
    mut env: DotEnvLoader,
    cli_args: TransformOptions,
    jsc_options: jsc::InitializeOptions,
    prepare: impl FnOnce(&VirtualMachine) + Send + 'static,
    serve: impl FnOnce(crate::Result<&'static VirtualMachine>) + Send + 'static,
) -> crate::Result<()> {
    let thread = std::thread::Builder::new()
        .stack_size(bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize)
        .spawn(move || {
            // LSan does not scan the JS heap, and this VM is alive when the program exits.
            bun_core::asan::disable_leak_checks_on_current_thread();
            Output::Source::configure_named_thread(name);
            Log::init().with_static(|log| {
                let vm = init_vm(log, &mut env, cli_args, jsc_options, prepare);
                if vm.is_err() {
                    let _ = log.print(Output::error_writer());
                    Output::flush();
                }
                serve(vm);
                // A VM that failed to configure still points to `log` and `env`.
                loop {
                    std::thread::park();
                }
            })
        });
    drop(thread.map_err(|_| Error::MacroLoadError)?);
    Ok(())
}

fn init_vm(
    log: &'static Log,
    env: &mut DotEnvLoader,
    mut transform_options: TransformOptions,
    jsc_options: jsc::InitializeOptions,
    prepare: impl FnOnce(&VirtualMachine),
) -> crate::Result<&'static VirtualMachine> {
    // Build-only flags about the output bundle. The module's own
    // imports must still resolve.
    transform_options.external = Vec::new();
    transform_options.packages = None;
    // A program has loaded the ones that it may load into `env`.
    transform_options.disable_default_env_files |= VirtualMachine::get_main_thread_vm().is_some();

    // JSC needs to be initialized if building from CLI
    jsc::initialize(jsc_options);

    let options = VirtualMachineInitOptions {
        transform_options,
        env_loader: Some(NonNull::from(env)),
        thread: VmThread::Auxiliary,
        ..Default::default()
    };
    let vm = VirtualMachine::init(log, options)?;
    // It has no entry point: it loads each module as a VM does after its entry point.
    vm.has_loaded.set(true);
    vm.transpiler
        .with_mut(|t| t.resolver.env_loader = NonNull::new(t.env));
    // The threads of the pool can all be waiting for this VM.
    vm.transpiler_store.enabled.set(false);
    prepare(vm);
    vm.transpiler.with_mut(|t| t.configure_defines())?;
    vm.load_extra_env();
    Ok(vm)
}

/// Why [`Invocation::advance`] has no value.
enum Interruption {
    Pending(JSValue),
    Threw(JsError),
    Failed(Failure),
}

impl From<JsError> for Interruption {
    fn from(err: JsError) -> Self {
        Interruption::Threw(err)
    }
}

impl From<Error> for Interruption {
    fn from(err: Error) -> Self {
        Interruption::Failed(Failure::Error(err))
    }
}

impl From<String> for Interruption {
    fn from(message: String) -> Self {
        Interruption::Failed(Failure::Message(message))
    }
}

pub struct Invocation {
    path: &'static [u8],
    function_name: &'static [u8],
    args: &'static [Expr],
    last_argument: Option<&'static [u8]>,
    answer: SyncSender<Result<Vec<Node>, Failure>>,
    /// `None` until the macro has been called.
    conversion: Option<Conversion>,
    /// The promise of the last [`Interruption::Pending`].
    awaited: Option<Strong>,
}

impl BoxedTask for Invocation {
    const TAG: TaskTag = task_tag::MacroInvocation;
    fn release_unrun(self: Box<Self>) {}
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

pub(crate) fn on_settled(js: &mut JsScope<'_>, _: JsLocal<'_>, invocation: *mut Invocation) {
    // SAFETY: from `Invocation::run`, and a promise settles once.
    let invocation = unsafe { bun_core::heap::take(invocation) };
    js.global()
        .bun_vm()
        .enqueue_task(Task::from_boxed(invocation));
}

impl Invocation {
    fn post_and_wait(
        vm: &VmHandle,
        path: &[u8],
        function_name: &[u8],
        args: &[Expr],
        last_argument: Option<&[u8]>,
    ) -> Result<Vec<Node>, Failure> {
        let (answer, answered) = sync_channel(1);
        // SAFETY: the macro thread reads them only before it answers, and this thread sleeps until then.
        let invocation = unsafe {
            Invocation {
                path: bun_ptr::detach_lifetime(path),
                function_name: bun_ptr::detach_lifetime(function_name),
                args: bun_ptr::detach_lifetime(args),
                last_argument: last_argument.map(|bytes| bun_ptr::detach_lifetime(bytes)),
                answer,
                conversion: None,
                awaited: None,
            }
        };
        drop(vm.post::<Invocation>(Box::new(invocation)));
        answered.recv().unwrap_or_else(|_| {
            // A macro has called `process.exit()`.
            loop {
                std::thread::park();
            }
        })
    }

    pub fn run(mut self: Box<Self>, vm: &'static VirtualMachine) {
        let answer = match self.advance(vm) {
            Ok(nodes) => Ok(nodes),
            Err(Interruption::Failed(failure)) => Err(failure),
            Err(Interruption::Threw(err)) => {
                let _ = jsc::task::report_error_or_terminate(vm.global(), err);
                Err(Failure::Error(Error::MacroFailed))
            }
            Err(Interruption::Pending(promise)) => {
                self.awaited = Some(Strong::create(promise, vm.global()));
                return promise.then(
                    vm.global(),
                    bun_core::heap::into_raw(self),
                    Bun__Macro__onSettled,
                    Bun__Macro__onSettled,
                );
            }
        };
        // The caller may exit as soon as it has the answer.
        vm.drain_microtasks();
        Output::flush();
        let _ = self.answer.send(answer);
    }

    fn advance(&mut self, vm: &'static VirtualMachine) -> Result<Vec<Node>, Interruption> {
        let settled = self.awaited.as_ref().map(Strong::get);
        if let Some(conversion) = &mut self.conversion {
            return conversion.run(vm, settled.expect("it waited"));
        }
        let Some(function) = self.load(vm, settled)? else {
            return Ok(vec![Node::Caller]);
        };
        if bun_core::env::IS_DEBUG {
            bun_core::prettyln!(
                "<r><d>[macro]<r> call <d><b>{}<r>",
                bstr::BStr::new(self.function_name)
            );
        }

        let global = vm.global();
        let mut args = Vec::with_capacity(self.args.len() + 1);
        for arg in self.args {
            let value = arg.to_js(global).map_err(|err| match err {
                ToJSError::JSError => Interruption::Threw(JsError::Thrown),
                err => Error::from(err).into(),
            })?;
            args.push(Strong::create(value, global));
        }
        if let Some(bytes) = self.last_argument {
            let value = bun_removable_features::removable_body_behind_value!(StructuredClone, {
                JSValue::deserialize(bytes, global, bun_jsc::SerializeFor::Storage)
            })?;
            args.push(Strong::create(value, global));
        }
        let args_values: Vec<JSValue> = args.iter().map(Strong::get).collect();
        let result = function.call(global, JSValue::ZERO, &args_values)?;
        self.conversion.get_or_insert_default().run(vm, result)
    }

    fn load(
        &self,
        vm: &VirtualMachine,
        settled: Option<JSValue>,
    ) -> Result<Option<JSValue>, Interruption> {
        let mut specifier = [0u8; 64];
        let mut specifier_len: u32 = 0;
        let (path, name) = (self.path, self.function_name);
        let id = MacroEntryPoint::generate_id(path, name, &mut specifier, &mut specifier_len);
        let registered = || vm.macros.get().get(&id).map(Strong::get);

        let Some(settled) = settled else {
            if let Some(function) = registered() {
                return Ok(Some(function));
            }
            let specifier = &specifier[..specifier_len as usize];
            return Err(match vm.load_macro_entry_point(path, name, specifier, id) {
                Ok(promise) => Interruption::Pending(promise.to_js()),
                Err(jsc::CrateError::JSError) => Interruption::Threw(JsError::Thrown),
                Err(err) => Error::from(err).into(),
            });
        };
        let promise = settled.as_any_promise().expect("a promise");
        if promise.status() == Status::Rejected {
            vm.unhandled_rejection(vm.global(), promise.result(vm.jsc_vm()), settled);
            return Err(Error::MacroLoadError.into());
        }
        Ok(registered())
    }
}

/// `JSValue` to [`Node`]s. It stops at a pending promise and goes on from there.
#[derive(Default)]
struct Conversion {
    nodes: Vec<Node>,
    /// Keyed by cell address. `roots` keeps every key alive so the GC can't reuse an address.
    visited: HashMap<JSValue, usize>,
    roots: Vec<Strong>,
    /// The cells that the next node stands for.
    next_cells: Vec<Strong>,
    open: Vec<Container>,
}

enum Container {
    Array {
        node: usize,
        items: JSArrayIterator<'static>,
    },
    Object {
        node: usize,
        properties: JSPropertyIterator<'static>,
        key: Vec<u8>,
    },
}

impl Conversion {
    const MAX_DEPTH: usize = 1 << 13;

    fn run(
        &mut self,
        vm: &'static VirtualMachine,
        mut value: JSValue,
    ) -> Result<Vec<Node>, Interruption> {
        loop {
            if let Some(inner) = self.visit(vm, value)? {
                value = inner;
                continue;
            }
            value = loop {
                let next = match self.open.last_mut() {
                    None => return Ok(core::mem::take(&mut self.nodes)),
                    Some(Container::Array { items, .. }) => items.next()?,
                    Some(Container::Object {
                        properties, key, ..
                    }) => properties.next()?.map(|(name, value)| {
                        *key = name.to_owned_slice();
                        value
                    }),
                };
                match next {
                    Some(value) => break value,
                    None => drop(self.open.pop()),
                }
            };
        }
    }

    /// Returns the value to visit in place of `value`, if it wraps one.
    fn visit(
        &mut self,
        vm: &'static VirtualMachine,
        value: JSValue,
    ) -> Result<Option<JSValue>, Interruption> {
        let global = vm.global();
        if self.open.len() + self.next_cells.len() > Self::MAX_DEPTH {
            return Err(
                String::from("The value returned by this macro is nested too deeply").into(),
            );
        }
        if let Some(&node) = self.visited.get(&value) {
            self.attach(node);
            return Ok(None);
        }

        let node = match Tag::get(value, global)?.tag.tag() {
            Tag::Error => {
                let _ = vm.uncaught_exception(global, value, ErrorOrigin::UncaughtException);
                return Err(Error::MacroFailed.into());
            }
            Tag::Undefined => Node::Undefined,
            Tag::Null => Node::Null,
            Tag::Boolean => Node::Boolean(value.to_boolean()),
            Tag::Integer | Tag::Double => Node::Number(value.as_number()),
            Tag::String => {
                let string = value.to_bun_string(global)?;
                // JS-sourced WTF strings are never UTF-8-tagged.
                Node::String(if string.is_utf16() {
                    string.utf16().to_vec()
                } else {
                    string.latin1().iter().map(|&b| u16::from(b)).collect()
                })
            }
            Tag::Private if value.js_type() == jsc::JSType::DOMWrapper => {
                let hooks = runtime_hooks();
                if let Some(body_blob) = (hooks.body_mixin_get_blob)(value, global)? {
                    return Ok(Some(body_blob));
                } else if let Some(blob) = value.as_class_ref::<WebCore::Blob>() {
                    Node::Blob {
                        bytes: blob.shared_view().to_vec(),
                        content_type: blob.content_type_slice().to_vec(),
                    }
                } else if value.is::<ResolveMessage>() || value.is::<BuildMessage>() {
                    let _ = vm.uncaught_exception(global, value, ErrorOrigin::UncaughtException);
                    return Err(Error::MacroFailed.into());
                } else {
                    Node::String(Vec::new())
                }
            }
            Tag::Private => Node::String(Vec::new()),
            Tag::Array => {
                let items = JSArrayIterator::init(value, global)?;
                self.next_cells.push(Strong::create(value, global));
                let node = self.add(Node::Array(Vec::new()));
                self.open.push(Container::Array { node, items });
                return Ok(None);
            }
            Tag::Object => {
                let object = value.get_object().expect("unreachable");
                // SAFETY: `roots` keeps it for as long as `self`, which owns the iterator.
                let object = unsafe { bun_ptr::detach_lifetime_ref(object) };
                let options = JSPropertyIteratorOptions::with_values();
                let properties = JSPropertyIterator::init(global, object, options)?;
                self.next_cells.push(Strong::create(value, global));
                let node = self.add(Node::Object(Vec::new()));
                self.open.push(Container::Object {
                    node,
                    properties,
                    key: Vec::new(),
                });
                return Ok(None);
            }
            Tag::Promise => {
                let promise = value.as_any_promise().expect("Unexpected promise type");
                if promise.status() == Status::Pending {
                    return Err(Interruption::Pending(value));
                }
                let result = promise.result(vm.jsc_vm());
                if promise.status() == Status::Rejected
                    || result.is_error()
                    || result.is_aggregate_error(global)
                    || result.is_exception(global.vm())
                {
                    promise.set_handled(vm.jsc_vm());
                    vm.unhandled_rejection(global, result, value);
                    return Err(Error::MacroFailed.into());
                }
                self.next_cells.push(Strong::create(value, global));
                return Ok(Some(result));
            }
            Tag::ToJSON | Tag::JSON => {
                return Err(format!(
                    "A macro cannot return a {:?}: return a simpler value, such as a string, number, array or plain object",
                    value.js_type(),
                )
                .into());
            }
            _ => {
                return Err(format!(
                    "A macro cannot return a {} ({:?}): return a simpler value, such as a string, number, array or plain object",
                    bstr::BStr::new(value.get_class_info_name().unwrap_or(b"unknown")),
                    value.js_type(),
                )
                .into());
            }
        };
        self.add(node);
        Ok(None)
    }

    fn add(&mut self, node: Node) -> usize {
        self.nodes.push(node);
        self.attach(self.nodes.len() - 1);
        self.nodes.len() - 1
    }

    fn attach(&mut self, node: usize) {
        for cell in self.next_cells.drain(..) {
            self.visited.insert(cell.get(), node);
            self.roots.push(cell);
        }
        let (parent, key) = match self.open.last_mut() {
            None => return,
            Some(Container::Array { node, .. }) => (*node, Vec::new()),
            Some(Container::Object { node, key, .. }) => (*node, core::mem::take(key)),
        };
        match &mut self.nodes[parent] {
            Node::Array(items) => items.push(node),
            Node::Object(properties) => properties.push((key, node)),
            _ => unreachable!(),
        }
    }
}

/// Containers are filled once every node has its `Expr`, because they can form cycles.
fn expr_from_nodes(
    nodes: &[Node],
    bump: &bun_alloc::Arena,
    log: &Log,
    caller: Expr,
) -> crate::Result<Expr> {
    let loc = caller.loc;
    let mut exprs = Vec::with_capacity(nodes.len());
    for node in nodes {
        exprs.push(match node {
            Node::Caller => caller,
            Node::Undefined => Expr::init(E::Undefined {}, loc),
            Node::Null => Expr::init(E::Null {}, loc),
            &Node::Boolean(value) => Expr::init(E::Boolean { value }, loc),
            &Node::Number(value) => Expr::init(E::Number::new(value), loc),
            // As UTF-16, the printer escapes it correctly.
            Node::String(text) => {
                Expr::init(E::EString::init_utf16(bump.alloc_slice_copy(text)), loc)
            }
            Node::Array(_) => Expr::init(
                E::Array {
                    items: bun_alloc::AstAlloc::vec(),
                    was_originally_macro: true,
                    ..Default::default()
                },
                loc,
            ),
            Node::Object(_) => Expr::init(
                E::Object {
                    properties: bun_alloc::AstAlloc::vec(),
                    was_originally_macro: true,
                    ..Default::default()
                },
                loc,
            ),
            Node::Blob {
                bytes,
                content_type,
            } => expr_from_blob(bytes, bump, content_type, log, loc)
                .map_err(|_| Error::MacroFailed)?,
        });
    }

    for (node, expr) in nodes.iter().zip(&exprs) {
        match (node, expr.data) {
            (Node::Array(items), ExprData::EArray(mut array)) => {
                array.items = ExprNodeList::init_capacity(items.len());
                for &item in items {
                    VecExt::append(&mut array.items, exprs[item]);
                }
            }
            (Node::Object(properties), ExprData::EObject(mut object)) => {
                object.properties = G::PropertyList::init_capacity(properties.len());
                for (key, value) in properties {
                    let key = Expr::init(E::EString::init(bump.alloc_slice_copy(key)), loc);
                    VecExt::append(
                        &mut object.properties,
                        G::Property {
                            flags: E::own_key_property_flags(&key),
                            key: Some(key),
                            value: Some(exprs[*value]),
                            ..Default::default()
                        },
                    );
                }
            }
            _ => {}
        }
    }
    Ok(exprs[0])
}

/// Lives here, not on `bun_ast::Expr`, because it parses JSON via `bun_parsers`
/// — `bun_ast` is a
/// leaf below both.
fn expr_from_blob(
    bytes: &[u8],
    bump: &bun_alloc::Arena,
    content_type: &[u8],
    log: &Log,
    loc: Loc,
) -> crate::Result<Expr> {
    use bun_ast::{E, ExprData, StoreStr as Str};

    // MIME essence: `type/subtype` with the parameters cut off.
    let essence: &[u8] = match strings::index_of_char_usize(content_type, b';') {
        Some(semicolon) => &content_type[..semicolon],
        None => content_type,
    }
    .trim_ascii();

    // `+json` is the RFC 6839 structured syntax suffix: `application/ld+json`.
    let is_json = essence.ends_with(b"/json") || essence.ends_with(b"+json");

    if is_json {
        let mut out_expr: Expr = match bun_parsers::json::parse_for_macro(bytes, log, bump) {
            Ok(e) => e,
            Err(_) => return Err(crate::Error::MacroFailed),
        };
        bun_parsers::json::set_locs(&mut out_expr, loc);
        match &mut out_expr.data {
            ExprData::EObject(obj) => obj.was_originally_macro = true,
            ExprData::EArray(arr) => arr.was_originally_macro = true,
            _ => {}
        }
        return Ok(out_expr);
    }

    let is_text_like = essence.starts_with(b"text/")
        || matches!(
            essence,
            b"application/javascript"
                | b"application/x-javascript"
                | b"application/ecmascript"
                | b"application/xml"
        );

    if is_text_like {
        let mut output = bun_core::MutableString::init_empty();
        bun_core::quote_for_json(bytes, &mut output, true)?;
        let owned = output.to_owned_slice();
        // strip the surrounding quotes; copy into the bump arena so the
        // `E.String` data outlives `owned`.
        let unquoted: &[u8] = match &owned[..] {
            [_, inner @ .., _] => inner,
            short => short,
        };
        let data = Str::new(bump.alloc_slice_copy(unquoted));
        return Ok(Expr::init(
            E::String {
                data,
                ..Default::default()
            },
            loc,
        ));
    }

    // Fallback: base64 data URL.
    let prefix = b"data:";
    let mid = b";base64,";
    let encoded_len = bun_base64::encode_len(bytes);
    let total = prefix.len() + content_type.len() + mid.len() + encoded_len;
    let buf: &mut [u8] = bump.alloc_slice_fill_copy(total, 0u8);
    let mut i = 0usize;
    buf[i..i + prefix.len()].copy_from_slice(prefix);
    i += prefix.len();
    buf[i..i + content_type.len()].copy_from_slice(content_type);
    i += content_type.len();
    buf[i..i + mid.len()].copy_from_slice(mid);
    i += mid.len();
    let n = bun_base64::encode(&mut buf[i..], bytes);
    let data = Str::new(&buf[..i + n]);
    Ok(Expr::init(
        E::String {
            data,
            ..Default::default()
        },
        loc,
    ))
}
