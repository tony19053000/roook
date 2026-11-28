"""Put a human voiceover into the rendered film.

The recording is one take: every script line, in order, with ~2 s of silence between lines. It is cleaned
(high-pass, denoise, loudness), split on the silences, and each line is placed at its caption's start time.
A line longer than its slot is sped up a little (at most 1.15x).

    python myvoice.py <recording> <cues.json> <outdir> [--redo 12,20]

--redo N: line N was read twice; the first take is dropped. Writes <outdir>/vo.wav.
"""

import argparse
import json
import re
import subprocess
from pathlib import Path

SR = 48000
MAX_TEMPO = 1.15


def ffmpeg(*args: str) -> str:
    return subprocess.run(["ffmpeg", "-hide_banner", "-y", *args], check=True, capture_output=True, text=True).stderr


def speech_segments(wav: Path, total: float) -> list[tuple[float, float]]:
    log = ffmpeg("-i", str(wav), "-af", "silencedetect=noise=-38dB:d=0.7", "-f", "null", "-")
    starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", log)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", log)]
    segs, t = [], 0.0
    for s, e in zip(starts, ends + [total] * (len(starts) - len(ends))):
        if s - t > 0.25:
            segs.append((max(0.0, t - 0.08), s + 0.12))
        t = e
    if total - t > 0.25:
        segs.append((max(0.0, t - 0.08), total))
    return segs


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("recording")
    ap.add_argument("cues")
    ap.add_argument("outdir")
    ap.add_argument("--redo", default="")
    a = ap.parse_args()
    out = Path(a.outdir)
    out.mkdir(parents=True, exist_ok=True)
    cues = json.loads(Path(a.cues).read_text())
    duration = cues["duration"]
    caps = sorted((c for c in cues["caps"] if c[2]), key=lambda c: c[0])
    redo = {int(x) for x in a.redo.split(",") if x.strip()}

    clean = out / "clean.wav"
    ffmpeg("-i", a.recording, "-ac", "1", "-ar", str(SR), "-af",
           "highpass=f=80,afftdn=nf=-25,acompressor=threshold=-20dB:ratio=3:attack=5:release=150,loudnorm=I=-16:TP=-2",
           str(clean))
    total = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(clean)],
                                 check=True, capture_output=True, text=True).stdout)
    segs = speech_segments(clean, total)
    expected = len(caps) + len(redo)
    print(f"found {len(segs)} spoken parts, expected {expected}")
    if len(segs) != expected:
        for i, (s, e) in enumerate(segs, 1):
            print(f"  part {i:2d}: {s:7.2f}-{e:7.2f}  ({e - s:.1f}s)")
        raise SystemExit("the number of spoken parts does not match the script; check the pauses or --redo")

    takes, it = [], iter(segs)
    for n in range(1, len(caps) + 1):
        if n in redo:
            next(it)  # the flubbed first take
        takes.append(next(it))

    inputs, chains = [], []
    for i, ((s, e), cap) in enumerate(zip(takes, caps)):
        start, end = cap[0], cap[1]
        nxt = caps[i + 1][0] if i + 1 < len(caps) else duration
        room = min(nxt, end + 1.2) - start - 0.1
        length = e - s
        tempo = min(MAX_TEMPO, max(1.0, length / room))
        flag = "  <-- still long" if length / tempo > room + 0.05 else ""
        print(f"{i + 1:2d}. {length:4.1f}s in {room:4.1f}s slot  x{tempo:.2f}{flag}  {cap[2][:50]}")
        inputs += ["-ss", f"{s:.3f}", "-to", f"{e:.3f}", "-i", str(clean)]
        ms = round(start * 1000)
        chains.append(f"[{i}:a]atempo={tempo:.3f},afade=t=in:d=0.03,areverse,afade=t=in:d=0.08,areverse,adelay={ms}|{ms}[v{i}]")
    mix = ";".join(chains) + ";" + "".join(f"[v{i}]" for i in range(len(takes))) + \
        f"amix=inputs={len(takes)}:normalize=0,apad=whole_dur={duration},atrim=0:{duration}[vo]"
    ffmpeg(*inputs, "-filter_complex", mix, "-map", "[vo]", "-ac", "2", "-ar", str(SR), str(out / "vo.wav"))
    print("done", out / "vo.wav")


if __name__ == "__main__":
    main()
