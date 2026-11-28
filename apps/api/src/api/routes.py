import asyncio
import time
from collections.abc import AsyncIterable
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Header, HTTPException, Query, Request
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import BaseModel, Field

from agents.llm import MAX_KEYS, _server_keys, build_model, provider_of, split_keys
from api.deps import Bus, CurrentRun, Queue, Runs, Stores
from connectors.registry import SCRAPERS, list_scrapers
from connectors.scraper import ScraperInfo
from core.config import get_settings
from core.events import EventType, parse_last_event_id
from core.runs import Run, fail_if_orphaned
from workers.tasks import RUN_CHAT, RUN_INVESTIGATION, RUN_REVIEW

router = APIRouter(prefix="/api")

# How long the SSE loop waits for new events before checking on the run.
sse_poll_ms = 5000


class SeedEntity(BaseModel):
    """An entity of an existing graph, as the browser holds it."""

    id: str
    type: str
    aliases: list[str] = Field(min_length=1)
    description: str = ""
    attributes: dict[str, Any] = Field(default_factory=dict)


class LlmChoice(BaseModel):
    """The model a user wants this search to use, with their own key."""

    model: str = Field(min_length=3, max_length=120, description='langchain "provider:model"')
    api_key: str | None = Field(default=None, max_length=400)
    # Several keys of one provider (Groq): taken in turn, and a rate-limited
    # key hands the call to the next one (agents/llm.py: ModelPool).
    api_keys: list[Annotated[str, Field(max_length=400)]] | None = Field(default=None, max_length=MAX_KEYS)
    base_url: str | None = Field(default=None, max_length=300)

    def secret(self, allow_base_url: bool) -> dict[str, Any]:
        secret: dict[str, Any] = {"api_key": self.api_key or "", "api_keys": split_keys(self.api_keys)}
        if self.base_url and allow_base_url:
            secret["base_url"] = self.base_url
        return secret


class InvestigationRequest(BaseModel):
    query: str = Field(min_length=2, max_length=200)
    scrapers: list[str] | None = Field(
        default=None, description="Scraper names to run; omit to run all of them."
    )
    parent_id: str | None = Field(
        default=None, description="Search further inside this run's graph instead of starting a new one."
    )
    seed: SeedEntity | None = Field(default=None, description="With parent_id: the entity to search further.")
    llm: LlmChoice | None = None


@router.get("/health")
async def health(request: Request) -> dict[str, str]:
    await request.app.state.redis.ping()
    return {"status": "ok"}


@router.get("/scrapers")
async def scrapers() -> list[ScraperInfo]:
    return list_scrapers()


@router.post("/investigations", status_code=202)
async def create_investigation(
    body: InvestigationRequest, runs: Runs, bus: Bus, queue: Queue
) -> Run:
    """Queue an investigation. Returns immediately; follow it on `/events`."""
    query = body.query.strip()
    if len(query) < 2:
        raise HTTPException(422, "query is too short")

    names = body.scrapers if body.scrapers is not None else list(SCRAPERS)
    unknown = sorted(set(names) - set(SCRAPERS))
    if unknown:
        raise HTTPException(422, f"unknown scrapers: {', '.join(unknown)}")

    settings = get_settings()
    if body.parent_id and await runs.get(body.parent_id) is None:
        raise HTTPException(404, "the search to extend was not found (expired?)")
    if body.llm and not settings.allow_user_llm:
        raise HTTPException(403, "this server does not accept a model chosen by the user")

    run = Run(
        query=query,
        scrapers=names,
        parent_id=body.parent_id,
        seed=body.seed.model_dump() if body.seed and body.parent_id else None,
        llm=body.llm.model if body.llm else None,
    )
    if body.llm:
        await runs.put_secret(run.id, body.llm.secret(settings.allow_user_llm_base_url))
    await runs.create(run)
    await bus.publish(run.id, EventType.RUN_QUEUED, {"query": query, "scrapers": names})
    await queue.enqueue_job(RUN_INVESTIGATION, run.id, _job_id=run.id)
    return run


@router.get("/investigations")
async def list_investigations(
    runs: Runs, limit: Annotated[int, Query(ge=1, le=50)] = 10
) -> list[Run]:
    """Recent investigations, newest first: lets the dashboard pick up where
    it left off after a reload. (Shared by everyone until there are accounts.)"""
    return await runs.recent(limit)


@router.get("/investigations/{run_id}")
async def get_investigation(run: CurrentRun) -> Run:
    return run


@router.get("/runs")
async def list_runs(runs: Runs, limit: Annotated[int, Query(ge=1, le=200)] = 50) -> list[Run]:
    """Every run, newest first: searches, the searches they started, agent
    reviews and chat answers. What the /status page lists."""
    return await runs.recent(limit, everything=True)


@router.get("/investigations/{run_id}/trace/{span_id}")
async def get_trace_bodies(run: CurrentRun, span_id: str, store: Stores) -> dict[str, str]:
    """The payloads of one step of a run's trace: the request a scraper sent
    and the reply, the messages sent to a model and its answer..."""
    if not span_id.isalnum() or len(span_id) > 32:
        raise HTTPException(422, "not a span id")
    bodies = await store.trace_bodies(run.id, span_id)
    if not bodies:
        raise HTTPException(404, "nothing kept for this step (TRACE_LEVEL is not full, or the run expired)")
    return bodies


@router.delete("/investigations/{run_id}", status_code=204)
async def forget_investigation(run_id: str, runs: Runs) -> None:
    """Remove a run from the recent list (the dashboard's "dismiss")."""
    await runs.forget(run_id)


@router.get("/investigations/{run_id}/events", response_class=EventSourceResponse)
async def investigation_events(
    run: CurrentRun,
    runs: Runs,
    bus: Bus,
    last_event_id: Annotated[str | None, Header()] = None,
) -> AsyncIterable[ServerSentEvent]:
    """Server-sent events for one run.

    Replays everything from the start (or from `Last-Event-ID` on reconnect),
    then stays open until the run finishes. FastAPI adds keep-alive pings.
    """
    cursor = parse_last_event_id(last_event_id)

    async for events in bus.follow(run.id, cursor, poll_ms=sse_poll_ms):
        for event in events:
            yield ServerSentEvent(id=event.id, raw_data=event.model_dump_json())

        if not events:
            # Nothing new. If the run is already over (client reconnected after
            # the end, or the run expired), there never will be: close.
            current = await runs.get(run.id)
            if current is None or current.status.finished:
                return
            # Still "running" but nobody is working on it: say so. The failure
            # event lands on the stream and closes it on the next read.
            await fail_if_orphaned(run.id, runs, bus)


# --- agents on request: reviews and chat ------------------------------------------


class GraphContext(BaseModel):
    """The part of an investigation's graph an agent is asked about, as the
    browser holds it (sources as excerpts: the worker adds the full texts)."""

    entities: list[dict[str, Any]] = Field(default_factory=list, max_length=800)
    claims: list[dict[str, Any]] = Field(default_factory=list, max_length=4000)
    sources: list[dict[str, Any]] = Field(default_factory=list, max_length=800)
    seed_id: str | None = None


class ReviewRequest(BaseModel):
    run_id: str = Field(description="The investigation the reviewed entities belong to")
    mode: Literal["node", "tree", "selection"] = "node"
    entity_ids: list[str] = Field(min_length=1, max_length=40)
    depth: int = Field(default=1, ge=1, le=3, description="tree: how many links out from the first entity")
    prompt: str | None = Field(default=None, max_length=2000, description="selection: the user's question")
    graph: GraphContext
    llm: LlmChoice | None = None


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=12_000)


class ChatRequest(BaseModel):
    run_id: str | None = None
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)
    selection: list[str] = Field(default_factory=list, max_length=40)
    graph: GraphContext | None = None
    llm: LlmChoice | None = None


async def _queue_agent(
    kind: str, title: str, target: str | None, payload: dict[str, Any], llm: LlmChoice | None,
    runs: Runs, bus: Bus, queue: Queue, store: Stores, job: str,
) -> Run:  # fmt: skip
    settings = get_settings()
    if target and await runs.get(target) is None:
        raise HTTPException(404, "the investigation was not found (expired?)")
    if llm and not settings.allow_user_llm:
        raise HTTPException(403, "this server does not accept a model chosen by the user")
    # Not listed among the recent searches: `save`, not `create`.
    run = Run(query=title, scrapers=[], kind=kind, target_id=target, llm=llm.model if llm else None)
    if llm:
        await runs.put_secret(run.id, llm.secret(settings.allow_user_llm_base_url))
    await store.put_payload(run.id, payload)
    await runs.save(run)
    await bus.publish(run.id, EventType.RUN_QUEUED, {"query": title, "scrapers": [], "kind": kind})
    await queue.enqueue_job(job, run.id, _job_id=run.id)
    return run


@router.post("/reviews", status_code=202)
async def create_review(body: ReviewRequest, runs: Runs, bus: Bus, queue: Queue, store: Stores) -> Run:
    """Have an agent review one node, a tree of nodes, or a selection with a
    question. Follow it on `/investigations/{id}/events`: `node.insight`
    events carry what it found, which is also kept with the investigation."""
    names = {str(e.get("id")): (e.get("aliases") or ["?"])[0] for e in body.graph.entities}
    first = names.get(body.entity_ids[0], "?")
    title = {
        "node": f"Review: {first}" + (f" +{len(body.entity_ids) - 1}" if len(body.entity_ids) > 1 else ""),
        "tree": f"Tree review: {first} (depth {body.depth})",
        "selection": f"Question about {len(body.entity_ids)} node(s)",
    }[body.mode]
    payload = body.model_dump(exclude={"llm", "run_id"})
    return await _queue_agent("review", title, body.run_id, payload, body.llm, runs, bus, queue, store, RUN_REVIEW)


@router.post("/chat", status_code=202)
async def create_chat(body: ChatRequest, runs: Runs, bus: Bus, queue: Queue, store: Stores) -> Run:
    """One answer of the assistant, streamed as `chat.delta` events and then
    sent whole as `chat.message`. The browser holds the conversation."""
    payload = body.model_dump(exclude={"llm", "run_id"})
    title = body.messages[-1].content[:80]
    return await _queue_agent("chat", title, body.run_id, payload, body.llm, runs, bus, queue, store, RUN_CHAT)


@router.get("/investigations/{run_id}/insights")
async def list_insights(run: CurrentRun, store: Stores) -> list[dict[str, Any]]:
    """Everything the reviewing agents found about this investigation's graph."""
    return await store.insights(run.id)


@router.delete("/investigations/{run_id}/insights/{insight_id}", status_code=204)
async def forget_insight(run_id: str, insight_id: str, store: Stores) -> None:
    await store.forget_insight(run_id, insight_id)


@router.get("/sources/{source_id}")
async def get_source(source_id: str, store: Stores) -> dict[str, Any]:
    """A source with its full text, while it is kept (as long as a run)."""
    found = (await store.sources([source_id])).get(source_id)
    if not found:
        raise HTTPException(404, "source text not kept (older than a day, or never fetched here)")
    return found


class LlmTest(BaseModel):
    llm: LlmChoice


@router.post("/llm/test")
async def test_llm(body: LlmTest) -> dict[str, Any]:
    """Ask the model for one word, once per key: does this model and key work?"""
    settings = get_settings()
    if not settings.allow_user_llm:
        raise HTTPException(403, "this server does not accept a model chosen by the user")
    name = body.llm.model
    keys = split_keys(body.llm.api_keys, body.llm.api_key) or _server_keys(name) or [None]
    local = provider_of(name) == "ollama"
    base_url = settings.llm_base_url if local else None
    timeout = 180 if local else 30

    async def one(key: str | None) -> dict[str, Any]:
        label = f"…{key[-4:]}" if key else "no key"
        started = time.perf_counter()
        try:
            model = await asyncio.to_thread(build_model, name, api_key=key, base_url=base_url)
            reply = await asyncio.wait_for(model.ainvoke("Reply with the single word OK."), timeout)
            text = str(getattr(reply, "content", reply)).strip()[:40]
            return {"key": label, "ok": True, "reply": text, "ms": int((time.perf_counter() - started) * 1000)}
        except Exception as exc:  # noqa: BLE001 - any failure is the answer here
            detail = " ".join(str(exc).split())[:200]
            return {"key": label, "ok": False, "error": f"{type(exc).__name__}: {detail}" if detail else type(exc).__name__}

    results = await asyncio.gather(*(one(key) for key in keys))
    return {"model": name, "ok": all(r["ok"] for r in results), "results": results}
