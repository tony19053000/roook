#!/usr/bin/env bash
# Mix voiceover + music (ducked under the voice) + sfx onto a rendered video: mux.sh <video.mp4> <audiodir> <out.mp4>
set -euo pipefail
V=$1; A=$2; OUT=$3
ffmpeg -y -loglevel error -i "$V" -i "$A/vo.wav" -i "$A/music.wav" -i "$A/sfx.wav" -filter_complex \
 "[1:a]asplit=2[vo][sc];[2:a]volume=0.55[m];[m][sc]sidechaincompress=threshold=0.02:ratio=8:attack=30:release=400[md];[3:a]volume=0.8[fx];[vo][md][fx]amix=inputs=3:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]" \
 -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -shortest -movflags +faststart "$OUT"
echo "done $OUT"
