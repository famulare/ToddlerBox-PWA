# Bundled Music audio

The eighteen songs are the original mono 22,050 Hz PCM mixes from ToddlerBox
revision `fb8e197debd4d2b2a65f50a5f37d4b4ebd0dd47a`. The web app uses
the render with one fixed collection gain, before the later 20 ms limiter.
The WAV hashes, score hashes, and cue hashes are in `build-manifest.json`.
To reproduce the tracks, use the pinned revision’s `scripts/build-music.py`
or copy its prepared song WAVs and corresponding manifest from `assets/music`.
The independent keyboard uses the 25 original two-second recordings in
`keys/`. See [credits](CREDITS.md) for sources and licenses.
