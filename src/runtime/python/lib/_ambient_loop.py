import asyncio, collections, os, sys, threading


class Ready(collections.deque):
    nothing = asyncio.Handle.__new__(asyncio.Handle)
    nothing._cancelled = True
    # A function of Bun may have run the loop, and with it the handles behind its caller.
    def popleft(self): return super().popleft() if self else self.nothing


class AmbientEventLoop(asyncio.SelectorEventLoop):
    """Always running, as a part of the event loop of the process."""

    def _start(self, lock=threading.RLock()):
        with lock:
            if not hasattr(self, '_jobs'):
                self.__init__()
                self._ready = Ready()
                self._thread_id = threading.main_thread().ident
                if sys.get_asyncgen_hooks() == (None, None):
                    sys.set_asyncgen_hooks(self._asyncgen_firstiter_hook, self._asyncgen_finalizer_hook)
                self._jobs = set()
        return self._selector.fileno()

    def run_in_executor(self, executor, func, *args):
        future = super().run_in_executor(executor, func, *args)
        self._jobs.add(future)
        future.add_done_callback(self._jobs.discard)
        return future

    _check_closed = keep_alive  # Whatever gives the loop something to do calls it.
    def stop(self): pass
    def __del__(self): pass

    def _renew(self):
        """After a fork."""
        with type(self._selector)() as new:
            os.dup2(new.fileno(), self._selector.fileno(), False)
        self._selector._fd_to_key.clear()
        self._close_self_pipe(), self._make_self_pipe()
        self._ready.clear(), self._scheduled.clear(), self._jobs.clear()
        self._timer_cancelled_count, self._default_executor, self._thread_id = 0, None, threading.get_ident()

    def _time_to_wait(self):
        if self._ready:
            return 0
        if len(self._scheduled) > self._timer_cancelled_count:
            return max(0, self._scheduled[0]._when - self.time())
        return -1 if self._jobs or len(self._selector.get_map()) > 1 else None


def _lazy_init(runner, initialize=asyncio.Runner._lazy_init, policy=asyncio.events._get_event_loop_policy):
    """asyncio.run() takes the loop over."""
    is_usual = runner._loop_factory is asyncio.EventLoop or (runner._loop_factory in (None, asyncio.new_event_loop) and type(policy()) is asyncio.unix_events._DefaultEventLoopPolicy)
    if runner._state is asyncio.runners._State.CREATED and is_usual and (loop := hand_over()):
        loop.__class__, loop._thread_id = asyncio.EventLoop, None
        if sys.get_asyncgen_hooks().firstiter == loop._asyncgen_firstiter_hook:
            sys.set_asyncgen_hooks(None, None)
        if runner._loop_factory is None:
            asyncio.set_event_loop(loop)
            runner._set_event_loop = True
        runner._loop_factory = lambda: loop
    initialize(runner)


asyncio.Runner._lazy_init = _lazy_init
