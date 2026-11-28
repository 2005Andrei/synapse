"""Agents the user calls on part of a graph, after the search is done.

    review a node       who / what one entity is, its facts, ties and gaps
    review a case       a court case in plain words, and each party's part in it
    review a tree       every entity up to a few links from one, then an overview
    ask about a selection   the user's own question about the nodes they picked
    chat                a conversation about the whole graph

The browser sends the graph it holds (sources only as excerpts); the full
source texts come from the store the scrape stage filled (core/store.py).

Every agent answers in the same shape, an *insight*: a summary plus titled
sections of points, each point citing the sources it rests on. Insights are
attached to entities, so a node window shows what every agent found about it
without knowing which agent wrote what.
"""

import asyncio
import logging
import re
import time
from collections import deque
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from pydantic import BaseModel, Field

from agents.llm import Limits, Message, ask, limits_for, stream_text
from agents.prompts import (
    ANSWER_SYSTEM,
    CASE_SYSTEM,
    CHAT_SYSTEM,
    REVIEW_SYSTEM,
    TREE_SYSTEM,
)
from agents.resolution import name_key
from core import trace
from core.config import Settings
from core.events import EventType

log = logging.getLogger(__name__)

Record = dict[str, Any]
Emit = Callable[[str, dict[str, Any]], Awaitable[None]]

MAX_NODES_PER_REQUEST = 5  # "review these" without a tree
_WORTH_STARTING = 20  # seconds: with less left, a call is not started
_FLUSH_SECONDS = 0.3  # how often a streamed chat answer is published


class NoModel(RuntimeError):
    """No usable model for this review: nothing to do without one."""


# --- answer shapes ------------------------------------------------------------


class Point(BaseModel):
    text: str = Field(description="One sentence")
    sources: list[int] = Field(
        default_factory=list, description="Numbers of the sources that support it, e.g. [1, 3]; empty if none"
    )


class NodeReview(BaseModel):
    summary: str = Field(description="Two to four sentences: who or what this is and why it matters here")
    facts: list[Point] = Field(default_factory=list, description="The documented facts that matter, at most six")
    ties: list[Point] = Field(
        default_factory=list, description="The most important ties to other entities, at most five"
    )
    gaps: list[str] = Field(
        default_factory=list, description="What the sources leave open and is worth checking, at most three"
    )


class Involvement(BaseModel):
    name: str = Field(description="The party's name, as the case lists it")
    involvement: str = Field(description="One sentence: their role and what the record says about them")
    sources: list[int] = Field(default_factory=list, description="Numbers of the supporting sources")


class CaseReview(BaseModel):
    summary: str = Field(
        description="Two to four sentences: what the case is about, where it stands, the latest ruling"
    )
    parties: list[Involvement] = Field(default_factory=list, description="Each listed party's part in the case")
    gaps: list[str] = Field(default_factory=list, description="What the record leaves open, at most three")


class Answer(BaseModel):
    answer: str = Field(description="The answer, in one to three short paragraphs")
    points: list[Point] = Field(default_factory=list, description="Supporting points, at most six")


# --- the graph as the browser sent it -------------------------------------------


def name_of(entity: Record | None) -> str:
    if not entity:
        return "?"
    return (entity.get("aliases") or [f"Unnamed {entity.get('type', 'entity')}"])[0]


def is_case(entity: Record | None) -> bool:
    attributes = (entity or {}).get("attributes") or {}
    return (entity or {}).get("type") == "Document" and bool(attributes.get("case_number"))


@dataclass
class Graph:
    entities: dict[str, Record]
    claims: list[Record]
    sources: dict[str, Record]
    seed_id: str | None = None
    incident: dict[str, list[Record]] = field(default_factory=dict)

    @classmethod
    def build(cls, payload: Record, full_texts: dict[str, Record] | None = None) -> "Graph":
        graph = payload.get("graph") or {}
        sources = {str(s["id"]): s for s in graph.get("sources") or []}
        for id, full in (full_texts or {}).items():
            sources[id] = {**sources.get(id, {}), **full}
        built = cls(
            entities={str(e["id"]): e for e in graph.get("entities") or []},
            claims=list(graph.get("claims") or []),
            sources=sources,
            seed_id=graph.get("seed_id"),
        )
        for claim in built.claims:
            for id in {*claim.get("subject_ids", []), *claim.get("reference_ids", [])}:
                built.incident.setdefault(str(id), []).append(claim)
        return built

    def claims_of(self, id: str) -> list[Record]:
        return self.incident.get(id, [])

    def neighbors(self, id: str) -> list[str]:
        seen: dict[str, None] = {}
        for claim in self.claims_of(id):
            for other in [*claim.get("subject_ids", []), *claim.get("reference_ids", [])]:
                if other != id and other in self.entities:
                    seen.setdefault(other, None)
        return list(seen)

    def tree(self, root: str, depth: int, limit: int) -> list[str]:
        """Entities up to `depth` links from `root`, nearest first and, within a
        ring, the best connected first; at most `limit` of them."""
        picked, queue, seen = [], deque([(root, 0)]), {root}
        while queue and len(picked) < limit:
            id, level = queue.popleft()
            picked.append(id)
            if level == depth:
                continue
            ring = sorted(
                (n for n in self.neighbors(id) if n not in seen), key=lambda n: -len(self.claims_of(n))
            )
            for n in ring:
                seen.add(n)
                queue.append((n, level + 1))
        return picked

    def source_ids_of(self, ids: list[str]) -> list[str]:
        out: dict[str, None] = {}
        for id in ids:
            for claim in self.claims_of(id):
                for source in claim.get("source_ids") or []:
                    if source in self.sources:
                        out.setdefault(source, None)
        return list(out)


class Briefing:
    """The text a model reads: entities and their claims, then numbered sources.
    Sources are numbered as they are first cited, so [n] in an answer maps back."""

    def __init__(self, graph: Graph, budget: int):
        self.graph = graph
        self.budget = budget
        self.numbers: dict[str, int] = {}

    def cited(self) -> dict[str, str]:
        """[n] -> source id, for the browser to link the numbers in a text."""
        return {str(n): id for id, n in self.numbers.items()}

    def cite(self, source_id: str) -> int:
        return self.numbers.setdefault(source_id, len(self.numbers) + 1)

    def source_ids(self, numbers: list[int]) -> list[str]:
        by_number = {n: id for id, n in self.numbers.items()}
        return [by_number[n] for n in dict.fromkeys(numbers) if n in by_number]

    def entity(self, id: str, max_claims: int = 30) -> str:
        entity = self.graph.entities.get(id) or {}
        attributes = entity.get("attributes") or {}
        lines = [f"## {name_of(entity)} ({entity.get('type', '?')})"]
        if entity.get("description"):
            lines.append(entity["description"])
        facts = {
            k: v
            for k, v in attributes.items()
            if k not in {"party_list", "hearing_list", "financials", "source_id", "portal_url", "extracted_by"}
            and v not in (None, "", [], {})
        }
        if facts:
            lines.append("Record: " + "; ".join(f"{k.replace('_', ' ')}: {_short(v)}" for k, v in facts.items()))
        if financials := attributes.get("financials"):
            lines.append(
                "Financials: "
                + "; ".join(
                    f"{y.get('year')}: revenue {y.get('revenue')}, result {y.get('net_result')}, "
                    f"employees {y.get('employees')}"
                    for y in financials[-4:]
                )
            )
        if parties := attributes.get("party_list"):
            lines.append("Parties: " + "; ".join(f"{p.get('name')} ({p.get('role')})" for p in parties))
        if hearings := attributes.get("hearing_list"):
            lines.append("Hearings, latest first:")
            lines += [
                f"- {(h.get('date') or '')[:10]}: {h.get('ruling') or 'no ruling recorded'}" for h in hearings[:8]
            ]
        claims = sorted(self.graph.claims_of(id), key=lambda c: -(c.get("confidence") or 0))[:max_claims]
        if claims:
            lines.append("Links and statements:")
        for claim in claims:
            cited = [f"[{self.cite(s)}]" for s in claim.get("source_ids") or [] if s in self.graph.sources]
            others = [
                name_of(self.graph.entities.get(o))
                for o in [*claim.get("subject_ids", []), *claim.get("reference_ids", [])]
                if o != id and o in self.graph.entities
            ]
            line = f"- {claim.get('claim_text') or claim.get('predicate')}"
            if others:
                line += f" (with {', '.join(others)})"
            line += f" — {claim.get('claim_status', 'unverified').lower()}"
            if cited:
                line += " " + "".join(cited)
            lines.append(line)
            if claim.get("quote"):
                lines.append(f'  quote: "{_short(claim["quote"], 300)}"')
        return "\n".join(lines)

    def sources_text(self, budget: int | None = None) -> str:
        """The cited sources, numbered, each cut to its share of the budget."""
        if not self.numbers:
            return "No sources are attached to these records."
        budget = budget or self.budget
        share = max(400, budget // len(self.numbers))
        blocks = []
        for id, n in sorted(self.numbers.items(), key=lambda item: item[1]):
            source = self.graph.sources.get(id) or {}
            head = f"[{n}] {source.get('title') or 'untitled'} — {source.get('publisher') or '?'}"
            if source.get("published_at"):
                head += f", {source['published_at'][:10]}"
            blocks.append(f"{head}\n{_short(source.get('content') or '', share)}")
        return "Sources:\n\n" + "\n\n".join(blocks)


_SENTENCE = re.compile(r"(?<=[.!?])\s+")


def clean(text: str, limit: int = 900) -> str:
    """What a model wrote, minus the sentences it repeated (small models loop),
    cut at a sentence boundary near `limit`."""
    kept: list[str] = []
    seen: set[str] = set()
    for sentence in _SENTENCE.split(" ".join((text or "").split())):
        key = sentence.lower().strip(" .")
        if key and key not in seen:
            seen.add(key)
            kept.append(sentence)
    out = " ".join(kept)
    if len(out) <= limit:
        return out
    cut = out[:limit]
    end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
    return cut[: end + 1] if end > limit // 2 else cut.rstrip() + "…"


def _short(value: Any, limit: int = 160) -> str:
    text = " ".join(str(value).split()) if not isinstance(value, list) else ", ".join(map(str, value))
    return text if len(text) <= limit else text[: limit - 1] + "…"


# --- running the agents ---------------------------------------------------------


@dataclass
class ReviewContext:
    emit: Emit
    settings: Settings
    model: Any
    llm: dict[str, Any]
    review_id: str
    # Where an insight is kept, so it outlives this job (core/store.py).
    keep: Callable[[Record], Awaitable[None]] | None = None
    limits: Limits = field(init=False)
    deadline: float | None = field(init=False)

    def __post_init__(self) -> None:
        self.limits = limits_for(self.llm.get("model"))
        self.deadline = None if self.limits.budget is None else time.monotonic() + self.limits.budget

    @property
    def local(self) -> bool:
        return bool(self.llm.get("local"))

    @property
    def budget(self) -> int:
        """Characters of briefing one call may send."""
        return self.limits.max_source_chars // (2 if self.local else 1)

    def time_left(self) -> float | None:
        return None if self.deadline is None else self.deadline - time.monotonic()

    def timeout(self) -> float:
        left = self.time_left()
        return self.limits.timeout if left is None else max(1.0, min(self.limits.timeout, left))

    async def say(self, text: str) -> None:
        await self.emit(EventType.AGENT_MESSAGE, {"agent": "reviewer", "text": text})

    async def publish(self, insight: Record) -> None:
        if self.keep:
            await self.keep(insight)
        await self.emit(EventType.NODE_INSIGHT, {"insight": insight})


def _insight(ctx: ReviewContext, kind: str, agent: str, entity_ids: list[str], title: str, **rest: Any) -> Record:
    return {
        "id": uuid4().hex,
        "review_id": ctx.review_id,
        "kind": kind,
        "agent": agent,
        "entity_ids": entity_ids,
        "title": title,
        "model": ctx.llm.get("model"),
        "created_at": datetime.now(UTC).isoformat(),
        **rest,
    }


MAX_CITATIONS = 4  # a point citing every source cites none in particular


def _points(briefing: Briefing, points: list[Point]) -> list[Record]:
    """Points with their citations mapped to source ids, each point once."""
    kept, seen = [], set()
    for point in points:
        text = clean(point.text, 400)
        key = text.lower().strip(" .")
        if not key or key in seen:
            continue
        seen.add(key)
        kept.append({"text": text, "source_ids": briefing.source_ids(point.sources)[:MAX_CITATIONS]})
    return kept


def _section(title: str, items: list[Record]) -> list[Record]:
    return [{"title": title, "items": items}] if items else []


async def review_node(ctx: ReviewContext, graph: Graph, id: str) -> Record:
    entity = graph.entities.get(id)
    if entity is None:
        raise KeyError(f"entity {id} is not in the graph that was sent")
    if is_case(entity):
        return await review_case(ctx, graph, id)

    briefing = Briefing(graph, ctx.budget)
    about = briefing.entity(id)
    neighbors = graph.neighbors(id)[:8]
    near = "\n\n".join(briefing.entity(n, max_claims=4) for n in neighbors)
    text = f"Review this entity:\n\n{about}\n\nEntities it is linked to:\n\n{near or 'none'}"
    text = _fit(text, briefing, ctx.budget)
    review = await ask(ctx.model, NodeReview, [("system", REVIEW_SYSTEM), ("human", text)], ctx.timeout())
    return _insight(
        ctx,
        "node",
        "reviewer",
        [id],
        f"Review of {name_of(entity)}",
        sources=briefing.cited(),
        summary=clean(review.summary),
        sections=[
            *_section("Facts", _points(briefing, review.facts[:6])),
            *_section("Ties", _points(briefing, review.ties[:5])),
            *_section("Worth checking", [{"text": clean(g, 300), "source_ids": []} for g in review.gaps[:3] if g.strip()]),
        ],
    )


async def review_case(ctx: ReviewContext, graph: Graph, id: str) -> Record:
    case = graph.entities[id]
    briefing = Briefing(graph, ctx.budget)
    text = _fit(f"Read this court case:\n\n{briefing.entity(id, max_claims=40)}", briefing, ctx.budget)
    review = await ask(ctx.model, CaseReview, [("system", CASE_SYSTEM), ("human", text)], ctx.timeout())

    # Each party the model talks about, tied back to its node in the graph.
    linked = {
        name_key(name_of(graph.entities[n]), graph.entities[n]["type"]): n
        for n in graph.neighbors(id)
        if graph.entities[n].get("type") in ("Person", "Organization")
    }
    parties, seen = [], set()
    for party in review.parties[:16]:
        said = (name_key(party.name, "Person"), " ".join(party.involvement.lower().split()))
        if not party.involvement.strip() or said in seen:  # small models list a party twice
            continue
        seen.add(said)
        entity_id = next(
            (linked[key] for kind in ("Person", "Organization") if (key := name_key(party.name, kind)) in linked),
            None,
        )
        parties.append(
            {
                "label": party.name.strip(),
                "text": clean(party.involvement, 400),
                "entity_id": entity_id,
                "source_ids": briefing.source_ids(party.sources)[:MAX_CITATIONS],
            }
        )
    involved = [p["entity_id"] for p in parties if p["entity_id"]]
    return _insight(
        ctx,
        "case",
        "case reader",
        [id, *dict.fromkeys(involved)],
        f"Case {(case.get('attributes') or {}).get('case_number') or name_of(case)}",
        sources=briefing.cited(),
        summary=clean(review.summary),
        sections=[
            *_section("Parties", parties),
            *_section("Worth checking", [{"text": clean(g, 300), "source_ids": []} for g in review.gaps[:3] if g.strip()]),
        ],
    )


async def review_tree(ctx: ReviewContext, graph: Graph, root: str, depth: int) -> list[Record]:
    limit = ctx.settings.review_local_max_nodes if ctx.local else ctx.settings.review_max_nodes
    ids = graph.tree(root, depth, limit)
    await ctx.say(f"Reviewing {len(ids)} entit{'y' if len(ids) == 1 else 'ies'} around {name_of(graph.entities.get(root))}.")
    reviews = await _each(ctx, graph, ids)

    done = [r for r in reviews if r]
    if len(done) < 2:
        return done
    left = ctx.time_left()
    if left is not None and left < _WORTH_STARTING:
        await ctx.say("No time left for the overview; the single reviews stand.")
        return done

    briefing = Briefing(graph, ctx.budget)
    blocks = [f"## {r['title']}\n{r['summary']}" for r in done]
    links = [
        f"- {c.get('claim_text') or c.get('predicate')}"
        for c in graph.claims
        if set(c.get("subject_ids", [])) & set(ids) and set(c.get("reference_ids", [])) & set(ids)
    ][:40]
    text = "Reviews:\n\n" + "\n\n".join(blocks) + "\n\nLinks between them:\n" + ("\n".join(links) or "none")
    for id in ids:
        briefing.entity(id, max_claims=3)  # numbers the sources, for the citations
    text = _fit(text, briefing, ctx.budget)
    with trace.span("agent", f"tree overview · {name_of(graph.entities.get(root))}", root=root, depth=depth, nodes=ids):
        overview = await ask(ctx.model, Answer, [("system", TREE_SYSTEM), ("human", text)], ctx.timeout())
    tree = _insight(
        ctx,
        "tree",
        "tree reviewer",
        [root, *[i for i in ids if i != root]],
        f"Overview around {name_of(graph.entities.get(root))}",
        sources=briefing.cited(),
        summary=clean(overview.answer, 1600),
        sections=_section("Points", _points(briefing, overview.points[:6])),
        depth=depth,
    )
    await ctx.publish(tree)
    return [*done, tree]


async def ask_about(ctx: ReviewContext, graph: Graph, ids: list[str], prompt: str | None) -> Record:
    briefing = Briefing(graph, ctx.budget)
    per = max(4, 30 // max(1, len(ids)))
    blocks = "\n\n".join(briefing.entity(id, max_claims=per) for id in ids)
    question = (prompt or "").strip() or "What connects these entities?"
    text = _fit(f"Question: {question}\n\nSelected entities:\n\n{blocks}", briefing, ctx.budget)
    with trace.span("agent", f"question · {_short(question, 60)}", entity_ids=ids, prompt=prompt) as span:
        answer = await ask(ctx.model, Answer, [("system", ANSWER_SYSTEM), ("human", text)], ctx.timeout())
        span.note(answer=answer.answer)
    names = ", ".join(name_of(graph.entities.get(id)) for id in ids[:3]) + (" …" if len(ids) > 3 else "")
    return _insight(
        ctx,
        "selection",
        "analyst",
        ids,
        question if prompt else f"What connects {names}",
        sources=briefing.cited(),
        summary=clean(answer.answer, 1600),
        sections=_section("Points", _points(briefing, answer.points[:6])),
        prompt=prompt or None,
    )


async def _each(ctx: ReviewContext, graph: Graph, ids: list[str]) -> list[Record | None]:
    """Review several entities, as many at a time as the model allows,
    publishing each review the moment it is done."""
    slots = asyncio.Semaphore(ctx.limits.concurrency)
    failures: list[str] = []

    async def one(id: str) -> Record | None:
        async with slots:
            left = ctx.time_left()
            if left is not None and left < _WORTH_STARTING:
                return None
            try:
                entity = graph.entities.get(id)
                with trace.span(
                    "agent",
                    f"{'case' if is_case(entity) else 'node'} review · {name_of(entity)}",
                    entity_id=id,
                    type=(entity or {}).get("type"),
                ) as span:
                    insight = await review_node(ctx, graph, id)
                    span.note(summary=insight.get("summary"), cited=len(insight.get("sources") or {}))
            except Exception as exc:
                log.warning("review of %s failed", id, exc_info=True)
                failures.append(f"{name_of(graph.entities.get(id))}: {type(exc).__name__}")
                return None
            await ctx.publish(insight)
            return insight

    reviews = await asyncio.gather(*(one(id) for id in ids))
    skipped = sum(r is None for r in reviews) - len(failures)
    if failures and len(failures) == len(ids):
        raise RuntimeError(f"every review failed ({failures[0]})")
    if failures:
        await ctx.say(f"{len(failures)} review(s) failed: {'; '.join(failures[:3])}.")
    if skipped:
        await ctx.say(f"{skipped} entit{'y was' if skipped == 1 else 'ies were'} not reviewed: the model ran out of time.")
    return list(reviews)


def _fit(text: str, briefing: Briefing, budget: int) -> str:
    """The records first, then the sources in whatever room is left."""
    room = max(1_500, budget - len(text))
    full = f"{text}\n\n{briefing.sources_text(room)}"
    return full if len(full) <= budget + 2_000 else full[: budget + 2_000] + "\n[cut to fit]"


async def run_review(ctx: ReviewContext, payload: Record, full_texts: dict[str, Record]) -> dict[str, Any]:
    """One review request: `mode` is node, tree or selection."""
    if ctx.model is None:
        raise NoModel(
            ctx.llm.get("problem")
            or "no model is configured: pick one in Settings → AI model, or set LLM_MODEL on the server"
        )
    graph = Graph.build(payload, full_texts)
    ids = [id for id in payload.get("entity_ids") or [] if id in graph.entities]
    if not ids:
        raise KeyError("none of the entities to review is in the graph that was sent")

    mode = payload.get("mode", "node")
    if mode == "tree":
        insights = await review_tree(ctx, graph, ids[0], int(payload.get("depth") or 1))
    elif mode == "selection":
        insight = await ask_about(ctx, graph, ids[:40], payload.get("prompt"))
        await ctx.publish(insight)
        insights = [insight]
    else:
        insights = [i for i in await _each(ctx, graph, ids[:MAX_NODES_PER_REQUEST]) if i]
    return {"insights": len(insights), "mode": mode}


# --- chat --------------------------------------------------------------------------


def chat_context(graph: Graph, selection: list[str], budget: int) -> tuple[str, Briefing]:
    """The graph as the chat model sees it: an overview, the selected nodes in
    detail, and the sources those cite."""
    briefing = Briefing(graph, budget)
    seed = graph.entities.get(graph.seed_id or "")
    by_degree = sorted(graph.entities, key=lambda id: -len(graph.claims_of(id)))
    counts: dict[str, int] = {}
    for entity in graph.entities.values():
        counts[entity.get("type", "?")] = counts.get(entity.get("type", "?"), 0) + 1

    lines = [
        f"Investigation subject: {name_of(seed) if seed else 'unknown'}",
        "Graph: " + ", ".join(f"{n} {t}" for t, n in sorted(counts.items())) + f", {len(graph.claims)} links",
        "",
        "Best connected entities:",
    ]
    for id in by_degree[:25]:
        entity = graph.entities[id]
        lines.append(
            f"- {name_of(entity)} ({entity.get('type')}, {len(graph.claims_of(id))} links)"
            + (f": {_short(entity['description'], 100)}" if entity.get("description") else "")
        )
    if seed:
        lines += ["", "The subject in detail:", briefing.entity(graph.seed_id or "", max_claims=25)]
    picked = [id for id in selection if id in graph.entities][:12]
    if picked:
        lines += ["", "Selected by the journalist:"]
        lines += [briefing.entity(id, max_claims=12) for id in picked]
    text = "\n".join(lines)
    return _fit(text, briefing, budget), briefing


async def run_chat(ctx: ReviewContext, payload: Record, full_texts: dict[str, Record]) -> dict[str, Any]:
    if ctx.model is None:
        raise NoModel(
            ctx.llm.get("problem")
            or "no model is configured: pick one in Settings → AI model, or set LLM_MODEL on the server"
        )
    graph = Graph.build(payload, full_texts)
    context, briefing = (
        chat_context(graph, payload.get("selection") or [], ctx.budget)
        if graph.entities
        else ("No graph yet: the journalist has not run a search.", Briefing(graph, ctx.budget))
    )
    history = (payload.get("messages") or [])[-(8 if ctx.local else 20) :]
    messages: list[Message] = [("system", f"{CHAT_SYSTEM}\n\n<graph>\n{context}\n</graph>")]
    messages += [("ai" if m.get("role") == "assistant" else "human", str(m.get("content", ""))) for m in history]

    trace.mark("agent", "chat context", turns=len(history), selection=payload.get("selection") or [], context_chars=len(context))
    answer, pending, flushed = [], [], time.monotonic()
    async for piece in stream_text(ctx.model, messages, ctx.limits.timeout):
        answer.append(piece)
        pending.append(piece)
        if time.monotonic() - flushed >= _FLUSH_SECONDS:
            await ctx.emit(EventType.CHAT_DELTA, {"text": "".join(pending)})
            pending, flushed = [], time.monotonic()
    if pending:
        await ctx.emit(EventType.CHAT_DELTA, {"text": "".join(pending)})
    text = "".join(answer).strip()
    # [n] in the answer -> source id, so the browser can link the citations.
    cited = briefing.cited()
    await ctx.emit(EventType.CHAT_MESSAGE, {"text": text, "model": ctx.llm.get("model"), "sources": cited})
    return {"characters": len(text)}


def why(exc: BaseException, status: dict[str, Any] | None = None) -> str:
    """What the user is told when a review or a chat fails."""
    if isinstance(exc, NoModel):
        return str(exc)
    if isinstance(exc, KeyError):
        return str(exc.args[0]) if exc.args else "unknown entity"
    if isinstance(exc, TimeoutError):
        if (status or {}).get("local"):
            return "the local model was too slow (on a CPU a review can take minutes); try a smaller model or one node"
        return "the model did not answer in time"
    detail = " ".join(str(exc).split())[:200]
    return f"{type(exc).__name__}: {detail}" if detail else type(exc).__name__
