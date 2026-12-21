// Microphone capture to 16 kHz mono 16-bit WAV. One open stream; start() and stop() mark each take.
export class Mic {
  constructor() { this.stream = null; this.ctx = null; this.chunks = null; this.level = 0; }
  static supported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && (window.AudioContext || window.webkitAudioContext)); }
  async open() {
    if (this.stream) return;
    if (!Mic.supported()) { const e = new Error("no media"); e.name = "NotFoundError"; throw e; }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    await this.ctx.resume();
    this.src = this.ctx.createMediaStreamSource(this.stream);
    const take = (b) => {
      let m = 0; for (let i = 0; i < b.length; i += 8) m = Math.max(m, Math.abs(b[i]));
      this.level = this.level * 0.6 + m * 0.4;
      if (this.chunks) this.chunks.push(b);
    };
    if (this.ctx.audioWorklet) {
      const code = `registerProcessor("tap", class extends AudioWorkletProcessor { process(i) { const c = i[0] && i[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; } });`;
      const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      await this.ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      this.proc = new AudioWorkletNode(this.ctx, "tap", { numberOfInputs: 1, numberOfOutputs: 0 });
      this.proc.port.onmessage = (e) => take(e.data);
      this.src.connect(this.proc);
    } else {
      this.proc = this.ctx.createScriptProcessor(4096, 1, 1);
      this.proc.onaudioprocess = (e) => take(new Float32Array(e.inputBuffer.getChannelData(0)));
      this.src.connect(this.proc); this.proc.connect(this.ctx.destination);
    }
  }
  start() { if (this.ctx && this.ctx.state !== "running") this.ctx.resume(); this.chunks = []; this.t0 = performance.now(); }
  get seconds() { return this.chunks ? this.chunks.reduce((a, c) => a + c.length, 0) / this.ctx.sampleRate : 0; }
  stop() {
    const c = this.chunks; this.chunks = null;
    if (!c || !c.length) return null;
    const secs = c.reduce((a, x) => a + x.length, 0) / this.ctx.sampleRate;
    return { blob: toWav(c, this.ctx.sampleRate), seconds: secs };
  }
  close() {
    try { this.proc && this.proc.disconnect(); this.src && this.src.disconnect(); this.stream && this.stream.getTracks().forEach((t) => t.stop()); this.ctx && this.ctx.close(); } catch { /* closed */ }
    this.stream = null; this.ctx = null; this.chunks = null;
  }
}

export function toWav(chunks, rate) {
  const n = chunks.reduce((a, c) => a + c.length, 0), all = new Float32Array(n);
  let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  const ratio = rate / 16000, len = Math.floor(n / ratio), pcm = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const a = Math.floor(i * ratio), b = Math.min(n, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = a; j < b; j++) s += all[j];
    const v = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2), dv = new DataView(buf);
  const w = (p, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(p + i, s.charCodeAt(i)); };
  w(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true);
  dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);
  return new Blob([buf], { type: "audio/wav" });
}

export function micError(e) {
  if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) return "The microphone is blocked for this page. Allow it in the browser's site settings, or use a file instead.";
  if (e && (e.name === "NotFoundError" || e.name === "OverconstrainedError")) return "No microphone was found on this device. You can use a file instead.";
  return "The microphone could not be opened. You can use a file instead.";
}

// Any audio file the browser can decode (WAV, MP3, M4A, stereo, 44.1 or 48 kHz) -> 16 kHz mono WAV, its peaks and length.
// Throws Error with .user = a sentence for the visitor.
export async function toMono16k(blob, maxSeconds) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  let buf;
  try { buf = await ctx.decodeAudioData(await blob.arrayBuffer()); }
  catch { const e = new Error("decode"); e.user = "This file could not be read as audio. Use a WAV, MP3 or M4A recording."; throw e; }
  finally { ctx.close && ctx.close(); }
  const secs = buf.duration;
  if (secs < 1) { const e = new Error("short"); e.user = `That clip is ${secs.toFixed(1)} s. Use at least one second of speech.`; throw e; }
  if (secs > maxSeconds + 0.05) { const e = new Error("long"); e.user = `That clip is ${Math.round(secs)} s. Keep it to ${maxSeconds} seconds or less: trim it, or record a shorter one.`; throw e; }
  const len = Math.ceil(secs * 16000);
  const off = new OfflineAudioContext(1, len, 16000);
  const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  const out = await off.startRendering();
  const pcm = out.getChannelData(0);
  return { wav: toWav([pcm], 16000), samples: pcm, rate: 16000, seconds: secs, channels: buf.numberOfChannels, sourceRate: buf.sampleRate };
}
