# Offline Reading pack

ToddlerBox's web activity uses the same 75 illustrated words, 26 letter sounds
and 26 letter names as the desktop activity. See [upstream credits and
preparation](upstream-README.md) and the accompanying [license texts](licenses/)
for source attribution. For the upstream file names and immutable source
revisions, see `upstream-outputs.json` and `upstream-sources.json`. This
directory includes the original speech recordings and editable illustrations.

The web pack retains original prepared PNGs and groups its 56 px previews in a
single atlas. `words.pcm` and `letters.pcm` store mono, signed, little-endian
16-bit PCM at 44.1 kHz. The web catalog retains the desktop frame offsets within each clip. When an
original Ogg recording exceeds full scale, the packer decodes it in float,
applies the original fixed RMS target and peak ceiling, then quantizes once.
Unchanged clips and individual sound slices retain their prepared bytes.

Rebuild with the checked-in prepared assets from the
[ToddlerBox source repository](https://github.com/famulare/ToddlerBox),
using that project's pinned Pillow environment. Use the revision below to include
the approved short-u recording of *plum*:

```sh
pack_source=$(mktemp -d)
git -C ../ToddlerBox archive 2c2cec9b1f4bcd4633a6b235c3697e106258ad21 assets/reading | tar -x -C "$pack_source"
uv run --project ../ToddlerBox --with soundfile==0.13.1 --with numpy python public/reading/pack.py "$pack_source/assets/reading" public/reading
```
