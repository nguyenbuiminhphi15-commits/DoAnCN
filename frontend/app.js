const $ = id => document.getElementById(id);
const video = $("video"), statusEl = $("status"), latEl = $("latency");
const cameraPanel = $("camera-panel"), placeholderTextEl = $("placeholder-text");
const camStateEl = $("cam-state"), wsStateEl = $("ws-state");
const btnCamera = $("btn-camera"), btnCameraLabel = btnCamera.querySelector("span");
const btnMic = $("btn-mic");
const SPEAK_COOLDOWN = 3000;
const WS_TIMEOUT_MS = 5000;
const FETCH_TIMEOUT_MS = 20000;

let stream = null, ws = null, inFlight = false, camOn = false, camStarting = false;
let loopTimer = null, reconnectTimer = null, wsWatchdog = null;
let wsDisconnectNotified = false, wsTimeoutNotified = false;
let lastSpoken = 0, listening = false, rec = null;
const canvas = document.createElement("canvas");
canvas.width = 416; canvas.height = 416;
const ctx = canvas.getContext("2d");
const qaCanvas = document.createElement("canvas");
qaCanvas.width = 640; qaCanvas.height = 640;
const qaCtx = qaCanvas.getContext("2d");

function say(text, force = true) {
  statusEl.textContent = text;
  if (!("speechSynthesis" in window)) return;
  if (force) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "vi-VN"; u.rate = 1;
  speechSynthesis.speak(u);
}

function setCameraUI(active, placeholderMsg) {
  cameraPanel.classList.toggle("live", active);
  btnCamera.classList.toggle("on", active);
  btnCamera.setAttribute("aria-pressed", String(active));
  btnCamera.setAttribute("aria-label", active ? "Tắt camera" : "Mở camera");
  if (btnCameraLabel) btnCameraLabel.textContent = active ? "Tắt camera" : "Mở camera";
  camStateEl.textContent = active ? "Camera: Đang hoạt động" : "Camera: Đang tắt";
  if (!active && placeholderMsg) placeholderTextEl.textContent = placeholderMsg;
}

function setWsUI(text) {
  wsStateEl.textContent = `Kết nối: ${text}`;
}

function describeCameraError(err) {
  const name = err && err.name ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Bạn chưa cấp quyền truy cập camera. Hãy cho phép quyền camera trong trình duyệt.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "Không tìm thấy camera trên thiết bị này.";
  }
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return "Camera đang bận hoặc không thể khởi động.";
  }
  if (name === "SecurityError") {
    return "Camera cần kết nối HTTPS hoặc localhost để hoạt động.";
  }
  return "Không thể khởi động camera. Hãy kiểm tra quyền truy cập và kết nối HTTPS.";
}

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Camera + YOLO ---------- */
function frameBlob(quality = 0.6, size = 416) {
  if (!video.videoWidth || !video.videoHeight) return Promise.resolve(null);
  const c = size === 416 ? canvas : qaCanvas;
  const g = size === 416 ? ctx : qaCtx;
  if (c.width !== size || c.height !== size) { c.width = size; c.height = size; }
  g.drawImage(video, 0, 0, size, size);
  return new Promise(r => c.toBlob(r, "image/jpeg", quality));
}

function connectWS(isInitial = false) {
  if (!camOn) return;
  clearTimeout(reconnectTimer);
  if (ws) {
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try { ws.close(); } catch (e) {}
    ws = null;
  }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  setWsUI(isInitial ? "Đang kết nối..." : "Đang kết nối lại...");
  try {
    ws = new WebSocket(`${proto}://${location.host}/ws/detect`);
  } catch (e) {
    setWsUI("Lỗi kết nối");
    if (!wsDisconnectNotified) {
      wsDisconnectNotified = true;
      say("Không kết nối được máy chủ nhận diện", false);
    }
    if (camOn) reconnectTimer = setTimeout(() => connectWS(false), 1500);
    return;
  }

  ws.onopen = () => {
    if (!camOn) return;
    const recovered = wsDisconnectNotified || wsTimeoutNotified;
    wsDisconnectNotified = false;
    wsTimeoutNotified = false;
    setWsUI("Đã kết nối");
    if (isInitial) say("Đã mở camera");
    else if (recovered) say("Đã kết nối lại máy chủ", false);
    scheduleLoop();
  };

  ws.onmessage = onDetect;

  ws.onerror = () => {
    if (camOn) setWsUI("Lỗi kết nối");
  };

  ws.onclose = () => {
    clearTimeout(wsWatchdog);
    inFlight = false;
    if (!camOn) return;
    setWsUI("Mất kết nối — Đang thử lại...");
    latEl.textContent = "Latency: -- ms";
    if (!wsDisconnectNotified) {
      wsDisconnectNotified = true;
      say("Kết nối máy chủ bị gián đoạn, đang kết nối lại", false);
    }
    reconnectTimer = setTimeout(() => connectWS(false), 1500);
  };
}

async function startCamera() {
  if (camOn) return say("Camera đang mở");
  if (camStarting) return;

  if (!window.isSecureContext) {
    const msg = "Camera yêu cầu kết nối HTTPS hoặc localhost để hoạt động.";
    setCameraUI(false, msg);
    setWsUI("Chưa bật");
    return say(msg);
  }
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    const msg = "Trình duyệt không hỗ trợ mở camera (getUserMedia).";
    setCameraUI(false, msg);
    setWsUI("Chưa bật");
    return say(msg);
  }

  camStarting = true;
  camStateEl.textContent = "Camera: Đang mở...";
  placeholderTextEl.textContent = "Đang khởi động camera...";

  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
    } catch (e) {
      if (e && (e.name === "OverconstrainedError" || e.name === "ConstraintNotSatisfiedError")) {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } else {
        throw e;
      }
    }
    video.srcObject = stream;
    await video.play();
  } catch (e) {
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }
    video.srcObject = null;
    camStarting = false;
    const msg = describeCameraError(e);
    setCameraUI(false, msg);
    setWsUI("Chưa bật");
    return say(msg);
  }

  stream.getVideoTracks().forEach(track => {
    track.onended = () => {
      if (camOn) stopCamera("Luồng camera đã bị ngắt. Nhấn Mở camera để thử lại.");
    };
  });

  camStarting = false;
  camOn = true;
  wsDisconnectNotified = false;
  wsTimeoutNotified = false;
  setCameraUI(true);
  statusEl.textContent = "Camera đã bật, đang kết nối máy chủ...";
  connectWS(true);
}

function stopCamera(customMsg) {
  camStarting = false;
  if (!camOn && !stream && !ws) {
    if (typeof customMsg === "string") say(customMsg);
    else say("Camera đang tắt");
    return;
  }
  camOn = false;
  clearTimeout(loopTimer);
  clearTimeout(reconnectTimer);
  clearTimeout(wsWatchdog);
  if (ws) {
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try { ws.close(); } catch (e) {}
    ws = null;
  }
  if (stream) {
    stream.getTracks().forEach(t => { t.onended = null; t.stop(); });
    stream = null;
  }
  video.pause();
  video.srcObject = null;
  inFlight = false;
  wsDisconnectNotified = false;
  wsTimeoutNotified = false;
  const placeholder = typeof customMsg === "string"
    ? customMsg
    : 'Camera đang tắt — Nhấn "Mở camera" để bắt đầu';
  setCameraUI(false, placeholder);
  setWsUI("Chưa bật");
  latEl.textContent = "Latency: -- ms";
  say(typeof customMsg === "string" ? customMsg : "Đã tắt camera");
}

function toggleCamera() {
  if (camOn) stopCamera();
  else startCamera();
}

function scheduleLoop() { clearTimeout(loopTimer); loopTimer = setTimeout(sendFrame, 0); }

let sentAt = 0;
async function sendFrame() {
  if (!camOn) return;
  if (inFlight || !ws || ws.readyState !== 1 || video.readyState < 2 || !video.videoWidth) {
    loopTimer = setTimeout(sendFrame, 80);
    return;
  }
  inFlight = true;
  const blob = await frameBlob(0.6, 416);
  if (!camOn || !blob || !ws || ws.readyState !== 1) {
    inFlight = false;
    if (camOn) loopTimer = setTimeout(sendFrame, 80);
    return;
  }
  sentAt = performance.now();
  try {
    ws.send(blob);
  } catch (e) {
    inFlight = false;
    if (camOn) loopTimer = setTimeout(sendFrame, 200);
    return;
  }
  clearTimeout(wsWatchdog);
  wsWatchdog = setTimeout(() => {
    if (!camOn || !inFlight) return;
    inFlight = false;
    setWsUI("Máy chủ không phản hồi");
    latEl.textContent = "Latency: quá thời gian";
    if (!wsTimeoutNotified) {
      wsTimeoutNotified = true;
      say("Máy chủ nhận diện không phản hồi, đang thử kết nối lại", false);
    }
    wsDisconnectNotified = true;
    if (ws) {
      try { ws.close(); } catch (e) {}
    } else {
      reconnectTimer = setTimeout(() => connectWS(false), 1500);
    }
  }, WS_TIMEOUT_MS);
}

function onDetect(ev) {
  clearTimeout(wsWatchdog);
  const ms = Math.round(performance.now() - sentAt);
  inFlight = false;
  wsTimeoutNotified = false;
  setWsUI("Đã kết nối");
  latEl.textContent = `Latency: ${ms} ms`;
  let d = {};
  try { d = JSON.parse(ev.data); } catch (e) {}
  if (d.error && d.error !== "no_frame") {
    setWsUI("Lỗi nhận diện");
  }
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
  if (!camOn || video.readyState < 2 || !video.videoWidth) return say("Camera chưa sẵn sàng");
  say("Đang quan sát", true);
  const blob = await frameBlob(0.8, 640);
  if (!blob) return say("Không chụp được hình ảnh từ camera");
  const fd = new FormData();
  fd.append("file", blob, "frame.jpg"); fd.append("question", question);
  try {
    const r = await fetchWithTimeout("/api/vision-qa", { method: "POST", body: fd });
    if (!r.ok) return say("Máy chủ gặp lỗi khi phân tích hình ảnh");
    const data = await r.json();
    lastSpoken = Date.now();
    say(data.text || "Không nhận được mô tả từ máy chủ");
  } catch (e) {
    if (e && e.name === "AbortError") say("Máy chủ không phản hồi, vui lòng thử lại");
    else say("Không kết nối được máy chủ");
  }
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
    const r = await fetchWithTimeout("/api/navigate", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: p.coords.latitude, lng: p.coords.longitude, destination: dest }),
    });
    if (!r.ok) return say("Máy chủ gặp lỗi khi chỉ đường");
    const data = await r.json();
    say(data.text || "Không nhận được hướng dẫn chỉ đường");
  } catch (e) {
    if (e && e.name === "AbortError") say("Máy chủ không phản hồi, vui lòng thử lại");
    else say("Không kết nối được máy chủ");
  }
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
    btnMic.classList.remove("on"); btnMic.setAttribute("aria-pressed", "false");
    return say("Đã tắt nghe lệnh");
  }
  rec = new SR(); rec.lang = "vi-VN"; rec.continuous = true; rec.interimResults = false;
  rec.onresult = e => {
    const res = e.results[e.results.length - 1];
    if (res.isFinal) handleCommand(res[0].transcript);
  };
  rec.onerror = () => {};
  rec.onend = () => { if (listening) try { rec.start(); } catch (e) {} };
  listening = true; btnMic.classList.add("on"); btnMic.setAttribute("aria-pressed", "true");
  say("Đã bật nghe lệnh");
  try { rec.start(); } catch (e) {}
}

/* ---------- Buttons ---------- */
btnCamera.onclick = toggleCamera;
$("btn-ask").onclick = () => askVision();
$("btn-nav").onclick = () => navigateTo("");

let holdTimer = null, held = false;
const holdStart = e => { held = false; holdTimer = setTimeout(() => { held = true; if (navigator.vibrate) navigator.vibrate(100); toggleListen(); }, 1000); };
const holdEnd = () => clearTimeout(holdTimer);
btnMic.addEventListener("touchstart", holdStart, { passive: true });
btnMic.addEventListener("touchend", holdEnd); btnMic.addEventListener("touchcancel", holdEnd);
btnMic.addEventListener("mousedown", holdStart); btnMic.addEventListener("mouseup", holdEnd); btnMic.addEventListener("mouseleave", holdEnd);
btnMic.addEventListener("contextmenu", e => e.preventDefault());
btnMic.onclick = () => { if (!held) say("Hãy giữ một giây để bật hoặc tắt nghe lệnh giọng nói"); };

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

window.addEventListener("pagehide", () => {
  if (camOn || stream) {
    camOn = false;
    clearTimeout(loopTimer); clearTimeout(reconnectTimer); clearTimeout(wsWatchdog);
    if (ws) { ws.onclose = null; try { ws.close(); } catch (e) {} ws = null; }
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  }
});

if ("serviceWorker" in navigator) { /* PWA: manifest only, no offline cache needed */ }
