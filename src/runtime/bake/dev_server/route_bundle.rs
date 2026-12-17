//! `DevServer.RouteBundle` — per-navigatable-route bundling state.

use bun_ptr::RefPtr;

use super::incremental_graph;
use super::jsc;
use super::source_map_store;
use crate::bake::router;
use crate::server::{StaticRoute, html_bundle::HTMLBundleRoute};

/// `bun.GenericIndex(u30, RouteBundle)`.
pub(crate) enum RouteBundleMarker {}
pub(crate) type Index = bun_core::GenericIndex<u32, RouteBundleMarker>;
pub(crate) type IndexOptional = Option<Index>;

/// `bun.GenericIndex(u32, u8)` — byte offset into `BundledHtml::text`.
pub(crate) type ByteOffset = bun_core::GenericIndex<u32, u8>;

#[derive(Copy, Clone, Eq, PartialEq)]
pub(crate) enum State {
    Unqueued,
    Bundling,
    DeferredToNextBundle,
    PossibleBundlingFailures,
    Loaded,
}

pub(crate) struct Framework {
    pub(crate) route_index: router::RouteIndex,
    pub(crate) cached_module_list: jsc::StrongOptional,
    pub(crate) cached_client_bundle_url: jsc::StrongOptional,
    pub(crate) cached_css_file_array: jsc::StrongOptional,
}

pub(crate) struct BundledHtml {
    pub(crate) text: Box<[u8]>,
    pub(crate) script_injection_offset: ByteOffset,
}

pub(crate) struct Html {
    /// Ref taken in `get_or_put_route_bundle`.
    pub(crate) html_bundle: RefPtr<HTMLBundleRoute>,
    pub(crate) bundled_file: incremental_graph::ClientFileIndex,
    pub(crate) bundled_html: Option<BundledHtml>,
    /// The rendered page, built on first request. The `StaticRoute::on*`
    /// handlers take their own ref per in-flight response, so the route may
    /// outlive this handle.
    pub(crate) cached_response: Option<RefPtr<StaticRoute>>,
}

pub(crate) enum Data {
    Framework(Framework),
    Html(Html),
}

/// What a route's client bundle is traced from.
#[derive(Copy, Clone)]
pub(crate) enum TraceRoot {
    Framework(router::RouteIndex),
    Html(incremental_graph::ClientFileIndex),
}

impl Data {
    /// `Html` payload accessor (asserts active variant).
    pub(crate) fn html(&self) -> &Html {
        match self {
            Data::Html(h) => h,
            Data::Framework(_) => unreachable!("expected .html"),
        }
    }
    pub(crate) fn html_mut(&mut self) -> &mut Html {
        match self {
            Data::Html(h) => h,
            Data::Framework(_) => unreachable!("expected .html"),
        }
    }
}

impl RouteBundle {
    /// Note: takes `&mut SourceMapStore` rather than `&mut DevServer` —
    /// only `dev.source_maps` is touched, and the two keystone
    /// `DevServer` structs (`dev_server::DevServer`)
    /// both expose that field but cannot be named here without a cycle.
    pub(crate) fn invalidate_client_bundle(
        &mut self,
        source_maps: &mut source_map_store::SourceMapStore,
    ) {
        if self.client_bundle.take().is_some() {
            source_maps.unref(self.source_map_id());
        }
        self.client_script_generation = {
            let mut buf = [0u8; 4];
            bun_boringssl_sys::rand_bytes(&mut buf);
            u32::from_ne_bytes(buf)
        };
        match &mut self.data {
            Data::Framework(fw) => fw.cached_client_bundle_url.clear_without_deallocation(),
            Data::Html(html) => html.cached_response = None,
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) enum UnresolvedIndex<'a> {
    Framework(router::RouteIndex),
    /// `getOrPutRouteBundle` writes `dev_server_id` back through this and
    /// takes its own ref when stored.
    Html(&'a RefPtr<HTMLBundleRoute>),
}

pub(crate) struct RouteBundle {
    pub(crate) server_state: State,
    pub(crate) data: Data,
    /// The route's client-side script, built on first request.
    pub(crate) client_bundle: Option<RefPtr<StaticRoute>>,
    pub(crate) client_script_generation: u32,
    pub(crate) active_viewers: u32,
    /// The stylesheets that browsers were last given. `None` until the route is rendered.
    pub(crate) css_ids: Option<Vec<u64>>,
    /// A framework can show such a viewer a page that it kept from before `css_ids`.
    pub(crate) has_viewer_from_other_route: bool,
}

impl RouteBundle {
    #[inline]
    pub(crate) fn source_map_id(&self) -> source_map_store::Key {
        source_map_store::Key(u64::from(self.client_script_generation) << 32)
    }

    /// Estimated heap bytes retained by this route bundle, for memory reporting.
    pub(crate) fn memory_cost(&self) -> usize {
        let mut cost: usize = core::mem::size_of::<RouteBundle>();
        if let Some(bundle) = self.client_bundle.as_deref() {
            cost += bundle.memory_cost();
        }
        cost += core::mem::size_of_val(self.css_ids.as_deref().unwrap_or_default());
        match &self.data {
            Data::Framework(_) => {
                // jsc.Strong.Optional children do not support memoryCost; not needed.
            }
            Data::Html(html) => {
                if let Some(bundled) = &html.bundled_html {
                    cost += bundled.text.len();
                }
                if let Some(cached) = html.cached_response.as_deref() {
                    cost += cached.memory_cost();
                }
            }
        }
        cost
    }
}
