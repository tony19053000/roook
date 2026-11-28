#!/usr/bin/env bash
# Build the v2 film end to end: captions/cues -> voiceover -> music + sfx -> two parallel renders -> mixed MP4s.
# Usage: build-v2.sh [workdir]   (outputs ~/Videos/Rook-video-v2.mp4 and ~/Videos/Rook-video-v2-clean.mp4)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); W=${1:-$HOME/Videos/rook-v2-work}; HTML=$HERE/rook-film-v2.html
mkdir -p "$W/aud" "$W/snap"
if [ -z "${SKIP_AUDIO:-}" ]; then
  echo "[$(date +%T)] cues"; DUMP=$W/cues.json node "$HERE/snap.mjs" "$HTML" "$W/snap" 1 | grep -v '^PAGE' || true
  echo "[$(date +%T)] voiceover"; node "$HERE/vo.mjs" "$W/cues.json" "$W/vo" && cp "$W/vo/vo.wav" "$W/aud/vo.wav"
  echo "[$(date +%T)] music + sfx"; node "$HERE/sound.mjs" "$W/cues.json" "$W/aud"
fi
DUR=$(python3 -c "import json;print(json.load(open('$W/cues.json'))['duration'])")
# one render at a time, 5 headless Chromes each: more runs out of memory on a 16 GB machine
echo "[$(date +%T)] render with captions (dur $DUR)"; DUR=$DUR node "$HERE/render-par.mjs" "$HTML" "$W/cap.mp4" 5
echo "[$(date +%T)] render clean"; NOCAP=1 DUR=$DUR node "$HERE/render-par.mjs" "$HTML" "$W/clean.mp4" 5
echo "[$(date +%T)] mux"
"$HERE/mux.sh" "$W/cap.mp4" "$W/aud" "$HOME/Videos/Rook-video-v2.mp4"
"$HERE/mux.sh" "$W/clean.mp4" "$W/aud" "$HOME/Videos/Rook-video-v2-clean.mp4"
echo "[$(date +%T)] BUILD DONE"
