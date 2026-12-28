/**
 * Vocali WhatsApp (Ogg/Opus) per i browser che non li riproducono, come Safari su
 * iPhone/iPad e su alcuni Mac: il file si decodifica nel browser e diventa un WAV,
 * che tutti i browser leggono. Solo lato client.
 */

/** true se il browser riproduce da solo i vocali WhatsApp. */
export function canPlayOggOpus(): boolean {
  if (typeof document === "undefined") return true;
  const audio = document.createElement("audio");
  return audio.canPlayType('audio/ogg; codecs="opus"') !== "" || audio.canPlayType("audio/ogg") !== "";
}

/** Scarica il vocale e lo restituisce come WAV (Blob), pronto per un <audio>. */
export async function fetchVoiceAsWav(url: string): Promise<Blob> {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = new Uint8Array(await res.arrayBuffer());

  const { OggOpusDecoder } = await import("ogg-opus-decoder");
  const decoder = new OggOpusDecoder();
  try {
    await decoder.ready;
    const { channelData, samplesDecoded, sampleRate } = await decoder.decodeFile(data);
    if (!samplesDecoded || !channelData.length) throw new Error("Vocale vuoto");
    return encodeWav(channelData, samplesDecoded, sampleRate);
  } finally {
    decoder.free();
  }
}

/** PCM 16 bit, mono (i vocali sono mono; se ci sono più canali si fa la media). */
function encodeWav(channels: Float32Array[], length: number, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // dimensione del blocco fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte al secondo
  view.setUint16(32, 2, true); // byte per campione
  view.setUint16(34, 16, true); // bit per campione
  writeString(36, "data");
  view.setUint32(40, length * 2, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i] ?? 0;
    sample = Math.max(-1, Math.min(1, sample / channels.length));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}
