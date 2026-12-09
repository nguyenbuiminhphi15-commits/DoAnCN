const $ = id => document.getElementById(id);
const video = $("video"), statusEl = $("status"), latEl = $("latency");
const SPEAK_COOLDOWN = 3000;
let stream = null, ws = null, inFlight = false, camOn = false, loopTimer = null;
let lastSpoken = 0, listening = false, rec = null;
const canvas = document.createElement("canvas");
canvas.width = 416; canvas.height = 416;
const ctx = canvas.getContext("2d");

function say(text, force = true) {
  statusEl.textContent = text;
  if (!("speechSynthesis" in window)) return;
  if (force) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "vi-VN"; u.rate = 1;
  speechSynthesis.speak(u);
}

/* ---------- Camera + YOLO ---------- */
function frameBlob(quality = 0.6, size = 416) {
  canvas.width = size; canvas.height = size;
  ctx.drawImage(video, 0, 0, size, size);
  return new Promise(r => canvas.toBlob(r, "image/jpeg", quality));
}

async function startCamera() {
  if (camOn) return say("Camera đang mở");
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  } catch (e) { return say("Không mở được camera. Hãy cấp quyền và dùng HTTPS."); }
  video.srcObject = stream; await video.play();
  camOn = true; $("btn-camera").classList.add("on");
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws/detect`);
  ws.onopen = () => { say("Đã mở camera"); scheduleLoop(); };
  ws.onmessage = onDetect;
  ws.onclose = () => { inFlight = false; if (camOn) setTimeout(reconnect, 1000); };
}

function reconnect() {
  if (!camOn) return;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws/detect`);
  ws.onopen = scheduleLoop; ws.onmessage = onDetect;
  ws.onclose = () => { inFlight = false; if (camOn) setTimeout(reconnect, 1000); };
}

function stopCamera() {
  camOn = false; clearTimeout(loopTimer);
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null; inFlight = false; $("btn-camera").classList.remove("on");
  latEl.textContent = "Latency: -- ms";
  say("Đã tắt camera");
}

function scheduleLoop() { clearTimeout(loopTimer); loopTimer = setTimeout(sendFrame, 0); }

let sentAt = 0;
async function sendFrame() {
  if (!camOn) return;
  if (inFlight || !ws || ws.readyState !== 1 || video.readyState < 2) { loopTimer = setTimeout(sendFrame, 50); return; }
  inFlight = true;
  const blob = await frameBlob(0.6, 416);
  sentAt = performance.now();
  ws.send(blob);
}

function onDetect(ev) {
  const ms = Math.round(performance.now() - sentAt);
  inFlight = false;
  latEl.textContent = `Latency: ${ms} ms`;
  let d = {};
  try { d = JSON.parse(ev.data); } catch (e) {}
  if (d.message) {
    statusEl.textContent = d.message;
    const now = Date.now();
    if (d.danger && navigator.vibrate) navigator.vibrate([200, 100, 200]);
    if (now - lastSpoken >= SPEAK_COOLDOWN && !speechSynthesis.speaking) {
      lastSpoken = now; say(d.message, false);
    }
  }
  if (camOn) loopTimer = setTimeout(sendFrame, 0);
}

/* ---------- Vision Q&A ---------- */
async function askVision(question = "") {
  if (!camOn) { await startCamera(); await new Promise(r => setTimeout(r, 800)); }
  if (!camOn || video.readyState < 2) return say("Camera chưa sẵn sàng");
  say("Đang quan sát", true);
  const blob = await frameBlob(0.8, 640);
  const fd = new FormData();
  fd.append("file", blob, "frame.jpg"); fd.append("question", question);
  try {
    const r = await fetch("/api/vision-qa", { method: "POST", body: fd });
    lastSpoken = Date.now();
    say((await r.json()).text);
  } catch (e) { say("Không kết nối được máy chủ"); }
}

/* ---------- Navigation ---------- */
function getPos() {
  return new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 10000 }));
}

async function navigateTo(dest) {
  if (!dest) {
    say("Bạn muốn đến đâu? Hãy bật giọng nói và nói: chỉ đường đến, rồi tên địa điểm.");
    return;
  }
  say("Đang lấy vị trí");
  let p;
  try { p = await getPos(); } catch (e) { return say("Không lấy được vị trí GPS. Hãy cấp quyền vị trí và dùng HTTPS."); }
  try {
    const r = await fetch("/api/navigate", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: p.coords.latitude, lng: p.coords.longitude, destination: dest }),
    });
    say((await r.json()).text);
  } catch (e) { say("Không kết nối được máy chủ"); }
}

/* ---------- Voice commands ---------- */
const norm = s => s.toLowerCase().normalize("NFC").trim();

function handleCommand(raw) {
  const t = norm(raw);
  if (t.includes("tắt camera")) return stopCamera();
  if (t.includes("mở camera")) return startCamera();
  if (t.includes("trước mặt có gì") || t.includes("phía trước có gì")) return askVision();
  const m = t.match(/chỉ đường (?:đến|tới|đi)\s+(.+)/);
  if (m) return navigateTo(m[1]);
  if (t.includes("chỉ đường")) return navigateTo("");
}

function toggleListen() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return say("Trình duyệt không hỗ trợ nhận giọng nói");
  if (listening) {
    listening = false; if (rec) { rec.onend = null; rec.stop(); }
    $("btn-mic").classList.remove("on"); return say("Đã tắt nghe lệnh");
  }
  rec = new SR(); rec.lang = "vi-VN"; rec.continuous = true; rec.interimResults = false;
  rec.onresult = e => {
    const res = e.results[e.results.length - 1];
    if (res.isFinal) handleCommand(res[0].transcript);
  };
  rec.onerror = () => {};
  rec.onend = () => { if (listening) try { rec.start(); } catch (e) {} };
  listening = true; $("btn-mic").classList.add("on");
  say("Đã bật nghe lệnh");
  try { rec.start(); } catch (e) {}
}

/* ---------- Buttons ---------- */
$("btn-camera").onclick = startCamera;
$("btn-ask").onclick = () => askVision();
$("btn-nav").onclick = () => navigateTo("");

let holdTimer = null, held = false;
const mic = $("btn-mic");
const holdStart = e => { held = false; holdTimer = setTimeout(() => { held = true; if (navigator.vibrate) navigator.vibrate(100); toggleListen(); }, 1000); };
const holdEnd = () => clearTimeout(holdTimer);
mic.addEventListener("touchstart", holdStart, { passive: true });
mic.addEventListener("touchend", holdEnd); mic.addEventListener("touchcancel", holdEnd);
mic.addEventListener("mousedown", holdStart); mic.addEventListener("mouseup", holdEnd); mic.addEventListener("mouseleave", holdEnd);
mic.addEventListener("contextmenu", e => e.preventDefault());
mic.onclick = () => { if (!held) say("Hãy giữ một giây để bật hoặc tắt nghe lệnh giọng nói"); };

/* ---------- Swipes ---------- */
let sx = 0, sy = 0;
document.addEventListener("touchstart", e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
document.addEventListener("touchend", e => {
  const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 70) return;
  if (Math.abs(dy) > Math.abs(dx)) { if (dy < 0) startCamera(); }
  else if (dx < 0) askVision();
  else navigateTo("");
}, { passive: true });

if ("serviceWorker" in navigator) { /* PWA: manifest only, no offline cache needed */ }
