// AudioWorklet：把 tab 音频的 PCM 帧原样搬到主线程。
// 必须是独立文件（AudioWorklet 不能 import，也不需要 web_accessible_resources，
// 因为 offscreen 文档与它同源）。
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(2048);
    this.n = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    for (let i = 0; i < ch.length; i += 1) {
      this.buf[this.n] = ch[i];
      this.n += 1;
      if (this.n === this.buf.length) {
        this.port.postMessage(this.buf.slice(0, this.n));
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-tap', PcmTap);
