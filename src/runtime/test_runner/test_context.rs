//! Vitest's test context. A test shares one with its hooks, and keeps it across retries and repeats.

use core::cell::Cell;
use std::rc::Rc;

use bun_core::{EncodedSlice, String as BunString};
use bun_jsc::bindgen::{JsLocal, JsScope, JsWrapper};
use bun_jsc::{
    self as jsc, AbortSignal, CommonAbortReason, EncodedSliceJsc as _, JSFunction, JSGlobalObject, JSHostFn,
    JSPromise, JSValue, JsClass as _, JsError, JsResult, Strong, StringJsc as _, WrapperGuard, bun_string_jsc,
};
use bun_ptr::CellExt as _;
use bun_resolver::fs::FileSystem;

use super::bun_test::js_fns::Signature;
use super::bun_test::{
    BaseScope, BunTest, BunTestPtr, BunTestPtrWeak, Collector, DescribeScope, EntryData, EntryId, ExecutionEntry, Only,
    Phase, RefDataValue, ScopeId, ScopeMode, TestScheduleEntry,
};
use super::execution::{ExecutionSequence, Result as ExecutionResult};
use super::expect::Expect;
use super::expect::expect_deferred::ExpectDeferred;
use super::jest::Jest;
use super::scope_functions::{CallbackMode, FunctionKind, ParseArgumentsCfg, parse_arguments};
use super::test_context_parameter::{ContextParameter, TEXT_LEFT_OUT};
use crate::generated_bindgen::scope_functions::{CallbackOrOptions, DescriptionOrCallback};
use crate::generated_bindgen::test_context as generated;

/// Runs after an attempt's hooks, in variant order. Within a kind, the last registered runs first.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Deferred {
    /// A function `beforeEach` returned.
    Teardown,
    Fixture,
    OnTestFinished,
    OnTestFailed,
    /// The rest of an `aroundEach` hook. Everything above runs before `runTest()` resolves.
    Around,
    /// A fixture set up for an `aroundEach` hook.
    AroundFixture,
}

pub(crate) struct TestContext {
    buntest: BunTestPtrWeak,
    test: EntryId,
    /// The group and the sequence that run the test, once the sequence has called `ExecutionSequence::context()`.
    place: Cell<Option<(u32, u32)>>,
    fixtures: Cell<Vec<usize>>,
}

pub(crate) use crate::generated_bindgen::test_context::js_TestContext as js;

pub(crate) fn bound(
    global: &JSGlobalObject,
    this_value: JSValue,
    name: &'static str,
    length: u32,
    function: JSHostFn,
) -> JsResult<JSValue> {
    JSFunction::create(global, name, function, length, Default::default()).bind(
        global,
        this_value,
        &BunString::static_(name),
        f64::from(length),
        &[],
    )
}

fn ascii(global: &JSGlobalObject, text: &'static str) -> JsResult<JSValue> {
    BunString::static_(text).to_js(global)
}

/// `ascii` for a caller that can't fail.
fn latin1(global: &JSGlobalObject, text: &'static str) -> JSValue {
    EncodedSlice::latin1(text.as_bytes()).to_js(global)
}

impl TestContext {
    /// Vitest passes the context where Jest passes `done`, so a Jest-style `done()` call lands here.
    pub(crate) fn call_instance(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        Err(cx.global().throw(format_args!("done() callback is deprecated, use promise instead")))
    }

    /// Creates the context that `entry`, which is `test`, keeps. Only the test's sequence knows the `place`.
    pub(crate) fn create(
        global: &JSGlobalObject,
        buntest: &BunTestPtr,
        test: EntryId,
        entry: &ExecutionEntry,
        place: Option<(usize, usize)>,
    ) -> JSValue {
        let place = place.map(|(group_index, sequence_index)| (group_index as u32, sequence_index as u32));
        let context =
            TestContext { buntest: Rc::downgrade(buntest), test, place: Cell::new(place), fixtures: Cell::default() }
                .to_js(global);
        entry.context.set(Strong::create(context, global));
        if let Some(fixtures) = &entry.fixtures {
            js::fixtures_set_cached(context, global, fixtures.get());
        }
        context
    }

    /// Gives a `context` that a collector created to the `sequence` that now runs its test, with what only a run has.
    #[cold]
    #[optimize(size)]
    pub(crate) fn bind(
        context: JSValue,
        global: &JSGlobalObject,
        buntest: &BunTest,
        sequence: &ExecutionSequence,
        group_index: usize,
        sequence_index: usize,
    ) -> JsResult<()> {
        let Some(this) = TestContext::from_js(&context) else {
            return Ok(());
        };
        this.place.set(Some((group_index as u32, sequence_index as u32)));
        let Some(task) = js::task_get_cached(context).filter(|task| task.is_object()) else {
            return Ok(());
        };
        task.put(global, b"id", this.id(global, buntest)?);
        task.put(global, b"result", Self::result(context, global));
        Self::sync_result(context, global, buntest, sequence)
    }

    /// Vitest's `task.id`, which is empty until the test's sequence is known.
    fn id(&self, global: &JSGlobalObject, buntest: &BunTest) -> JsResult<JSValue> {
        let Some((group_index, sequence_index)) = self.place.get() else {
            return ascii(global, "");
        };
        let id = format!("{}_{}_{}", buntest.file.id, group_index, sequence_index);
        bun_string_jsc::create_utf8_for_js(global, id.as_bytes())
    }

    pub(crate) fn has_fixture(&self, definition: usize) -> bool {
        self.fixtures.with_taken(|fixtures| fixtures.contains(&definition))
    }

    pub(crate) fn add_fixture(&self, definition: usize) {
        self.fixtures.with_taken(|fixtures| fixtures.push(definition));
    }

    pub(crate) fn remove_fixture(&self, definition: usize) {
        self.fixtures.with_taken(|fixtures| fixtures.retain(|&fixture| fixture != definition));
    }

    fn of_call<'a>(global: &JSGlobalObject, this_value: JsLocal<'a>) -> JsResult<WrapperGuard<'a, TestContext>> {
        this_value.as_class_ref().ok_or_else(|| global.throw_type_error(format_args!("Expected this to be a test context")))
    }

    /// `buntest` is `self.buntest`.
    fn sequence<'a>(&self, buntest: &'a BunTest) -> Option<&'a ExecutionSequence> {
        let (group_index, sequence_index) = self.place.get()?;
        let execution = &buntest.execution;
        execution.groups().get(group_index as usize)?.sequences(execution).get(sequence_index as usize)
    }

    fn running<'a>(&self, buntest: &'a BunTest) -> Option<&'a ExecutionSequence> {
        let sequence = self.sequence(buntest)?;
        (buntest.phase.get() == Phase::Execution && sequence.has_context.get()).then_some(sequence)
    }

    /// `None` if the test isn't running.
    fn with_running<R>(&self, f: impl FnOnce(&BunTest, &ExecutionSequence) -> R) -> Option<R> {
        let buntest = self.buntest.upgrade()?;
        Some(f(&buntest, self.running(&buntest)?))
    }

    /// A context that a collector created has no place until the test starts, or if the test finished before that.
    fn throw_not_running(&self, global: &JSGlobalObject, name: &str) -> jsc::JsError {
        if self.place.get().is_none() {
            return global.throw(format_args!("Cannot call {name}() when its test is not running"));
        }
        global.throw(format_args!("Cannot call {name}() after its test has finished"))
    }

    /// Lets `expect()` attribute a call to this test even when other tests run concurrently.
    fn state_data(&self) -> Option<RefDataValue> {
        let (group_index, sequence_index) = self.place.get()?;
        self.with_running(|_, sequence| RefDataValue::Execution {
            group_index: group_index as usize,
            entry_data: Some(EntryData {
                sequence_index: sequence_index as usize,
                entry: sequence.active_entry.get(),
                attempt: sequence.attempt.get(),
            }),
        })
    }

    /// Returns false if the test isn't running.
    pub(crate) fn defer_fixture(&self, tear_down: JSValue, timeout: u32) -> bool {
        self.with_running(|buntest, sequence| {
            let when = if sequence.is_before_run_test(buntest) { Deferred::AroundFixture } else { Deferred::Fixture };
            sequence.defer(buntest, when, tear_down, timeout);
        })
        .is_some()
    }

    fn result(this_value: JSValue, global: &JSGlobalObject) -> JSValue {
        js::result_get_cached(this_value).unwrap_or_else(|| {
            let result = JSValue::create_empty_object(global, 4);
            js::result_set_cached(this_value, global, result);
            result
        })
    }

    #[optimize(size)]
    pub(crate) fn sync_result(
        this_value: JSValue,
        global: &JSGlobalObject,
        buntest: &BunTest,
        sequence: &ExecutionSequence,
    ) -> JsResult<()> {
        let (Some(result), Some(test)) = (js::result_get_cached(this_value), sequence.test(buntest)) else {
            return Ok(());
        };
        result.put(global, b"state", ascii(global, sequence.state(buntest))?);
        result.put(global, b"retryCount", JSValue::from(test.retry_count - sequence.remaining_retry_count.get()));
        result.put(global, b"repeatCount", JSValue::from(test.repeat_count - sequence.remaining_repeat_count.get()));
        Ok(())
    }

    /// For a context that a collector keeps after its test. No entry follows the last one to call `sync_result` for it.
    #[cold]
    pub(crate) fn sync_final_state(this_value: JSValue, buntest: &BunTest, sequence: &ExecutionSequence) {
        if let Some(result) = js::result_get_cached(this_value) {
            let global = jsc::virtual_machine::VirtualMachine::get().global();
            result.put(global, b"state", latin1(global, sequence.state(buntest)));
        }
    }

    pub(crate) fn record_error(
        this_value: JSValue,
        global: &JSGlobalObject,
        thrown: JSValue,
    ) -> JsResult<()> {
        let errors = match js::errors_get_cached(this_value) {
            Some(errors) => errors,
            None => {
                let errors = JSValue::create_empty_array(global, 0)?;
                js::errors_set_cached(this_value, global, errors);
                Self::result(this_value, global).put(global, b"errors", errors);
                errors
            }
        };
        let thrown = match thrown.to_error() {
            Some(thrown) => thrown,
            None if thrown.is_exception(global.vm()) => return Ok(()),
            None => thrown,
        };
        if thrown.is_object() || thrown.is_symbol() {
            return errors.push(global, thrown);
        }
        let error = JSValue::create_empty_object(global, 1);
        error.put(global, b"message", thrown.to_bun_string(global)?.into_js(global)?);
        errors.push(global, error)
    }

    pub(crate) fn abort_signal(this_value: JSValue, global: &JSGlobalObject) {
        if let Some(signal) = js::signal_get_cached(this_value).as_ref().and_then(AbortSignal::from_js) {
            signal.signal(global, CommonAbortReason::Timeout);
        }
    }

    pub(crate) fn get_task(&self, this_value: JsWrapper<'_, Self>, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.create_task(this_value.to_js(), cx.global())
    }

    /// `context.task`, for the runner. A property lookup could run an accessor that a test defined on the context.
    pub(crate) fn task_of(context: JSValue, global: &JSGlobalObject) -> JsResult<JSValue> {
        if let Some(task) = js::task_get_cached(context) {
            return Ok(task);
        }
        let Some(this) = TestContext::from_js(&context) else {
            return Ok(JSValue::UNDEFINED);
        };
        let task = this.create_task(context, global)?;
        js::task_set_cached(context, global, task);
        Ok(task)
    }

    fn create_task(&self, this_value: JSValue, global: &JSGlobalObject) -> JsResult<JSValue> {
        let Some(buntest) = self.buntest.upgrade() else {
            return Ok(JSValue::UNDEFINED);
        };
        let buntest: &BunTest = &buntest;
        let test = buntest.entry(self.test);
        let name = test.base.name.as_deref().unwrap_or(b"");

        let task = JSValue::create_empty_object(global, 16);
        task.put(global, b"id", self.id(global, buntest)?);
        task.put(global, b"type", ascii(global, "test")?);
        task.put(global, b"name", bun_string_jsc::create_utf8_for_js(global, name)?);
        put_full_names(global, task, buntest, &test.base)?;
        match self.place.get() {
            Some(_) => RunMode::scheduled(&test.base, test.base.has_callback.get()),
            None => RunMode::current(buntest, &test.base, test.base.has_callback.get()),
        }
        .put_on(task, global);
        task.put(global, b"file", suite_task(global, buntest, ScopeId::ROOT)?);
        if let Some(parent) = test.base.parent.filter(|&parent| parent != ScopeId::ROOT) {
            task.put(global, b"suite", suite_task(global, buntest, parent)?);
        }
        if test.base.mode == ScopeMode::Fails {
            task.put(global, b"fails", JSValue::TRUE);
        }
        if test.base.concurrent {
            task.put(global, b"concurrent", JSValue::TRUE);
        }
        task.put(global, b"timeout", JSValue::from(test.timeout));
        task.put(global, b"retry", JSValue::from(test.retry_count));
        task.put(global, b"repeats", JSValue::from(test.repeat_count));
        task.put(global, b"meta", JSValue::create_empty_object_with_null_prototype(global));
        task.put(global, b"annotations", Self::annotations(this_value, global)?);
        if let Some(sequence) = self.sequence(buntest) {
            task.put(global, b"result", Self::result(this_value, global));
            Self::sync_result(this_value, global, buntest, sequence)?;
        }
        task.put_non_enumerable(global, b"context", this_value);
        Ok(task)
    }

    fn annotations(this_value: JSValue, global: &JSGlobalObject) -> JsResult<JSValue> {
        if let Some(annotations) = js::annotations_get_cached(this_value) {
            return Ok(annotations);
        }
        let annotations = JSValue::create_empty_array(global, 0)?;
        js::annotations_set_cached(this_value, global, annotations);
        Ok(annotations)
    }

    pub(crate) fn get_signal(&self, this_value: JsWrapper<'_, Self>, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let (this_value, global) = (this_value.to_js(), cx.global());
        let signal = AbortSignal::create(global);
        if self.with_running(|_, sequence| sequence.result.get().is_timeout()) == Some(true) {
            js::signal_set_cached(this_value, global, signal);
            Self::abort_signal(this_value, global);
        }
        Ok(signal)
    }

    pub(crate) fn get_expect(&self, this_value: JsWrapper<'_, Self>, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let (this_value, global) = (this_value.to_js(), cx.global());
        let expect = bound(global, this_value, "expect", 1, generated::Bun__TestContext__expect)?;
        let constructor = super::expect::js::get_constructor(global);
        jsc::cpp::Bun__JSValue__setPrototypeDirect(expect, constructor, global)?;
        expect.put(global, b"assertions", bound(global, this_value, "assertions", 1, generated::Bun__TestContext__assertions)?);
        expect.put(global, b"hasAssertions", bound(global, this_value, "hasAssertions", 0, generated::Bun__TestContext__hasAssertions)?);
        expect.put(global, b"getState", bound(global, this_value, "getState", 0, generated::Bun__TestContext__getState)?);
        expect.put(global, b"setState", bound(global, this_value, "setState", 1, generated::Bun__TestContext__setState)?);
        expect.put(global, b"soft", bound(global, this_value, "soft", 1, generated::Bun__TestContext__soft)?);
        expect.put(global, b"poll", bound(global, this_value, "poll", 1, generated::Bun__TestContext__poll)?);
        Ok(expect)
    }

    pub(crate) fn get_skip(&self, this_value: JsWrapper<'_, Self>, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        bound(cx.global(), this_value.to_js(), "skip", 2, generated::Bun__TestContext__skip)
    }

    pub(crate) fn get_on_test_finished(&self, this_value: JsWrapper<'_, Self>, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        Self::defer_hook_function(cx.global(), this_value.to_js(), "onTestFinished", false)
    }

    pub(crate) fn get_on_test_failed(&self, this_value: JsWrapper<'_, Self>, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        Self::defer_hook_function(cx.global(), this_value.to_js(), "onTestFailed", true)
    }

    pub(crate) fn get_annotate(&self, this_value: JsWrapper<'_, Self>, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        bound(cx.global(), this_value.to_js(), "annotate", 3, generated::Bun__TestContext__annotate)
    }

    fn defer_hook_function(
        global: &JSGlobalObject,
        this_value: JSValue,
        name: &'static str,
        only_if_failed: bool,
    ) -> JsResult<JSValue> {
        JSFunction::create(global, name, generated::Bun__TestContext__deferHook, 2, Default::default()).bind(
            global,
            this_value,
            &BunString::static_(name),
            2.0,
            &[JSValue::from(only_if_failed)],
        )
    }

    #[optimize(size)]
    fn defer_call<'a>(
        global: &JSGlobalObject,
        this_value: JsLocal<'a>,
        (first, second, third): (DescriptionOrCallback<'a>, CallbackOrOptions<'a>, CallbackOrOptions<'a>),
        when: Deferred,
        name: &'static str,
        signature: &'static [u8],
    ) -> JsResult<()> {
        let args = parse_arguments(
            global,
            (first, JsLocal::UNDEFINED),
            second,
            third,
            Signature::Str(signature),
            ParseArgumentsCfg {
                callback: CallbackMode::Require,
                kind: FunctionKind::VitestHook,
                inherited: Default::default(),
            },
        )?;
        let this = Self::of_call(global, this_value)?;
        this.with_running(|buntest, sequence| {
            if let Some(callback) = args.callback {
                sequence.defer(buntest, when, callback, args.options.timeout);
            }
        })
        .ok_or_else(|| this.throw_not_running(global, name))
    }
}

#[optimize(size)]
pub(crate) fn expect(cx: &mut JsScope<'_>, this_value: JsLocal<'_>, received: JsLocal<'_>, message: JsLocal<'_>) -> JsResult<JSValue> {
    let global = cx.global();
    let state = TestContext::of_call(global, this_value)?.state_data();
    Expect::call_in(global, received.to_js(), message.to_js(), state)
}

#[optimize(size)]
pub(crate) fn soft(cx: &mut JsScope<'_>, this_value: JsLocal<'_>, received: JsLocal<'_>, message: JsLocal<'_>) -> JsResult<JSValue> {
    let global = cx.global();
    let state = TestContext::of_call(global, this_value)?.state_data();
    Expect::soft_in(global, received.to_js(), message.to_js(), state)
}

#[optimize(size)]
pub(crate) fn poll(cx: &mut JsScope<'_>, this_value: JsLocal<'_>, callback: JsLocal<'_>, options: JsLocal<'_>) -> JsResult<JSValue> {
    let global = cx.global();
    let state = TestContext::of_call(global, this_value)?.state_data();
    Expect::poll_in(global, callback.to_js(), options.to_js(), state)
}

#[optimize(size)]
pub(crate) fn assertions(cx: &mut JsScope<'_>, this_value: JsLocal<'_>, count: JsLocal<'_>) -> JsResult<()> {
    let global = cx.global();
    let state = TestContext::of_call(global, this_value)?.state_data();
    Expect::assertions_in(global, count.to_js(), state)
}

#[optimize(size)]
pub(crate) fn has_assertions(cx: &mut JsScope<'_>, this_value: JsLocal<'_>) -> JsResult<()> {
    let global = cx.global();
    let state = TestContext::of_call(global, this_value)?.state_data();
    Expect::has_assertions_in(global, state)
}

#[optimize(size)]
pub(crate) fn get_state(cx: &mut JsScope<'_>, this_value: JsLocal<'_>) -> JsResult<JSValue> {
    let global = cx.global();
    let state = TestContext::of_call(global, this_value)?.state_data();
    Expect::get_state_in(global, state)
}

#[optimize(size)]
pub(crate) fn set_state(cx: &mut JsScope<'_>, this_value: JsLocal<'_>, state_to_merge: JsLocal<'_>) -> JsResult<()> {
    let global = cx.global();
    let state = TestContext::of_call(global, this_value)?.state_data();
    Expect::set_state_in(global, state_to_merge.to_js(), state)
}

/// `skip(note?)` or `skip(condition, note?)`. As in Vitest, only a literal `false` condition doesn't skip.
#[optimize(size)]
pub(crate) fn skip(
    cx: &mut JsScope<'_>,
    this_value: JsLocal<'_>,
    condition: JsLocal<'_>,
    note: JsLocal<'_>,
) -> JsResult<()> {
    let (global, condition, note) = (cx.global(), condition.to_js(), note.to_js());
    if condition == JSValue::FALSE {
        return Ok(());
    }
    let this = TestContext::of_call(global, this_value)?;
    let this_value = this_value.to_js();
    this.with_running(|buntest, sequence| {
        sequence.result.set(ExecutionResult::Skip);
        let result = TestContext::result(this_value, global);
        result.put(global, b"pending", JSValue::TRUE);
        let note = if condition.is_string() { condition } else { note };
        if !note.is_undefined() {
            result.put(global, b"note", note);
        }
        TestContext::sync_result(this_value, global, buntest, sequence)?;
        Err(global.throw(format_args!("test is skipped; abort execution")))
    })
    .unwrap_or_else(|| Err(this.throw_not_running(global, "skip")))
}

pub(crate) fn defer_hook<'a>(
    cx: &mut JsScope<'a>,
    this_value: JsLocal<'a>,
    only_if_failed: bool,
    first: DescriptionOrCallback<'a>,
    second: CallbackOrOptions<'a>,
    third: CallbackOrOptions<'a>,
) -> JsResult<()> {
    let arguments = (first, second, third);
    if only_if_failed {
        TestContext::defer_call(cx.global(), this_value, arguments, Deferred::OnTestFailed, "onTestFailed", b"onTestFailed()")
    } else {
        TestContext::defer_call(cx.global(), this_value, arguments, Deferred::OnTestFinished, "onTestFinished", b"onTestFinished()")
    }
}

#[optimize(size)]
pub(crate) fn annotate(
    cx: &mut JsScope<'_>,
    this_value: JsLocal<'_>,
    message: JsLocal<'_>,
    kind: JsLocal<'_>,
    attachment: JsLocal<'_>,
) -> JsResult<JSValue> {
    let global = cx.global();
    let (message, kind, attachment) = (message.to_js(), kind.to_js(), attachment.to_js());
    let this = TestContext::of_call(global, this_value)?;
    let this_value = this_value.to_js();
    if this.with_running(|_, _| ()).is_none() {
        return Err(this.throw_not_running(global, "annotate"));
    }
    let (kind, attachment) = if kind.is_object() { (JSValue::UNDEFINED, kind) } else { (kind, attachment) };
    let annotation = JSValue::create_empty_object(global, 3);
    annotation.put(global, b"message", message);
    annotation.put(global, b"type", if kind.is_undefined() { ascii(global, "notice")? } else { kind });
    if !attachment.is_undefined() {
        annotation.put(global, b"attachment", attachment);
    }
    TestContext::annotations(this_value, global)?.push(global, annotation)?;
    Ok(JSPromise::resolved_promise_value(global, annotation))
}

/// `TestRunner.getCurrentTest()`: the running test's `task`. In a concurrent group, only while the test's callback is on the stack.
#[optimize(size)]
pub(crate) fn get_current_test(cx: &mut JsScope<'_>) -> JsResult<JSValue> {
    let global = cx.global();
    let Some(buntest) = super::bun_test::clone_active_strong() else {
        return Ok(JSValue::UNDEFINED);
    };
    let running = match buntest.get_current_state_data() {
        RefDataValue::Execution { group_index, entry_data: None } => {
            RefDataValue::Execution { group_index, entry_data: buntest.execution.on_stack.get() }
        }
        running => running,
    };
    let (RefDataValue::Execution { group_index, entry_data: Some(entry_data) }, Some((sequence, _))) =
        (running, buntest.execution.get_current_and_valid_execution_sequence(&running))
    else {
        return Ok(JSValue::UNDEFINED);
    };
    match sequence.context(global, &buntest, group_index, entry_data.sequence_index)? {
        Some(context) => TestContext::task_of(context, global),
        None => Ok(JSValue::UNDEFINED),
    }
}

/// `TestRunner.getCurrentSuite()`: the collector of the `describe` whose callback is running, else the file's.
#[optimize(size)]
pub(crate) fn get_current_suite(cx: &mut JsScope<'_>) -> JsResult<JSValue> {
    let global = cx.global();
    let active = super::bun_test::clone_active_strong().filter(|_| !global.bun_vm().is_in_preload.get());
    let Some(buntest) = active else {
        return Err(global.throw(format_args!("Cannot use TestRunner.getCurrentSuite() outside of a test file.")));
    };
    let scope = match buntest.phase.get() {
        Phase::Collection => buntest.collection.active_scope.get(),
        Phase::Execution | Phase::Done => ScopeId::ROOT,
    };
    if buntest.phase.get() == Phase::Execution && buntest.scope(scope).collector.get().is_none() {
        // A test from "bun:test" has no context yet, and one that the collector makes for it is of no sequence.
        super::execution::Execution::bind_running_tests(&buntest, global)?;
    }
    collector(global, &buntest, scope)
}

/// Of Vitest's `TestRunner`, only what test code calls.
pub(crate) fn create_test_runner(global: &JSGlobalObject) -> JSValue {
    let runner = JSValue::create_empty_object(global, 2);
    runner.put(
        global,
        b"getCurrentTest",
        JSFunction::create(global, "getCurrentTest", generated::Bun__TestContext__getCurrentTest, 0, Default::default()),
    );
    runner.put(
        global,
        b"getCurrentSuite",
        JSFunction::create(global, "getCurrentSuite", generated::Bun__TestContext__getCurrentSuite, 0, Default::default()),
    );
    runner
}

/// Vitest's `SuiteCollector` of a scope, with the members that don't register anything. Cached in `DescribeScope::collector`.
/// `tasks` has the scope's tests and the collectors of its `describe`s, in the order they were registered.
#[optimize(size)]
fn collector(global: &JSGlobalObject, buntest: &BunTestPtr, scope: ScopeId) -> JsResult<JSValue> {
    if let Some(collector) = buntest.scope(scope).collector.get() {
        return Ok(collector.object.get());
    }
    let collector = create_collector(global, buntest, scope)?;
    // Not recursive, because `describe()` can nest arbitrarily deep.
    let mut unfilled = vec![scope];
    while let Some(scope) = unfilled.pop() {
        let scope = buntest.scope(scope);
        let Some(tasks) = scope.collector.get().map(|collector| &collector.tasks) else {
            continue;
        };
        let children = scope.entries.with_taken(|children| children.clone());
        for child in children {
            let task = match child {
                TestScheduleEntry::TestCallback(test) => task_of_test(global, buntest, test)?,
                TestScheduleEntry::Describe(child) => match buntest.scope(child).collector.get() {
                    Some(collector) => collector.object.get(),
                    None => {
                        unfilled.push(child);
                        create_collector(global, buntest, child)?
                    }
                },
            };
            append(global, tasks, task)?;
        }
    }
    Ok(collector)
}

#[optimize(size)]
fn create_collector(global: &JSGlobalObject, buntest: &BunTest, scope: ScopeId) -> JsResult<JSValue> {
    let scope = buntest.scope(scope);
    let object = JSValue::create_empty_object(global, 6);
    let tasks = JSValue::create_empty_array(global, 0)?;
    object.put(global, b"type", ascii(global, "collector")?);
    object.put(global, b"name", bun_string_jsc::create_utf8_for_js(global, scope.base.name.as_deref().unwrap_or(b""))?);
    RunMode::declared(&scope.base, runs_todo_scopes()).put_on(object, global);
    if scope.id != ScopeId::ROOT {
        object.put(global, b"suite", suite_task(global, buntest, scope.id)?);
    }
    object.put(global, b"file", suite_task(global, buntest, ScopeId::ROOT)?);
    object.put(global, b"tasks", tasks);
    let collector = Collector { object: Strong::create(object, global), tasks: Strong::create(tasks, global) };
    Ok(scope.collector.get_or_init(|| Box::new(collector)).object.get())
}

fn task_of_test(global: &JSGlobalObject, buntest: &BunTestPtr, test: EntryId) -> JsResult<JSValue> {
    let entry = buntest.entry(test);
    let context = entry.context.get().unwrap_or_else(|| TestContext::create(global, buntest, test, entry, None));
    TestContext::task_of(context, global)
}

/// Not `push()`, which calls a setter that a test defined for an index on `Array.prototype`.
fn append(global: &JSGlobalObject, tasks: &Strong, task: JSValue) -> JsResult<()> {
    let tasks = tasks.get();
    match u32::try_from(tasks.get_length(global)?) {
        Ok(length) if length < u32::MAX => tasks.put_index(global, length, task),
        _ => Ok(()),
    }
}

/// Adds a new `child` of a scope to the `tasks` of the scope's `collector`.
#[cold]
#[optimize(size)]
pub(crate) fn collect(
    global: &JSGlobalObject,
    buntest: &BunTestPtr,
    collector: &Collector,
    child: TestScheduleEntry,
) -> JsResult<()> {
    let task = match child {
        TestScheduleEntry::TestCallback(test) => task_of_test(global, buntest, test)?,
        TestScheduleEntry::Describe(scope) => self::collector(global, buntest, scope)?,
    };
    append(global, &collector.tasks, task)
}

/// For each scope, once the file has registered its tests. A `Suite` and a listed `task` that a collector made before
/// that have the `mode` they were declared with, and get the `current` one.
#[cold]
pub(crate) fn refresh_modes(buntest: &BunTest, scope: &DescribeScope) {
    let global = jsc::virtual_machine::VirtualMachine::get().global();
    if let Some(task) = scope.task.get() {
        RunMode::current(buntest, &scope.base, runs_todo_scopes()).put_on(task.get(), global);
    }
    if scope.collector.get().is_none() {
        return;
    }
    scope.entries.with_taken(|entries| {
        for entry in entries.iter() {
            let &TestScheduleEntry::TestCallback(test) = entry else { continue };
            let base = &buntest.entry(test).base;
            let task = buntest.entry(test).context.get().and_then(js::task_get_cached).filter(|task| task.is_object());
            if let Some(task) = task {
                RunMode::current(buntest, base, base.has_callback.get()).put_on(task, global);
            }
        }
    });
}

/// Whether `--todo` runs the tests of a `describe.todo`.
fn runs_todo_scopes() -> bool {
    Jest::runner().is_some_and(|runner| runner.run_todo)
}

/// Vitest's `mode`.
#[derive(Clone, Copy, strum::IntoStaticStr)]
#[strum(serialize_all = "lowercase")]
enum RunMode {
    Run,
    Skip,
    Only,
    Todo,
}

impl RunMode {
    /// Of a collector, and of a `Suite` or a `task` while the file registers its tests.
    /// `runs_todo`: it is `todo`, and `--todo` runs it.
    fn declared(base: &BaseScope, runs_todo: bool) -> RunMode {
        match base.mode {
            ScopeMode::Skip | ScopeMode::FilteredOut => RunMode::Skip,
            ScopeMode::Todo if !runs_todo => RunMode::Todo,
            ScopeMode::Normal | ScopeMode::Failing | ScopeMode::Fails | ScopeMode::Todo => match base.only.get() {
                Only::Yes => RunMode::Only,
                Only::No | Only::Contains => RunMode::Run,
            },
        }
    }

    /// Of a test with a sequence, which nothing left out.
    fn scheduled(base: &BaseScope, runs_todo: bool) -> RunMode {
        match Self::declared(base, runs_todo) {
            RunMode::Only => RunMode::Run,
            declared @ (RunMode::Run | RunMode::Skip | RunMode::Todo) => declared,
        }
    }

    /// Of a `Suite` or a `task`. Once the file has registered its tests, as in Vitest, `only` is "run" and what an
    /// `only` elsewhere leaves out is "skip".
    fn current(buntest: &BunTest, base: &BaseScope, runs_todo: bool) -> RunMode {
        if buntest.phase.get() == Phase::Collection {
            return Self::declared(base, runs_todo);
        }
        match Self::scheduled(base, runs_todo) {
            RunMode::Run if is_left_out_by_only(buntest, base) => RunMode::Skip,
            scheduled => scheduled,
        }
    }

    fn put_on(self, task: JSValue, global: &JSGlobalObject) {
        task.put(global, b"mode", latin1(global, self.into()));
    }
}

/// Whether `Order` doesn't schedule `base`: a scope around it contains an `only` that isn't `base` or around it.
fn is_left_out_by_only(buntest: &BunTest, base: &BaseScope) -> bool {
    let mut inner = base.only.get();
    // Not the scope of the preload scripts, which has no parent. Every file shares it, so an `only` of a file
    // before this one has marked it, and `Order` doesn't read it.
    buntest.scopes_from(base.parent).take_while(|scope| scope.base.parent.is_some()).any(|scope| {
        let outer = scope.base.only.get();
        let is_left_out = outer == Only::Contains && inner == Only::No;
        inner = outer;
        is_left_out
    })
}

fn file_name(buntest: &BunTest) -> Vec<u8> {
    bun_paths::Path::relative(FileSystem::instance().top_level_dir(), buntest.file.path).into_portable().to_vec()
}

#[optimize(size)]
fn put_full_names(
    global: &JSGlobalObject,
    task: JSValue,
    buntest: &BunTest,
    base: &BaseScope,
) -> JsResult<()> {
    let mut names: Vec<&[u8]> = Vec::new();
    names.extend(base.name.as_deref());
    names.extend(buntest.scopes_from(base.parent).filter_map(|scope| scope.base.name.as_deref()));
    names.reverse();
    task.put(global, b"fullTestName", bun_string_jsc::create_utf8_for_js(global, &names.join(&b" > "[..]))?);
    let file_name = file_name(buntest);
    names.insert(0, &file_name);
    task.put(global, b"fullName", bun_string_jsc::create_utf8_for_js(global, &names.join(&b" > "[..]))?);
    Ok(())
}

/// Vitest's `Suite` for a describe block, or its `File` for the root scope. Cached in `DescribeScope::task`.
#[optimize(size)]
pub(crate) fn suite_task(
    global: &JSGlobalObject,
    buntest: &BunTest,
    scope: ScopeId,
) -> JsResult<JSValue> {
    let scope = match buntest.scope(scope) {
        preload if preload.base.parent.is_none() => buntest.scope(ScopeId::ROOT),
        scope => scope,
    };
    if let Some(task) = scope.task.get() {
        return Ok(task.get());
    }
    let task = scope.task.get_or_init(|| Strong::create(JSValue::create_empty_object(global, 10), global)).get();
    let base = &scope.base;
    task.put(global, b"type", ascii(global, "suite")?);
    RunMode::current(buntest, base, runs_todo_scopes()).put_on(task, global);
    task.put(global, b"meta", JSValue::create_empty_object_with_null_prototype(global));
    if scope.id == ScopeId::ROOT {
        let name = bun_string_jsc::create_utf8_for_js(global, &file_name(buntest))?;
        task.put(global, b"name", name);
        task.put(global, b"fullName", name);
        task.put(global, b"filepath", bun_string_jsc::create_utf8_for_js(global, buntest.file.path)?);
        task.put(global, b"file", task);
        return Ok(task);
    }
    task.put(global, b"name", bun_string_jsc::create_utf8_for_js(global, base.name.as_deref().unwrap_or(b""))?);
    put_full_names(global, task, buntest, base)?;
    task.put(global, b"file", suite_task(global, buntest, ScopeId::ROOT)?);
    if let Some(parent) = base.parent.filter(|&parent| parent != ScopeId::ROOT) {
        task.put(global, b"suite", suite_task(global, buntest, parent)?);
    }
    Ok(task)
}

/// Rejects rather than throws, so the report shows the error's own stack and not the `throw` site's.
pub(crate) fn reject_with_this(cx: &mut JsScope<'_>, this_value: JsLocal<'_>) -> JSValue {
    JSPromise::rejected_promise(cx.global(), this_value.to_js()).to_js()
}

/// Only an extended `test`'s hooks have fixtures. Any other callback that destructures one fails when the hook runs.
/// `context_index` is 1 for `aroundAll`, whose first parameter is `runSuite`.
pub(crate) fn suite_hook(
    global: &JSGlobalObject,
    name: &str,
    callback: JSValue,
    context_index: usize,
    has_fixtures: bool,
) -> JsResult<(JSValue, ContextParameter)> {
    let (ordinal, hint) = if context_index == 0 {
        ("first", format!("The suite is the second argument: {name}(({{}}, suite) => {{}})"))
    } else {
        ("second", format!("The suite is the third argument: {name}((runSuite, {{}}, suite) => {{}})"))
    };
    let parameter = match parameter_at_registration(global, callback, context_index)? {
        Ok(parameter) => parameter,
        Err(rejecting) => return Ok((rejecting, ContextParameter::Absent)),
    };
    let error = match &parameter {
        ContextParameter::Absent => return Ok((callback, parameter)),
        ContextParameter::TextLeftOut if !has_fixtures => return Ok((callback, parameter)),
        ContextParameter::TextLeftOut => global.create_error_instance(format_args!("{name}(): {TEXT_LEFT_OUT}")),
        ContextParameter::Properties(names) if has_fixtures || names.is_empty() => return Ok((callback, parameter)),
        ContextParameter::Properties(names) => {
            let names: Vec<_> = names.iter().map(|name| format!("\"{}\"", bstr::BStr::new(name))).collect();
            global.create_error_instance(format_args!(
                "{name}() has no fixtures for its callback, which destructures {}. {hint}",
                names.join(", "),
            ))
        }
        ContextParameter::RestProperty => global.create_error_instance(format_args!(
            "{name}() has no fixtures for its callback, which destructures a rest property. {hint}",
        )),
        ContextParameter::Other(Some(parameter)) => global.create_error_instance(format_args!(
            "{name}() expects the {ordinal} parameter of its callback to be an object destructuring pattern, received \"{}\". {hint}",
            bstr::BStr::new(parameter),
        )),
        ContextParameter::Other(None) => global.create_error_instance(format_args!(
            "{name}() expects the {ordinal} parameter of its callback to be an object destructuring pattern. {hint}",
        )),
    };
    Ok((rejecting(global, error)?, ContextParameter::Absent))
}

/// `Err` is a callback to register in place of `callback`. It rejects with what `toString()` threw, which Vitest reports when the callback runs.
pub(crate) fn parameter_at_registration(
    global: &JSGlobalObject,
    callback: JSValue,
    index: usize,
) -> JsResult<Result<ContextParameter, JSValue>> {
    match ContextParameter::of(global, callback, index) {
        Ok(parameter) => Ok(Ok(parameter)),
        Err(JsError::Thrown) if !global.has_pending_termination_exception() => {
            let exception = global.take_exception(JsError::Thrown);
            rejecting(global, exception.to_error().unwrap_or(exception)).map(Err)
        }
        Err(error) => Err(error),
    }
}

pub(crate) fn rejecting(global: &JSGlobalObject, error: JSValue) -> JsResult<JSValue> {
    JSFunction::create(global, "", generated::Bun__TestContext__rejectWithThis, 0, Default::default()).bind(
        global,
        error,
        &BunString::static_(""),
        0.0,
        // Never read. Holding the call site keeps GC from flattening `error`'s stack frames before it's reported.
        &[ExpectDeferred::capture_call_site(global)],
    )
}
