// End-to-end and load check against a deployed game server (no Azure credentials needed, only the public URL).
//   node tools/azure-e2e.mjs game <url> [phones=6] [bots=12]     one full game: phones with selfies + bots, plays to the end
//   (run `load` from inside Azure, not from a laptop: a home line cannot receive 3 lobbies of compressed state)
//   node tools/azure-e2e.mjs load <url> [stageSeconds=45] [phonesPerLobby=60] [botsPerLobby=60] [lobbySteps=1,3,6,10,20]
// "game" proves: page + websocket + selfie upload (-> Blob -> Event Grid -> queue -> avatar function) + game over
// (-> queue -> debrief function -> results blob). "load" opens more and more lobbies, each with real websocket phones
// (compressed state, as the pages ask for it) plus server-side bots, and prints how many state frames per second a
// phone actually receives (10 is perfect) and the longest gap between two frames (the server's event-loop stall).
// Run from the repo root after `npm ci` in src/game-server (it uses that folder's `ws`) and src/functions (jpeg-js).
import { createRequire } from "node:module";
const here = new URL("../", import.meta.url).pathname;
const WS = createRequire(here + "src/game-server/package.json")("ws");
const jpeg = createRequire(here + "src/functions/package.json")("jpeg-js");
const [mode, url, a1, a2, a3, a4] = process.argv.slice(2);
if (!mode || !url) { console.log(__doc()); process.exit(1); }
function __doc() { return "usage: node tools/azure-e2e.mjs game|load <https url> ..."; }
const wsUrl = url.replace(/^http/, "ws").replace(/\/$/, "") + "/ws";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const open = (ws) => new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });

function face() { // a 320x240 plain test picture; the avatar function must turn it into a 256 px square
  const w = 320, h = 240, data = Buffer.alloc(w * h * 4, 200);
  for (let i = 0; i < w * h; i++) { data[i * 4] = (i % w) * 255 / w; data[i * 4 + 1] = 120; data[i * 4 + 2] = 90; }
  return jpeg.encode({ data, width: w, height: h }, 90).data;
}
async function screen() {
  const ws = new WS(wsUrl); await open(ws);
  const s = { ws, state: null, last: 0, frames: 0, bytes: 0, maxGap: 0, started: Date.now() };
  ws.on("message", (raw, bin) => {
    const now = Date.now(); if (s.last) s.maxGap = Math.max(s.maxGap, now - s.last); s.last = now; s.frames++; s.bytes += raw.length;
    if (!bin) { const m = JSON.parse(raw); if (m.type === "welcome") Object.assign(s, { room: m.room, hostToken: m.hostToken }); if (m.type === "state") s.state = m; }
  });
  ws.send(JSON.stringify({ type: "hello", role: "screen" }));
  while (!s.room) await sleep(50);
  // Like the real big screen: an open websocket does not count as traffic for Container Apps, so ping /healthz every 60 s
  // or Azure scales the server to zero in the middle of a game (found in this test: the server vanished at 20 lobbies).
  setInterval(() => fetch(url + "/healthz").catch(() => {}), 60_000).unref();
  return s;
}
async function phone(room, name, withSelfie) {
  const ws = new WS(wsUrl); await open(ws);
  const p = { ws, frames: 0, last: 0, maxGap: 0, errors: [] };
  ws.on("message", (raw, bin) => {
    const now = Date.now(); if (p.last) p.maxGap = Math.max(p.maxGap, now - p.last); p.last = now; p.frames++;
    if (!bin) { const m = JSON.parse(raw); if (m.type === "welcome") p.token = m.token; if (m.type === "error") p.errors.push(m.message); }
  });
  ws.send(JSON.stringify({ type: "hello", role: "player", name, room, compress: true }));
  for (let i = 0; i < 100 && !p.token; i++) await sleep(50);
  if (withSelfie && p.token) {
    const r = await fetch(url + "/selfie", { method: "POST", headers: { "content-type": "image/jpeg", "x-token": p.token }, body: face() });
    p.selfie = r.status;
  }
  return p;
}
const host = (s, o) => s.ws.send(JSON.stringify({ type: "host", ...o }));
const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;

if (mode === "game") {
  const phones = +(a1 ?? 6), bots = +(a2 ?? 12);
  console.log("healthz:", await (await fetch(url + "/healthz")).text());
  const s = await screen(); console.log("lobby", s.room);
  const ps = []; for (let i = 0; i < phones; i++) ps.push(await phone(s.room, "Phone" + (i + 1), true));
  console.log("phones joined:", ps.filter((p) => p.token).length, "selfie POST status:", [...new Set(ps.map((p) => p.selfie))].join(","));
  host(s, { action: "addBots", n: bots }); await sleep(500); host(s, { action: "start" });
  const t0 = Date.now(); let lastStage = "";
  while (s.state?.phase !== "over" && Date.now() - t0 < 12 * 60_000) {
    await sleep(5000);
    const st = s.state; const line = st ? `${st.phase} ${Math.round(st.clock)}s teams=` + st.teams.map((t) => `${t.id}:${t.stage}:${t.points}`).join(" ") : "no state";
    if (line.split("teams=")[1] !== lastStage) { console.log(line); lastStage = line.split("teams=")[1]; }
  }
  const st = s.state; const ev = st?.events ?? [];
  console.log("final phase:", st?.phase, "after", Math.round((Date.now() - t0) / 1000), "s; players", st?.players.length, "avatars set:", st?.players.filter((p) => p.avatar).length);
  console.log("phone frames/s (median):", median(ps.map((p) => p.frames / ((Date.now() - t0) / 1000))).toFixed(1));
  console.log("podium:", JSON.stringify(ev.find((e) => e.type === "over")?.result?.podium?.map((p) => ({ team: p.team, place: p.place, points: p.points }))));
  process.exit(st?.phase === "over" ? 0 : 2);
}

if (mode === "load") {
  const secs = +(a1 ?? 45), phones = +(a2 ?? 60), bots = +(a3 ?? 60), steps = (a4 ?? "1,3,6,10,20").split(",").map(Number);
  const lobbies = [];
  for (const target of steps) {
    while (lobbies.length < target) {
      const s = await screen().catch((e) => ({ err: e.message }));
      if (s.err || !s.room) { console.log("could not open lobby", lobbies.length + 1, s.err ?? ""); break; }
      const ps = []; let failed = 0;
      for (let i = 0; i < phones; i++) ps.push(await phone(s.room, "P" + i, false).catch(() => (failed++, null)));
      ps.splice(0, ps.length, ...ps.filter(Boolean)); if (failed) console.log(`lobby ${lobbies.length + 1}: ${failed} phones could not connect`);
      host(s, { action: "addBots", n: bots }); host(s, { action: "start" });
      lobbies.push({ s, ps });
    }
    for (const l of lobbies) { l.s.frames = 0; l.s.bytes = 0; l.s.maxGap = 0; l.ps.forEach((p) => { p.frames = 0; p.maxGap = 0; }); }
    const t0 = Date.now(); await sleep(secs * 1000); const dt = (Date.now() - t0) / 1000;
    const all = lobbies.flatMap((l) => l.ps.filter((p) => p.last)); const fps = all.map((p) => p.frames / dt);
    const mb = lobbies.reduce((n, l) => n + l.s.bytes, 0) / dt / 1e6;
    console.log(`LOBBIES ${lobbies.length} (${lobbies.length * (phones + bots)} players, ${lobbies.length * phones} sockets): ` +
      `phone frames/s median ${median(fps.slice()).toFixed(1)} min ${Math.min(...fps).toFixed(1)}; longest gap ${Math.max(...all.map((p) => p.maxGap))} ms; ` +
      `screens receive ${mb.toFixed(2)} MB/s total; errors ${all.reduce((n, p) => n + p.errors.length, 0)}; sockets alive ${all.filter((p) => p.ws.readyState === 1).length}/${lobbies.length * phones}`);
  }
  for (const l of lobbies) { l.s.ws.close(); l.ps.forEach((p) => p.ws.close()); }
  process.exit(0);
}
