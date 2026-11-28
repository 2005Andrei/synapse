"""Source texts and findings in Redis, and the review / chat jobs end to end
(skipped when no Redis is running)."""

from collections.abc import AsyncIterator
from typing import Any
from uuid import uuid4

import pytest
from redis.asyncio import Redis
from redis.exceptions import ConnectionError as RedisConnectionError
from test_review import ANSWERS, FakeModel, graph_payload

from core.events import EventBus
from core.redis import create_redis, run_events_key, run_key
from core.runs import Run, RunStatus, RunStore
from core.store import Store, insights_key, source_key
from workers import tasks


@pytest.fixture
async def redis() -> AsyncIterator[Redis]:
    client = create_redis()
    try:
        await client.ping()
    except RedisConnectionError:
        await client.aclose()
        pytest.skip("Redis is not running (`just redis`)")
    yield client
    await client.aclose()


async def test_source_texts_are_kept_by_id(redis: Redis) -> None:
    store, id = Store(redis), f"test-{uuid4().hex}"
    try:
        await store.keep_sources([{"id": id, "title": "t", "content": "the whole text"}])
        assert (await store.sources([id, "missing"])) == {id: {"id": id, "title": "t", "content": "the whole text"}}
    finally:
        await redis.delete(source_key(id))


async def test_findings_are_listed_in_order_and_can_be_dismissed(redis: Redis) -> None:
    store, run_id = Store(redis), f"test-{uuid4().hex}"
    try:
        for n in range(3):
            await store.add_insight(run_id, {"id": f"i{n}", "summary": str(n)})
        await store.forget_insight(run_id, "i1")
        assert [i["id"] for i in await store.insights(run_id)] == ["i0", "i2"]
    finally:
        await redis.delete(insights_key(run_id))


async def test_a_review_job_keeps_its_findings_with_the_investigation(
    redis: Redis, monkeypatch: pytest.MonkeyPatch
) -> None:
    runs, bus, store = RunStore(redis), EventBus(redis), Store(redis)
    target = Run(query="George Scripcaru", scrapers=[])
    review = Run(query="Review", scrapers=[], kind="review", target_id=target.id, llm="anthropic:x")
    monkeypatch.setattr(
        tasks, "resolve_model", lambda choice: (FakeModel(ANSWERS), {"model": "anthropic:x", "ready": True})
    )
    try:
        await runs.save(target)
        await runs.save(review)
        await store.put_payload(review.id, {**graph_payload(), "mode": "node", "entity_ids": ["p1"]})
        ctx: dict[str, Any] = {"runs": runs, "bus": bus, "store": store}

        stats = await tasks.run_review(ctx, review.id)

        assert stats == {"insights": 1, "mode": "node"}
        assert (await runs.get(review.id)).status is RunStatus.COMPLETED  # type: ignore[union-attr]
        (kept,) = await store.insights(target.id)
        assert kept["entity_ids"] == ["p1"] and kept["review_id"] == review.id
        types = [e.type for e in await bus.read(review.id)]
        assert [t for t in types if t != "trace"] == ["run.started", "node.insight", "run.completed"]
    finally:
        for id in (target.id, review.id):
            await redis.delete(run_key(id), run_events_key(id), insights_key(id), f"{run_key(id)}:heartbeat")


async def test_a_chat_without_a_model_fails_with_a_reason(redis: Redis, monkeypatch: pytest.MonkeyPatch) -> None:
    runs, bus, store = RunStore(redis), EventBus(redis), Store(redis)
    chat = Run(query="Hi", scrapers=[], kind="chat")
    try:
        await runs.save(chat)
        await store.put_payload(chat.id, {"messages": [{"role": "user", "content": "Hi"}]})
        await tasks.run_chat({"runs": runs, "bus": bus, "store": store}, chat.id)

        failed = await runs.get(chat.id)
        assert failed.status is RunStatus.FAILED and "no model" in (failed.error or "")  # type: ignore[union-attr]
    finally:
        await redis.delete(run_key(chat.id), run_events_key(chat.id), f"{run_key(chat.id)}:heartbeat")
