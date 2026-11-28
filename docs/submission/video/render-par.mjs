// Render rook-film-v2.html in parallel chunks, then join: node render-par.mjs <abs html> <out.mp4> [chunks] [audio.mp3]
// Set NOCAP=1 for the version without captions. Uses render.mjs per chunk (whole-second boundaries, so frames line up).
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const [,, html, out, nArg, audio] = process.argv;
const here = dirname(fileURLToPath(import.meta.url));
const N = Number(nArg || 8), D = Number(process.env.DUR);
const tmp = mkdtempSync(join(tmpdir(), "rp-"));
const step = Math.ceil(D / N), parts = [];
const jobs = [];
for (let a = 0, i = 0; a < D; a += step, i++) {
  const b = Math.min(D, a + step), f = join(tmp, `p${i}.mp4`); parts.push(f);
  jobs.push(new Promise((res, rej) => { const p = spawn("node", [join(here, "render.mjs"), html, f, "30", String(a), String(b)], { stdio: ["ignore", "ignore", "inherit"], env: process.env }); p.on("close", c => c ? rej(new Error(`chunk ${i} exit ${c}`)) : res()); }));
}
await Promise.all(jobs);
writeFileSync(join(tmp, "list.txt"), parts.map(p => `file '${p}'`).join("\n"));
const vid = audio ? join(tmp, "v.mp4") : out;
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(tmp, "list.txt"), "-c", "copy", "-movflags", "+faststart", vid]);
if (audio) execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", vid, "-i", audio, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
  "-af", `afade=t=in:d=1,afade=t=out:st=${D - 3}:d=3`, "-shortest", "-movflags", "+faststart", out]);
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log("done", out);
