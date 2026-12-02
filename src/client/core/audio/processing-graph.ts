import type { EqualizerBand } from './types.ts';

const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

function holdAndCancel(param: AudioParam, now: number) {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(now);
    return;
  }
  const value = param.value;
  param.cancelScheduledValues(now);
  param.setValueAtTime(value, now);
}

export class ProcessingGraph {
  readonly trackGain: GainNode;
  readonly masterGain: GainNode;
  readonly analyser: AnalyserNode;

  private readonly context: AudioContext;
  private readonly source: MediaElementAudioSourceNode;
  private readonly eqInput: GainNode;
  private readonly eqOutput: GainNode;
  private readonly filters: BiquadFilterNode[];
  private readonly nodes: AudioNode[];
  private disposed = false;

  constructor(context: AudioContext, source: MediaElementAudioSourceNode) {
    this.context = context;
    this.source = source;
    this.trackGain = context.createGain();
    this.masterGain = context.createGain();
    this.analyser = context.createAnalyser();
    this.eqInput = context.createGain();
    this.eqOutput = context.createGain();
    this.filters = EQ_FREQUENCIES.map((frequency) => {
      const filter = context.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = frequency;
      filter.Q.value = 1;
      filter.gain.value = 0;
      return filter;
    });

    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;
    this.trackGain.gain.value = 1;
    this.masterGain.gain.value = 1;
    this.eqInput.gain.value = 1;
    this.eqOutput.gain.value = 1;

    this.nodes = [this.trackGain, this.eqInput, ...this.filters, this.eqOutput, this.analyser, this.masterGain];
    this.source.connect(this.trackGain);
    this.trackGain.connect(this.eqInput);
    this.eqInput.connect(this.filters[0]);
    for (let index = 1; index < this.filters.length; index += 1) {
      this.filters[index - 1].connect(this.filters[index]);
    }
    this.filters[this.filters.length - 1].connect(this.eqOutput);
    this.eqOutput.connect(this.analyser);
    this.analyser.connect(this.masterGain);
    this.masterGain.connect(context.destination);
  }

  setVolume(volume: number, fadeMs = 0) {
    if (this.disposed) return;
    const target = Math.max(0, Math.min(1, volume));
    const now = this.context.currentTime;
    const param = this.masterGain.gain;
    holdAndCancel(param, now);
    if (fadeMs > 0) param.linearRampToValueAtTime(target, now + fadeMs / 1000);
    else param.setValueAtTime(target, now);
  }

  fadeTrackGain(target: number, durationMs: number) {
    if (this.disposed) return;
    const now = this.context.currentTime;
    const param = this.trackGain.gain;
    holdAndCancel(param, now);
    if (durationMs > 0) param.linearRampToValueAtTime(target, now + durationMs / 1000);
    else param.setValueAtTime(target, now);
  }

  resetTrackGain() {
    this.fadeTrackGain(1, 0);
  }

  setEqualizer(bands: readonly EqualizerBand[] | null) {
    if (this.disposed) return;
    const now = this.context.currentTime;
    this.filters.forEach((filter, index) => {
      const band = bands?.[index];
      holdAndCancel(filter.frequency, now);
      holdAndCancel(filter.Q, now);
      holdAndCancel(filter.gain, now);
      filter.frequency.setTargetAtTime(band?.frequency ?? EQ_FREQUENCIES[index], now, 0.01);
      filter.Q.setTargetAtTime(band?.q ?? 1, now, 0.01);
      filter.gain.setTargetAtTime(band?.gainDb ?? 0, now, 0.01);
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.source.disconnect();
    for (const node of this.nodes) node.disconnect();
  }
}
