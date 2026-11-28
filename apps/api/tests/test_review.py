"""Agents called on part of a graph: what they read, and what of their answer is kept."""

from typing import Any

import pytest

from agents import llm as llm_module
from agents.llm import ModelPool, resolve, split_keys
from agents.review import (
    Answer,
    Briefing,
    CaseReview,
    Graph,
    NodeReview,
    NoModel,
    ReviewContext,
    run_chat,
    run_review,
)
from connectors.anaf.portal_just import _hearing_list, _party_list
from core.config import Settings

PERSON, COMPANY, CASE, CITY, FAR = "p1", "c1", "d1", "o2", "x9"


def graph_payload(**extra: Any) -> dict[str, Any]:
    """A person who runs a company and is a party, with the city, to a case."""
    entities = [
        {"id": PERSON, "type": "Person", "aliases": ["George Scripcaru"], "description": "Fost primar", "attributes": {}},
        {"id": COMPANY, "type": "Organization", "aliases": ["ACME SRL"], "description": "", "attributes": {"cui": "123"}},
        {"id": CITY, "type": "Organization", "aliases": ["MUNICIPIUL BRAŞOV"], "description": "", "attributes": {}},
        {"id": FAR, "type": "Person", "aliases": ["Ion Departe"], "description": "", "attributes": {}},
        {
            "id": CASE,
            "type": "Document",
            "aliases": ["Dosar 100/62/2020"],
            "description": "anulare act — Tribunalul Braşov",
            "attributes": {
                "case_number": "100/62/2020",
                "party_list": [
                    {"name": "MUNICIPIUL BRAŞOV", "role": "Pârât"},
                    {"name": "SCRIPCARU GEORGE", "role": "Reclamant"},
                ],
                "hearing_list": [{"date": "2021-03-01T00:00:00", "ruling": "Respinge acţiunea."}],
            },
        },
    ]
    claims = [
        {"id": "k1", "subject_ids": [PERSON], "reference_ids": [COMPANY], "predicate": "Director_Of",
         "claim_text": "George Scripcaru administrează ACME SRL.", "source_ids": ["s1"], "claim_status": "Reported", "confidence": 0.9},
        {"id": "k2", "subject_ids": [PERSON], "reference_ids": [CASE], "predicate": "Plaintiff_In",
         "claim_text": "SCRIPCARU GEORGE — Reclamant în dosarul 100/62/2020.", "source_ids": ["s2"], "claim_status": "Reported", "confidence": 0.9},
        {"id": "k3", "subject_ids": [CITY], "reference_ids": [CASE], "predicate": "Defendant_In",
         "claim_text": "MUNICIPIUL BRAŞOV — Pârât în dosarul 100/62/2020.", "source_ids": ["s2"], "claim_status": "Reported", "confidence": 0.9},
        {"id": "k4", "subject_ids": [FAR], "reference_ids": [COMPANY], "predicate": "Shareholder_In",
         "claim_text": "Ion Departe e asociat.", "source_ids": [], "claim_status": "Reported", "confidence": 0.5},
    ]  # fmt: skip
    sources = [
        {"id": "s1", "title": "Registrul comerțului", "publisher": "ONRC", "content": "excerpt…"},
        {"id": "s2", "title": "Dosar 100/62/2020", "publisher": "Portal Just", "content": "excerpt…"},
    ]
    return {"graph": {"entities": entities, "claims": claims, "sources": sources, "seed_id": PERSON}, **extra}


class FakeModel:
    """Answers whichever shape it is asked for with a canned answer."""

    def __init__(self, answers: dict[type, Any] | None = None, fail: Exception | None = None) -> None:
        self.answers = answers or {}
        self.fail = fail
        self.prompts: list[tuple[type, list]] = []

    def with_structured_output(self, schema: type, **_: Any) -> "Bound":
        return Bound(self, schema)

    async def astream(self, messages: list) -> Any:
        self.prompts.append((str, messages))
        for piece in ["George ", "Scripcaru ", "runs ACME [1]."]:
            yield type("Chunk", (), {"content": piece})()


class Bound:
    def __init__(self, model: FakeModel, schema: type) -> None:
        self.model, self.schema = model, schema

    async def ainvoke(self, messages: list) -> Any:
        self.model.prompts.append((self.schema, messages))
        if self.model.fail:
            raise self.model.fail
        return self.schema.model_validate(self.model.answers[self.schema])

    def with_fallbacks(self, others: list) -> "Fallbacks":
        return Fallbacks([self, *others])


class Fallbacks:
    def __init__(self, chain: list) -> None:
        self.chain = chain

    async def ainvoke(self, messages: list) -> Any:
        error = None
        for bound in self.chain:
            try:
                return await bound.ainvoke(messages)
            except Exception as exc:
                error = exc
        raise error  # type: ignore[misc]


NODE_ANSWER = {
    "summary": "Former mayor who runs ACME SRL.",
    "facts": [{"text": "Administrator of ACME SRL.", "sources": [1, 42]}],
    "ties": [{"text": "Plaintiff against the city.", "sources": [2]}],
    "gaps": ["When did the mandate end?", " "],
}
CASE_ANSWER = {
    "summary": "An annulment action against the city; dismissed in 2021.",
    "parties": [
        {"name": "Scripcaru George", "involvement": "Brought the action.", "sources": [1]},
        {"name": "Municipiul Brașov", "involvement": "Defended it.", "sources": []},
        {"name": "Somebody Else", "involvement": "Not a node.", "sources": []},
    ],
    "gaps": [],
}
ANSWERS = {
    NodeReview: NODE_ANSWER,
    CaseReview: CASE_ANSWER,
    Answer: {"answer": "They share a case.", "points": [{"text": "Both are parties.", "sources": [1]}]},
}


def context(model: Any, local: bool = False, **settings: Any) -> tuple[ReviewContext, list]:
    events: list[tuple[str, dict]] = []
    kept: list[dict] = []

    async def emit(type: str, data: dict) -> None:
        events.append((str(type), data))

    async def keep(insight: dict) -> None:
        kept.append(insight)

    llm = {"model": "ollama:tiny" if local else "anthropic:x", "local": local}
    ctx = ReviewContext(emit=emit, settings=Settings(**settings), model=model, llm=llm, review_id="r1", keep=keep)
    return ctx, events


def insights(events: list) -> list[dict]:
    return [data["insight"] for type, data in events if type == "node.insight"]


def test_a_tree_goes_ring_by_ring_and_stops_at_the_limit() -> None:
    graph = Graph.build(graph_payload())
    assert graph.tree(PERSON, depth=1, limit=10) == [PERSON, COMPANY, CASE]
    assert graph.tree(PERSON, depth=2, limit=10) == [PERSON, COMPANY, CASE, FAR, CITY]
    assert graph.tree(PERSON, depth=2, limit=2) == [PERSON, COMPANY]


def test_sources_are_numbered_as_first_cited_and_map_back() -> None:
    graph = Graph.build(graph_payload(), {"s1": {"content": "the full registry text"}})
    briefing = Briefing(graph, 10_000)
    text = briefing.entity(PERSON)
    assert "[1]" in text and "[2]" in text
    assert briefing.source_ids([2, 1, 7, 2]) == ["s2", "s1"]
    assert "the full registry text" in briefing.sources_text()


async def test_a_node_review_keeps_only_citations_that_exist() -> None:
    ctx, events = context(FakeModel(ANSWERS))
    stats = await run_review(ctx, {**graph_payload(), "mode": "node", "entity_ids": [PERSON]}, {})

    (insight,) = insights(events)
    assert stats == {"insights": 1, "mode": "node"}
    assert insight["entity_ids"] == [PERSON] and insight["kind"] == "node"
    assert set(insight["sources"].values()) == {"s1", "s2"}
    sections = {s["title"]: s["items"] for s in insight["sections"]}
    # [42] was never given to the model; the blank gap is dropped.
    assert sections["Facts"][0]["source_ids"] == ["s1"]
    assert [g["text"] for g in sections["Worth checking"]] == ["When did the mandate end?"]


async def test_a_case_review_ties_each_party_back_to_its_node() -> None:
    model = FakeModel(ANSWERS)
    ctx, events = context(model)
    await run_review(ctx, {**graph_payload(), "mode": "node", "entity_ids": [CASE]}, {})

    (insight,) = insights(events)
    assert insight["kind"] == "case" and insight["title"] == "Case 100/62/2020"
    parties = {p["label"]: p["entity_id"] for p in insight["sections"][0]["items"]}
    # Spelled differently from the graph, still the same node; an unknown name stays unlinked.
    assert parties == {"Scripcaru George": PERSON, "Municipiul Brașov": CITY, "Somebody Else": None}
    assert insight["entity_ids"] == [CASE, PERSON, CITY]
    # The model read the parties and the latest ruling.
    (_, messages), = model.prompts
    assert "Respinge acţiunea" in messages[1][1] and "SCRIPCARU GEORGE (Reclamant)" in messages[1][1]


async def test_a_tree_review_reviews_each_node_then_writes_an_overview() -> None:
    ctx, events = context(FakeModel(ANSWERS))
    await run_review(ctx, {**graph_payload(), "mode": "tree", "entity_ids": [PERSON], "depth": 1}, {})

    found = insights(events)
    # One review per node (in whatever order they finish), the overview last.
    assert sorted(i["kind"] for i in found[:3]) == ["case", "node", "node"]
    tree = found[-1]
    assert tree["kind"] == "tree" and set(tree["entity_ids"]) == {PERSON, COMPANY, CASE}


async def test_a_local_model_reviews_a_smaller_tree() -> None:
    ctx, events = context(FakeModel(ANSWERS), local=True, review_local_max_nodes=2)
    await run_review(ctx, {**graph_payload(), "mode": "tree", "entity_ids": [PERSON], "depth": 2}, {})
    reviewed = [i["entity_ids"][0] for i in insights(events) if i["kind"] != "tree"]
    assert sorted(reviewed) == sorted([PERSON, COMPANY])


async def test_a_question_about_a_selection_is_attached_to_every_selected_node() -> None:
    ctx, events = context(FakeModel(ANSWERS))
    payload = {**graph_payload(), "mode": "selection", "entity_ids": [PERSON, CITY], "prompt": "How are they tied?"}
    await run_review(ctx, payload, {})
    (insight,) = insights(events)
    assert insight["entity_ids"] == [PERSON, CITY]
    assert insight["title"] == "How are they tied?" and insight["prompt"] == "How are they tied?"


async def test_without_a_model_a_review_says_so() -> None:
    ctx, _ = context(None)
    with pytest.raises(NoModel):
        await run_review(ctx, {**graph_payload(), "mode": "node", "entity_ids": [PERSON]}, {})


async def test_every_review_failing_fails_the_job() -> None:
    ctx, _ = context(FakeModel(fail=TimeoutError()))
    with pytest.raises(RuntimeError, match="every review failed"):
        await run_review(ctx, {**graph_payload(), "mode": "node", "entity_ids": [PERSON, COMPANY]}, {})


async def test_a_chat_answer_is_streamed_then_sent_whole_with_its_citations() -> None:
    model = FakeModel()
    ctx, events = context(model)
    payload = {**graph_payload(), "messages": [{"role": "user", "content": "Who is he?"}], "selection": [COMPANY]}
    await run_chat(ctx, payload, {})

    deltas = "".join(d["text"] for t, d in events if t == "chat.delta")
    ((_, final),) = [(t, d) for t, d in events if t == "chat.message"]
    assert deltas == "George Scripcaru runs ACME [1]." == final["text"]
    assert set(final["sources"].values()) <= {"s1", "s2"} and final["sources"]
    (_, messages), = model.prompts
    assert messages[0][0] == "system" and "George Scripcaru" in messages[0][1]
    assert messages[-1] == ("human", "Who is he?")


# --- several keys ----------------------------------------------------------------


def test_keys_are_split_deduplicated_and_capped() -> None:
    assert split_keys("a, b\nc", ["b", "d", ""], None) == ["a", "b", "c", "d"]
    assert len(split_keys([str(i) for i in range(30)])) == 10


async def test_a_pool_takes_keys_in_turn_and_skips_a_failing_one() -> None:
    good, bad = FakeModel(ANSWERS), FakeModel(fail=RuntimeError("429 rate limited"))
    pool = ModelPool([bad, good])  # type: ignore[list-item]
    for _ in range(2):  # starting at either key, the good one answers
        answer = await pool.with_structured_output(Answer).ainvoke([])
        assert answer.answer == "They share a case."
    # Call 1 starts at the bad key and falls over to the good one; call 2 starts at the good one.
    assert len(bad.prompts) == 1 and len(good.prompts) == 2


def test_several_user_keys_make_a_pool(monkeypatch: pytest.MonkeyPatch) -> None:
    built: list[str | None] = []

    def fake_build(name: str, *, api_key: str | None = None, base_url: str | None = None) -> object:
        built.append(api_key)
        return object()

    monkeypatch.setattr(llm_module, "build_model", fake_build)
    model, status = resolve({"model": "groq:llama-3.3-70b-versatile", "api_keys": ["k1", "k2", "k1"]})
    assert isinstance(model, ModelPool) and len(model) == 2 and built == ["k1", "k2"]
    assert status["ready"] and status["keys"] == 2


def test_a_groq_model_without_a_key_of_its_own_uses_the_servers(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(llm_module, "build_model", lambda name, **options: options)
    monkeypatch.setattr(llm_module, "get_settings", lambda: Settings(groq_api_keys="s1,s2"))
    model, _ = resolve({"model": "groq:llama-3.3-70b-versatile"})
    assert isinstance(model, ModelPool) and [m["api_key"] for m in model.models] == ["s1", "s2"]


# --- what a court case keeps for the browser --------------------------------------------


def test_a_case_keeps_its_parties_and_its_latest_hearings() -> None:
    parti = [
        {"nume": "MUNICIPIUL BRAŞOV, PRIN PRIMAR GEORGE SCRIPCARU", "calitate": "Pârât"},
        {"nume": "POPESCU ION", "calitate": "Reclamant"},
    ]
    listed = _party_list(parti, ["popescu"])
    assert listed[0] == {"name": "POPESCU ION", "role": "Reclamant", "raw": "POPESCU ION"}
    assert listed[1]["name"] == "MUNICIPIUL BRAŞOV"

    sedinte = [
        {"data": "2020-01-10T00:00:00", "ora": "09:00", "complet": "C1", "solutie": "Amână"},
        {"data": "2021-05-03T00:00:00", "ora": "N/A", "complet": "C1", "solutie": "x" * 900},
    ]
    hearings = _hearing_list(sedinte)
    assert [h["date"][:4] for h in hearings] == ["2021", "2020"]
    assert hearings[0]["time"] is None and len(hearings[0]["ruling"]) == 500


def test_repeated_sentences_are_dropped_and_long_text_cut_at_a_sentence() -> None:
    from agents.review import clean

    looped = "He is accused. The case is pending. He is accused. he is accused."
    assert clean(looped) == "He is accused. The case is pending."
    long = " ".join(f"Sentence number {n}." for n in range(100))
    assert clean(long, 100).endswith(".") and len(clean(long, 100)) <= 100


async def test_a_point_is_kept_once_and_cites_a_few_sources_at_most() -> None:
    answer = {
        **NODE_ANSWER,
        "facts": [
            {"text": "He was accused.", "sources": [1, 2, 1, 2]},
            {"text": "he was accused", "sources": [1]},
        ],
    }
    ctx, events = context(FakeModel({**ANSWERS, NodeReview: answer}))
    await run_review(ctx, {**graph_payload(), "mode": "node", "entity_ids": [PERSON]}, {})
    (insight,) = insights(events)
    facts = next(s["items"] for s in insight["sections"] if s["title"] == "Facts")
    assert [f["text"] for f in facts] == ["He was accused."] and facts[0]["source_ids"] == ["s1", "s2"]
