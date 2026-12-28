/**
 * Registrazione dei vocali nel formato di WhatsApp (Ogg Opus, mono): così
 * arrivano alla cliente come vocale vero, su tutti i browser (anche Safari,
 * che da solo registra solo in mp4). L'encoder è libopus in WebAssembly,
 * in un worker servito da /whatsapp/opus-encoder.min.js.
 */

type OpusRecorder = {
  start(): Promise<void>;
  stop(): Promise<void>;
  close(): Promise<void>;
  ondataavailable: (data: Uint8Array) => void;
  onstop: () => void;
  audioContext: AudioContext;
  sourceNode: AudioNode;
  encodedSamplePosition: number;
};

type RecorderCtor = { new (config: Record<string, unknown>): OpusRecorder; isRecordingSupported(): unknown };

export type VoiceRecording = {
  /** Livello del microfono 0..1, per le barre che si muovono mentre si parla. */
  level(): number;
  /** Ferma e restituisce il vocale (null se troppo corto). */
  finish(): Promise<{ blob: Blob; seconds: number } | null>;
  cancel(): void;
};

export function canRecordVoice() {
  return typeof window !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia) && typeof WebAssembly === "object";
}

/** Va chiamata dentro il tocco sul microfono (i browser lo richiedono). */
export async function startVoiceRecording(): Promise<VoiceRecording> {
  const mod = (await import("opus-recorder")) as unknown as { default?: RecorderCtor } & RecorderCtor;
  const Recorder: RecorderCtor = mod.default ?? mod;
  if (!Recorder.isRecordingSupported()) throw new Error("unsupported");

  const recorder = new Recorder({
    encoderPath: "/whatsapp/opus-encoder.min.js",
    encoderApplication: 2048, // voce
    encoderSampleRate: 48000,
    numberOfChannels: 1,
    encoderBitRate: 32000,
    streamPages: false,
    mediaTrackConstraints: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });

  let data: Uint8Array | null = null;
  let stopped: () => void = () => {};
  const done = new Promise<void>((resolve) => (stopped = resolve));
  recorder.ondataavailable = (chunk) => {
    data = chunk;
  };
  recorder.onstop = () => stopped();

  await recorder.start();
  const startedAt = performance.now();

  const analyser = recorder.audioContext.createAnalyser();
  analyser.fftSize = 512;
  try {
    recorder.sourceNode.connect(analyser);
  } catch {
    // Senza analisi niente barre, la registrazione va lo stesso.
  }
  const samples = new Uint8Array(analyser.fftSize);

  return {
    level() {
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (const v of samples) peak = Math.max(peak, Math.abs(v - 128));
      return Math.min(1, peak / 90);
    },
    async finish() {
      const seconds = (performance.now() - startedAt) / 1000;
      await recorder.stop();
      await done;
      if (!data || seconds < 0.8) return null;
      return { blob: new Blob([data as Uint8Array<ArrayBuffer>], { type: "audio/ogg" }), seconds };
    },
    cancel() {
      void recorder.stop().catch(() => undefined);
    },
  };
}
