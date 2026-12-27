//! Events, messages, workers, URLs, headers, the performance timeline and structured clone.
#![forbid(unsafe_code)]

pub use crate::webcore_types::Blob;

#[path = "webcore/AbortController.rs"]
mod abort_controller;
pub use abort_controller::AbortController;
#[path = "webcore/AbortSignal.rs"]
mod abort_signal;
pub use abort_signal::{AbortSignal, AbortSignalRef, AbortStepsTask, PendingAbortSignal};
pub(crate) use abort_signal::{WeakAbortSignal, create_common_reason};
#[path = "webcore/active_object.rs"]
mod active_object;
pub use active_object::{ActiveObject, OwnerContext};
#[path = "webcore/BroadcastChannel.rs"]
mod broadcast_channel;
pub use broadcast_channel::{BroadcastChannel, BroadcastChannelRef, BroadcastTask};
#[path = "webcore/CloseEvent.rs"]
mod close_event;
pub use close_event::CloseEvent;
#[path = "webcore/CustomEvent.rs"]
mod custom_event;
pub use custom_event::CustomEvent;
#[path = "webcore/DomContext.rs"]
mod dom_context;
pub use dom_context::{DomContext, DomContextTask, WeakDomContext};
#[path = "webcore/DOMException.rs"]
mod dom_exception;
pub use dom_exception::{DOMException, QuotaExceededError};
#[path = "webcore/DOMURL.rs"]
pub(crate) mod dom_url;
pub use dom_url::{DOMURL, ToFileSystemPathError};
#[path = "webcore/envelope.rs"]
mod envelope;
#[path = "webcore/ErrorEvent.rs"]
mod error_event;
pub use error_event::ErrorEvent;
#[path = "webcore/Event.rs"]
mod event;
pub use crate::generated_bindgen::event::EventName;
pub use event::Event;
#[path = "webcore/EventTarget.rs"]
pub mod event_target;
pub use event_target::EventTarget;
#[path = "webcore/FetchHeaders.rs"]
pub mod fetch_headers;
pub use fetch_headers::{Headers, HeadersIterator};
#[path = "webcore/GlobalScope.rs"]
pub(crate) mod global_scope;
pub use global_scope::{GlobalScope, SqlCallback};
#[path = "webcore/HTTPHeaderName.rs"]
mod http_header_name;
pub use http_header_name::HTTPHeaderName;
#[path = "webcore/inspect.rs"]
mod inspect;
#[path = "webcore/MessageChannel.rs"]
mod message_channel;
pub use message_channel::MessageChannel;
#[path = "webcore/MessageEvent.rs"]
mod message_event;
pub use message_event::MessageEvent;
#[path = "webcore/message_pipe.rs"]
mod message_pipe;
pub use message_pipe::PipeTask;
#[path = "webcore/MessagePort.rs"]
mod message_port;
pub use message_port::{CloseEventTask, MessagePort, MessagePortRef};
#[path = "webcore/ordered.rs"]
mod ordered;
#[path = "webcore/Performance.rs"]
mod performance;
pub use performance::{Performance, PerformanceTask, PerformanceTiming};
#[path = "webcore/PerformanceEntry.rs"]
mod performance_entry;
pub use performance_entry::{
    PerformanceEntry, PerformanceEntryRef, PerformanceMark, PerformanceMeasure,
    PerformanceServerTiming,
};
#[path = "webcore/PerformanceResourceTiming.rs"]
mod performance_resource_timing;
pub use performance_resource_timing::{FetchTimes, PerformanceResourceTiming};
#[path = "webcore/PerformanceObserver.rs"]
mod performance_observer;
pub use performance_observer::{
    PerformanceObserver, PerformanceObserverEntryList, PerformanceObserverRef,
};
#[path = "webcore/reported_size.rs"]
mod reported_size;
pub use reported_size::ReportedSize;
#[path = "webcore/structured_clone.rs"]
pub mod structured_clone;
#[path = "webcore/subtle_crypto.rs"]
pub(crate) mod subtle_crypto;
pub use subtle_crypto::{CryptoKey, SubtleCrypto};

#[path = "webcore/transfer_list.rs"]
mod transfer_list;
#[path = "webcore/URLSearchParams.rs"]
mod url_search_params;
pub use url_search_params::{URLSearchParams, URLSearchParamsIterator};
#[path = "webcore/webidl.rs"]
pub mod webidl;
#[path = "webcore/Worker.rs"]
mod worker;
pub use worker::{Worker, WorkerRef};
#[path = "webcore/worker_mailbox.rs"]
mod worker_mailbox;
pub(crate) use worker_mailbox::{ErrorReport, Mailbox};
pub use worker_mailbox::{ToParentTask, ToWorkerTask};
#[path = "webcore/worker_options.rs"]
mod worker_options;
#[path = "webcore/worker_threads.rs"]
pub(crate) mod worker_threads;
