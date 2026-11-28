"""What outlives a run's in-memory state: full source texts and agent findings.

The browser only ever gets a 280-character excerpt of a source (see
`agents/stages.py`). The agents that review nodes on request need the whole
text, long after the run that fetched it is over, so the scrape stage keeps it
here. Source ids are deterministic (`models/ids.py`), so one copy serves every
run that finds the same source.

Findings ("insights") are what a reviewing agent concluded about entities of
one investigation's graph. They belong to that investigation and expire with it.
"""

import json
from typing import Any

from redis.asyncio import Redis

from core.config import get_settings
from core.redis import PREFIX, run_key

MAX_INSIGHTS = 500


def source_key(source_id: str) -> str:
    return f"{PREFIX}:source:{source_id}"


def insights_key(run_id: str) -> str:
    return f"{run_key(run_id)}:insights"


def payload_key(run_id: str) -> str:
    return f"{run_key(run_id)}:payload"


def trace_key(run_id: str, span_id: str) -> str:
    return f"{run_key(run_id)}:trace:{span_id}"


class Store:
    def __init__(self, redis: Redis):
        self.redis = redis
        self.ttl = get_settings().run_ttl_seconds

    # --- source texts --------------------------------------------------------
    async def keep_sources(self, sources: list[dict[str, Any]]) -> None:
        """Remember full source records (with `content`) for later reviews."""
        if not sources:
            return
        async with self.redis.pipeline(transaction=False) as pipe:
            for source in sources:
                pipe.set(source_key(str(source["id"])), json.dumps(source), ex=self.ttl)
            await pipe.execute()

    async def sources(self, ids: list[str]) -> dict[str, dict[str, Any]]:
        """Full records of the sources still known, by id."""
        if not ids:
            return {}
        found = await self.redis.mget([source_key(id) for id in ids])
        return {id: json.loads(raw) for id, raw in zip(ids, found) if raw}

    # --- trace payloads --------------------------------------------------------
    async def put_trace_bodies(self, run_id: str, span_id: str, bodies: dict[str, str]) -> None:
        """The payloads of one step of a run (request, response, prompt...)."""
        if not bodies:
            return
        key = trace_key(run_id, span_id)
        async with self.redis.pipeline(transaction=False) as pipe:
            pipe.hset(key, mapping=bodies)
            pipe.expire(key, self.ttl)
            await pipe.execute()

    async def trace_bodies(self, run_id: str, span_id: str) -> dict[str, str]:
        return await self.redis.hgetall(trace_key(run_id, span_id))

    # --- findings ------------------------------------------------------------
    async def add_insight(self, run_id: str, insight: dict[str, Any]) -> None:
        key = insights_key(run_id)
        async with self.redis.pipeline(transaction=False) as pipe:
            pipe.rpush(key, json.dumps(insight))
            pipe.ltrim(key, -MAX_INSIGHTS, -1)
            pipe.expire(key, self.ttl)
            await pipe.execute()

    async def insights(self, run_id: str) -> list[dict[str, Any]]:
        return [json.loads(raw) for raw in await self.redis.lrange(insights_key(run_id), 0, -1)]

    # --- job input -------------------------------------------------------------
    async def put_payload(self, run_id: str, payload: dict[str, Any]) -> None:
        """A review's or chat's input (the graph it is about), until the worker takes it."""
        await self.redis.set(payload_key(run_id), json.dumps(payload), ex=get_settings().job_timeout_seconds)

    async def take_payload(self, run_id: str) -> dict[str, Any] | None:
        raw = await self.redis.getdel(payload_key(run_id))
        return json.loads(raw) if raw else None

    async def forget_insight(self, run_id: str, insight_id: str) -> None:
        key = insights_key(run_id)
        kept = [raw for raw in await self.redis.lrange(key, 0, -1) if json.loads(raw).get("id") != insight_id]
        async with self.redis.pipeline(transaction=True) as pipe:
            pipe.delete(key)
            if kept:
                pipe.rpush(key, *kept)
                pipe.expire(key, self.ttl)
            await pipe.execute()
