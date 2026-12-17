// «فاحص 2.0» — Pro Browser Audio DSP, Dual-Band Transient Detector & Log-Frequency Spectrogram Engine
export const ANALYSIS_SR = 24000;
export const MAX_RECORD_S = 25;
export const MAX_ANALYSIS_S = 12;
export const MIN_CLIP_S = 0.35;

/* ---------------- Fast Radix-2 Cooley-Tukey FFT ---------------- */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenR = Math.cos(ang), wlenI = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wR = 1, wI = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uR = re[i + j], uI = im[i + j];
        const vR = re[i + j + half] * wR - im[i + j + half] * wI;
        const vI = re[i + j + half] * wI + im[i + j + half] * wR;
        re[i + j] = uR + vR; im[i + j] = uI + vI;
        re[i + j + half] = uR - vR; im[i + j + half] = uI - vI;
        const nR = wR * wlenR - wI * wlenI;
        wI = wR * wlenI + wI * wlenR; wR = nR;
      }
    }
  }
}

/* ---------------- Universal Audio & Video Extraction (4-Tier Pipeline) ---------------- */
export function isVideoBlob(blob) {
  const type = String(blob?.type || "").toLowerCase();
  const name = String(blob?.name || "").toLowerCase();
  return type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|3gp|3g2|avi|ogv|mts|m2ts|flv|wmv)$/.test(name);
}

let _mbPromise = null;
function loadMediabunny() {
  if (!_mbPromise) {
    _mbPromise = import("https://cdn.jsdelivr.net/npm/mediabunny@1/+esm")
      .catch(() => import("https://esm.sh/mediabunny@1"))
      .catch((err) => { _mbPromise = null; throw err; });
  }
  return _mbPromise;
}

function mixAudioBufferToMono(ab) {
  const n = ab.length;
  const ch = ab.numberOfChannels || 1;
  if (ch === 1) return new Float32Array(ab.getChannelData(0));
  const out = new Float32Array(n);
  const inv = 1 / ch;
  for (let c = 0; c < ch; c++) {
    const d = ab.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] * inv;
  }
  return out;
}

function resamplePcmLinear(pcm, fromSr, toSr) {
  if (!pcm.length || fromSr === toSr) return pcm;
  const ratio = fromSr / toSr;
  const outLen = Math.max(1, Math.floor(pcm.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = pcm[idx] || 0;
    const b = pcm[Math.min(pcm.length - 1, idx + 1)] || a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

async function resampleMonoPcm(pcm, fromSr, toSr) {
  if (!pcm.length || fromSr === toSr) return pcm;
  try {
    const outLen = Math.max(1, Math.ceil((pcm.length / fromSr) * toSr));
    const off = new OfflineAudioContext(1, outLen, toSr);
    const buf = off.createBuffer(1, pcm.length, fromSr);
    buf.getChannelData(0).set(pcm);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start(0);
    const rendered = await off.startRendering();
    return new Float32Array(rendered.getChannelData(0));
  } catch {
    return resamplePcmLinear(pcm, fromSr, toSr);
  }
}

export async function decodeMediaBlob(blob) {
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const ab = await blob.arrayBuffer();
    const buf = await ac.decodeAudioData(ab);
    await ac.close().catch(() => {});
    return buf;
  } catch (err) {
    await ac.close().catch(() => {});
    throw new Error("DECODE_FAILED");
  }
}

/* ---------------- Mono 24kHz Conditioning + Smart Active Window ---------------- */
export async function resampleMono(audioBuffer, { maxSeconds = MAX_RECORD_S, sr = ANALYSIS_SR } = {}) {
  const dur = Math.min(audioBuffer.duration, Math.max(maxSeconds, 45));
  const length = Math.max(1, Math.ceil(dur * sr));
  try {
    const off = new OfflineAudioContext(1, length, sr);
    const src = off.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(off.destination);
    src.start(0, 0, dur);
    const rendered = await off.startRendering();
    return new Float32Array(rendered.getChannelData(0));
  } catch {
    const mono = mixAudioBufferToMono(audioBuffer);
    const maxN = Math.min(mono.length, Math.ceil(dur * audioBuffer.sampleRate));
    return resamplePcmLinear(mono.subarray(0, maxN), audioBuffer.sampleRate, sr);
  }
}

// Tier 1 & 2: Streaming demuxer via Mediabunny (handles MP4, iPhone MOV/HEVC, WebM, MKV, large 4K videos without blowing RAM!)
async function extractWithMediabunny(blob, { sr = ANALYSIS_SR, maxSeconds = 45, onStatus } = {}) {
  onStatus?.("جاري قراءة مسار الصوت من الفيديو…");
  const mb = await loadMediabunny();
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(blob) });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) {
      const err = new Error("NO_AUDIO_TRACK");
      err.code = "NO_AUDIO_TRACK";
      throw err;
    }

    // Sub-path 1A: Direct WebCodecs streaming decode (Chrome, Edge, Safari 16.4+, Android, iOS 16.4+)
    if (await track.canDecode().catch(() => false)) {
      onStatus?.("جاري استخراج الصوت بدقة عالية…");
      const sink = new mb.AudioBufferSink(track);
      const chunks = [];
      let totalSamples = 0;
      let srcSr = 0;
      const maxSamplesCap = 48000 * (maxSeconds + 2);
      for await (const wrapped of sink.buffers(0, maxSeconds)) {
        const b = wrapped?.buffer;
        if (!b || !b.length) continue;
        if (!srcSr) srcSr = b.sampleRate;
        const mono = mixAudioBufferToMono(b);
        chunks.push(mono);
        totalSamples += mono.length;
        if (totalSamples >= maxSamplesCap) break;
      }
      if (totalSamples > 0 && srcSr > 0) {
        const merged = new Float32Array(totalSamples);
        let offset = 0;
        for (const c of chunks) { merged.set(c, offset); offset += c.length; }
        return await resampleMonoPcm(merged, srcSr, sr);
      }
    }

    // Sub-path 1B: Zero-transcode audio-only remux (strips video track!) -> native AudioContext.decodeAudioData
    // Works on older iOS Safari & Firefox where WebCodecs AudioDecoder isn't enabled for AAC!
    onStatus?.("جاري فصل مسار الصوت عن الفيديو…");
    const codec = String(track.codec || "").toLowerCase();
    const target = new mb.BufferTarget();
    let format;
    if (codec === "opus" || codec === "vorbis") format = new mb.WebMOutputFormat();
    else if (codec.startsWith("pcm")) format = new mb.WavOutputFormat();
    else if (codec === "mp3" && mb.Mp3OutputFormat) format = new mb.Mp3OutputFormat();
    else format = new mb.Mp4OutputFormat();

    const output = new mb.Output({ format, target });
    const conv = await mb.Conversion.init({
      input,
      output,
      video: { discard: true },
      audio: { forceTranscode: false },
      trim: { start: 0, end: maxSeconds },
    });
    if (!conv.isValid) throw new Error("REMUX_INVALID");
    await conv.execute();
    if (!target.buffer || target.buffer.byteLength < 64) throw new Error("REMUX_EMPTY");

    const ac = new (window.AudioContext || window.webkitAudioContext)();
    try {
      const audioBuf = await ac.decodeAudioData(target.buffer.slice(0));
      await ac.close().catch(() => {});
      return await resampleMono(audioBuf, { maxSeconds, sr });
    } catch (e) {
      await ac.close().catch(() => {});
      throw e;
    }
  } finally {
    try { input.dispose?.(); } catch {}
  }
}

// Tier 4: Off-screen <video> element silent capture fallback (handles AVI/3GP or offline CDN)
async function extractWithMediaElement(blob, { sr = ANALYSIS_SR, maxSeconds = 15, onStatus } = {}) {
  onStatus?.("جاري استخراج الصوت من الفيديو عبر المشغّل…");
  const url = URL.createObjectURL(blob);
  const el = document.createElement(isVideoBlob(blob) ? "video" : "audio");
  el.src = url;
  el.playsInline = true;
  el.preload = "auto";
  el.crossOrigin = "anonymous";
  el.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;";
  document.body.appendChild(el);

  const ac = new (window.AudioContext || window.webkitAudioContext)();
  try {
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("MEDIA_META_TIMEOUT")), 8000);
      el.onloadedmetadata = () => { clearTimeout(to); resolve(); };
      el.onerror = () => { clearTimeout(to); reject(new Error("MEDIA_LOAD_ERR")); };
    });

    const targetDur = Math.min(maxSeconds, Number.isFinite(el.duration) && el.duration > 0 ? el.duration : maxSeconds);
    if (ac.state === "suspended") await ac.resume().catch(() => {});

    const src = ac.createMediaElementSource(el);
    const proc = ac.createScriptProcessor(4096, 1, 1);
    const silentGain = ac.createGain();
    silentGain.gain.value = 0;

    const chunks = [];
    let total = 0;
    proc.onaudioprocess = (ev) => {
      const ch = ev.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(ch));
      total += ch.length;
    };

    src.connect(proc);
    proc.connect(silentGain);
    silentGain.connect(ac.destination);

    el.preservesPitch = false;
    el.webkitPreservesPitch = false;
    try { el.playbackRate = 2; } catch {}
    await el.play();

    await new Promise((resolve) => {
      const hardMs = Math.min(20000, Math.max(4000, Math.ceil((targetDur / Math.max(1, el.playbackRate)) * 1000) + 1800));
      const hardTimer = setTimeout(resolve, hardMs);
      const poll = setInterval(() => {
        if (el.ended || el.currentTime >= targetDur - 0.05) {
          clearInterval(poll); clearTimeout(hardTimer); resolve();
        }
      }, 120);
      el.onended = () => { clearInterval(poll); clearTimeout(hardTimer); resolve(); };
    });

    el.pause();
    src.disconnect();
    proc.disconnect();
    silentGain.disconnect();

    if (!total) throw new Error("MEDIA_EMPTY");
    const merged = new Float32Array(total);
    let off = 0;
    for (const c of chunks) { merged.set(c, off); off += c.length; }

    // Check if audio is completely silent
    let peak = 0;
    for (let i = 0; i < merged.length; i += 16) { const a = Math.abs(merged[i]); if (a > peak) peak = a; }
    if (peak < 1e-5) {
      const err = new Error("NO_AUDIO_TRACK");
      err.code = "NO_AUDIO_TRACK";
      throw err;
    }

    // Account for playbackRate time-compression if browser sped up PCM output
    const effectiveSr = Math.round(ac.sampleRate * Math.max(1, el.playbackRate || 1));
    return await resampleMonoPcm(merged, effectiveSr, sr);
  } finally {
    try { el.pause(); el.removeAttribute("src"); el.load(); } catch {}
    el.remove();
    URL.revokeObjectURL(url);
    await ac.close().catch(() => {});
  }
}

// Unified entry point: handles ANY audio or video file reliably across iOS Safari, Android Chrome, and Desktop!
export async function extractAudioPcm(blob, { sr = ANALYSIS_SR, maxSeconds = 45, onStatus } = {}) {
  const video = isVideoBlob(blob);
  const large = (blob?.size || 0) > 18 * 1024 * 1024;
  const errors = [];

  // Path 1: Small pure audio files -> instant native decodeAudioData first (~50ms, zero network)
  if (!video && !large) {
    try {
      onStatus?.("جاري قراءة ملف الصوت…");
      const audioBuf = await decodeMediaBlob(blob);
      return await resampleMono(audioBuf, { maxSeconds, sr });
    } catch (e) {
      errors.push("native:" + (e?.message || e));
    }
  }

  // Path 2: ALL videos (MP4/MOV/HEVC/WebM/MKV) & large files & fallback audio -> Mediabunny streaming extractor
  try {
    return await extractWithMediabunny(blob, { sr, maxSeconds, onStatus });
  } catch (e) {
    if (e?.code === "NO_AUDIO_TRACK" || e?.message === "NO_AUDIO_TRACK") throw e;
    errors.push("mb:" + (e?.message || e));
  }

  // Path 3: Native decodeAudioData fallback (for videos <= 80 MB if Mediabunny CDN unavailable/unsupported container)
  if ((video || large) && (blob?.size || 0) <= 80 * 1024 * 1024) {
    try {
      onStatus?.("جاري فك ترميز الصوت…");
      const audioBuf = await decodeMediaBlob(blob);
      return await resampleMono(audioBuf, { maxSeconds, sr });
    } catch (e) {
      errors.push("nativeFallback:" + (e?.message || e));
    }
  }

  // Path 4: Off-screen <video>/<audio> element silent capture fallback (AVI, 3GP, unusual containers)
  try {
    return await extractWithMediaElement(blob, { sr, maxSeconds: Math.min(15, maxSeconds), onStatus });
  } catch (e) {
    if (e?.code === "NO_AUDIO_TRACK" || e?.message === "NO_AUDIO_TRACK") throw e;
    errors.push("mediaEl:" + (e?.message || e));
  }

  console.warn("All audio extraction tiers failed:", errors);
  const err = new Error("DECODE_FAILED");
  err.details = errors;
  throw err;
}

// Find the most informative <= MAX_ANALYSIS_S window in a long recording
export function findBestWindow(pcm, sr = ANALYSIS_SR, maxWinS = MAX_ANALYSIS_S) {
  const totalS = pcm.length / sr;
  if (totalS <= maxWinS) return { startS: 0, endS: totalS };
  const winN = Math.floor(maxWinS * sr);
  const stepN = Math.floor(0.5 * sr);
  let bestStart = 0, bestScore = -1;
  for (let i = 0; i + winN <= pcm.length; i += stepN) {
    let e = 0, flux = 0, prev = 0;
    for (let j = i; j < i + winN; j += 16) {
      const v = pcm[j];
      e += v * v;
      flux += Math.abs(v - prev);
      prev = v;
    }
    const score = e * 0.6 + flux * 0.4;
    if (score > bestScore) { bestScore = score; bestStart = i; }
  }
  return { startS: bestStart / sr, endS: (bestStart + winN) / sr };
}

// High-pass wind/rumble filter (45 Hz 1st-order IIR) + Percentile AGC + Soft Limiter
export function conditionPcm(rawPcm, { denoise = false, sr = ANALYSIS_SR } = {}) {
  const n = rawPcm.length;
  const out = new Float32Array(n);
  // Remove DC offset
  let mean = 0;
  for (let i = 0; i < n; i++) mean += rawPcm[i];
  mean /= n || 1;
  for (let i = 0; i < n; i++) out[i] = rawPcm[i] - mean;

  // Optional 45 Hz wind/handling rumble high-pass filter (preserves engine knock 80Hz+)
  if (denoise) {
    const rc = 1 / (2 * Math.PI * 45);
    const dt = 1 / sr;
    const alpha = rc / (rc + dt);
    let yPrev = 0, xPrev = out[0] || 0;
    for (let i = 0; i < n; i++) {
      const x = out[i];
      const y = alpha * (yPrev + x - xPrev);
      out[i] = y;
      yPrev = y; xPrev = x;
    }
  }

  // Percentile normalization (98.5th percentile) + soft tanh limiter
  // Prevents a single door slam or wind pop from crushing faint mechanical ticks!
  const stride = Math.max(1, Math.floor(n / 4000));
  const absSamples = [];
  for (let i = 0; i < n; i += stride) absSamples.push(Math.abs(out[i]));
  absSamples.sort((a, b) => a - b);
  const p98 = absSamples[Math.min(absSamples.length - 1, Math.floor(absSamples.length * 0.985))] || 0;
  const peak = absSamples[absSamples.length - 1] || 0;
  const ref = Math.max(p98, peak * 0.25);

  if (ref > 0.0003) {
    const gain = Math.min(28, 0.72 / ref);
    for (let i = 0; i < n; i++) {
      const v = out[i] * gain;
      out[i] = Math.abs(v) > 0.85 ? Math.tanh(v) : v;
    }
  }
  return out;
}

/* ---------------- WAV Encoder ---------------- */
export function encodeWav(pcm, sr = ANALYSIS_SR) {
  const n = pcm.length;
  const b = new ArrayBuffer(44 + n * 2);
  const d = new DataView(b);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); d.setUint32(16, 16, true);
  d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, sr, true); d.setUint32(28, sr * 2, true);
  d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, "data"); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    d.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  }
  return new Blob([b], { type: "audio/wav" });
}

// Downsample 24kHz -> 16kHz for compact fast AI upload (DSP + Spectrogram still use full 24kHz!)
function downsampleTo16k(pcm, fromSr = ANALYSIS_SR) {
  const targetSr = 16000;
  if (fromSr === targetSr) return { pcm, sr: targetSr };
  const ratio = fromSr / targetSr;
  const outLen = Math.max(1, Math.floor(pcm.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = pcm[idx] || 0;
    const b = pcm[Math.min(pcm.length - 1, idx + 1)] || a;
    out[i] = a + (b - a) * frac;
  }
  return { pcm: out, sr: targetSr };
}

// For ultra-short clips (< 2.0s), repeat once with a short 0.35s clean gap for AI encoder stability
export function buildAnalysisWav(pcm, sr = ANALYSIS_SR) {
  const ds = downsampleTo16k(pcm, sr);
  const dur = ds.pcm.length / ds.sr;
  if (dur >= 2.0) return encodeWav(ds.pcm, ds.sr);
  const gap = Math.floor(0.35 * ds.sr);
  const pad = new Float32Array(ds.pcm.length * 2 + gap);
  pad.set(ds.pcm, 0);
  pad.set(ds.pcm, ds.pcm.length + gap);
  return encodeWav(pad, ds.sr);
}

export async function blobToBase64(blob) {
  const u8 = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/* ---------------- STFT + 7-Band DSP + Dual-Band Onset Detector ---------------- */
export function analyzeAcousticDsp(pcm, sr = ANALYSIS_SR) {
  const N = 1024;
  const hop = 256;
  const half = N >> 1;
  const df = sr / N;
  const dur = pcm.length / sr;

  // Hann window
  const hann = new Float32Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));

  const numFrames = Math.max(1, Math.floor((pcm.length - N) / hop) + 1);
  // Downsample time frames for spectrogram storage (max 240 cols)
  const specCols = Math.min(240, numFrames);
  const specBins = 96; // log-spaced bins from 50 Hz to 10500 Hz
  const specData = new Float32Array(specCols * specBins);

  // Precompute log-frequency bin mapping (50 Hz → 10500 Hz)
  const fMin = 50, fMax = Math.min(10500, sr * 0.48);
  const logRatio = Math.log(fMax / fMin);
  const binMap = new Int32Array(specBins + 1);
  for (let b = 0; b <= specBins; b++) {
    const hz = fMin * Math.exp((b / specBins) * logRatio);
    binMap[b] = Math.max(1, Math.min(half - 1, Math.round(hz / df)));
  }

  const avgMag = new Float64Array(half);
  const lowBandE = new Float32Array(numFrames);
  const highBandE = new Float32Array(numFrames);
  const framePeakHz = new Float32Array(numFrames);

  const re = new Float32Array(N), im = new Float32Array(N);
  let totalCent = 0, totalFlat = 0, activeFrames = 0;
  const bandSums = { sub: 0, low: 0, lowMid: 0, mid: 0, hiMid: 0, squeal: 0, air: 0 };
  const squealProms = [];
  const squealHzList = [];
  let squealFrames = 0;
  const sqK0 = Math.max(1, Math.floor(1500 / df));
  const sqK1 = Math.min(half - 1, Math.ceil(7800 / df));
  const sqScratch = new Float32Array(Math.max(1, sqK1 - sqK0));

  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    for (let i = 0; i < N; i++) {
      re[i] = (pcm[start + i] || 0) * hann[i];
      im[i] = 0;
    }
    fft(re, im);

    let sumMag = 0, sumFreqMag = 0, logGeo = 0, linMean = 0, countGeo = 0;
    let eLow = 0, eHigh = 0, maxBinMag = 0, maxBinIdx = 1;

    for (let k = 1; k < half; k++) {
      const mag = Math.hypot(re[k], im[k]);
      const pwr = mag * mag;
      const hz = k * df;
      avgMag[k] += mag;
      sumMag += mag;
      sumFreqMag += hz * mag;
      if (hz >= 80 && hz <= 8000) {
        logGeo += Math.log(pwr + 1e-12);
        linMean += pwr;
        countGeo++;
      }
      if (hz >= 20 && hz < 80) bandSums.sub += pwr;
      else if (hz < 250) bandSums.low += pwr;
      else if (hz < 600) bandSums.lowMid += pwr;
      else if (hz < 1500) bandSums.mid += pwr;
      else if (hz < 3000) bandSums.hiMid += pwr;
      else if (hz < 6000) bandSums.squeal += pwr;
      else bandSums.air += pwr;

      if (hz >= 40 && hz <= 450) eLow += pwr;
      if (hz >= 1500 && hz <= 9500) eHigh += pwr;
      if (hz >= 90 && mag > maxBinMag) { maxBinMag = mag; maxBinIdx = k; }
    }

    lowBandE[f] = 10 * Math.log10(eLow + 1e-10);
    highBandE[f] = 10 * Math.log10(eHigh + 1e-10);
    framePeakHz[f] = maxBinIdx * df;

    // Frame-level tonal squeal prominence in 1.5-7.8 kHz (separates belt/brake squeal & chirp from broadband air hiss & coarse pump grind!)
    if (highBandE[f] > -36 && sqScratch.length >= 8) {
      let sqMax = 0, sqMaxK = sqK0;
      for (let k = sqK0; k < sqK1; k++) {
        const m = Math.hypot(re[k], im[k]);
        sqScratch[k - sqK0] = m;
        if (m > sqMax) { sqMax = m; sqMaxK = k; }
      }
      sqScratch.sort();
      const sqMed = sqScratch[sqScratch.length >> 1] + 1e-6;
      const promDb = 20 * Math.log10((sqMax + 1e-6) / sqMed);
      squealProms.push(promDb);
      if (promDb >= 14.5) {
        squealFrames++;
        squealHzList.push(sqMaxK * df);
      }
    }

    if (sumMag > 0.2) {
      totalCent += sumFreqMag / sumMag;
      const geo = Math.exp(logGeo / Math.max(1, countGeo));
      const ari = linMean / Math.max(1, countGeo) + 1e-12;
      totalFlat += Math.min(1, geo / ari);
      activeFrames++;
    }

    // Fill spectrogram column (take max across frames mapping to same column)
    const col = Math.min(specCols - 1, Math.floor((f / numFrames) * specCols));
    for (let b = 0; b < specBins; b++) {
      const k0 = binMap[b], k1 = Math.max(k0 + 1, binMap[b + 1]);
      let pk = 0;
      for (let k = k0; k < k1; k++) {
        const m = Math.hypot(re[k], im[k]);
        if (m > pk) pk = m;
      }
      const db = 20 * Math.log10(pk + 1e-6);
      const idx = col * specBins + b;
      if (specData[idx] === 0 || db > specData[idx]) specData[idx] = db;
    }
  }

  // Band percentages
  const bandTotal = Object.values(bandSums).reduce((a, b) => a + b, 0) || 1;
  const bands = {};
  for (const [k, v] of Object.entries(bandSums)) bands[k] = Math.round((v / bandTotal) * 100);

  // Top-3 spectral peaks (Hz) separated by at least 120 Hz
  const peaks = [];
  for (let k = 3; k < half - 2; k++) {
    if (avgMag[k] > avgMag[k - 1] && avgMag[k] >= avgMag[k + 1] && avgMag[k] > avgMag[k - 2] && avgMag[k] > avgMag[k + 2]) {
      peaks.push({ hz: k * df, v: avgMag[k] });
    }
  }
  peaks.sort((a, b) => b.v - a.v);
  const topPeaksHz = [];
  for (const p of peaks) {
    if (p.hz < 55) continue;
    if (topPeaksHz.every((h) => Math.abs(h - p.hz) > Math.max(110, h * 0.14))) {
      topPeaksHz.push(Math.round(p.hz));
      if (topPeaksHz.length >= 3) break;
    }
  }

  // Pitch trend across active recording (rising / falling / steady / modulated)
  let pitchTrend = "steady";
  if (numFrames >= 12) {
    const q = Math.floor(numFrames / 3);
    const med = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[s.length >> 1]; };
    const f1 = med(framePeakHz.slice(0, q));
    const f2 = med(framePeakHz.slice(q, q * 2));
    const f3 = med(framePeakHz.slice(q * 2));
    if (f3 > f1 * 1.18 && f3 - f1 > 60) pitchTrend = "rising";
    else if (f1 > f3 * 1.18 && f1 - f3 > 60) pitchTrend = "falling";
    else if (Math.abs(f2 - f1) > Math.max(80, f1 * 0.2) && Math.abs(f2 - f3) > Math.max(80, f3 * 0.2)) pitchTrend = "modulated";
  }

  // Dual-band transient detector (catches BOTH deep knocks/clunks AND sharp clicks/ticks!)
  function pickOnsets(energyArr, threshDb, minGapS) {
    const W = Math.max(4, Math.round((0.3 * sr) / hop));
    const hits = [];
    let lastT = -10;
    for (let k = 1; k < energyArr.length - 1; k++) {
      const a = Math.max(0, k - W), b = Math.min(energyArr.length, k + W);
      const win = Array.from(energyArr.slice(a, b)).sort((x, y) => x - y);
      const med = win[win.length >> 1];
      const delta = energyArr[k] - med;
      if (delta > threshDb && energyArr[k] >= energyArr[k - 1] && energyArr[k] >= energyArr[k + 1] && energyArr[k] > -42) {
        const t = (k * hop) / sr;
        if (t - lastT >= minGapS) {
          hits.push({ t, strength: Math.min(1, delta / 18) });
          lastT = t;
        }
      }
    }
    let regular = 0, trend = "steady";
    if (hits.length >= 3) {
      const ivs = [];
      for (let i = 1; i < hits.length; i++) ivs.push(hits[i].t - hits[i - 1].t);
      const m = ivs.reduce((a, b) => a + b, 0) / ivs.length;
      const sd = Math.sqrt(ivs.reduce((a, b) => a + (b - m) ** 2, 0) / ivs.length);
      regular = Math.max(0, Math.min(1, 1 - sd / (m || 1)));
      if (ivs.length >= 4) {
        const firstHalf = ivs.slice(0, ivs.length >> 1).reduce((a, b) => a + b, 0) / (ivs.length >> 1);
        const secondHalf = ivs.slice(ivs.length >> 1).reduce((a, b) => a + b, 0) / (ivs.length - (ivs.length >> 1));
        if (secondHalf < firstHalf * 0.82) trend = "accelerating";
        else if (secondHalf > firstHalf * 1.22) trend = "decelerating";
      }
    }
    return {
      times: hits.map((h) => h.t),
      items: hits,
      count: hits.length,
      rate: hits.length / Math.max(0.5, dur),
      regular: Math.round(regular * 100) / 100,
      trend,
    };
  }

  const lowHits = pickOnsets(lowBandE, 5.5, 0.08);
  const highHits = pickOnsets(highBandE, 6.2, 0.05);

  // Merge for waveform/3D pulse display
  const merged = [
    ...lowHits.items.map((h) => ({ t: h.t, kind: "low", strength: h.strength })),
    ...highHits.items.map((h) => ({ t: h.t, kind: "high", strength: h.strength })),
  ].sort((a, b) => a.t - b.t);

  // Deduplicate close simultaneous hits
  const onsets = [];
  for (const h of merged) {
    if (!onsets.length || h.t - onsets[onsets.length - 1].t > 0.045) onsets.push(h);
    else if (h.strength > onsets[onsets.length - 1].strength) onsets[onsets.length - 1] = h;
  }

  // RMS dB
  let rms = 0;
  for (let i = 0; i < pcm.length; i++) rms += pcm[i] * pcm[i];
  const rmsDb = Math.round(20 * Math.log10(Math.sqrt(rms / Math.max(1, pcm.length)) + 1e-6));

  // Summarize tonal squeal prominence (90th percentile prominence dB, % frames with sharp squeal, median squeal Hz)
  squealProms.sort((a, b) => a - b);
  squealHzList.sort((a, b) => a - b);
  const squealPromDb = squealProms.length ? Math.round(squealProms[Math.min(squealProms.length - 1, Math.floor(squealProms.length * 0.9))]) : 0;
  const squealPct = Math.round((squealFrames / Math.max(1, numFrames)) * 100);
  const squealHz = squealHzList.length ? Math.round(squealHzList[squealHzList.length >> 1]) : 0;

  return {
    dur: Math.round(dur * 100) / 100,
    shortClip: dur < 2.2,
    centroidHz: activeFrames ? Math.round(totalCent / activeFrames) : 0,
    flatness: activeFrames ? Math.round((totalFlat / activeFrames) * 100) / 100 : 0.5,
    squealPromDb,
    squealPct,
    squealHz,
    topPeaksHz,
    pitchTrend,
    bands,
    rmsDb,
    lowHits: { count: lowHits.count, rate: Math.round(lowHits.rate * 10) / 10, regular: lowHits.regular, trend: lowHits.trend },
    highHits: { count: highHits.count, rate: Math.round(highHits.rate * 10) / 10, regular: highHits.regular, trend: highHits.trend },
    onsets,
    spec: { data: specData, cols: specCols, bins: specBins, fMin, fMax },
  };
}

/* ---------------- Inferno/Thermal Colormap Spectrogram Renderer ---------------- */
function thermalColor(t) {
  t = Math.max(0, Math.min(1, t));
  // Deep navy -> purple -> vivid orange -> bright yellow-white
  const stops = [
    [10, 14, 24],
    [42, 22, 82],
    [138, 36, 102],
    [225, 86, 42],
    [255, 174, 52],
    [255, 248, 185],
  ];
  const s = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(s));
  const f = s - i;
  const a = stops[i], b = stops[i + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ];
}

export function drawSpectrogramCanvas(canvas, dsp, { width = 512, height = 224, showAxes = true, progress = -1 } = {}) {
  if (!canvas || !dsp?.spec) return;
  const { data, cols, bins, fMin, fMax } = dsp.spec;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#0a0e18";
  ctx.fillRect(0, 0, width, height);

  const padL = showAxes ? 46 : 0;
  const padB = showAxes ? 22 : 0;
  const padT = showAxes ? 10 : 0;
  const padR = showAxes ? 8 : 0;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  // Dynamic range auto-scaling (ignore silence floor)
  let maxDb = -100, vals = [];
  for (let i = 0; i < data.length; i++) {
    if (data[i] !== 0) {
      if (data[i] > maxDb) maxDb = data[i];
      vals.push(data[i]);
    }
  }
  vals.sort((a, b) => a - b);
  const floorDb = Math.max(maxDb - 52, vals[Math.floor(vals.length * 0.12)] ?? -65);
  const span = Math.max(12, maxDb - floorDb);

  // Render pixel buffer
  const img = ctx.createImageData(plotW, plotH);
  const px = img.data;
  for (let y = 0; y < plotH; y++) {
    const b = Math.min(bins - 1, Math.floor(((plotH - 1 - y) / plotH) * bins));
    for (let x = 0; x < plotW; x++) {
      const c = Math.min(cols - 1, Math.floor((x / plotW) * cols));
      const db = data[c * bins + b];
      const norm = db === 0 ? 0 : (db - floorDb) / span;
      const [r, g, bl] = thermalColor(Math.pow(Math.max(0, norm), 1.15));
      const o = (y * plotW + x) * 4;
      px[o] = r; px[o + 1] = g; px[o + 2] = bl; px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, padL, padT);

  if (showAxes) {
    const logRatio = Math.log(fMax / fMin);
    ctx.font = "600 10px 'JetBrains Mono', monospace";
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.fillStyle = "rgba(220,230,245,0.82)";
    ctx.lineWidth = 1;
    for (const hz of [100, 300, 1000, 3000, 8000]) {
      if (hz < fMin || hz > fMax) continue;
      const frac = Math.log(hz / fMin) / logRatio;
      const y = Math.round(padT + plotH * (1 - frac)) + 0.5;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      const lbl = hz >= 1000 ? `${hz / 1000}kHz` : `${hz}Hz`;
      ctx.textAlign = "right";
      ctx.fillText(lbl, padL - 5, y + 3);
    }
    // Time ticks
    ctx.textAlign = "center";
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const t = (dsp.dur * i) / steps;
      const x = padL + (plotW * i) / steps;
      ctx.fillText(`${t.toFixed(1)}s`, Math.min(width - 14, Math.max(padL + 10, x)), height - 6);
    }
  }

  // Playhead overlay if playing
  if (progress >= 0 && progress <= 1) {
    const pxPos = padL + progress * plotW;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(pxPos - 1, padT, 2, plotH);
  }
}

export function spectrogramPngBase64(dsp) {
  const cv = document.createElement("canvas");
  drawSpectrogramCanvas(cv, dsp, { width: 384, height: 168, showAxes: true });
  return cv.toDataURL("image/png").split(",")[1];
}
