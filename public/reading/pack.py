import argparse
import hashlib
import json
from pathlib import Path
import shutil
import wave

import numpy as np
import soundfile as sf
from PIL import Image

RATE = 44100
CELL = 56
COLUMNS = 10


def restored_replay(source, replay, edits):
    """Recover Ogg peaks before the upstream 16-bit intermediate flattens them."""
    name = Path(replay["path"]).stem
    recording = source / "sources" / (name + ".ogg")
    if not recording.is_file():
        return None
    samples, rate = sf.read(recording, dtype="float64")
    if rate != RATE or samples.ndim != 1:
        raise ValueError(f"Unexpected source format: {recording}")
    bounds = edits[name]
    samples = samples[bounds["start"]:bounds["end"]]
    peak = np.max(np.abs(samples))
    if peak <= 1:
        return None  # Preserve the approved upstream bytes for unaffected clips.
    if len(samples) != replay["frames"]:
        raise ValueError(f"Source trim does not match the card: {name}")
    rms = np.sqrt(np.mean(samples ** 2))
    gain = min(4.0, (3000 / 32768) / rms, (25000 / 32768) / peak)
    return np.rint(samples * (gain * 32768)).astype("<i2").tobytes()


def pack(source, output):
    catalogue = json.loads((source / "catalog.json").read_text())
    assert catalogue["sample_rate"] == RATE
    edits = json.loads((source / "edits.json").read_text())
    photos = list(dict.fromkeys(card["image"] for card in catalogue["cards"]))
    atlas = Image.new("RGBA", (CELL * COLUMNS, CELL * ((len(photos) + COLUMNS - 1) // COLUMNS)))
    for index, photo in enumerate(photos):
        assert photo.startswith("images/")
        with Image.open(source / photo) as image:
            tile = image.convert("RGBA").resize((CELL, CELL), Image.Resampling.LANCZOS)
        atlas.paste(tile, (CELL * (index % COLUMNS), CELL * (index // COLUMNS)))
    output.mkdir(parents=True, exist_ok=True)
    atlas.save(output / "previews.png", optimize=True)

    banks = {"words": bytearray(), "letters": bytearray()}
    clips = {kind: {} for kind in banks}

    def gather(kind, speech, start, end, pcm=None):
        if pcm is None:
            with wave.open(str(source / speech["path"]), "rb") as audio:
                assert audio.getparams()[:4] == (1, 2, RATE, speech["frames"])
                audio.setpos(start)
                pcm = audio.readframes(end - start)
        assert len(pcm) == (end - start) * 2
        digest = hashlib.sha256(pcm).digest()
        if digest not in clips[kind]:
            clips[kind][digest] = len(banks[kind]) // 2
            banks[kind].extend(pcm)
        return [clips[kind][digest], end - start]

    cards = []
    for card in catalogue["cards"]:
        kind = card["kind"]
        replay = card["replay"]
        whole_start, whole_frames = gather(
            kind, replay, 0, replay["frames"], restored_replay(source, replay, edits)
        )
        sounds = []
        for cue in card["sequence"]["cues"]:
            if cue["unit"] >= 0:
                assert cue["unit"] == len(sounds)
                sounds.append(gather(kind, card["sequence"], cue["start"], cue["end"]))
        assert len(sounds) == len(card["units"]) if kind == "words" else not sounds
        cards.append({
            "id": card["id"],
            "kind": kind,
            "text": card["text"],
            "units": card["units"],
            "sets": card.get("sets", []),
            "letterAudio": card.get("letter_audio"),
            "image": card["image"],
            "preview": photos.index(card["image"]),
            "whole": [whole_start, whole_frames],
            "voice": [replay["cues"][0]["start"], replay["cues"][0]["end"]],
            "sounds": sounds,
        })
    for kind, bank in banks.items():
        assert len(bank) < 25 * 1024 * 1024
        (output / f"{kind}.pcm").write_bytes(bank)
    (output / "catalog.json").write_text(json.dumps(cards, separators=(",", ":")) + "\n")
    for name in ("images", "sources", "licenses"):
        shutil.copytree(source / name, output / name, dirs_exist_ok=True)
    for name in ("README.md", "catalog.json", "words.json", "outputs.json", "edits.json", "sources.json"):
        shutil.copyfile(source / name, output / f"upstream-{name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    pack(args.source, args.output)
