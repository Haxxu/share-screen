/**
 * Voice Activity gate chạy trên luồng render âm thanh (AudioWorklet), không phải setInterval ở main thread.
 *
 * Vì sao: tab voice nằm nền (đang chơi game ở cửa sổ khác) mà không ai nói thì Chrome hạ timer xuống ~1 lần/giây,
 * cổng mic mở trễ tới 1 s và mất chữ đầu. Luồng audio không bị hạ tốc độ, và tin nhắn port vẫn tới main thread.
 *
 * Mã worklet được dựng thành chuỗi rồi nạp qua Blob URL: không có file .js tĩnh (server cache `/*.js` cả năm,
 * và tên file không có hash nên bản cũ sẽ kẹt).
 *
 * Main → worklet: { thr, auto, ptt, hang, tx, speakHold } (gộp từng phần; gửi khi cài đặt hoặc `tx` đổi).
 *   thr = ngưỡng thủ công dBFS, auto = tự tìm ngưỡng theo mức ồn nền, ptt = PTT (chỉ dùng ngưỡng nói -48 dB),
 *   hang = giữ cổng mở sau khi hết to (ms), tx = đang phát thật (đóng băng ước lượng ồn nền khi true).
 * Worklet → main: { db, thr, gate, speech }, gửi NGAY khi `gate` hoặc `speech` đổi, và tối đa ~12,5 lần/giây cho đồng hồ đo.
 *
 * Cửa sổ đo = 1024 mẫu (8 block × 128) ≈ 21 ms, giống AnalyserNode fftSize 1024 cũ.
 */
export const VAD_PROCESSOR = 'vad-gate';

export interface VadParams {
  thr: number;
  auto: boolean;
  ptt: boolean;
  hang: number;
  tx: boolean;
  speakHold: number;
}

export interface VadReport {
  db: number;
  thr: number;
  gate: boolean;
  speech: boolean;
}

export const AUTO_MARGIN_DB = 10;
export const AUTO_MIN_DB = -55;
export const AUTO_MAX_DB = -25;
/** Khi PTT không có "ngưỡng": coi là đang nói nếu to hơn mức này. */
export const PTT_SPEAKING_DB = -48;

const METER_EVERY_MS = 80;
const WINDOW = 1024;

const SOURCE = `
class VadGate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.p = { thr: -45, auto: true, ptt: false, hang: 300, tx: false, speakHold: 250 };
    this.sum = 0;
    this.n = 0;
    this.floor = -60;
    this.lastAbove = -1e9;
    this.lastSpeech = -1e9;
    this.gate = false;
    this.speech = false;
    this.lastPost = -1e9;
    this.port.onmessage = (e) => Object.assign(this.p, e.data);
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    let s = 0;
    // Không có kênh (nguồn đang đổi) = im lặng, để hang time vẫn hết hạn.
    if (ch) for (let i = 0; i < ch.length; i++) s += ch[i] * ch[i];
    this.sum += s;
    this.n += ch ? ch.length : 128;
    if (this.n < ${WINDOW}) return true;
    const db = 20 * Math.log10(Math.sqrt(this.sum / this.n) || 1e-5);
    this.sum = 0;
    this.n = 0;
    const now = currentTime * 1000;
    const p = this.p;
    if (!p.tx) this.floor += (db - this.floor) * (db < this.floor ? 0.2 : 0.003);
    const thr = p.auto ? Math.min(${AUTO_MAX_DB}, Math.max(${AUTO_MIN_DB}, this.floor + ${AUTO_MARGIN_DB})) : p.thr;
    if (db > thr) this.lastAbove = now;
    if (db > (p.ptt ? ${PTT_SPEAKING_DB} : thr)) this.lastSpeech = now;
    const gate = now - this.lastAbove < p.hang;
    const speech = now - this.lastSpeech < p.speakHold;
    if (gate !== this.gate || speech !== this.speech || now - this.lastPost >= ${METER_EVERY_MS}) {
      this.gate = gate;
      this.speech = speech;
      this.lastPost = now;
      this.port.postMessage({ db, thr, gate, speech });
    }
    return true;
  }
}
registerProcessor('${VAD_PROCESSOR}', VadGate);
`;

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

/** Nạp worklet vào context (một lần cho mỗi context). Ném lỗi nếu trình duyệt không hỗ trợ. */
export function loadVadWorklet(ctx: BaseAudioContext): Promise<void> {
  const known = loaded.get(ctx);
  if (known) return known;
  if (!ctx.audioWorklet) return Promise.reject(new Error('audioWorklet unavailable'));
  const url = URL.createObjectURL(new Blob([SOURCE], { type: 'application/javascript' }));
  // Trình duyệt đã đọc xong module khi addModule settle, thu hồi URL ngay (chống rò blob).
  const p = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
  loaded.set(ctx, p);
  p.catch(() => loaded.delete(ctx));
  return p;
}
