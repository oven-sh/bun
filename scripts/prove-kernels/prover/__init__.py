"""Some tables go by `id()`, which Python gives out again. So what is asked for it stays."""

import builtins

_id, _kept = builtins.id, {}
builtins.id = lambda it: _id(_kept.setdefault(_id(it), it))
