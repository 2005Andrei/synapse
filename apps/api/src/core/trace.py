"""Traces: what a run did, step by step, for the /status page.

A trace is a tree of spans: the run, its stages, the scrapers of a stage, the
HTTP requests of a scraper, the model calls of a stage or an agent. Code opens
a span with `span(kind, name)`; whatever it calls while the span is open is
recorded beneath it, also from worker threads (`asyncio.to_thread` copies the
context the current span lives in).

Spans travel on the run's own event stream, a few times a second in batches
(`trace` events, each holding the latest state of the spans that changed), so
the page can replay a finished run or watch a live one like any other client.
The bodies (the request a scraper sent, the reply it got, the messages sent to
a model and its answer) are too big for events: they are kept apart in Redis,
cut to `trace_body_chars`, at most `trace_run_bytes` per run, and fetched by the
page when the user opens a span.

Nothing here may break a run: with no tracer installed every call is a no-op,
and a failure to publish is logged, never raised.

`trace_level`: "off" (no tracing), "summary" (spans without bodies) or "full".
Headers are never recorded, so neither are API keys.
"""

import asyncio
import contextlib
import json
import logging
import queue
import threading
import time
import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Any

log = logging.getLogger(__name__)

TRACE_EVENT = "trace"
FLUSH_SECONDS = 0.25

Publish = Callable[[str, dict[str, Any]], Awaitable[Any]]
PutBodies = Callable[[str, dict[str, str]], Awaitable[Any]]

_tracer: ContextVar["Tracer | None"] = ContextVar("synapse_tracer", default=None)
_parent: ContextVar[str | None] = ContextVar("synapse_span", default=None)

# What a span's `data` may hold: small, so that events stay small.
_MAX_TEXT = 600
_MAX_ITEMS = 200


def _now() -> str:
    return datetime.now(UTC).isoformat()


def small(value: Any, depth: int = 0) -> Any:
    """`value`, JSON-able and cut down to something an event can carry."""
    if isinstance(value, str):
        return value if len(value) <= _MAX_TEXT else value[:_MAX_TEXT] + "…"
    if value is None or isinstance(value, bool | int | float):
        return value
    if depth > 3:
        return str(value)[:120]
    if isinstance(value, dict):
        return {str(k): small(v, depth + 1) for k, v in list(value.items())[:_MAX_ITEMS]}
    if isinstance(value, list | tuple | set):
        return [small(v, depth + 1) for v in list(value)[:_MAX_ITEMS]]
    return small(str(value), depth)


class Span:
    """One step of a run. Thread-safe: every change is queued for the tracer."""

    def __init__(self, tracer: "Tracer", kind: str, name: str, parent: str | None, data: dict[str, Any]):
        self.tracer = tracer
        self.id = uuid.uuid4().hex[:16]
        self.kind = kind
        self.name = name
        self.parent = parent
        self.status = "running"
        self.started_at = _now()
        self.ended_at: str | None = None
        self.ms: int | None = None
        self.data = small(data)
        self.error: str | None = None
        self.bodies: dict[str, int] = {}  # name -> characters in all
        self._started = time.perf_counter()
        self._lock = threading.Lock()

    @property
    def ended(self) -> bool:
        return self.ended_at is not None

    def note(self, **data: Any) -> None:
        """Add to what the span says about itself."""
        with self._lock:
            self.data = {**self.data, **small(data)}
        self.tracer._changed(self)

    def body(self, name: str, text: str | bytes | None) -> None:
        """Keep a payload (request, response, prompt, output...) to show on demand."""
        if text is None or not self.tracer.full:
            return
        if isinstance(text, bytes):
            text = text.decode("utf-8", "replace")
        kept = self.tracer._budget(text)
        with self._lock:
            self.bodies[name] = len(text)
        self.tracer._keep(self, name, kept)
        self.tracer._changed(self)

    def end(self, status: str = "ok", error: str | None = None, **data: Any) -> None:
        with self._lock:
            if self.ended_at is not None:
                return
            self.status = status
            self.error = small(error) if error else None
            self.ended_at = _now()
            self.ms = int((time.perf_counter() - self._started) * 1000)
            if data:
                self.data = {**self.data, **small(data)}
        self.tracer._changed(self)

    def record(self) -> dict[str, Any]:
        with self._lock:
            return {
                "id": self.id,
                "parent": self.parent,
                "kind": self.kind,
                "name": self.name,
                "status": self.status,
                "started_at": self.started_at,
                "ended_at": self.ended_at,
                "ms": self.ms,
                "data": self.data,
                "error": self.error,
                "bodies": dict(self.bodies),
            }


class _NoSpan:
    """What `span()` hands out when nothing is being traced."""

    id = None
    ended = True

    def note(self, **data: Any) -> None: ...
    def body(self, name: str, text: Any) -> None: ...
    def end(self, *args: Any, **data: Any) -> None: ...


NO_SPAN = _NoSpan()


class Tracer:
    """Records the spans of one run and ships them to its event stream."""

    def __init__(
        self,
        run_id: str,
        publish: Publish,
        put_bodies: PutBodies | None,
        *,
        level: str = "full",
        body_chars: int = 200_000,
        run_bytes: int = 8_000_000,
    ):
        self.run_id = run_id
        self.full = level == "full" and put_bodies is not None
        self._publish = publish
        self._put_bodies = put_bodies
        self._body_chars = body_chars
        self._left = run_bytes
        self._run_bytes = run_bytes
        self._lock = threading.Lock()
        self._changes: queue.SimpleQueue[tuple[str, Any]] = queue.SimpleQueue()
        self._flusher: asyncio.Task[None] | None = None
        self._open: dict[str, Span] = {}

    # --- recording (any thread) ---------------------------------------------
    def start(self, kind: str, name: str, parent: str | None = None, **data: Any) -> Span:
        span = Span(self, kind, name, parent if parent is not None else _parent.get(), data)
        with self._lock:
            self._open[span.id] = span
        self._changed(span)
        return span

    def _changed(self, span: Span) -> None:
        self._changes.put(("span", span))

    def _keep(self, span: Span, name: str, text: str) -> None:
        self._changes.put(("body", (span.id, name, text)))

    def _budget(self, text: str) -> str:
        """`text` as it will be kept: cut to the size of one body, and to what
        is left of the run's allowance."""
        cut = text[: self._body_chars]
        with self._lock:
            if self._left <= 0:
                return f"[not kept: this run's trace already holds {self._run_bytes // 1_000_000} MB]"
            cut = cut[: self._left]
            self._left -= len(cut)
        if len(cut) < len(text):
            cut += f"\n\n[… cut here: {len(text):,} characters in all]"
        return cut

    # --- shipping (the event loop) ------------------------------------------
    def begin(self) -> None:
        self._flusher = asyncio.create_task(self._flush_forever())

    async def close(self) -> None:
        """Ship what is left. A span still open now never will be closed (a
        stream given up on, a thread left behind by a timeout): say so."""
        if self._flusher:
            self._flusher.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._flusher
        with self._lock:
            left = [s for s in self._open.values() if not s.ended]
            self._open.clear()
        for s in left:
            s.end("unfinished")
        await self.flush()

    async def _flush_forever(self) -> None:
        while True:
            await asyncio.sleep(FLUSH_SECONDS)
            await self.flush()

    async def flush(self) -> None:
        spans: dict[str, Span] = {}
        bodies: dict[str, dict[str, str]] = {}
        while True:
            try:
                what, item = self._changes.get_nowait()
            except queue.Empty:
                break
            if what == "span":
                spans[item.id] = item
                if item.ended:
                    with self._lock:
                        self._open.pop(item.id, None)
            else:
                span_id, name, text = item
                bodies.setdefault(span_id, {})[name] = text
        try:
            # Bodies first: a span that says it has one can always be opened.
            if self._put_bodies:
                for span_id, kept in bodies.items():
                    await self._put_bodies(span_id, kept)
            if spans:
                await self._publish(TRACE_EVENT, {"spans": [s.record() for s in spans.values()]})
        except Exception:
            log.warning("run %s: could not publish its trace", self.run_id, exc_info=True)


def current() -> Tracer | None:
    return _tracer.get()


def current_span_id() -> str | None:
    return _parent.get()


@contextlib.contextmanager
def installed(tracer: Tracer | None) -> Iterator[None]:
    """Record what runs inside under `tracer` (None: record nothing)."""
    token = _tracer.set(tracer)
    try:
        yield
    finally:
        _tracer.reset(token)


@contextlib.contextmanager
def span(kind: str, name: str, **data: Any) -> Iterator[Span | _NoSpan]:
    """Open a span; what runs inside is recorded beneath it. An exception ends
    it as failed (and goes on); otherwise it ends "ok" unless already ended."""
    tracer = _tracer.get()
    if tracer is None:
        yield NO_SPAN
        return
    opened = tracer.start(kind, name, **data)
    token = _parent.set(opened.id)
    try:
        yield opened
    except (asyncio.CancelledError, GeneratorExit):
        opened.end("cancelled")
        raise
    except BaseException as exc:
        opened.end("error", error=f"{type(exc).__name__}: {exc}")
        raise
    else:
        opened.end()
    finally:
        _parent.reset(token)


def mark(kind: str, name: str, **data: Any) -> None:
    """A step that takes no time worth measuring: recorded as already done."""
    tracer = _tracer.get()
    if tracer is not None:
        tracer.start(kind, name, **data).end()


def dumps(value: Any) -> str:
    """A payload as readable JSON."""
    return json.dumps(value, ensure_ascii=False, indent=2, default=str)
