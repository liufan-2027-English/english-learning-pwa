#!/usr/bin/env python3
"""Generate deterministic MP3 assets for every full item and phrase chunk."""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import edge_tts


ROOT = Path(__file__).resolve().parents[1]
AUDIO_DIR = ROOT / "audio"
TASKS_PATH = AUDIO_DIR / "tasks.json"
MANIFEST_PATH = AUDIO_DIR / "manifest.json"
MANIFEST_JS_PATH = ROOT / "audio-manifest.js"
SW_PATH = ROOT / "sw.js"

VOICE = "en-US-AvaMultilingualNeural"
RATE = "-2%"
VOLUME = "+0%"
PITCH = "+12Hz"
CONCURRENCY = 3
MAX_ATTEMPTS = 5


async def synthesize_one(task: dict, semaphore: asyncio.Semaphore) -> tuple[str, bool, str]:
    destination = ROOT / task["file"]
    if destination.exists() and destination.stat().st_size > 300:
        return task["file"], True, "cached"

    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(".mp3.tmp")

    async with semaphore:
        for attempt in range(1, MAX_ATTEMPTS + 1):
            try:
                if temporary.exists():
                    temporary.unlink()
                communicator = edge_tts.Communicate(
                    task["text"],
                    voice=task.get("voice", VOICE),
                    rate=task.get("rate", RATE),
                    volume=task.get("volume", VOLUME),
                    pitch=task.get("pitch", PITCH),
                )
                await communicator.save(str(temporary))
                if not temporary.exists() or temporary.stat().st_size < 300:
                    raise RuntimeError("生成的音频文件为空或过小")
                os.replace(temporary, destination)
                return task["file"], True, f"generated attempt {attempt}"
            except Exception as error:  # noqa: BLE001 - retry bounded across transient service errors
                if temporary.exists():
                    temporary.unlink()
                if attempt == MAX_ATTEMPTS:
                    return task["file"], False, f"{type(error).__name__}: {error}"
                await asyncio.sleep(min(2 ** attempt, 12))
    return task["file"], False, "unreachable"


def content_revision(files: list[str]) -> str:
    digest = hashlib.sha256()
    for relative in files:
        path = ROOT / relative
        digest.update(relative.encode("utf-8"))
        digest.update(str(path.stat().st_size).encode("ascii"))
        digest.update(path.read_bytes())
    return digest.hexdigest()[:16]


async def main() -> int:
    tasks_document = json.loads(TASKS_PATH.read_text(encoding="utf-8"))
    tasks = tasks_document["tasks"]
    semaphore = asyncio.Semaphore(CONCURRENCY)
    results = await asyncio.gather(*(synthesize_one(task, semaphore) for task in tasks))
    failures = [result for result in results if not result[1]]

    files = sorted(task["file"] for task in tasks if (ROOT / task["file"]).exists())
    manifest = {
        "revision": content_revision(files) if files else "pending",
        "voice": VOICE,
        "rate": RATE,
        "pitch": PITCH,
        "count": len(files),
        "expected": len(tasks),
        "files": files,
    }
    manifest_text = json.dumps(manifest, ensure_ascii=False, separators=(",", ":"))
    MANIFEST_PATH.write_text(manifest_text + "\n", encoding="utf-8")
    MANIFEST_JS_PATH.write_text(
        "window.ENGLISH_STUDIO_AUDIO = " + manifest_text + ";\n",
        encoding="utf-8",
    )

    sw_text = SW_PATH.read_text(encoding="utf-8")
    sw_text = re.sub(
        r"const AUDIO_CACHE_REVISION = '[^']+';",
        f"const AUDIO_CACHE_REVISION = 'audio-{manifest['revision']}';",
        sw_text,
        count=1,
    )
    SW_PATH.write_text(sw_text, encoding="utf-8")

    print(f"Audio manifest: {len(files)}/{len(tasks)} files, revision {manifest['revision']}")
    if failures:
        for relative, _, reason in failures[:30]:
            print(f"FAILED {relative}: {reason}", file=sys.stderr)
        print(f"Total failures: {len(failures)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
