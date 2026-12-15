import { FAULTS, SIDE_AR, URGENCY, DETAILS, locate } from "./catalog.js?v=2";
import { Stage } from "./scene3d.js?v=2";

const API = "https://ndivzngrcfqasrrnbqpc.supabase.co/functions/v1/sammaa";
const SR = 16000, MAX_S = 20;
const $ = (id) => document.getElementById(id);
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
$("yr").textContent = new Date().getFullYear();

let clip = null;      // {pcm:Float32Array, wav:Blob, url, dur, onsets:number[]}
let result = null, stage = null;

/* ---------- chips ---------- */
for (const box of [$("whereChips"), $("whenChips")]) {
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    if (box.dataset.single) for (const o of box.children) if (o !== b) o.classList.remove("on");
    b.classList.toggle("on");
  });
}
const picked = (box) => [...box.querySelectorAll(".chip.on")].map((b) => b.dataset.v);

/* ---------- audio helpers ---------- */
async function toMono16k(buf) {
  const len = Math.min(buf.duration, MAX_S);
  const off = new OfflineAudioContext(1, Math.ceil(len * SR), SR);
  const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start(0, 0, len);
  const out = await off.startRendering();
  const pcm = out.getChannelData(0);
  // normalise peak to 0.95
  let pk = 0; for (const v of pcm) pk = Math.max(pk, Math.abs(v));
  if (pk > 0.0005) { const g = 0.95 / pk; for (let i = 0; i < pcm.length; i++) pcm[i] *= g; }
  return pcm;
}
function wavBlob(pcm) {
  const n = pcm.length, b = new ArrayBuffer(44 + n * 2), d = new DataView(b);
  const w = (o, s) => [...s].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, SR, true); d.setUint32(28, SR * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, "data"); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) d.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return new Blob([b], { type: "audio/wav" });
}
const b64 = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.readAsDataURL(blob); });

// transient (click/knock) detector on high-passed energy
function detectOnsets(pcm) {
  const hop = 128, win = 256, E = [];
  for (let i = 0; i + win < pcm.length; i += hop) {
    let e = 0; for (let j = 1; j < win; j++) { const d = pcm[i + j] - pcm[i + j - 1]; e += d * d; }
    E.push(10 * Math.log10(e / win + 1e-10));
  }
  const W = Math.round((0.35 * SR) / hop), out = [];
  let last = -1e9;
  for (let k = 1; k < E.length - 1; k++) {
    const a = Math.max(0, k - W), b = Math.min(E.length, k + W), s = E.slice(a, b).sort((x, y) => x - y), med = s[s.length >> 1];
    if (E[k] - med > 7 && E[k] >= E[k - 1] && E[k] >= E[k + 1] && E[k] > -55) {
      const t = (k * hop) / SR;
      if (t - last > 0.06) { out.push(t); last = t; }
    }
  }
  return out;
}
function onsetStats(on, dur) {
  if (on.length < 3) return { count: on.length, rate: on.length / Math.max(1, dur), regular: 0, dur };
  const iv = on.slice(1).map((t, i) => t - on[i]), m = iv.reduce((a, b) => a + b, 0) / iv.length;
  const sd = Math.sqrt(iv.reduce((a, b) => a + (b - m) ** 2, 0) / iv.length);
  return { count: on.length, rate: on.length / dur, regular: Math.max(0, Math.min(1, 1 - sd / m)), dur };
}

/* ---------- waveform drawing ---------- */
function peaks(pcm, n) {
  const out = new Float32Array(n), step = pcm.length / n;
  for (let i = 0; i < n; i++) { let m = 0; const a = Math.floor(i * step), b = Math.floor((i + 1) * step); for (let j = a; j < b; j++) m = Math.max(m, Math.abs(pcm[j])); out[i] = m; }
  return out;
}
function drawWave(cv, pcm, opt = {}) {
  const dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
  if (!W) return;
  cv.width = W * dpr; cv.height = H * dpr;
  const x = cv.getContext("2d"); x.scale(dpr, dpr); x.clearRect(0, 0, W, H);
  const bw = opt.bar || 3, gap = opt.gap || 2, n = Math.floor(W / (bw + gap)), pk = peaks(pcm, n);
  const mid = opt.onsets ? H * 0.42 : H / 2, amp = opt.onsets ? H * 0.4 : H * 0.48;
  const prog = opt.progress ?? -1;
  for (let i = 0; i < n; i++) {
    const h = Math.max(1.5, Math.pow(pk[i], 0.7) * amp), px = i * (bw + gap);
    const played = prog >= 0 && i / n <= prog;
    x.fillStyle = played ? (opt.playedColor || "#ff7a1a") : (opt.color || "#c9d3e0");
    x.fillRect(px, mid - h, bw, h * 2);
  }
  if (opt.onsets && opt.dur) {
    for (const t of opt.onsets) {
      const px = (t / opt.dur) * W, lit = prog >= 0 && t / opt.dur <= prog;
      x.fillStyle = lit ? "#ff6a1c" : "#ffb47a"; x.fillRect(px - 1, H * 0.86, 2.2, H * 0.12);
    }
  }
  if (prog >= 0) {
    const px = prog * W; x.fillStyle = "#e5352b"; x.fillRect(px - 1, 2, 2, H * 0.8);
    x.beginPath(); x.arc(px, 4, 3.5, 0, Math.PI * 2); x.fill();
  }
}

/* ---------- recording ---------- */
let rec = null;
$("recBtn").onclick = async () => {
  if (rec) return stopRec();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const an = ac.createAnalyser(); an.fftSize = 2048; ac.createMediaStreamSource(stream).connect(an);
    const mr = new MediaRecorder(stream), chunks = [];
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop()); ac.close();
      const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
      await loadBlob(blob, "car_sound");
    };
    rec = { mr, t0: performance.now(), an };
    mr.start(250);
    $("recBtn").classList.add("on"); $("recTime").hidden = false; $("liveWave").hidden = false;
    $("recHint").textContent = "يسجّل… قرّب الجوال من الصوت، واضغط مرة ثانية للإيقاف";
    const buf = new Float32Array(an.fftSize), hist = [];
    const loop = () => {
      if (!rec) return;
      const s = (performance.now() - rec.t0) / 1000; $("recTime").textContent = fmt(s);
      an.getFloatTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v)); hist.push(m); if (hist.length > 160) hist.shift();
      const cv = $("liveWave"), dpr = Math.min(2, devicePixelRatio), W = cv.clientWidth, H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr;
      const x = cv.getContext("2d"); x.scale(dpr, dpr); const bw = W / 160;
      hist.forEach((v, i) => { const h = Math.max(1, Math.min(1, v * 3) * H * 0.48); x.fillStyle = "#ff7a1a"; x.fillRect(i * bw, H / 2 - h, bw * 0.6, h * 2); });
      if (s >= MAX_S) return stopRec();
      requestAnimationFrame(loop);
    };
    loop();
  } catch (e) {
    showErr("ما قدرنا نفتح المايك. اسمح للموقع باستخدام الميكروفون، أو ارفع ملف صوت/فيديو.");
  }
};
function stopRec() {
  if (!rec) return; const r = rec; rec = null;
  r.mr.stop(); $("recBtn").classList.remove("on"); $("recHint").textContent = "جاري التجهيز…";
}
$("fileIn").onchange = (e) => { const f = e.target.files[0]; if (f) loadBlob(f, f.name.replace(/\.[^.]+$/, "").slice(0, 24)); e.target.value = ""; };

async function loadBlob(blob, name) {
  hideErr();
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const buf = await ac.decodeAudioData(await blob.arrayBuffer()); ac.close();
    const pcm = await toMono16k(buf);
    if (pcm.length < SR * 1.5) { showErr("التسجيل قصير جداً — سجّل ٥ ثواني على الأقل."); resetRec(); return; }
    setClip(pcm, name);
    $("goBtn").click();
  } catch (e) { console.error(e); showErr("ما قدرنا نقرأ الملف. جرّب تسجيل صوت جديد أو ملف mp3 / m4a / mp4."); resetRec(); }
}
function setClip(pcm, name) {
  const wav = wavBlob(pcm), dur = pcm.length / SR;
  if (clip?.url) URL.revokeObjectURL(clip.url);
  clip = { pcm, wav, url: URL.createObjectURL(wav), dur, onsets: detectOnsets(pcm), name };
  $("recArea").hidden = true; $("clipArea").hidden = false;
  $("verdict").hidden = true; $("listening").hidden = true; $("clipBtns").hidden = false; $("goBtn").disabled = false;
  $("clipMeta").textContent = `${name}.wav · ${fmt(dur)}`;
  requestAnimationFrame(() => drawWave($("clipWave"), pcm, { bar: 2, gap: 1.5 }));
}
function resetRec() {
  $("recArea").hidden = false; $("clipArea").hidden = true; $("recTime").hidden = true; $("liveWave").hidden = true;
  $("recHint").textContent = "اضغط وسجّل (حتى ٢٠ ثانية) — أو";
}
$("redoBtn").onclick = () => { stopAudio(); resetRec(); };
$("againBtn").onclick = () => { stopAudio(); $("step2").hidden = true; resetRec(); window.scrollTo({ top: 0, behavior: "smooth" }); };

/* ---------- playback (small + big) ---------- */
const audio = new Audio();
let playRAF = 0, lastT = 0, playTarget = null;
function stopAudio() { audio.pause(); cancelAnimationFrame(playRAF); setPlayIcons(false); }
function setPlayIcons(on) {
  const ic = on ? '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg>' : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5v14l12-7z"/></svg>';
  $("clipPlay").innerHTML = ic; $("bigPlay").innerHTML = ic;
}
function play(target) {
  if (!clip) return;
  if (!audio.paused && playTarget === target) return stopAudio();
  playTarget = target;
  if (audio.src !== clip.url) audio.src = clip.url;
  if (audio.ended || audio.currentTime >= clip.dur - 0.05) audio.currentTime = 0;
  lastT = audio.currentTime; audio.play(); setPlayIcons(true);
  const loop = () => {
    const t = audio.currentTime;
    for (const o of clip.onsets) if (o > lastT && o <= t) stage?.hit(0.9);
    lastT = t;
    const p = t / clip.dur;
    if (target === "big") drawBig(p); else drawWave($("clipWave"), clip.pcm, { bar: 2, gap: 1.5, progress: p });
    $("bigTime").textContent = fmt(t);
    if (audio.paused) { setPlayIcons(false); return; }
    playRAF = requestAnimationFrame(loop);
  };
  loop();
}
$("clipPlay").onclick = () => play("small");
$("bigPlay").onclick = () => play("big");
const drawBig = (p = -1) => drawWave($("bigWave"), clip.pcm, { bar: 2.4, gap: 1.6, onsets: clip.onsets, dur: clip.dur, progress: p, color: "#9db6cf", playedColor: "#4f86b8" });
addEventListener("resize", () => { if (clip && !$("step2").hidden) drawBig(audio.currentTime / clip.dur || -1); });

/* ---------- diagnose ---------- */
const SUBS = ["يحلل الإيقاع ونوع الصوت", "يقارن مع أعطال العكس والبلي والفرامل", "يفحص أصوات المكينة والسير", "يحدد مكان القطعة"];
$("goBtn").onclick = async () => {
  if (!clip) return;
  hideErr(); $("clipBtns").hidden = true; $("listening").hidden = false; $("verdict").hidden = true;
  const t0 = performance.now(); let si = 0;
  const subT = setInterval(() => { si++; $("listenSub").textContent = `${SUBS[Math.floor(si / 3) % SUBS.length]} · ${((performance.now() - t0) / 1000).toFixed(0)} ث`; }, 1000);
  const ctx = { car: $("car").value.trim(), where: picked($("whereChips"))[0] || "", when: picked($("whenChips")) };
  try {
    const r = await fetch(API, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ audio: { mime: "audio/wav", data: await b64(clip.wav) }, ctx, onsets: onsetStats(clip.onsets, clip.dur) }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error === "rate" ? "rate" : "ai");
    showResult(j.result);
  } catch (e) {
    showErr(e.message === "rate" ? "وصلت الحد المسموح من التشخيصات لهذي الساعة. جرّب بعد شوي." : "صار خطأ في التشخيص. تأكد من الإنترنت وجرّب مرة ثانية.");
    $("clipBtns").hidden = false;
  } finally { clearInterval(subT); $("listening").hidden = true; }
};

function withDetails(r) {
  const f = FAULTS[r.fault_id] || FAULTS.none, d = DETAILS[r.fault_id] || DETAILS.none;
  const side = f.asm === "corner" ? (r.side_known === false ? "الجهة الأمامية" : SIDE_AR[r.side] || "قدّام") : "";
  const fill = (t) => String(t || "").replace(/\{S\}/g, side || "");
  return {
    ...r,
    title_ar: r.title_ar || (f.asm ? f.ar + (side && r.side_known !== false ? ` (${side})` : "") : "ما فيه صوت عطل"),
    part_ar: r.part_ar || f.ar,
    replace: r.replace?.length ? r.replace : d.replace.map((x) => ({ ...x, name_ar: fill(x.name_ar).replace(" ()", "") })),
    urgency: r.urgency || d.urgency, urgency_ar: r.urgency_ar || d.urg,
    checks_ar: r.checks_ar?.length ? r.checks_ar : d.checks,
    tell_mechanic_ar: r.tell_mechanic_ar || fill(d.say),
  };
}
function showResult(r) {
  r = withDetails(r);
  result = r;
  const f = FAULTS[r.fault_id] || FAULTS.none;
  $("vBest").textContent = r.title_ar || f.ar;
  $("vConf").textContent = r.fault_id === "none" ? "ما لقينا صوت عطل واضح في التسجيل" : `الثقة: ${r.confidence}٪ · بناءً على التسجيل فقط`;
  $("vHeard").textContent = r.heard_ar || "";
  $("open3d").hidden = !f.asm;
  $("verdict").hidden = false;
  if (!f.asm) {
    if (r.record_tip_ar) showErr("نصيحة: " + r.record_tip_ar);
    $("clipBtns").hidden = false; return;
  }
  setTimeout(open3D, 700);
}

/* ---------- 3D step ---------- */
let seq = 0;
function open3D() {
  if (!result) return;
  const f = FAULTS[result.fault_id]; if (!f?.asm) return;
  const my = ++seq;
  $("step2").hidden = false;
  if (!stage) window.__stage = stage = new Stage($("c3d"), $("tag"), $("leadLine"));
  fillCards(result);
  drawBig();
  $("step2").scrollIntoView({ behavior: "smooth", block: "start" });
  const spot = locate(result);
  const whereTxt = f.asm === "corner" ? (result.side_known === false ? "غالباً من العجلات الأمامية" : SIDE_AR[result.side] || "قدّام")
    : f.asm === "exhaust" ? (result.fault_id === "exhaust_leak" ? "المكينة · جهة العادم" : "تحت السيارة") : "المكينة";
  $("where").textContent = `📍 ${whereTxt} · ${f.ar}`;
  stage.labelText = null;
  setSeg("car"); stage.showCar(spot);
  setTimeout(() => { if (my === seq) stage.zoomToSpot(1.0); }, 1500);
  setTimeout(() => { if (my === seq) toAssembly(); }, 2400);
}
function toAssembly(mode = "assembled") {
  const f = FAULTS[result.fault_id];
  $("flash").style.opacity = 1;
  setTimeout(() => {
    stage.showAssembly(f.asm, f.part, result.side);
    stage.labelText = true;
    $("tag").innerHTML = `بدّل هذي<small>${result.part_ar || f.ar}</small>`;
    setSeg(mode); if (mode === "isolate") setTimeout(() => stage.setMode("isolate"), 400);
    $("flash").style.opacity = 0;
  }, 350);
}
function setSeg(m) { for (const b of $("viewSeg").children) b.classList.toggle("on", b.dataset.m === m); }
$("viewSeg").onclick = (e) => {
  const b = e.target.closest("button"); if (!b || !result) return;
  const m = b.dataset.m; seq++;
  if (m === "car") { setSeg("car"); stage.labelText = null; stage.showCar(locate(result)); return; }
  if (!stage.asm) return toAssembly(m);
  setSeg(m); stage.setMode(m);
};
$("resetBtn").onclick = () => { if (stage?.asm) { setSeg("assembled"); stage.reset(); } };
$("spinBtn").onclick = (e) => { if (!stage) return; stage.spinOn = !stage.spinOn; e.target.classList.toggle("on", stage.spinOn); };
$("open3d").onclick = open3D;

function esc(s) { return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }
function fillCards(r) {
  const f = FAULTS[r.fault_id];
  const reps = r.replace?.length ? r.replace : [{ name_ar: f.ar, name_en: f.en, note_ar: "" }];
  $("repList").innerHTML = reps.map((p, i) => `<div class="rep"><span class="badge" style="background:#ff7a1a22;color:#ffb37a">${i + 1}</span><div><b>${esc(p.name_ar)}</b><span>${esc(p.name_en)}</span>${p.note_ar ? `<em>${esc(p.note_ar)}</em>` : ""}</div></div>`).join("");
  const u = URGENCY[r.urgency] || URGENCY.soon;
  $("urg").innerHTML = `<span class="badge" style="background:${u.c}22;color:${u.c}">● ${u.ar}</span><p style="margin-top:10px">${esc(r.urgency_ar)}</p>`;
  $("why").textContent = r.why_ar || "";
  $("checks").innerHTML = (r.checks_ar || []).map((c) => `<li>${esc(c)}</li>`).join("") || "<li>اسأل الفني يفحص القطعة المظللة.</li>";
  const alts = r.alternatives || [];
  $("alts").innerHTML = alts.length ? alts.map((a) => `<div class="alt" data-id="${a.fault_id}"><div style="flex:1"><b style="font-size:14px">${esc(FAULTS[a.fault_id]?.ar)}</b><div style="color:var(--mut);font-size:12.5px">${esc(a.why_ar)}</div><div class="bar"><i style="width:${Math.min(100, a.confidence)}%"></i></div></div><span class="pct">${a.confidence}٪</span></div>`).join("") : `<p>ما فيه احتمال ثاني قوي.</p>`;
  $("say").textContent = r.tell_mechanic_ar || `عندي ${f.sound}، افحص ${f.ar}.`;
}
$("alts").onclick = (e) => {
  const a = e.target.closest(".alt"); if (!a || !stage) return;
  const f = FAULTS[a.dataset.id]; if (!f?.asm) return;
  stage.showAssembly(f.asm, f.part, result.side); stage.labelText = true; setSeg("assembled");
  $("tag").innerHTML = `احتمال ثاني<small>${f.ar}</small>`;
  $("where").textContent = `↺ احتمال ثاني · ${f.ar}`;
  $("stage").scrollIntoView({ behavior: "smooth", block: "center" });
};
$("copySay").onclick = async () => { try { await navigator.clipboard.writeText($("say").textContent); $("copySay").textContent = "تم النسخ ✓"; setTimeout(() => ($("copySay").textContent = "نسخ"), 1500); } catch {} };
$("shareBtn").onclick = async () => {
  if (!result) return;
  const f = FAULTS[result.fault_id];
  const text = `فاحص شخّص صوت سيارتي: ${result.title_ar || f.ar} (ثقة ${result.confidence}٪)\nوش أبدّل: ${(result.replace || []).map((p) => p.name_ar).join("، ") || f.ar}\n`;
  try {
    const blob = await (await fetch(stage.snapshot())).blob();
    const file = new File([blob], "fahes-3d.jpg", { type: "image/jpeg" });
    if (navigator.canShare?.({ files: [file] })) return navigator.share({ text: text + location.href, files: [file] });
    if (navigator.share) return navigator.share({ text, url: location.href });
  } catch {}
  navigator.clipboard?.writeText(text + location.href); $("shareBtn").textContent = "انسخ الرابط ✓";
};

/* ---------- errors ---------- */
function showErr(m) { $("err").textContent = m; $("err").hidden = false; if ($("clipArea").hidden) { $("clipArea").hidden = false; $("clipBtns").hidden = true; } }
function hideErr() { $("err").hidden = true; }

/* ---------- demo (built-in CV-joint example, canned result) ---------- */
function synthDemo() {
  const n = SR * 11, p = new Float32Array(n); let br = 0;
  for (let i = 0; i < n; i++) { br = br * 0.995 + (Math.random() * 2 - 1) * 0.02; p[i] = br * 0.33 + 0.05 * Math.sin((2 * Math.PI * 38 * i) / SR) + 0.03 * Math.sin((2 * Math.PI * 76 * i) / SR); }
  let rate = 3;
  for (let s = 0.6; s < 10.7;) {
    const i0 = Math.floor(s * SR);
    for (let k = 0; k < 420 && i0 + k < n; k++) { const e = Math.exp(-k / 60); p[i0 + k] += (Math.sin(k * 0.9) + Math.sin(k * 2.3) * 0.6) * e * 1.4; }
    rate = Math.min(8, rate + 0.22); s += 1 / rate;
  }
  let pk = 0; for (const v of p) pk = Math.max(pk, Math.abs(v)); for (let i = 0; i < n; i++) p[i] *= 0.95 / pk;
  return p;
}
const DEMO = {
  fault_id: "outer_cv", confidence: 82, side: "front_left", side_known: true,
  heard_ar: "طقطقة حادة متكررة بإيقاع منتظم (حوالي ٥ طقات في الثانية) تسرع مع سرعة دوران العجلة، فوق صوت المكينة والطريق.",
  title_ar: "تآكل رأس العكس الخارجي (قدّام يسار)", why_ar: "الطقطقة الإيقاعية اللي تسرع مع دوران الكفر وتزيد عند اللف هي العلامة الكلاسيكية لتآكل رمان رأس العكس الخارجي، وغالباً بسبب جلدة مشقوقة طلع منها الشحم.",
  part_ar: "رأس العكس الخارجي", part_en: "Outer CV joint",
  replace: [{ name_ar: "رأس عكس خارجي (يسار)", name_en: "Outer CV joint — front left", note_ar: "أو عمود عكس كامل إذا السعر قريب — أسرع وأضمن" }, { name_ar: "جلدة العكس + شحم + أطواق", name_en: "CV boot kit", note_ar: "تجي غالباً مع رأس العكس الجديد" }, { name_ar: "صامولة العمود", name_en: "Axle nut", note_ar: "تُبدّل جديدة ولا تُستخدم القديمة" }],
  urgency: "soon", urgency_ar: "تقدر تسوق مسافات قصيرة بهدوء، لكن لا تأخره: إذا انكسر العكس توقف السيارة عن الحركة.",
  checks_ar: ["في مكان فاضي، لف الدركسون لآخره يسار وامش ببطء في دائرة — إذا زادت الطقطقة فهو رأس العكس.", "شوف الجلدة المطاطية خلف الكفر: إذا مشقوقة وحولها شحم أسود فهذا تأكيد."],
  tell_mechanic_ar: "عندي طقطقة من قدّام يسار تزيد عند اللف وتسرع مع السرعة. افحص لي رأس العكس الخارجي والجلدة.",
  alternatives: [{ fault_id: "wheel_bearing", confidence: 10, why_ar: "رمان البلي يعطي هدير مستمر أكثر من طقطقة." }, { fault_id: "brake_disc", confidence: 5, why_ar: "احتكاك خفيف من الفرامل مع الدوران." }],
};
$("demoBtn").onclick = () => {
  stopAudio(); setClip(synthDemo(), "car_5");
  $("whereChips").querySelector('[data-v="قدّام يسار"]').classList.add("on");
  $("clipBtns").hidden = true; $("listening").hidden = false;
  setTimeout(() => { $("listening").hidden = true; showResult(DEMO); }, 2200);
};
// deep link: ?demo=1 runs the demo straight away; ?fault=id previews a part
const q = new URLSearchParams(location.search);
if (q.get("demo")) $("demoBtn").click();
if (q.get("fault") && FAULTS[q.get("fault")]) { setClip(synthDemo(), "car_5"); showResult({ ...DEMO, fault_id: q.get("fault"), title_ar: FAULTS[q.get("fault")].ar, part_ar: FAULTS[q.get("fault")].ar, side: q.get("side") || "front_left" }); }
