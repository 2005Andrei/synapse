"""The chat model behind the agent stages.

One place decides whether there is a model and how it is called, so the stages
only ever ask for `get_chat_model()` (None = work without one) and `ask()`
(one structured answer). The model is whatever a langchain "provider:model"
string names: a local one served by Ollama ("ollama:qwen2.5"), or a cloud API
("anthropic:claude-opus-5-5"). The server has a default (`LLM_MODEL`); a
search may bring its own (`resolve`).
"""

import asyncio
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.language_models import BaseChatModel
from pydantic import BaseModel

from core import trace
from core.config import get_settings

log = logging.getLogger(__name__)

Message = tuple[str, str]  # ("system" | "human" | "ai", text)
LOCAL = "ollama"
GROQ = "groq"
MAX_KEYS = 10


def provider_of(name: str | None) -> str:
    return (name or "").partition(":")[0].lower() if ":" in (name or "") else ""


@dataclass(frozen=True)
class Limits:
    """How hard a model may be driven."""

    concurrency: int
    max_sources: int
    max_source_chars: int
    timeout: float
    budget: float | None = None  # seconds for all the calls of one search; None = no ceiling


def limits_for(name: str | None) -> Limits:
    settings = get_settings()
    if provider_of(name) != LOCAL:
        return Limits(
            settings.llm_concurrency, settings.llm_max_sources, settings.llm_max_source_chars, settings.llm_timeout_seconds
        )
    # One GPU answers one request at a time, slowly, and Ollama drops whatever
    # does not fit the context window without saying so. So: one call at a
    # time, more patience, and texts cut to what fits beside the instructions
    # (about 2.5 characters per token of Romanian, 1,500 tokens kept free).
    fits = max(2_000, int((settings.llm_context_tokens - 1_500) * 2.5))
    return Limits(
        1,
        min(settings.llm_max_sources, settings.llm_local_max_sources),
        min(settings.llm_max_source_chars, fits),
        max(settings.llm_timeout_seconds, 300),
        settings.llm_local_budget_seconds,
    )


def _content(content: Any) -> str:
    if isinstance(content, list):  # content blocks
        return "\n".join(
            part.get("text") or trace.dumps(part) if isinstance(part, dict) else str(part) for part in content
        )
    return str(content or "")


class ModelCalls(BaseCallbackHandler):
    """Puts every model call in the trace of the run that makes it: the
    messages sent, the answer, tokens and time (see core/trace.py)."""

    run_inline = True  # called where the call is made, so in its context
    raise_error = False

    def __init__(self) -> None:
        self._spans: dict[Any, trace.Span] = {}

    def on_chat_model_start(
        self, serialized: dict[str, Any], messages: list[list[Any]], *, run_id: Any, **kwargs: Any
    ) -> None:
        tracer = trace.current()
        if tracer is None:
            return
        params = kwargs.get("invocation_params") or {}
        meta = kwargs.get("metadata") or {}
        model = meta.get("ls_model_name") or params.get("model") or params.get("model_name") or "model"
        provider = meta.get("ls_provider") or params.get("_type") or ""
        sent = messages[0] if messages else []
        tools = [
            (tool.get("function") or tool).get("name", "?") for tool in params.get("tools") or [] if isinstance(tool, dict)
        ]
        span = tracer.start(
            "llm",
            f"{provider}:{model}" if provider else str(model),
            model=model,
            provider=provider,
            messages=len(sent),
            prompt_chars=sum(len(_content(m.content)) for m in sent),
            tools=tools,
            structured=bool(tools or params.get("format") or params.get("response_format")),
        )
        span.body(
            "prompt",
            "\n\n".join(f"── {getattr(m, 'type', 'message').upper()} ──\n{_content(m.content)}" for m in sent),
        )
        if params.get("tools") or params.get("format"):
            span.body("schema", trace.dumps(params.get("tools") or params.get("format")))
        self._spans[run_id] = span

    def on_llm_end(self, response: Any, *, run_id: Any, **kwargs: Any) -> None:
        span = self._spans.pop(run_id, None)
        if span is None:
            return
        generation = response.generations[0][0] if response.generations and response.generations[0] else None
        message = getattr(generation, "message", None)
        text = _content(getattr(message, "content", None)) if message is not None else getattr(generation, "text", "")
        calls = getattr(message, "tool_calls", None) or []
        usage = getattr(message, "usage_metadata", None) or {}
        output = text + (("\n\n" if text else "") + trace.dumps(calls) if calls else "")
        span.body("output", output)
        span.end(
            "ok",
            tokens_in=usage.get("input_tokens"),
            tokens_out=usage.get("output_tokens"),
            output_chars=len(output),
        )

    def on_llm_error(self, error: BaseException, *, run_id: Any, **kwargs: Any) -> None:
        span = self._spans.pop(run_id, None)
        if span is not None:
            span.end("error", error=f"{type(error).__name__}: {' '.join(str(error).split())[:300]}")


MODEL_CALLS = ModelCalls()


def build_model(name: str, *, api_key: str | None = None, base_url: str | None = None) -> BaseChatModel:
    """Load a model by name. Raises when the provider package is missing or
    the name is not one langchain knows."""
    from langchain.chat_models import init_chat_model

    settings = get_settings()
    options: dict[str, Any] = {}
    if provider_of(name) == LOCAL:
        options = {
            "num_ctx": settings.llm_context_tokens,
            "temperature": 0,
            "num_predict": settings.llm_local_max_tokens,
            # Small models loop ("The accused is accused of…" until the cap).
            "repeat_penalty": 1.1,
        }
        if settings.llm_local_threads:
            options["num_thread"] = settings.llm_local_threads
    elif api_key:
        options["api_key"] = api_key
    if base_url:
        options["base_url"] = base_url
    return init_chat_model(name, callbacks=[MODEL_CALLS], **options)


class ModelPool:
    """One model behind several API keys.

    Each call starts at the next key in turn, so the keys share the load, and
    a key that fails (rate limit, revoked) hands the same call to the next
    one. Quacks like the part of `BaseChatModel` the stages use.
    """

    def __init__(self, models: list[BaseChatModel]):
        if not models:
            raise ValueError("a pool needs at least one model")
        self.models = models
        self._next = 0

    def __len__(self) -> int:
        return len(self.models)

    def _in_turn(self) -> list[BaseChatModel]:
        start = self._next
        self._next = (start + 1) % len(self.models)
        return self.models[start:] + self.models[:start]

    def with_structured_output(self, schema: Any, **options: Any) -> Any:
        first, *rest = [model.with_structured_output(schema, **options) for model in self._in_turn()]
        return first.with_fallbacks(rest) if rest else first

    async def astream(self, messages: Any) -> AsyncIterator[Any]:
        """Stream from the first key that answers. A key that fails before its
        first token is skipped; one that fails mid-answer ends the answer."""
        error: BaseException | None = None
        for model in self._in_turn():
            started = False
            try:
                async for chunk in model.astream(messages):
                    started = True
                    yield chunk
                return
            except Exception as exc:
                if started:
                    raise
                log.warning("one key of the pool failed, trying the next: %s", type(exc).__name__)
                error = exc
        assert error is not None
        raise error


def split_keys(*values: str | list[str] | None) -> list[str]:
    """Distinct non-empty keys, in order, from comma/newline lists or lists."""
    keys: list[str] = []
    for value in values:
        items = value if isinstance(value, list) else (value or "").replace("\n", ",").split(",")
        for key in items:
            key = key.strip()
            if key and key not in keys:
                keys.append(key)
    return keys[:MAX_KEYS]


def build_any(name: str, *, api_keys: list[str] | None = None, base_url: str | None = None) -> Any:
    """A model, or a `ModelPool` when there is more than one key."""
    keys = api_keys or []
    if len(keys) > 1:
        return ModelPool([build_model(name, api_key=key, base_url=base_url) for key in keys])
    return build_model(name, api_key=keys[0] if keys else None, base_url=base_url)


def _try(name: str, **options: Any) -> tuple[Any, str | None]:
    """(model, problem). A model that cannot be loaded is something to report,
    not a reason to fail a search that works fine without it."""
    try:
        return build_any(name, **options), None
    except Exception as exc:  # missing provider package, bad name
        log.warning("model %s could not be loaded", name, exc_info=True)
        return None, f"{type(exc).__name__}: {exc}"


def _server_keys(name: str | None) -> list[str]:
    return split_keys(get_settings().groq_api_keys) if provider_of(name) == GROQ else []


@lru_cache
def _load() -> tuple[BaseChatModel | None, str | None]:
    settings = get_settings()
    if not settings.llm_model:
        return None, None
    return _try(
        settings.llm_model, api_keys=_server_keys(settings.llm_model), base_url=settings.llm_base_url or None
    )


def get_chat_model() -> BaseChatModel | None:
    """The server's default model, or None while none is usable.

    Set LLM_MODEL and install that provider's package
    (`uv sync --extra ollama`, see pyproject.toml).
    """
    return _load()[0]


def llm_status() -> dict[str, Any]:
    """What a run should tell the user about its model: sent with `run.started`."""
    model, problem = _load()
    return _status(get_settings().llm_model or None, model, problem, "server")


def resolve(choice: dict[str, Any] | None) -> tuple[Any, dict[str, Any]]:
    """The model of one search: the user's own (`choice`: model, api_key or
    api_keys, base_url) when they sent one, else the server's default.

    A Groq model the user names without a key of their own runs on the
    server's Groq keys, if it has any."""
    if not choice or not choice.get("model"):
        return get_chat_model(), llm_status()
    name = choice["model"]
    base_url = choice.get("base_url") or (get_settings().llm_base_url if provider_of(name) == LOCAL else None)
    keys = split_keys(choice.get("api_keys"), choice.get("api_key")) or _server_keys(name)
    model, problem = _try(name, api_keys=keys, base_url=base_url or None)
    return model, _status(name, model, problem, "user", keys=len(keys))


def _status(
    name: str | None, model: object, problem: str | None, chosen_by: str, keys: int | None = None
) -> dict[str, Any]:
    status = {
        "model": name,
        "ready": model is not None,
        "problem": problem,
        "local": provider_of(name) == LOCAL,
        "chosen_by": chosen_by,
    }
    if keys and keys > 1:
        status["keys"] = keys
    return status


async def ask[Answer: BaseModel](
    model: BaseChatModel, schema: type[Answer], messages: list[Message], timeout: float | None = None
) -> Answer:
    """One call, answered as `schema`. Raises on timeout or provider error:
    the caller decides what the stage does without the answer."""
    settings = get_settings()
    options = {"method": settings.llm_structured_method} if settings.llm_structured_method else {}
    structured = model.with_structured_output(schema, **options)
    return await asyncio.wait_for(structured.ainvoke(messages), timeout or settings.llm_timeout_seconds)


async def stream_text(
    model: Any, messages: list[Message], timeout: float | None = None
) -> AsyncIterator[str]:
    """A plain-text answer, piece by piece as the model writes it.

    `timeout` is for the wait on each piece, not the whole answer: a slow local
    model that keeps writing is not cut off, one that stalls is."""
    each = timeout or get_settings().llm_timeout_seconds
    stream = model.astream(messages).__aiter__()
    while True:
        try:
            chunk = await asyncio.wait_for(stream.__anext__(), each)
        except StopAsyncIteration:
            return
        text = getattr(chunk, "content", chunk)
        if isinstance(text, list):  # content blocks (Anthropic)
            text = "".join(part.get("text", "") for part in text if isinstance(part, dict))
        if text:
            yield str(text)
