//! Tracing the import graph from routes.

use super::*;

impl Graphs {
    /// `extra_client_bits` is specified if it is possible that the client graph may
    /// increase in size while the bits are being used.
    pub(super) fn init_graph_trace_state(
        &self,
        extra_client_bits: usize,
    ) -> crate::Result<GraphTraceState> {
        let client_files = self.client.bundled_files.len() + extra_client_bits;
        Ok(GraphTraceState {
            server_bits: DynamicBitSet::init_empty(self.server.bundled_files.len())?,
            client_bits: DynamicBitSet::init_empty(client_files)?,
            failures: Vec::new(),
        })
    }

    pub(super) fn trace_route_bundle_failures(
        &mut self,
        router: &FrameworkRouter,
        route_bundle: &RouteBundle,
    ) -> crate::Result<GraphTraceState> {
        let mut gts = self.init_graph_trace_state(0)?;
        self.trace_route_bundle(router, route_bundle, &mut gts, TraceImportGoal::FindErrors);
        Ok(gts)
    }

    pub(super) fn trace_route_bundle(
        &mut self,
        router: &FrameworkRouter,
        route_bundle: &RouteBundle,
        gts: &mut GraphTraceState,
        goal: TraceImportGoal,
    ) {
        match &route_bundle.data {
            route_bundle::Data::Framework(fw) => {
                self.trace_all_route_imports(router, fw.route_index, gts, goal)
            }
            route_bundle::Data::Html(html) => self.trace_imports(html.bundled_file, gts, goal),
        }
    }

    /// For a framework route. An HTML route is traced from its `bundled_file` in the client graph.
    pub(super) fn trace_all_route_imports(
        &mut self,
        router: &FrameworkRouter,
        route_index: router::RouteIndex,
        gts: &mut GraphTraceState,
        goal: TraceImportGoal,
    ) {
        let mut route = router.route_ptr(route_index);
        let router_type = router.type_ptr_const(route.r#type);

        // Both framework entry points are considered
        self.trace_imports(
            from_opaque_file_id::<{ bake::Side::Server }>(router_type.server_file),
            gts,
            TraceImportGoal::FindCss,
        );
        if let Some(id) = router_type.client_file {
            self.trace_imports(from_opaque_file_id::<{ bake::Side::Client }>(id), gts, goal);
        }

        // The route file is considered
        if let Some(id) = route.file_page {
            self.trace_imports(from_opaque_file_id::<{ bake::Side::Server }>(id), gts, goal);
        }

        // For all parents, the layout is considered
        loop {
            if let Some(id) = route.file_layout {
                self.trace_imports(from_opaque_file_id::<{ bake::Side::Server }>(id), gts, goal);
            }
            let Some(p) = route.parent else { break };
            route = router.route_ptr(p);
        }

        // A router whose pages also run in the browser: their client graph copies.
        let client_pages = self.client_page_files(router, route_index);
        for path in client_pages.iter() {
            if let Some(index) = self.client.get_file_index(path) {
                self.trace_imports(index, gts, goal);
            }
        }
    }
}
