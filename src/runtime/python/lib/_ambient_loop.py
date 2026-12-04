import asyncio, collections, sys, threading


class Ready(collections.deque):
    nothing = asyncio.Handle.__new__(asyncio.Handle)
    nothing._cancelled = True
    # A handle may have run the loop, and with it the handles behind it.
    def popleft(self): return super().popleft() if self else self.nothing


class AmbientEventLoop(asyncio.SelectorEventLoop):
    """Always running, as a part of the event loop of the process."""

    def __init__(self):
        super().__init__()
        self._ready = Ready()
        self._jobs = set()
        self._thread_id = threading.main_thread().ident
        if sys.get_asyncgen_hooks() == (None, None):
            sys.set_asyncgen_hooks(self._asyncgen_firstiter_hook, self._asyncgen_finalizer_hook)

    def run_in_executor(self, executor, func, *args):
        future = super().run_in_executor(executor, func, *args)
        self._jobs.add(future)
        future.add_done_callback(self._jobs.discard)
        return future

    _check_closed = keep_alive  # Whatever gives the loop something to do calls it.
    def stop(self): pass
    def __del__(self): pass

    def _time_to_wait(self):
        if self._ready:
            return 0
        if len(self._scheduled) > self._timer_cancelled_count:
            return min(max(0, self._scheduled[0]._when - self.time()), 86400)
        return -1 if self._jobs or len(self._selector.get_map()) > 1 else None


loop = AmbientEventLoop()
selector = loop._selector.fileno()
