"""Publication cards and their EmbeddingGemma 2 vectors.

The model contract is the one DREVisualizations publishes for AMIRA
(``tools/embeddings/build_embeddings.py``, ``docs/SEMANTIC_EMBEDDINGS.md``):
the same open model at the same pinned revision, CPU float32 inference, the
sentence-similarity task prefix and unit-L2 vectors. A card is title, type,
keywords and abstract under the same 900-word budget, and a record is
low-signal under the same 100-character rule. Vectors are cached by card
hash, so a scheduled rebuild only embeds new or edited records.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

MODEL = "google/embeddinggemma-2"
# Pinned Hub commit: a new revision is a new vector space, like a new model.
MODEL_REVISION = "914f7f89142e33e77833254d9c9b90c3cef7303b"
OUTPUT_DIMS = 768
TASK_PREFIX = "task: sentence similarity | query: "
# float16 overflows this model and yields NaN or silently degraded vectors.
INFERENCE_DTYPE = "float32"
BATCH_SIZE = 16
CARD_MAX_WORDS = 900
LOW_SIGNAL_THRESHOLD = 100
SCHEMA_VERSION = 1

Embedder = Callable[[Sequence[str]], Any]


@dataclass
class Card:
    id: int
    text: str
    content_hash: str
    low_signal: bool
    truncated: bool


def build_card(publication: dict[str, Any], type_label: str, keyword_labels: list[str]) -> Card:
    keywords = [keyword_labels[i] for i in publication["keywords"]]
    parts = [f"Title: {publication['title']}", f"Type: {type_label}"]
    if keywords:
        parts.append("Keywords: " + "; ".join(keywords))
    if publication["abstract"]:
        parts.append(f"Abstract: {publication['abstract']}")
    text = "\n".join(parts)
    words = text.split()
    truncated = len(words) > CARD_MAX_WORDS
    if truncated:
        text = " ".join(words[:CARD_MAX_WORDS])
    signal = len(" ".join(filter(None, [publication["title"], publication["abstract"], *keywords])))
    return Card(
        id=publication["id"],
        text=text,
        content_hash=hashlib.sha256(text.encode("utf-8")).hexdigest(),
        low_signal=signal < LOW_SIGNAL_THRESHOLD,
        truncated=truncated,
    )


class GemmaEmbedder:
    """EmbeddingGemma 2 text encoder on CPU; vision and audio stay unloaded."""

    def __init__(self) -> None:
        import torch
        from sentence_transformers import SentenceTransformer

        self._model = SentenceTransformer(
            MODEL,
            revision=MODEL_REVISION,
            device="cpu",
            config_kwargs={"vision_config": None, "audio_config": None},
            model_kwargs={"dtype": getattr(torch, INFERENCE_DTYPE)},
        )
        # The checkpoint declares no limit; cards stay far below the 8K window.
        self._model.max_seq_length = 8192

    def __call__(self, texts: Sequence[str]):
        import numpy as np

        vectors = self._model.encode(
            list(texts),
            prompt=TASK_PREFIX,
            batch_size=BATCH_SIZE,
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        if vectors.shape != (len(texts), OUTPUT_DIMS):
            raise RuntimeError(f"EmbeddingGemma returned shape {vectors.shape}")
        if not np.isfinite(vectors).all():
            raise RuntimeError("EmbeddingGemma returned non-finite values; check the inference dtype")
        return vectors.astype(np.float32)


def contract() -> dict[str, Any]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "model": MODEL,
        "modelRevision": MODEL_REVISION,
        "dimensions": OUTPUT_DIMS,
        "taskPrefix": TASK_PREFIX,
        "inferenceDtype": INFERENCE_DTYPE,
        "normalization": "l2",
    }


def load_cache(path: Path) -> dict[str, list[float]]:
    """Vectors by card hash, or nothing when the cache was built under
    another model contract (a different space is not reusable)."""
    try:
        cache = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(cache, dict) or cache.get("contract") != contract():
        return {}
    vectors = cache.get("vectors")
    return vectors if isinstance(vectors, dict) else {}


def save_cache(path: Path, vectors: dict[str, list[float]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"contract": contract(), "vectors": vectors}), encoding="utf-8")
    tmp.replace(path)


def embed_cards(
    cards: Sequence[Card], cache_path: Path, embedder_factory: Callable[[], Embedder], force: bool = False
):
    """Return the L2-normalised matrix (row order = cards) and cache stats.
    The model is only loaded when some card is not in the cache."""
    import numpy as np

    cached = {} if force else load_cache(cache_path)
    live = {card.content_hash for card in cards}
    pending: dict[str, str] = {}
    for card in cards:
        if card.content_hash not in cached:
            pending.setdefault(card.content_hash, card.text)
    if pending:
        embed = embedder_factory()
        queue = list(pending.items())
        for offset in range(0, len(queue), BATCH_SIZE):
            batch = queue[offset : offset + BATCH_SIZE]
            vectors = np.asarray(embed([text for _, text in batch]), dtype=np.float32)
            if vectors.shape != (len(batch), OUTPUT_DIMS) or not np.isfinite(vectors).all():
                raise RuntimeError(f"Embedder returned an invalid batch of shape {vectors.shape}")
            for (content_hash, _), vector in zip(batch, vectors, strict=True):
                cached[content_hash] = [round(float(v), 7) for v in vector]
            print(f"  embedded {min(offset + len(batch), len(queue))}/{len(queue)}")
            # Keep finished batches, so an interrupted run resumes.
            save_cache(cache_path, {h: v for h, v in cached.items() if h in live})
    save_cache(cache_path, {h: v for h, v in cached.items() if h in live})

    matrix = np.asarray([cached[card.content_hash] for card in cards], dtype=np.float32)
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    if np.any(norms == 0):
        raise ValueError("Embedding matrix contains a zero vector")
    stats = {
        "embedded": len(pending),
        "reused": len(cards) - sum(1 for c in cards if c.content_hash in pending),
    }
    return matrix / norms, stats
