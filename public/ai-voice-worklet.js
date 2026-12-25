/**
 * Between the microphone and the AI voices' worker: hands the sound over
 * 120 ms at a time and plays what comes back, evenly, however unevenly it
 * arrives. The worker's port comes in as { port }.
 *
 * Out: { playing: true } once the new voice is heard, { playing: false } when
 * it has dried up for a moment (the page brings the old effect back).
 */
const STEP = 5760;
const HELD = STEP * 8;

class AiVoice extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(STEP);
    this.filled = 0;
    this.held = new Float32Array(HELD);
    this.read = 0;
    this.stored = 0;
    this.running = false;
    this.told = false;
    this.dry = 0;
    // Kept in hand for a late block; grows when one is later than that.
    this.spare = 0.03 * sampleRate;
    this.live = true;
    this.port.onmessage = (event) => {
      if (event.data?.port) {
        this.worker?.close();
        this.worker = event.data.port;
        this.worker.onmessage = (message) => this.take(message.data);
      }
      if (event.data?.stop) {
        this.live = false;
        this.worker?.close();
      }
    };
  }

  take(audio) {
    // Too much waiting (a pause, then a rush): the oldest goes, or the delay stays for good.
    const most = STEP * 2 + this.spare;
    if (this.stored + audio.length > most) {
      const drop = Math.min(this.stored, this.stored + audio.length - most);
      this.read = (this.read + drop) % HELD;
      this.stored -= drop;
    }
    let at = (this.read + this.stored) % HELD;
    for (let i = 0; i < audio.length; i++) {
      this.held[at] = audio[i];
      at = (at + 1) % HELD;
    }
    this.stored += audio.length;
  }

  process(inputs, outputs) {
    const input = inputs[0][0];
    const output = outputs[0][0];
    const length = output.length;
    if (this.worker) {
      for (let i = 0; i < length; i++) {
        this.block[this.filled++] = input ? input[i] : 0;
        if (this.filled === STEP) {
          this.worker.postMessage(this.block, [this.block.buffer]);
          this.block = new Float32Array(STEP);
          this.filled = 0;
        }
      }
    }
    // What is in hand lasts until the next block; it has to be a little more than nothing.
    if (!this.running && this.stored >= STEP + this.spare - this.late()) this.running = true;
    if (this.running && this.stored >= length) {
      for (let i = 0; i < length; i++) {
        output[i] = this.held[this.read];
        this.read = (this.read + 1) % HELD;
      }
      this.stored -= length;
      this.dry = 0;
      if (!this.told) {
        this.told = true;
        this.port.postMessage({ playing: true });
      }
    } else if (this.running) {
      this.running = false;
      this.waited = 0;
      this.spare = Math.min(0.12 * sampleRate, this.spare + 0.02 * sampleRate);
    }
    if (!this.running && this.told) {
      this.dry += length;
      if (this.dry > 0.35 * sampleRate) {
        this.told = false;
        this.port.postMessage({ playing: false });
      }
    }
    return this.live;
  }

  /** A block has arrived and the spare time has been waited out. */
  late() {
    if (this.stored < STEP) {
      this.waited = 0;
      return 0;
    }
    this.waited = (this.waited || 0) + 128;
    return this.waited;
  }
}

registerProcessor("ai-voice", AiVoice);
