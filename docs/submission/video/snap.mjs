// Snapshot rook-film-v2.html at given times (JPEGs) for quick checks: node snap.mjs <abs html> <outdir> t1 t2 ...  (or "every:N" for every N s)
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [,, html, outdir, ...times] = process.argv;
mkdirSync(outdir, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "rs-"));
const chrome = spawn("google-chrome", ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  "--no-first-run", "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1920,1080", "--allow-file-access-from-files", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise(res => { let b = ""; chrome.stderr.on("data", d => { b += d; const m = b.match(/ws:\/\/\S+/); if (m) res(m[0]); }); });
const port = new URL(wsUrl).port;
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const ws = new WebSocket(targets.find(t => t.type === "page").webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Runtime.consoleAPICalled" || m.method === "Runtime.exceptionThrown") console.log("PAGE:", JSON.stringify(m.params).slice(0, 400)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async expr => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `file://${html}?render=1${process.env.NOCAP ? "&captions=0" : ""}` });
for (let i = 0; i < 150 && !(await evalJs("window.READY === true && !!window.seek")); i++) await new Promise(r => setTimeout(r, 200));
let list = times;
if (times[0]?.startsWith("every:")) { const step = Number(times[0].slice(6)); const D = await evalJs("window.DURATION"); list = []; for (let t = 0; t < D; t += step) list.push(t.toFixed(2)); }
console.log("DURATION", await evalJs("window.DURATION"));
if (process.env.DUMP) { writeFileSync(process.env.DUMP, JSON.stringify({ duration: await evalJs("window.DURATION"), caps: await evalJs("window.CAPS"), sfx: await evalJs("window.SFX"), music: await evalJs("window.MUSIC") })); }
for (const t of list) {
  await evalJs(`seek(${t})`);
  const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 80 });
  writeFileSync(join(outdir, `t${String(Number(t).toFixed(1)).padStart(6, "0")}.jpg`), Buffer.from(shot.result.data, "base64"));
}
chrome.kill(); await new Promise(r => chrome.on("exit", r)); try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} console.log("done", list.length);
