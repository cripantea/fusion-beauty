"use client";

import { Loader2, Mic, Pause, Play } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { canPlayOggOpus, fetchVoiceAsWav } from "@/lib/voice-playback";

import { ChatAvatar } from "./parts";

const noopSubscribe = () => () => {};
const RATES = [1, 1.5, 2] as const;
const BARS = 40;
/** Un attimo di silenzio (WAV vuoto): serve a Safari per permettere il play dopo la conversione. */
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

function bars(seed: string) {
  // Onda "finta" ma sempre uguale per lo stesso vocale, come la mostra WhatsApp.
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 33 + seed.charCodeAt(i)) >>> 0;
  return Array.from({ length: BARS }, (_, i) => {
    h = (h * 1664525 + 1013904223) >>> 0;
    const base = 0.25 + ((h >>> 8) % 1000) / 1000 * 0.75;
    const envelope = Math.sin((Math.PI * (i + 1)) / (BARS + 1)) * 0.45 + 0.55;
    return Math.max(0.15, base * envelope);
  });
}

function mmss(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Vocale come su WhatsApp. Dove il browser non legge i vocali (Safari su iPhone, iPad e
 * alcuni Mac) il file si converte al primo play; se un browser dice di leggerli ma poi
 * non ci riesce, si converte lo stesso.
 */
export function VoicePlayer({
  url,
  outbound,
  avatarName,
  avatarSeed,
  onUnavailable,
}: {
  url: string;
  outbound: boolean;
  avatarName: string;
  avatarSeed: string;
  onUnavailable: () => void;
}) {
  const canPlay = useSyncExternalStore(noopSubscribe, canPlayOggOpus, () => true);
  const audioRef = useRef<HTMLAudioElement>(null);
  /** Indirizzo in uso: il file originale, oppure il WAV convertito (blob:). */
  const sourceRef = useRef<"none" | "original" | "converted">("none");
  const blobRef = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState<(typeof RATES)[number]>(1);
  const wave = useMemo(() => bars(url), [url]);

  useEffect(() => {
    return () => {
      if (blobRef.current) URL.revokeObjectURL(blobRef.current);
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }, [rate]);

  async function playConverted(audio: HTMLAudioElement) {
    setLoading(true);
    try {
      const blob = await fetchVoiceAsWav(url);
      blobRef.current = URL.createObjectURL(blob);
      sourceRef.current = "converted";
      audio.src = blobRef.current;
      audio.playbackRate = rate;
      setReady(true);
      await audio.play().catch(() => {});
    } catch {
      onUnavailable();
    } finally {
      setLoading(false);
    }
  }

  function toggle() {
    const audio = audioRef.current;
    if (!audio || loading) return;
    if (playing) {
      audio.pause();
      return;
    }
    if (sourceRef.current !== "none") {
      void audio.play().catch(() => {});
      return;
    }
    if (canPlay) {
      sourceRef.current = "original";
      audio.src = url;
      audio.playbackRate = rate;
      setReady(true);
      void audio.play().catch(() => {});
      return;
    }
    // Safari: si "sblocca" l'audio dentro il tocco (con un attimo di silenzio), poi si converte.
    audio.src = SILENT_WAV;
    void audio.play().catch(() => {});
    void playConverted(audio);
  }

  const progress = duration > 0 ? current / duration : 0;

  function seek(event: React.MouseEvent<HTMLDivElement>) {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    audio.currentTime = Math.min(duration, Math.max(0, ((event.clientX - rect.left) / rect.width) * duration));
  }

  const played = outbound ? "#4f8a6b" : "#3d9ad1";
  const rest = outbound ? "rgba(17,27,33,.22)" : "rgba(17,27,33,.2)";

  return (
    <div className="flex w-[min(300px,62vw)] items-center gap-2.5 py-1 pr-1 pl-0.5">
      {outbound ? null : (
        <span className="relative">
          <ChatAvatar name={avatarName} seed={avatarSeed} size={48} />
          <Mic className="absolute -right-0.5 -bottom-0.5 size-4 rounded-full fill-[var(--wa-accent)] text-[var(--wa-accent)]" strokeWidth={2} />
        </span>
      )}
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pausa" : "Ascolta il vocale"}
        className="flex size-8 shrink-0 items-center justify-center text-[#54656f]"
      >
        {loading ? <Loader2 className="size-6 animate-spin" /> : playing ? <Pause className="size-7 fill-current" /> : <Play className="size-7 fill-current" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="relative flex h-7 cursor-pointer items-center gap-[2px]" onClick={seek} role="slider" aria-label="Posizione nel vocale" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} tabIndex={-1}>
          {wave.map((height, i) => (
            <span
              key={i}
              className="flex-1 rounded-full"
              style={{ height: `${Math.round(height * 100)}%`, minWidth: 2, background: i / BARS < progress ? played : rest }}
            />
          ))}
          <span
            className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{ left: `${progress * 100}%`, background: outbound ? "#4f8a6b" : "var(--wa-accent)" }}
          />
        </div>
        <div className="mt-0.5 flex items-center justify-between text-[11px] text-[var(--wa-muted)]">
          <span>{mmss(playing || current > 0 ? current : duration)}</span>
          {ready ? (
            <button
              type="button"
              onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length]!)}
              className="rounded-full bg-black/10 px-1.5 py-px text-[10.5px] font-semibold text-[#3b4a54]"
              aria-label="Velocità del vocale"
            >
              {rate === 1.5 ? "1,5" : rate}×
            </button>
          ) : null}
        </div>
      </div>
      {outbound ? (
        <span className="relative">
          <ChatAvatar name="" seed="tu" size={48} />
          <Mic className="absolute -bottom-0.5 -left-0.5 size-4 rounded-full fill-[var(--wa-tick-read)] text-[var(--wa-tick-read)]" strokeWidth={2} />
        </span>
      ) : null}
      <audio
        ref={audioRef}
        preload="none"
        className="hidden"
        onLoadedMetadata={(e) => sourceRef.current !== "none" && e.currentTarget.src !== SILENT_WAV && setDuration(e.currentTarget.duration)}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && e.currentTarget.src !== SILENT_WAV) setDuration(d);
        }}
        onTimeUpdate={(e) => e.currentTarget.src !== SILENT_WAV && setCurrent(e.currentTarget.currentTime)}
        onPlay={(e) => e.currentTarget.src !== SILENT_WAV && setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={(e) => {
          if (e.currentTarget.src === SILENT_WAV) return;
          setPlaying(false);
          setCurrent(0);
          e.currentTarget.currentTime = 0;
        }}
        onError={(e) => {
          // Il browser diceva di leggere il vocale ma non ci riesce: si converte.
          if (sourceRef.current === "original") void playConverted(e.currentTarget);
          else if (sourceRef.current === "converted") onUnavailable();
        }}
      />
    </div>
  );
}
