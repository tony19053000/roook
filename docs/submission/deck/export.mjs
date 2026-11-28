// Export an HTML page of 1920x1080 <section class="slide"> pages: node export.mjs <abs html> <outdir> [name]
// Writes <name>-NN.png per slide and <name>.pdf (vector text).
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [,, html, out, name = "slide"] = process.argv;
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "rd-"));
const chrome = spawn("google-chrome", ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars",
  "--allow-file-access-from-files", "--force-device-scale-factor=1", "--window-size=1920,1080", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise(res => { let b = ""; chrome.stderr.on("data", d => { b += d; const m = b.match(/ws:\/\/\S+/); if (m) res(m[0]); }); });
const targets = await (await fetch(`http://127.0.0.1:${new URL(wsUrl).port}/json/list`)).json();
const ws = new WebSocket(targets.find(t => t.type === "page").webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async expr => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `file://${html}` });
for (let i = 0; i < 100 && !(await evalJs("document.readyState === 'complete' && document.fonts.status === 'loaded'")); i++) await new Promise(r => setTimeout(r, 200));
await evalJs("document.fonts.ready.then(() => Promise.all([...document.images].map(i => i.decode().catch(() => {}))))");
const n = await evalJs("document.querySelectorAll('.slide').length");
for (let i = 0; i < n; i++) {
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: i * 1080, width: 1920, height: 1080, scale: 1 } });
  writeFileSync(join(out, `${name}-${String(i + 1).padStart(2, "0")}.png`), Buffer.from(shot.result.data, "base64"));
}
const pdf = await send("Page.printToPDF", { preferCSSPageSize: true, printBackground: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 });
writeFileSync(join(out, `${name}.pdf`), Buffer.from(pdf.result.data, "base64"));
chrome.kill(); await new Promise(r => chrome.on("exit", r)); try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
console.log("done", n, "slides");
