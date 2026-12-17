import { CATEGORIES, FAULTS, SIDE_AR, URGENCY, DETAILS, locate } from "./catalog.js?v=8";
import { Stage } from "./scene3d.js?v=8";
import { SOUND_SAMPLES } from "./samples.js?v=8";
import {
  ANALYSIS_SR, MAX_RECORD_S, MAX_ANALYSIS_S, MIN_CLIP_S,
  isVideoBlob, extractAudioPcm, findBestWindow, conditionPcm,
  encodeWav, buildAnalysisWav, blobToBase64, analyzeAcousticDsp,
  drawSpectrogramCanvas, spectrogramPngBase64,
} from "./audio-engine.js?v=8";

const API = "https://ndivzngrcfqasrrnbqpc.supabase.co/functions/v1/sammaa";
const HIST_KEY = "fahes_history_v2";
const $ = (id) => document.getElementById(id);
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
$("yr").textContent = new Date().getFullYear();

let clip = null;      // { rawPcm, pcm, wav, analysisWav, url, dur, dsp, name, denoise }
let result = null;    // latest API diagnosis + catalog details
let lastResp = null;  // raw API meta (model, ms, acoustic_matches)
let stage = null;
let loopOn = false;
let denoiseOn = false;
let deckMode = "both";

/* ---------- Health check ---------- */
fetch(API).then((r) => r.json()).then((j) => {
  if (j?.ready) $("apiStatus").textContent = `● متصل · ${j.faults || 92} عطل · ${j.refs || 111} بصمة صوتية`;
}).catch(() => {
  $("apiStatus").textContent = "● تحقق من الاتصال";
  $("apiStatus").style.color = "var(--gold)";
});

/* ---------- Context chips ---------- */
for (const box of [$("whereChips"), $("whenChips")]) {
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    if (box.dataset.single) {
      for (const o of box.children) if (o !== b) o.classList.remove("on");
    }
    b.classList.toggle("on");
  });
}
const picked = (box) => [...box.querySelectorAll(".chip.on")].map((b) => b.dataset.v);
function setChips(whereVal, whenArr = []) {
  for (const b of $("whereChips").children) b.classList.toggle("on", b.dataset.v === whereVal);
  for (const b of $("whenChips").children) b.classList.toggle("on", whenArr.includes(b.dataset.v));
}
$("clearCtxBtn").onclick = () => { setChips("", []); $("car").value = ""; $("notes").value = ""; };
function mountCtx(inClip) {
  const box = $("ctxBox");
  if (inClip) $("clipCtxMount").appendChild(box);
  else $("recArea").appendChild(box);
}

/* ---------- Waveform drawing (supports low + high dual-band onset markers!) ---------- */
function getPeaks(pcm, n) {
  const out = new Float32Array(n), step = pcm.length / n;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const a = Math.floor(i * step), b = Math.min(pcm.length, Math.floor((i + 1) * step));
    for (let j = a; j < b; j++) { const v = Math.abs(pcm[j]); if (v > m) m = v; }
    out[i] = m;
  }
  return out;
}

function drawWave(cv, pcm, opt = {}) {
  const dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  cv.width = W * dpr; cv.height = H * dpr;
  const x = cv.getContext("2d");
  x.scale(dpr, dpr);
  x.clearRect(0, 0, W, H);

  const bw = opt.bar || 3, gap = opt.gap || 1.6, n = Math.max(8, Math.floor(W / (bw + gap)));
  const pk = getPeaks(pcm, n);
  const hasOnsets = Array.isArray(opt.onsets) && opt.dur;
  const mid = hasOnsets ? H * 0.44 : H / 2;
  const amp = hasOnsets ? H * 0.38 : H * 0.46;
  const prog = opt.progress ?? -1;

  for (let i = 0; i < n; i++) {
    const h = Math.max(1.5, Math.pow(pk[i], 0.72) * amp);
    const px = i * (bw + gap);
    const played = prog >= 0 && i / n <= prog;
    x.fillStyle = played ? (opt.playedColor || "#ff7315") : (opt.color || "#64748b");
    x.fillRect(px, mid - h, bw, h * 2);
  }

  if (hasOnsets) {
    for (const o of opt.onsets) {
      const px = (o.t / opt.dur) * W;
      const lit = prog >= 0 && o.t / opt.dur <= prog;
      if (o.kind === "low") {
        x.fillStyle = lit ? "#38bdf8" : "#38bdf899";
        x.fillRect(px - 1.2, H * 0.84, 2.6, H * 0.14);
      } else {
        x.fillStyle = lit ? "#ff7315" : "#ffad5a99";
        x.fillRect(px - 1, H * 0.84, 2.2, H * 0.14);
      }
    }
  }

  if (prog >= 0) {
    const px = prog * W;
    x.fillStyle = "#ef3b32";
    x.fillRect(px - 1, 2, 2, H - 4);
    x.beginPath(); x.arc(px, 5, 3.8, 0, Math.PI * 2); x.fill();
  }
}

/* ---------- Live Recording with Real-Time Spectrum + Level Meter ---------- */
let rec = null;
$("recBtn").onclick = async () => {
  if (rec) return stopRec();
  hideErr();
  stopLibPreview();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const an = ac.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0.72;
    ac.createMediaStreamSource(stream).connect(an);

    const mimeTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
    const chosenMime = mimeTypes.find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
    const mr = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
    const chunks = [];
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      ac.close().catch(() => {});
      const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
      await loadBlob(blob, "car_sound", { autoDiagnose: true });
    };

    rec = { mr, t0: performance.now(), an };
    mr.start(200);
    $("recBtn").classList.add("on");
    $("recMeterRow").hidden = false;
    $("liveWave").hidden = false;
    $("recHint").textContent = "يسجّل الآن… قرّب الجوال من مصدر الصوت، واضغط مرة ثانية للإيقاف";

    const timeBuf = new Float32Array(an.fftSize);
    const freqBuf = new Uint8Array(an.frequencyBinCount);
    const hist = [];

    const loop = () => {
      if (!rec) return;
      const s = (performance.now() - rec.t0) / 1000;
      $("recTime").textContent = fmt(s);
      an.getFloatTimeDomainData(timeBuf);
      an.getByteFrequencyData(freqBuf);

      let sumSq = 0, pk = 0;
      for (const v of timeBuf) { sumSq += v * v; const a = Math.abs(v); if (a > pk) pk = a; }
      const rms = Math.sqrt(sumSq / timeBuf.length);
      const db = Math.round(20 * Math.log10(rms + 1e-5));
      const lp = $("levelPill");
      if (pk > 0.94) { lp.textContent = `قوي جداً (${db}dB) — ابعد شوي`; lp.className = "level-pill loud"; }
      else if (db > -36) { lp.textContent = `مستوى ممتاز ✓ (${db}dB)`; lp.className = "level-pill good"; }
      else { lp.textContent = `هادئ (${db}dB) — قرّب الجوال أكثر`; lp.className = "level-pill low"; }

      hist.push(pk);
      if (hist.length > 140) hist.shift();

      const cv = $("liveWave"), dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
      if (W && H) {
        cv.width = W * dpr; cv.height = H * dpr;
        const x = cv.getContext("2d");
        x.scale(dpr, dpr);
        x.clearRect(0, 0, W, H);
        // Subtle live frequency bars in background
        const bars = 48;
        const fw = W / bars;
        for (let i = 0; i < bars; i++) {
          const bin = Math.min(freqBuf.length - 1, Math.floor(Math.pow(i / bars, 1.8) * (freqBuf.length * 0.45)));
          const val = freqBuf[bin] / 255;
          const bh = val * H * 0.85;
          x.fillStyle = `rgba(56, 189, 248, ${0.14 + val * 0.25})`;
          x.fillRect(i * fw, H - bh, fw - 1.5, bh);
        }
        // Live waveform foreground
        const bw = W / 140;
        hist.forEach((v, i) => {
          const h = Math.max(1.5, Math.min(1, v * 2.4) * H * 0.44);
          x.fillStyle = "#ff7315";
          x.fillRect(i * bw, H / 2 - h, Math.max(1.5, bw * 0.62), h * 2);
        });
      }
      if (s >= MAX_RECORD_S) return stopRec();
      requestAnimationFrame(loop);
    };
    loop();
  } catch (e) {
    showErr("ما قدرنا نفتح المايك. اسمح للموقع باستخدام الميكروفون، أو ارفع ملف صوت/فيديو من جهازك.", false);
  }
};

function stopRec() {
  if (!rec) return;
  const r = rec; rec = null;
  try { r.mr.stop(); } catch {}
  $("recBtn").classList.remove("on");
  $("recHint").textContent = "جاري تجهيز الصوت واستخراج الطيف الترددي…";
}

/* ---------- Upload + Drag & Drop (All Audio + All Phone/Desktop Videos!) ---------- */
$("fileIn").onchange = async (e) => {
  const inputEl = e.target;
  const f = inputEl.files?.[0];
  if (!f) return;
  try {
    await loadBlob(f, f.name.replace(/\.[^.]+$/, "").slice(0, 28), { autoDiagnose: true });
  } finally {
    inputEl.value = "";
  }
};

const dropZone = $("dropZone");
["dragenter", "dragover"].forEach((ev) => dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.add("drag"); }));
["dragleave", "drop"].forEach((ev) => dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.remove("drag"); }));
dropZone.addEventListener("drop", (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (f) loadBlob(f, f.name.replace(/\.[^.]+$/, "").slice(0, 28), { autoDiagnose: true });
});

$("pickSampleJump").onclick = () => $("soundLibrary").scrollIntoView({ behavior: "smooth" });

function setExtracting(on, msg = "جاري استخراج الصوت من الفيديو…") {
  $("extractBar").hidden = !on;
  if (on) $("extractTxt").textContent = msg;
}

/* ---------- Load & Condition Clip (0.35s – 45s audio OR ANY video!) ---------- */
async function loadBlob(blob, name, { autoDiagnose = false } = {}) {
  hideErr();
  stopAudio();
  stopLibPreview();
  const fromVideo = isVideoBlob(blob);
  setExtracting(true, fromVideo ? "جاري استخراج الصوت من الفيديو…" : "جاري قراءة وتجهيز الصوت…");
  try {
    const fullPcm = await extractAudioPcm(blob, {
      sr: ANALYSIS_SR,
      maxSeconds: 45,
      onStatus: (m) => setExtracting(true, m),
    });
    const fullDur = fullPcm.length / ANALYSIS_SR;
    if (fullDur < MIN_CLIP_S) {
      setExtracting(false);
      resetRec();
      showErr("التسجيل قصير جداً (أقل من 0.4 ثانية) — جرّب فيديو أو تسجيل ثانية واحدة على الأقل.", false);
      return;
    }
    // Auto-extract the most informative <= 12s window for long files/videos
    const win = findBestWindow(fullPcm, ANALYSIS_SR, MAX_ANALYSIS_S);
    const sliced = fullPcm.slice(Math.floor(win.startS * ANALYSIS_SR), Math.floor(win.endS * ANALYSIS_SR));
    setExtracting(false);
    buildClipFromRawPcm(sliced, name, fullDur > MAX_ANALYSIS_S + 0.5 ? win : null, fromVideo);
    if (autoDiagnose) $("goBtn").click();
  } catch (e) {
    setExtracting(false);
    if (e?.code === "NO_AUDIO_TRACK" || e?.message === "NO_AUDIO_TRACK") {
      console.warn("Uploaded video has no audio track");
      resetRec();
      showErr("هذا الفيديو صامت ولا يحتوي على مسار صوتي! ارفع فيديو فيه صوت أو سجّل الصوت مباشرة.", false);
      return;
    }
    console.warn("loadBlob fallback:", e);
    // Tier-5 Server Multimodal Video Fallback for small exotic phone videos (<= 4.8 MB)
    if (fromVideo && blob.size > 0 && blob.size <= 4_800_000) {
      await diagnoseRawVideoFallback(blob, name);
      return;
    }
    resetRec();
    showErr("تعذّرت قراءة الصوت من هذا الملف. جرّب فيديو MP4/MOV فيه صوت، أو سجّل الصوت مباشرة بالمايك.", false);
  }
}

async function diagnoseRawVideoFallback(blob, name) {
  const mime = /^video\/(mp4|quicktime|webm|3gpp|x-matroska)$/.test(blob.type) ? blob.type : "video/mp4";
  // Populate clipArea cleanly so loading + verdict + 3D work seamlessly
  const silentPcm = new Float32Array(ANALYSIS_SR * 2);
  buildClipFromRawPcm(silentPcm, name, null, true);
  $("clipTitle").textContent = "تحليل الصوت مباشرة من الفيديو 🎬";
  $("clipMeta").textContent = `${name} · ${(blob.size / (1024 * 1024)).toFixed(1)}MB`;
  $("dspStrip").innerHTML = `<span class="dsp-tag">وضع التحليل المباشر للفيديو: <b>Multimodal Video AI</b></span>`;

  hideErr();
  $("clipBtns").hidden = true;
  $("listening").hidden = false;
  $("verdict").hidden = true;
  $("listenSub").textContent = "استخراج وتحليل صوت العطل مباشرة من الفيديو…";

  const ctx = {
    car: $("car").value.trim(),
    where: picked($("whereChips"))[0] || "",
    when: picked($("whenChips")),
    notes: $("notes").value.trim(),
  };
  try {
    const vidB64 = await blobToBase64(blob);
    const r = await fetch(API, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ audio: { mime, data: vidB64 }, ctx }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "ai");
    lastResp = j;
    showResult(j.result, j);
    saveHistory(j.result, ctx.car);
  } catch (e) {
    resetRec();
    showErr(e.message === "rate"
      ? "وصلت الحد المسموح من التشخيصات لهذي الساعة. جرّب بعد قليل."
      : "تعذّر تحليل هذا الفيديو حالياً. جرّب فيديو أقصر (أقل من 15 ثانية) أو سجّل الصوت مباشرة.", false);
  } finally {
    $("listening").hidden = true;
  }
}

function buildClipFromRawPcm(rawPcm, name, trimmedWin = null, fromVideo = false) {
  const pcm = conditionPcm(rawPcm, { denoise: denoiseOn, sr: ANALYSIS_SR });
  const wav = encodeWav(pcm, ANALYSIS_SR);
  const analysisWav = buildAnalysisWav(pcm, ANALYSIS_SR);
  const dsp = analyzeAcousticDsp(pcm, ANALYSIS_SR);
  const dur = pcm.length / ANALYSIS_SR;

  if (clip?.url) URL.revokeObjectURL(clip.url);
  clip = { rawPcm, pcm, wav, analysisWav, url: URL.createObjectURL(wav), dur, dsp, name, denoise: denoiseOn, fromVideo };

  // Auto-enable loop for very short clips (< 2.8s)
  loopOn = dur < 2.8;
  $("loopBtn").classList.toggle("active-tog", loopOn);
  $("denoiseBtn").classList.toggle("active-tog", denoiseOn);

  $("recArea").hidden = true;
  $("clipArea").hidden = false;
  mountCtx(true);
  $("verdict").hidden = true;
  $("listening").hidden = true;
  $("clipBtns").hidden = false;
  $("goBtn").disabled = false;

  const trimNote = trimmedWin ? ` · أُختير أوضح ${Math.round(dur)} ث` : (dsp.shortClip ? " · صوت قصير ⚡" : "");
  $("clipTitle").textContent = `${fromVideo ? "تم استخراج الصوت من الفيديو ✓" : "ملف الصوت جاهز"}${trimNote}`;
  $("clipMeta").textContent = `${name}.wav · ${dur < 10 ? dur.toFixed(1) + "s" : fmt(dur)}`;
  renderDspStrip(dsp);
  requestAnimationFrame(() => drawWave($("clipWave"), pcm, { bar: 2.2, gap: 1.4, onsets: dsp.onsets, dur }));
}

function renderDspStrip(dsp) {
  const chips = [];
  if (dsp.topPeaksHz?.length) chips.push(`<span class="dsp-tag">التردد الأبرز: <b>${dsp.topPeaksHz[0]} Hz</b></span>`);
  if (dsp.centroidHz) chips.push(`<span class="dsp-tag">مركز الطيف: <b>${dsp.centroidHz} Hz</b></span>`);
  const toneAr = dsp.flatness < 0.25 ? "نغمة/صفير/ونة" : dsp.flatness > 0.55 ? "خشخشة/هسيس" : "صوت ميكانيكي مختلط";
  chips.push(`<span class="dsp-tag">الطابع: <b>${toneAr}</b></span>`);
  if (dsp.highHits.count > 0) chips.push(`<span class="dsp-tag">نقرات حادة: <b>${dsp.highHits.count} (${dsp.highHits.rate}/ث)</b></span>`);
  if (dsp.lowHits.count > 0) chips.push(`<span class="dsp-tag">دقات عميقة: <b>${dsp.lowHits.count} (${dsp.lowHits.rate}/ث)</b></span>`);
  if (dsp.pitchTrend && dsp.pitchTrend !== "steady") {
    const trAr = dsp.pitchTrend === "rising" ? "تردد متصاعد ↗" : dsp.pitchTrend === "falling" ? "تردد متناقص ↘" : "تردد متذبذب ~";
    chips.push(`<span class="dsp-tag"><b>${trAr}</b></span>`);
  }
  $("dspStrip").innerHTML = chips.join("");
}

function resetRec() {
  stopAudio();
  setExtracting(false);
  mountCtx(false);
  $("recArea").hidden = false;
  $("clipArea").hidden = true;
  $("recMeterRow").hidden = true;
  $("liveWave").hidden = true;
  $("recHint").textContent = "اضغط للتسجيل المباشر (من ثانية واحدة إلى ٢٥ ثانية)";
}

$("redoBtn").onclick = () => { hideErr(); resetRec(); };
$("newClipBtn").onclick = () => { hideErr(); $("step2").hidden = true; resetRec(); window.scrollTo({ top: 0, behavior: "smooth" }); };
$("againBtn").onclick = () => { hideErr(); $("step2").hidden = true; resetRec(); window.scrollTo({ top: 0, behavior: "smooth" }); };
$("retryBtn").onclick = () => { if (clip) $("goBtn").click(); else { hideErr(); resetRec(); } };
$("reDiagBtn").onclick = () => { if (clip) $("goBtn").click(); };

$("loopBtn").onclick = () => {
  loopOn = !loopOn;
  audio.loop = loopOn;
  $("loopBtn").classList.toggle("active-tog", loopOn);
};

$("denoiseBtn").onclick = () => {
  if (!clip) return;
  stopAudio();
  denoiseOn = !denoiseOn;
  buildClipFromRawPcm(clip.rawPcm, clip.name);
  if (!$("step2").hidden) drawDeck();
};

/* ---------- Playback + Click-to-Seek + 3D Pulse Sync ---------- */
const audio = new Audio();
let playRAF = 0, lastT = 0, playTarget = null;

function stopAudio() {
  audio.pause();
  cancelAnimationFrame(playRAF);
  setPlayIcons(false);
}
function setPlayIcons(on) {
  const ic = on
    ? '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5v14l12-7z"/></svg>';
  $("clipPlay").innerHTML = ic;
  $("bigPlay").innerHTML = ic;
}

function play(target, seekFrac = null) {
  if (!clip) return;
  stopLibPreview();
  if (seekFrac === null && !audio.paused && playTarget === target) return stopAudio();
  playTarget = target;
  audio.loop = loopOn;
  if (audio.src !== clip.url) audio.src = clip.url;
  if (seekFrac !== null) audio.currentTime = Math.max(0, Math.min(clip.dur - 0.02, seekFrac * clip.dur));
  else if (audio.ended || audio.currentTime >= clip.dur - 0.05) audio.currentTime = 0;

  lastT = audio.currentTime;
  audio.play().catch(() => {});
  setPlayIcons(true);

  const loop = () => {
    const t = audio.currentTime;
    if (t < lastT) lastT = 0; // looped
    for (const o of clip.dsp.onsets) {
      if (o.t > lastT && o.t <= t) stage?.hit(0.65 + o.strength * 0.55);
    }
    lastT = t;
    const p = t / Math.max(0.1, clip.dur);
    if (target === "big") drawDeck(p);
    else drawWave($("clipWave"), clip.pcm, { bar: 2.2, gap: 1.4, onsets: clip.dsp.onsets, dur: clip.dur, progress: p });
    $("bigTime").textContent = clip.dur < 10 ? `${t.toFixed(1)}s` : fmt(t);
    if (audio.paused) { setPlayIcons(false); return; }
    playRAF = requestAnimationFrame(loop);
  };
  cancelAnimationFrame(playRAF);
  loop();
}

$("clipPlay").onclick = () => play("small");
$("bigPlay").onclick = () => play("big");

// Click-to-seek on all 3 visualizers
$("clipWave").onclick = (e) => {
  if (!clip) return;
  const r = e.currentTarget.getBoundingClientRect();
  play("small", (e.clientX - r.left) / r.width);
};
$("bigWave").onclick = (e) => {
  if (!clip) return;
  const r = e.currentTarget.getBoundingClientRect();
  play("big", (e.clientX - r.left) / r.width);
};
$("specCanvas").onclick = (e) => {
  if (!clip) return;
  const r = e.currentTarget.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, ((e.clientX - r.left) / r.width - 46 / 512) / (1 - 54 / 512)));
  play("big", frac);
};

function drawDeck(progress = -1) {
  if (!clip) return;
  if (deckMode !== "spec") {
    $("bigWave").hidden = false;
    drawWave($("bigWave"), clip.pcm, {
      bar: 2.4, gap: 1.5, onsets: clip.dsp.onsets, dur: clip.dur, progress,
      color: "#6b84a4", playedColor: "#ff7315",
    });
  } else $("bigWave").hidden = true;

  if (deckMode !== "wave") {
    $("specCanvas").hidden = false;
    const w = Math.max(360, $("specCanvas").clientWidth || 512);
    drawSpectrogramCanvas($("specCanvas"), clip.dsp, { width: Math.min(900, w), height: 185, showAxes: true, progress });
  } else $("specCanvas").hidden = true;
}

$("deckSeg").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  deckMode = b.dataset.d;
  for (const x of $("deckSeg").children) x.classList.toggle("on", x === b);
  drawDeck(audio.paused ? -1 : audio.currentTime / Math.max(0.1, clip.dur));
};

addEventListener("resize", () => {
  if (clip && !$("step2").hidden) drawDeck(audio.paused ? -1 : audio.currentTime / Math.max(0.1, clip.dur));
});

/* ---------- AI Diagnosis (Audio + Spectrogram PNG + DSP + Acoustic Fingerprint RAG) ---------- */
const STAGES = [
  "استخراج الطيف الترددي الحراري والنبضات",
  "توجيه ذكي عبر 8 أنظمة و111 بصمة صوتية حقيقية",
  "التشخيص الدقيق من بين 92 عطلاً وتحديد القطعة بالـ 3D",
];

$("goBtn").onclick = async () => {
  if (!clip) return;
  hideErr();
  $("clipBtns").hidden = true;
  $("listening").hidden = false;
  $("verdict").hidden = true;
  const t0 = performance.now();
  let si = 0;
  $("listenSub").textContent = `${STAGES[0]} · 0 ث`;
  const subT = setInterval(() => {
    si++;
    const sec = ((performance.now() - t0) / 1000).toFixed(0);
    $("listenSub").textContent = `${STAGES[Math.min(STAGES.length - 1, Math.floor(si / 2))]} · ${sec} ث`;
  }, 850);

  const ctx = {
    car: $("car").value.trim(),
    where: picked($("whereChips"))[0] || "",
    when: picked($("whenChips")),
    notes: $("notes").value.trim(),
  };

  try {
    const audioB64 = await blobToBase64(clip.analysisWav);
    const specB64 = spectrogramPngBase64(clip.dsp);
    const dspPayload = {
      dur: clip.dsp.dur,
      shortClip: clip.dsp.shortClip,
      centroidHz: clip.dsp.centroidHz,
      flatness: clip.dsp.flatness,
      squealPromDb: clip.dsp.squealPromDb,
      squealPct: clip.dsp.squealPct,
      squealHz: clip.dsp.squealHz,
      topPeaksHz: clip.dsp.topPeaksHz,
      pitchTrend: clip.dsp.pitchTrend,
      bands: clip.dsp.bands,
      lowHits: clip.dsp.lowHits,
      highHits: clip.dsp.highHits,
    };

    const r = await fetch(API, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        audio: { mime: "audio/wav", data: audioB64 },
        spectrogram: { mime: "image/png", data: specB64 },
        dsp: dspPayload,
        ctx,
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) {
      if (j.error === "rate") throw new Error("rate");
      throw new Error(j.error || "ai");
    }
    lastResp = j;
    showResult(j.result, j);
    saveHistory(j.result, ctx.car);
  } catch (e) {
    const msg = e.message === "rate"
      ? "وصلت الحد المسموح من التشخيصات لهذي الساعة. جرّب بعد قليل."
      : "صار تعثّر مؤقت في الاتصال بالذكاء الاصطناعي. اضغط «إعادة المحاولة» وسيشتغل فوراً.";
    showErr(msg, true);
    $("clipBtns").hidden = false;
  } finally {
    clearInterval(subT);
    $("listening").hidden = true;
  }
};

function withDetails(r) {
  const f = FAULTS[r.fault_id] || FAULTS.none;
  const d = DETAILS[r.fault_id] || DETAILS.none;
  const side = f.asm === "corner"
    ? (r.side_known === false ? "الجهة الأمامية" : SIDE_AR[r.side] || "قدّام")
    : (SIDE_AR[r.side] || "");
  const fill = (t) => String(t || "").replace(/\{S\}/g, side || "").replace(/\s+\(\)/g, "");
  return {
    ...r,
    title_ar: r.title_ar || (f.asm ? f.ar + (f.asm === "corner" && r.side_known !== false && side ? ` (${side})` : "") : "ما فيه صوت عطل واضح"),
    part_ar: r.part_ar || f.ar,
    part_en: r.part_en || f.en,
    cost: d.cost || "—",
    replace: r.replace?.length ? r.replace : d.replace.map((x) => ({ ...x, name_ar: fill(x.name_ar) })),
    urgency: r.urgency || d.urgency,
    urgency_ar: r.urgency_ar || d.urg,
    checks_ar: r.checks_ar?.length ? r.checks_ar : d.checks,
    tell_mechanic_ar: r.tell_mechanic_ar || fill(d.say),
  };
}

function showResult(raw, meta = null) {
  const r = withDetails(raw);
  result = r;
  const f = FAULTS[r.fault_id] || FAULTS.none;

  $("vBest").textContent = r.title_ar;
  $("vEn").textContent = f.en;
  $("vConfNum").textContent = r.fault_id === "none" ? "سليم" : `${r.confidence}٪`;
  $("vConfNum").style.color = r.fault_id === "none" ? "var(--ok)" : r.confidence >= 75 ? "var(--ok)" : r.confidence >= 55 ? "var(--gold)" : "var(--or2)";
  $("vConfLbl").textContent = r.fault_id === "none" ? "لا يوجد عطل واضح" : "درجة الثقة";
  $("vConfBar").style.width = `${r.fault_id === "none" ? 100 : r.confidence}%`;
  $("vHeard").textContent = r.heard_ar || "";
  if (meta?.ms) {
    $("vMetaLbl").textContent = `فاحص · تم التحليل خلال ${(meta.ms / 1000).toFixed(1)} ثانية`;
  }

  // Optional smart follow-up question
  if (r.follow_up_q_ar && r.fault_id !== "none") {
    $("followUpQ").textContent = `لزيادة الدقة: ${r.follow_up_q_ar}`;
    $("followUpBox").hidden = false;
  } else {
    $("followUpBox").hidden = true;
  }

  $("open3d").hidden = !f.asm;
  $("verdict").hidden = false;
  $("clipBtns").hidden = true;

  if (!f.asm) {
    $("step2").hidden = true;
    if (r.record_tip_ar) showErr("نصيحة لتحسين التسجيل: " + r.record_tip_ar, false);
    return;
  }
  setTimeout(open3D, 450);
}

// Interactive follow-up Yes/No refinement
function refineWithFollowUp(answerText) {
  if (!result?.follow_up_q_ar) return;
  const cur = $("notes").value.trim();
  const add = `سؤال: ${result.follow_up_q_ar} — إجابة السائق: ${answerText}`;
  $("notes").value = (cur ? `${cur} | ${add}` : add).slice(0, 220);
  $("followUpBox").hidden = true;
  $("goBtn").click();
}
$("fuYes").onclick = () => refineWithFollowUp("نعم، صحيح");
$("fuNo").onclick = () => refineWithFollowUp("لا، غير صحيح");

/* ---------- Step 2: 3D Stage + Acoustic Lab ---------- */
let seq = 0;
function open3D() {
  if (!result) return;
  const f = FAULTS[result.fault_id];
  if (!f?.asm) return;
  const my = ++seq;
  $("step2").hidden = false;
  fillCards(result);
  drawDeck(-1);
  if (!stage) window.__stage = stage = new Stage($("c3d"), $("tag"), $("leadLine"));

  if (lastResp?.ms) {
    $("diagSpeedBadge").textContent = `⚡ ${(lastResp.ms / 1000).toFixed(1)}s · ${lastResp.model || "AI"}`;
  }
  // Show matched acoustic fingerprints when they corroborate the diagnosed fault or alternatives
  const relatedIds = new Set([result.fault_id, ...(result.alternatives || []).map((a) => a.fault_id)]);
  const ms = (lastResp?.acoustic_matches || []).filter(
    (m) => m.fault_id !== "none" && FAULTS[m.fault_id] && m.sim >= 75 && relatedIds.has(m.fault_id),
  );
  if (ms.length) {
    $("ragMatches").hidden = false;
    $("ragMatches").innerHTML = `<span>بصمات صوتية مطابقة من قاعدة البيانات:</span>` +
      ms.map((m) => `<span class="rag-pill">${esc(FAULTS[m.fault_id].ar)} <b>${m.sim}٪</b></span>`).join("");
  } else {
    $("ragMatches").hidden = true;
  }

  $("step2").scrollIntoView({ behavior: "smooth", block: "start" });
  const spot = locate(result);
  const whereTxt = f.asm === "corner"
    ? (result.side_known === false ? "غالباً من العجلات الأمامية" : SIDE_AR[result.side] || "قدّام")
    : (SIDE_AR[spot] || SIDE_AR[result.side] || "المكينة");
  $("where").textContent = `📍 ${whereTxt} · ${f.ar}`;

  stage.labelText = null;
  setSeg("car");
  stage.showCar(spot);
  setTimeout(() => { if (my === seq) stage.zoomToSpot(0.95); }, 1300);
  setTimeout(() => { if (my === seq) toAssembly(); }, 2150);
}

function toAssembly(mode = "assembled", overrideFaultId = null) {
  const fid = overrideFaultId || result.fault_id;
  const f = FAULTS[fid];
  if (!f?.asm) return;
  $("flash").style.opacity = 1;
  setTimeout(() => {
    stage.showAssembly(f.asm, f.part, result.side);
    stage.labelText = true;
    $("tag").innerHTML = overrideFaultId
      ? `احتمال ثاني<small>${esc(f.ar)}</small>`
      : `بدّل هذي<small>${esc(result.part_ar || f.ar)}</small>`;
    setSeg(mode);
    if (mode === "isolate") setTimeout(() => stage.setMode("isolate"), 360);
    $("flash").style.opacity = 0;
  }, 300);
}

function setSeg(m) {
  for (const b of $("viewSeg").children) b.classList.toggle("on", b.dataset.m === m);
  $("xrayBtn").hidden = m !== "car";
}
$("xrayBtn").onclick = (e) => {
  if (!stage) return;
  const next = !stage.xrayOn;
  stage.setXray(next);
  e.target.classList.toggle("on", next);
  e.target.textContent = next ? "أشعة X" : "هيكل كامل";
};
$("viewSeg").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b || !result) return;
  const m = b.dataset.m; seq++;
  if (m === "car") { setSeg("car"); stage.labelText = null; stage.showCar(locate(result)); return; }
  if (!stage.asm) return toAssembly(m);
  setSeg(m);
  stage.setMode(m);
};
$("resetBtn").onclick = () => {
  if (stage?.asm) { setSeg("assembled"); stage.reset(); }
  else if (stage?.car && result) stage.showCar(locate(result));
};
$("spinBtn").onclick = (e) => { if (!stage) return; stage.spinOn = !stage.spinOn; e.target.classList.toggle("on", stage.spinOn); };
$("open3d").onclick = open3D;

function fillCards(r) {
  const f = FAULTS[r.fault_id];
  const reps = r.replace?.length ? r.replace : [{ name_ar: f.ar, name_en: f.en, note_ar: "" }];
  $("repList").innerHTML = reps.map((p, i) => `
    <div class="rep">
      <span class="badge" style="background:#ff731522;color:#ffad5a">${i + 1}</span>
      <div><b>${esc(p.name_ar)}</b><span>${esc(p.name_en)}</span>${p.note_ar ? `<em>${esc(p.note_ar)}</em>` : ""}</div>
    </div>`).join("");

  const u = URGENCY[r.urgency] || URGENCY.soon;
  $("urg").innerHTML = `<span class="badge" style="background:${u.c}22;color:${u.c}">● ${u.ar}</span><p style="margin-top:10px">${esc(r.urgency_ar)}</p>`;
  $("costVal").textContent = r.cost || "حسب نوع السيارة والورشة";
  $("why").textContent = r.why_ar || "";
  $("checks").innerHTML = (r.checks_ar || []).map((c) => `<li>${esc(c)}</li>`).join("") || "<li>اطلب من الفني فحص القطعة المحددة في المجسم.</li>";

  const alts = (r.alternatives || []).filter((a) => FAULTS[a.fault_id]?.asm);
  $("alts").innerHTML = alts.length
    ? alts.map((a) => `
        <div class="alt" data-id="${a.fault_id}">
          <div style="flex:1">
            <b style="font-size:14px">${esc(FAULTS[a.fault_id].ar)}</b>
            <div style="color:var(--mut);font-size:12.5px;margin-top:2px">${esc(a.why_ar || FAULTS[a.fault_id].sound)}</div>
            <div class="bar"><i style="width:${Math.min(100, a.confidence)}%"></i></div>
          </div>
          <span class="pct">${a.confidence}٪</span>
        </div>`).join("")
    : `<p>التشخيص واضح ولا يوجد احتمال ثاني قوي.</p>`;

  $("say").textContent = r.tell_mechanic_ar || `عندي ${f.sound}، افحص لي ${f.ar}.`;
}

$("alts").onclick = (e) => {
  const a = e.target.closest(".alt");
  if (!a || !stage) return;
  const fid = a.dataset.id;
  const f = FAULTS[fid];
  if (!f?.asm) return;
  seq++;
  toAssembly("assembled", fid);
  $("where").textContent = `↺ احتمال ثاني · ${f.ar}`;
  $("stage").scrollIntoView({ behavior: "smooth", block: "center" });
};

$("copySay").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("say").textContent);
    $("copySay").textContent = "تم النسخ ✓";
    setTimeout(() => ($("copySay").textContent = "نسخ الكلام"), 1500);
  } catch {}
};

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
  navigator.clipboard?.writeText(text + location.href);
  $("shareBtn").textContent = "تم نسخ الرابط ✓";
  setTimeout(() => ($("shareBtn").textContent = "مشاركة النتيجة مع الـ 3D"), 1800);
};

/* ---------- Errors (never corrupts layout & never wiped by resetRec!) ---------- */
function showErr(msg, showRetry = true) {
  if ($("clipArea").hidden) {
    $("err").hidden = true;
    $("homeErrTxt").textContent = msg;
    $("homeErr").hidden = false;
  } else {
    $("homeErr").hidden = true;
    $("errTxt").textContent = msg;
    $("retryBtn").hidden = !showRetry;
    $("err").hidden = false;
  }
}
function hideErr() { $("err").hidden = true; $("homeErr").hidden = true; }

/* ---------- Interactive Real Mechanic Sound Library ---------- */
const libAudio = new Audio();
let libPlayingId = null;

function stopLibPreview() {
  libAudio.pause();
  libPlayingId = null;
  document.querySelectorAll(".scard.playing").forEach((el) => {
    el.classList.remove("playing");
    const btn = el.querySelector("[data-act='play']");
    if (btn) btn.textContent = "▶ اسمع";
  });
}
libAudio.onended = stopLibPreview;

function renderLibrary(cat = "all") {
  const items = cat === "all" ? SOUND_SAMPLES : SOUND_SAMPLES.filter((s) => s.cat === cat);
  $("libGrid").innerHTML = items.map((s) => `
    <div class="scard" data-sid="${s.id}">
      <div>
        <div class="scard-top">
          <h5>${esc(s.title_ar)}</h5>
          <span class="scard-badge ${s.real ? "" : "sim"}">${esc(s.badge)}</span>
        </div>
        <p>${esc(s.desc_ar)}</p>
      </div>
      <div class="scard-actions">
        <button type="button" class="btn sm" data-act="play">▶ اسمع</button>
        <button type="button" class="btn sm pri" data-act="test">شخّص هذا الصوت</button>
      </div>
    </div>`).join("");
}

$("libTabs").onclick = (e) => {
  const b = e.target.closest(".chip");
  if (!b) return;
  for (const o of $("libTabs").children) o.classList.remove("on");
  b.classList.add("on");
  renderLibrary(b.dataset.cat);
};

$("libGrid").onclick = async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const card = btn.closest(".scard");
  const s = SOUND_SAMPLES.find((x) => x.id === card.dataset.sid);
  if (!s) return;

  if (btn.dataset.act === "play") {
    if (libPlayingId === s.id) return stopLibPreview();
    stopAudio();
    stopLibPreview();
    libPlayingId = s.id;
    card.classList.add("playing");
    btn.textContent = "■ إيقاف";
    libAudio.src = s.file;
    libAudio.play().catch(stopLibPreview);
  } else if (btn.dataset.act === "test") {
    stopLibPreview();
    await loadSampleAndDiagnose(s);
  }
};

async function loadSampleAndDiagnose(s) {
  window.scrollTo({ top: 0, behavior: "smooth" });
  setChips(s.where, s.when);
  $("notes").value = "";
  try {
    const r = await fetch(s.file);
    const blob = await r.blob();
    await loadBlob(blob, s.id, { autoDiagnose: true });
  } catch (e) {
    showErr("تعذّر تحميل الصوت المرجعي. تأكد من الاتصال.", false);
  }
}

$("demoBtn").onclick = () => {
  const sample = SOUND_SAMPLES.find((s) => s.id === "brake_pads") || SOUND_SAMPLES[0];
  loadSampleAndDiagnose(sample);
};

renderLibrary("all");

/* ---------- Searchable 92-Fault Encyclopedia (Click any fault -> instant 3D & Workshop Guide!) ---------- */
const ALL_FAULT_ENTRIES = Object.entries(FAULTS).filter(([id]) => id !== "none");
let dirCat = "all";
let dirShowAll = false;

function renderDirTabs() {
  const counts = {};
  for (const [, f] of ALL_FAULT_ENTRIES) counts[f.cat] = (counts[f.cat] || 0) + 1;
  $("dirTabs").innerHTML =
    `<button type="button" class="chip on" data-dcat="all">الكل (${ALL_FAULT_ENTRIES.length})</button>` +
    Object.entries(CATEGORIES).map(([k, v]) => `<button type="button" class="chip" data-dcat="${k}">${esc(v.ar)} (${counts[k] || 0})</button>`).join("");
}

function renderDirectory() {
  const qStr = ($("dirSearch").value || "").trim().toLowerCase();
  const filtered = ALL_FAULT_ENTRIES.filter(([id, f]) => {
    if (dirCat !== "all" && f.cat !== dirCat) return false;
    if (!qStr) return true;
    return f.ar.toLowerCase().includes(qStr) || f.en.toLowerCase().includes(qStr) || f.sound.toLowerCase().includes(qStr) || id.includes(qStr);
  });
  const limit = (qStr || dirCat !== "all" || dirShowAll) ? filtered.length : 15;
  const items = filtered.slice(0, limit);
  $("dirGrid").innerHTML = items.length
    ? items.map(([id, f]) => {
        const d = DETAILS[id];
        const u = URGENCY[d?.urgency] || URGENCY.safe;
        return `
          <button type="button" class="dcard" data-fid="${id}">
            <div class="dcard-head">
              <b>${esc(f.ar)}</b>
              <span class="durg" style="background:${u.c}" title="${esc(u.ar)}"></span>
            </div>
            <small>${esc(f.sound)}</small>
            <span class="dfreq">${esc(f.freq)}</span>
          </button>`;
      }).join("")
    : `<p style="color:var(--mut);grid-column:1/-1;text-align:center">ما لقينا نتيجة مطابقة — جرّب كلمة أخرى أو سجّل الصوت مباشرة!</p>`;

  const hasMore = filtered.length > limit;
  $("dirMoreWrap").hidden = !hasMore;
  if (hasMore) $("dirMoreBtn").textContent = `عرض باقي الأعطال (${filtered.length} عطل)`;
}

$("dirTabs").onclick = (e) => {
  const b = e.target.closest(".chip");
  if (!b) return;
  dirCat = b.dataset.dcat;
  dirShowAll = false;
  for (const o of $("dirTabs").children) o.classList.toggle("on", o === b);
  renderDirectory();
};
$("dirSearch").oninput = () => renderDirectory();
$("dirMoreBtn").onclick = () => { dirShowAll = true; renderDirectory(); };
$("dirGrid").onclick = (e) => {
  const c = e.target.closest(".dcard");
  if (!c) return;
  const fid = c.dataset.fid;
  const f = FAULTS[fid];
  if (!f?.asm) return;
  const dummyPcm = new Float32Array(ANALYSIS_SR * 2);
  buildClipFromRawPcm(dummyPcm, fid);
  showResult({
    fault_id: fid,
    confidence: 90,
    side: f.asm === "corner" ? "front_left" : "engine",
    side_known: true,
    heard_ar: `معاينة من دليل فاحص الشامل: ${f.sound} (${f.freq})`,
    why_ar: DETAILS[fid]?.urg || f.sound,
    alternatives: [],
    follow_up_q_ar: "",
    record_tip_ar: "",
  });
};

renderDirTabs();
renderDirectory();

/* ---------- Saved Diagnosis History (localStorage) ---------- */
function getHistory() {
  try { return JSON.parse(localStorage.getItem(HIST_KEY) || "[]"); } catch { return []; }
}
function saveHistory(r, car) {
  if (!r?.fault_id || r.fault_id === "none") return;
  const list = getHistory();
  list.unshift({
    ts: Date.now(),
    car: car || "سيارة غير محددة",
    result: r,
  });
  try { localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, 8))); } catch {}
  renderHistory();
}
function renderHistory() {
  const list = getHistory();
  $("historySec").hidden = list.length === 0;
  $("histList").innerHTML = list.map((item, idx) => {
    const f = FAULTS[item.result.fault_id] || FAULTS.none;
    const dt = new Date(item.ts).toLocaleDateString("ar-OM", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    return `
      <div class="hist-item" data-idx="${idx}">
        <div>
          <b>${esc(f.ar)}</b>
          <small>${esc(item.car)} · ${dt}</small>
        </div>
        <span class="badge" style="background:#ff731522;color:var(--or2)">${item.result.confidence}٪ · عرض 3D</span>
      </div>`;
  }).join("");
}
$("histList").onclick = (e) => {
  const row = e.target.closest(".hist-item");
  if (!row) return;
  const item = getHistory()[Number(row.dataset.idx)];
  if (!item?.result) return;
  showResult(item.result, null);
};
$("clearHistBtn").onclick = () => { localStorage.removeItem(HIST_KEY); renderHistory(); };
renderHistory();

/* ---------- Deep Links (?demo=1 or ?fault=rod_knock&side=front_left) ---------- */
const q = new URLSearchParams(location.search);
if (q.get("demo")) {
  setTimeout(() => $("demoBtn").click(), 200);
} else if (q.get("fault") && FAULTS[q.get("fault")]) {
  const fid = q.get("fault");
  const f = FAULTS[fid];
  // Preview any of the 44 faults in 3D immediately
  const dummyPcm = new Float32Array(ANALYSIS_SR * 2);
  buildClipFromRawPcm(dummyPcm, fid);
  showResult({
    fault_id: fid,
    confidence: 88,
    side: q.get("side") || "front_left",
    side_known: true,
    heard_ar: `معاينة مجسم العطل: ${f.sound}`,
    why_ar: DETAILS[fid]?.urg || f.sound,
    alternatives: [],
    follow_up_q_ar: "",
    record_tip_ar: "",
  });
}
