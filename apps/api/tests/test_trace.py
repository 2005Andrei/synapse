"""The trace a run records of itself (core/trace.py) and what feeds it."""

import asyncio
import json
from typing import Any

import httpx
import pytest
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage

from agents.llm import MODEL_CALLS
from connectors.common.http import HttpClient
from core import trace


class Sink:
    """Stands in for the event stream and the body store."""

    def __init__(self) -> None:
        self.events: list[dict[str, Any]] = []
        self.bodies: dict[str, dict[str, str]] = {}

    async def publish(self, type: str, data: dict[str, Any]) -> None:
        assert type == trace.TRACE_EVENT
        self.events.append(data)

    async def put(self, span_id: str, bodies: dict[str, str]) -> None:
        self.bodies.setdefault(span_id, {}).update(bodies)

    def spans(self) -> dict[str, dict[str, Any]]:
        """Latest state of every span, as the page would merge them."""
        latest: dict[str, dict[str, Any]] = {}
        for event in self.events:
            for record in event["spans"]:
                latest[record["id"]] = record
        return latest

    def named(self, name: str) -> dict[str, Any]:
        return next(s for s in self.spans().values() if s["name"] == name)


def tracer(sink: Sink, **options: Any) -> trace.Tracer:
    return trace.Tracer("run1", sink.publish, sink.put, **options)


async def test_spans_nest_also_across_threads():
    sink = Sink()
    t = tracer(sink)
    with trace.installed(t), trace.span("run", "search") as root:
        with trace.span("stage", "scrape") as stage:
            def blocking() -> None:
                with trace.span("http", "GET example.org"):
                    pass

            await asyncio.to_thread(blocking)
        root.note(found=3)
    await t.close()

    spans = sink.spans()
    http = sink.named("GET example.org")
    assert http["parent"] == stage.id and sink.named("scrape")["parent"] == root.id
    assert sink.named("search")["parent"] is None
    assert all(s["status"] == "ok" and s["ms"] is not None for s in spans.values())
    assert sink.named("search")["data"] == {"found": 3}


async def test_a_failed_step_is_recorded_and_the_error_goes_on():
    sink = Sink()
    t = tracer(sink)
    with pytest.raises(ValueError), trace.installed(t), trace.span("stage", "resolve"):
        raise ValueError("no seed")
    await t.close()
    assert sink.named("resolve")["status"] == "error"
    assert sink.named("resolve")["error"] == "ValueError: no seed"


async def test_nothing_is_recorded_without_a_tracer():
    with trace.span("stage", "plan") as span:
        span.note(x=1)
        span.body("output", "text")
    assert span is trace.NO_SPAN


async def test_bodies_are_cut_and_a_run_has_an_allowance():
    sink = Sink()
    t = tracer(sink, body_chars=100, run_bytes=150)
    with trace.installed(t):
        with trace.span("http", "first") as first:
            first.body("response", "a" * 500)
        with trace.span("http", "second") as second:
            second.body("response", "b" * 500)
        with trace.span("http", "third") as third:
            third.body("response", "c" * 500)
    await t.close()

    assert sink.bodies[first.id]["response"].startswith("a" * 100)
    assert "500 characters in all" in sink.bodies[first.id]["response"]
    assert sink.bodies[second.id]["response"].startswith("b" * 50 + "\n")  # what was left
    assert sink.bodies[third.id]["response"].startswith("[not kept")
    # The span says how big the payload really was.
    assert sink.named("first")["bodies"] == {"response": 500}


async def test_summary_level_keeps_no_bodies():
    sink = Sink()
    t = tracer(sink, level="summary")
    with trace.installed(t), trace.span("http", "x") as span:
        span.body("response", "secretless but big")
    await t.close()
    assert sink.bodies == {} and sink.named("x")["bodies"] == {}


async def test_spans_left_open_are_closed_as_unfinished():
    sink = Sink()
    t = tracer(sink)
    with trace.installed(t):
        t.start("llm", "stream given up on")
    await t.close()
    assert sink.named("stream given up on")["status"] == "unfinished"


async def test_updates_travel_in_batches():
    sink = Sink()
    t = tracer(sink)
    with trace.installed(t), trace.span("run", "r"):
        for i in range(20):
            with trace.span("http", f"GET {i}"):
                pass
    await t.close()
    assert len(sink.events) == 1 and len(sink.spans()) == 21


async def test_http_requests_are_traced_without_their_headers():
    def reply(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == "Bearer s3cret"
        return httpx.Response(200, text="<Dosar>1597/119/2020</Dosar>", headers={"content-type": "text/xml"})

    client = HttpClient(delay=0, headers={"Authorization": "Bearer s3cret"})
    client._client = httpx.Client(transport=httpx.MockTransport(reply), headers={"Authorization": "Bearer s3cret"})
    sink = Sink()
    t = tracer(sink)
    with trace.installed(t):
        await asyncio.to_thread(client.post, "http://portalquery.just.ro/query.asmx", content=b"<soap>Scripcaru</soap>")
    await t.close()

    span = sink.named("POST portalquery.just.ro")
    assert span["data"]["code"] == 200 and span["data"]["content_type"] == "text/xml"
    assert sink.bodies[span["id"]] == {"request": "<soap>Scripcaru</soap>", "response": "<Dosar>1597/119/2020</Dosar>"}
    assert "s3cret" not in json.dumps(sink.events) + json.dumps(sink.bodies)


async def test_a_refused_request_keeps_the_reply():
    client = HttpClient(delay=0)
    client._client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(403, text="blocked")))
    sink = Sink()
    t = tracer(sink)
    with pytest.raises(httpx.HTTPStatusError), trace.installed(t):
        await asyncio.to_thread(client.get, "https://e-licitatie.ro/x")
    await t.close()
    span = sink.named("GET e-licitatie.ro")
    assert span["status"] == "error" and span["data"]["code"] == 403
    assert sink.bodies[span["id"]]["response"] == "blocked"


async def test_model_calls_are_traced_with_prompt_and_answer():
    model = GenericFakeChatModel(messages=iter([AIMessage(content="Two court cases.")]), callbacks=[MODEL_CALLS])
    sink = Sink()
    t = tracer(sink)
    with trace.installed(t), trace.span("agent", "chat") as agent:
        await model.ainvoke([("system", "You help journalists."), ("human", "Which cases?")])
    await t.close()

    call = next(s for s in sink.spans().values() if s["kind"] == "llm")
    assert call["parent"] == agent.id and call["status"] == "ok" and call["data"]["messages"] == 2
    bodies = sink.bodies[call["id"]]
    assert "You help journalists." in bodies["prompt"] and "Which cases?" in bodies["prompt"]
    assert bodies["output"] == "Two court cases."


async def test_model_calls_outside_a_run_are_not_traced():
    model = GenericFakeChatModel(messages=iter([AIMessage(content="ok")]), callbacks=[MODEL_CALLS])
    assert (await model.ainvoke("hi")).content == "ok"
