use core::cell::Cell;
use std::collections::{LinkedList, VecDeque};

use bun_removable_features::removable_body_behind_value;

use super::event::Event;
use super::message_event::MessageEvent;
use super::message_pipe::{End, TransferredPort};
use super::message_port::MessagePort;
use super::structured_clone::{Failure, Message, Purpose, Result, TransferList, each_in, port_of};
use crate::bindgen::{self, Callable, IntoError as _, JsHeap, JsLocal, JsScope, JsWrapper};
use crate::generated_bindgen::event::EventName;
use crate::{JSArray, MarkedList, Stopped, WeakDomContext};

/// What `postMessage()` sends.
pub(super) struct Envelope {
    message: Message,
    ports: Box<[TransferredPort]>,
}

/// What becomes of the ports that the value does not refer to.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Others {
    Abandoned,
    Listed,
}

impl Envelope {
    #[inline]
    pub(super) fn new<'a>(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        transfer_list: TransferList<'_, 'a>,
    ) -> Result<Self> {
        let mut this = Self {
            message: Message::empty(),
            ports: Box::default(),
        };
        (this.message).write(cx, value, Purpose::POST_MESSAGE, transfer_list)?;
        if transfer_list.is_some() {
            let ports = each_in(transfer_list).filter_map(|it| port_of(&cx.heap, it));
            this.ports = ports
                .map(|it| MessagePort::disentangle(it, &cx.heap))
                .collect();
        }
        Ok(this)
    }

    pub(super) fn into_ports(self) -> impl Iterator<Item = TransferredPort> {
        self.ports.into_iter()
    }

    /// It has arrived, and nobody listens.
    pub(super) fn discard(self) {
        self.into_ports().for_each(TransferredPort::abandon);
    }

    pub(super) fn has_port_entangled_with(&self, end: &End) -> bool {
        self.ports.iter().any(|it| it.is_entangled_with(end))
    }

    /// The value, and the list of all ports.
    #[cold]
    fn open_with_ports<'a>(
        self,
        cx: &mut JsScope<'a>,
        context: &WeakDomContext,
        others: Others,
    ) -> Result<(JsLocal<'a>, Option<JsLocal<'a, JSArray>>)> {
        removable_body_behind_value!(MessageChannel, {
            let Self { mut message, ports } = self;
            let ports: Vec<_> = ports.into_iter().map(|it| Cell::new(Some(it))).collect();
            let result = MarkedList::scope(|objects| {
                objects.push_empty_slots(ports.len());
                let port_at = |heap: &JsHeap<'a>, index: usize| {
                    if let Some(port) = ports.get(index)?.take() {
                        let port = MessagePort::create(heap, context, port.into_end());
                        objects.set(index, port.as_value().as_value());
                    }
                    objects.get(index)
                };
                let value = message.consume(cx, Some(&port_at))?;
                let heap = &cx.heap;
                let list = (others == Others::Listed)
                    .then(|| MessageEvent::list_ports(heap, &|index| port_at(heap, index)))
                    .transpose();
                let list = list.map_err(|error| match error.is_taken_termination() {
                    true => Failure::TerminationTaken,
                    false => Failure::Thrown,
                });
                Ok((value, list?))
            });
            let left = ports.into_iter().filter_map(Cell::into_inner);
            left.for_each(TransferredPort::abandon);
            result
        })
    }

    /// The ports belong to `context`.
    #[inline]
    pub(super) fn into_value<'a>(
        mut self,
        cx: &mut JsScope<'a>,
        context: &WeakDomContext,
    ) -> Result<JsLocal<'a>> {
        if self.ports.is_empty() {
            return self.message.consume(cx, None);
        }
        Ok(self.open_with_ports(cx, context, Others::Abandoned)?.0)
    }

    /// For `message`.
    #[inline]
    pub(super) fn into_event<'a>(
        mut self,
        cx: &mut JsScope<'a>,
        context: &WeakDomContext,
    ) -> Result<JsWrapper<'a, Event>> {
        let (data, ports) = match self.ports.is_empty() {
            true => (self.message.consume(cx, None)?, None),
            false => self.open_with_ports(cx, context, Others::Listed)?,
        };
        let event = MessageEvent::create(&cx.heap, EventName::Message, data);
        ports.inspect(|&it| MessageEvent::set_ports(event, &cx.heap, it));
        Ok(event.base())
    }

    /// The value, made in the `vm` context of `wrap`. `wrapped` gets what that returns for each port.
    #[cold]
    pub(super) fn into_value_in_vm_context<'a>(
        self,
        cx: &mut JsScope<'a>,
        context: &WeakDomContext,
        wrap: JsLocal<'a, Callable>,
        wrapped: MarkedList<'_, JsLocal<'a>>,
    ) -> bindgen::Result<'a, JsLocal<'a>> {
        let Self { mut message, ports } = self;
        let first = wrapped.len();
        for port in ports {
            let port = MessagePort::create(&cx.heap, context, port.into_end());
            wrapped.push(wrap.call(cx, JsLocal::UNDEFINED, &[port.as_value().as_value()])?);
        }
        let realm = (wrap.as_value().downcast()).and_then(|it| cx.in_realm_of(it));
        let realm = &realm.expect("a function has one").heap;
        (message.consume_in_vm_context(realm, Some(&|_, index| wrapped.get(first + index))))
            .map_err(|failure| failure.into_error(realm))
    }
}

/// `catch (error)`. A termination is taken.
#[cold]
pub(super) fn caught<'a>(
    cx: &mut JsScope<'a>,
    error: bindgen::Error<'a>,
) -> core::result::Result<JsLocal<'a>, Stopped> {
    let error = error.into_js_error(cx.global());
    cx.take_termination()?;
    let value = cx.global().take_error(error);
    if value.is_termination_exception() {
        return Err(Stopped);
    }
    Ok(JsLocal::new(&cx.heap, value))
}

/// `messageerror` of a port or a channel. As in Node, its `data` is the error.
#[cold]
pub(super) fn message_error_for<'a>(
    cx: &mut JsScope<'a>,
    failure: Failure,
) -> core::result::Result<JsWrapper<'a, Event>, Stopped> {
    let error = caught(cx, failure.into_error(&cx.heap))?;
    Ok(MessageEvent::create(&cx.heap, EventName::MessageError, error).base())
}

/// It never moves more than a block to grow, and it gives back the blocks that have been read.
#[derive(Default)]
pub(super) struct Queue {
    first: VecDeque<Envelope>,
    /// None is empty, and there are none if `first` is.
    others: LinkedList<VecDeque<Envelope>>,
    len: usize,
}

impl Queue {
    const PER_BLOCK: usize = 32;

    #[inline]
    pub(super) fn is_empty(&self) -> bool {
        self.first.is_empty()
    }

    pub(super) fn len(&self) -> usize {
        self.len
    }

    #[inline]
    pub(super) fn push_back(&mut self, envelope: Envelope) {
        self.len += 1;
        let last = self.others.back_mut().unwrap_or(&mut self.first);
        if last.len() < Self::PER_BLOCK {
            return last.push_back(envelope);
        }
        let mut block = VecDeque::with_capacity(Self::PER_BLOCK);
        block.push_back(envelope);
        self.others.push_back(block);
    }

    #[inline]
    pub(super) fn pop_front(&mut self) -> Option<Envelope> {
        self.len = self.len.saturating_sub(1);
        if self.first.len() == 1
            && let Some(next) = self.others.pop_front()
        {
            return core::mem::replace(&mut self.first, next).pop_front();
        }
        self.first.pop_front()
    }

    pub(super) fn prepend(&mut self, earlier: Self) {
        if earlier.is_empty() {
            return;
        }
        let mut later = core::mem::replace(self, earlier);
        if !later.is_empty() {
            self.len += later.len;
            self.others.push_back(later.first);
            self.others.append(&mut later.others);
        }
    }

    pub(super) fn into_envelopes(self) -> impl Iterator<Item = Envelope> {
        (self.first.into_iter()).chain(self.others.into_iter().flatten())
    }
}
