// Voiceover: one neural-TTS clip per caption, placed at the caption's start. node vo.mjs <caps.json> <outdir> -> <outdir>/vo.wav
// Needs network (edge-tts via uvx). A clip that would run into the next caption is re-spoken faster.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [,, capsFile, out] = process.argv;
const VOICE = process.env.VOICE || "en-US-AndrewMultilingualNeural";
const { duration, caps } = JSON.parse(readFileSync(capsFile, "utf8"));
mkdirSync(out, { recursive: true });
const dur = f => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());
const say = (text, rate, f) => {
  for (let attempt = 1; ; attempt++) { /* the TTS service drops a request now and then */
    try { return execFileSync("uvx", ["edge-tts", "--voice", VOICE, `--rate=${rate >= 0 ? "+" : ""}${rate}%`, "--text", text, "--write-media", f], { stdio: ["ignore", "ignore", "pipe"] }); }
    catch (e) { if (attempt >= 4) throw e; execFileSync("sleep", [String(attempt * 2)]); }
  }
};
const sorted = caps.filter(c => c[2]).sort((a, b) => a[0] - b[0]);
const placed = [];
sorted.forEach(([a, b, caption, spoken], i) => {
  const text = spoken || caption;
  const next = i + 1 < sorted.length ? sorted[i + 1][0] : duration;
  const room = Math.min(next, b + 1.2) - a - .15;
  let rate = 0, f = join(out, `l${i}_${rate}.mp3`);
  if (!existsSync(f)) say(text, rate, f);
  let d = dur(f);
  if (d > room) { rate = Math.min(40, Math.ceil((d / room - 1) * 100) + 4); f = join(out, `l${i}_${rate}.mp3`); if (!existsSync(f)) say(text, rate, f); d = dur(f); }
  console.log(`${a.toFixed(2)}  ${d.toFixed(2)}s / room ${room.toFixed(2)}s  rate +${rate}%  ${d > room ? "OVER" : "ok"}  ${text}`);
  placed.push([a, f]);
});
const inputs = placed.flatMap(([, f]) => ["-i", f]);
const chains = placed.map(([a], i) => `[${i}:a]aresample=48000,adelay=${Math.round(a * 1000)}|${Math.round(a * 1000)}[v${i}]`).join(";");
const mix = `${chains};${placed.map((_, i) => `[v${i}]`).join("")}amix=inputs=${placed.length}:normalize=0,apad=whole_dur=${duration},atrim=0:${duration},acompressor=threshold=-18dB:ratio=3:attack=5:release=120,volume=1.6[vo]`;
execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", mix, "-map", "[vo]", "-ac", "2", "-ar", "48000", join(out, "vo.wav")]);
console.log("done", join(out, "vo.wav"));
