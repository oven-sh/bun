use core::cell::Cell;
use std::collections::{LinkedList, VecDeque};

use bun_removable_features::removable_body_behind_value;

use super::event::Event;
use super::message_event::MessageEvent;
use super::message_pipe::{End, TransferredPort};
use super::message_port::{MessagePort, MessagePortRef};
use super::structured_clone::{Failure, Message, Purpose, Result, TransferList, each_in};
use crate::bindgen::{JsHeap, JsLocal, JsScope, JsWrapper};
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
            let ports = each_in(transfer_list).filter_map(JsLocal::as_wrapper::<MessagePortRef>);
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
        heap: &JsHeap<'a>,
        context: &WeakDomContext,
        others: Others,
    ) -> Result<(JsLocal<'a>, Option<JsLocal<'a, JSArray>>)> {
        removable_body_behind_value!(MessageChannel, {
            let Self { mut message, ports } = self;
            let ports: Vec<_> = ports.into_iter().map(|it| Cell::new(Some(it))).collect();
            let result = MarkedList::scope(|objects| {
                objects.push_empty_slots(ports.len());
                let port_at = |index: usize| {
                    if let Some(port) = ports.get(index)?.take() {
                        let port = MessagePort::create(heap, context, port.into_end());
                        objects.set(index, port.as_value().as_value());
                    }
                    objects.get(index)
                };
                let value = message.consume(heap, Some(&port_at))?;
                let list = (others == Others::Listed)
                    .then(|| MessageEvent::list_ports(heap, &port_at))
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
        heap: &JsHeap<'a>,
        context: &WeakDomContext,
    ) -> Result<JsLocal<'a>> {
        if self.ports.is_empty() {
            return self.message.consume(heap, None);
        }
        Ok(self.open_with_ports(heap, context, Others::Abandoned)?.0)
    }

    /// As [`event_for`].
    #[inline]
    pub(super) fn into_event<'a>(
        mut self,
        cx: &mut JsScope<'a>,
        context: &WeakDomContext,
    ) -> core::result::Result<JsWrapper<'a, Event>, Stopped> {
        if self.ports.is_empty() {
            let data = self.message.consume(&cx.heap, None);
            return event_for(cx, data);
        }
        let heap = &cx.heap;
        let opened = self.open_with_ports(heap, context, Others::Listed);
        let event = opened.map(|(data, ports)| {
            let event = MessageEvent::create(heap, EventName::Message, data);
            ports.inspect(|&it| MessageEvent::set_ports(event, heap, it));
            event.base()
        });
        event.or_else(|failure| message_error_for(cx, failure))
    }
}

/// `message`, or `messageerror` if there is no `data`.
#[inline]
pub(super) fn event_for<'a>(
    cx: &mut JsScope<'a>,
    data: Result<JsLocal<'a>>,
) -> core::result::Result<JsWrapper<'a, Event>, Stopped> {
    let heap = &cx.heap;
    match data {
        Ok(data) => Ok(MessageEvent::create(heap, EventName::Message, data).base()),
        Err(failure) => message_error_for(cx, failure),
    }
}

#[cold]
fn message_error_for<'a>(
    cx: &mut JsScope<'a>,
    failure: Failure,
) -> core::result::Result<JsWrapper<'a, Event>, Stopped> {
    failure.catch(cx)?;
    let (heap, name) = (&cx.heap, EventName::MessageError);
    Ok(MessageEvent::create(heap, name, JsLocal::NULL).base())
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
