// Chaos Radio — PlayerPage
// Refactor di ChaosRadioPlayer.jsx con audio reale (useAudioEngine) + playerStore.
// Layout fedele all'originale: cover, title, meta, waveform (clickable), time, controls, queue.
//
// La lista "ON QUEUE" mostra la coda REALE (quella dello store), non tutta
// la libreria: la coda è sempre show list OPPURE pirate day, mai una
// miscela (invariante I5).

import { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Shuffle,
  SkipBack,
  Play,
  Pause,
  SkipForward,
  Volume2,
  VolumeX,
  ChevronDown,
} from "lucide-react";
import AppShell from "../../components/AppShell";
import type { TabKey } from "../../components/BottomNav";
import LoadingView from "../../components/ui/LoadingView";
import EmptyState from "../../components/ui/EmptyState";
import FavoriteButton from "../../components/FavoriteButton";
import TrackListItem from "../../components/TrackListItem";
import CoverCarousel from "../../components/CoverCarousel";
import Waveform from "../../components/Waveform";
import { usePlayerStore } from "../../store/playerStore";
import type { QueueSource } from "../../store/playerStore";
import { useNotificationsStore } from "../../store/notificationsStore";
import { useLibraryStore } from "../../store/libraryStore";
import { formatTime } from "../../lib/format";
import { useTrackWaveform } from "../../hooks/useTrackWaveform";
import { seekAudio } from "../../audio/useAudioEngine";
import type { Track } from "../../types/api";

// Barre decorative di fallback: usate solo quando il brano non ha ancora
// la waveform reale (non ancora calcolata lato server).
function useFallbackBars(count = 64) {
  return useMemo(() => {
    let seed = 42;
    const rand = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    return Array.from({ length: count }, () => 0.25 + rand() * 0.75);
  }, [count]);
}

export default function PlayerPage() {
  const navigate = useNavigate();
  const unread = useNotificationsStore((s) => s.unreadCount);
  const onTabChange = (k: TabKey) => navigate(`/${k}`);

  // Selettori invece di `usePlayerStore()` per intero: senza selettore
  // OGNI variazione dello store (incluso `progress`, aggiornato 4 volte/s
  // dal timeupdate) ri-renderizza l'intera pagina. Con i selettori
  // ri-renderizza solo quando cambia davvero un valore usato.
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queue = usePlayerStore((s) => s.queue);
  const queueSource = usePlayerStore((s) => s.queueSource);
  const isShuffled = usePlayerStore((s) => s.isShuffled);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const progress = usePlayerStore((s) => s.progress);
  const toggle = usePlayerStore((s) => s.toggle);
  const next = usePlayerStore((s) => s.next);
  const prev = usePlayerStore((s) => s.prev);
  const setMuted = usePlayerStore((s) => s.setMuted);
  const setProgress = usePlayerStore((s) => s.setProgress);

  // Waveform reale del brano in riproduzione (picchi calcolati lato
  // server). Null se il brano non è ancora stato processato: in quel caso
  // il player mostra le barre decorative di fallback.
  const waveformPeaks = useTrackWaveform(currentTrack?.id ?? null);

  // Libreria e show list: UNA sola copia per tutta l'app, tenuta
  // allineata con il server dal `libraryStore` (polling del token di
  // revisione ogni 60s + refetch su focus).
  //
  // - la show list è la coda di default quando lo store non ha una coda;
  // - la libreria fisica (`/tracks`) serve SOLO per validare che il brano
  //   ripristinato dal localStorage esista ancora. Endpoint invariato:
  //   include anche i brani del pirate day (escluderli farebbe resettare
  //   la coda a un utente che sta ascoltando proprio quelli).
  const showList = useLibraryStore((s) => s.showList);
  const isLibraryLoaded = useLibraryStore((s) => s.isLoaded);
  const libraryError = useLibraryStore((s) => s.error);
  const syncLibrary = useLibraryStore((s) => s.sync);

  // Feedback visivo immediato; il seek audio è throttled dentro
  // seekAudio() per non aprire una Range request HTTP per ogni evento.
  const handleSeek = (ratio: number) => {
    setProgress(ratio);
    seekAudio(ratio);
  };

  // Stato caricamento
  if (!isLibraryLoaded && !libraryError) {
    return (
      <AppShell activeTab="player" onTabChange={onTabChange} hasNotifications={unread > 0}>
        <LoadingView />
      </AppShell>
    );
  }

  if (libraryError && !isLibraryLoaded) {
    return (
      <AppShell activeTab="player" onTabChange={onTabChange} hasNotifications={unread > 0}>
        <EmptyState
          variant="error"
          title="Errore"
          message={libraryError}
          action={{ label: "Riprova", onClick: () => void syncLibrary() }}
        />
      </AppShell>
    );
  }

  // Coda mostrata: quella dello store. Se è vuota (prima apertura, o brano
  // rimosso) si mostra la show list, che è la coda di default.
  const effectiveQueue = queue.length > 0 ? queue : showList;
  // Provenienza della coda mostrata: la coda dello store, oppure la show
  // list quando la coda è vuota.
  const effectiveSource: QueueSource =
    queue.length > 0 ? queueSource : "show-list";
  // Il cuore dipende dal BRANO IN PLAY (la provenienza salvata nello
  // store), non dalla lista mostrata: i brani del pirate day non sono
  // preferitabili (invariante I3).
  const showFavorite = queueSource !== "pirate-day";

  // Shuffle della coda: il brano in play resta in testa, gli altri
  // vengono mescolati. La coda effettiva è sempre "show list XOR pirate
  // day" (invariante I5): lo shuffle permuta i brani già in coda, non
  // unisce le due liste.
  const handleToggleShuffle = () => {
    usePlayerStore.getState().toggleShuffle(effectiveQueue, effectiveSource);
  };

  // NB: niente setQueue() nel body del render (era un side effect durante
  // il render: in StrictMode veniva eseguito due volte e poteva
  // sovrascrivere lo stato). La coda viene impostata dal libraryStore
  // quando la libreria è sincronizzata.
  const effectiveTrack = currentTrack ?? effectiveQueue[0];
  if (!effectiveTrack) {
    return (
      <AppShell activeTab="player" onTabChange={onTabChange} hasNotifications={unread > 0}>
        <EmptyState
          variant="empty"
          title="Nessun brano"
          message="L'admin non ha ancora caricato MP3. Torna più tardi."
        />
      </AppShell>
    );
  }

  const duration = effectiveTrack.durationSeconds ?? 0;
  const currentSeconds = progress * duration;
  // (queueIndex logica gestita dentro useAudioEngine)

  // Copertine adiacenti (stile iTunes): si prendono dalla coda EFFETTIVA,
  // la stessa che governa i bottoni skip. Se la coda dello store è vuota i
  // bottoni non farebbero nulla: meglio non mostrare copertine laterali
  // che non si possono raggiungere.
  const currentIndex = effectiveQueue.findIndex(
    (t) => t.id === effectiveTrack.id,
  );
  const prevTrack =
    queue.length > 0 && currentIndex > 0 ? effectiveQueue[currentIndex - 1] : null;
  const nextTrack =
    queue.length > 0 && currentIndex >= 0 && currentIndex < effectiveQueue.length - 1
      ? effectiveQueue[currentIndex + 1]
      : null;

  return (
    <AppShell activeTab="player" onTabChange={onTabChange} hasNotifications={unread > 0}>
      <PlayerView
        track={effectiveTrack}
        prevTrack={prevTrack}
        nextTrack={nextTrack}
        queue={effectiveQueue}
        showFavorite={showFavorite}
        isShuffled={isShuffled}
        canShuffle={effectiveQueue.length > 1}
        onToggleShuffle={handleToggleShuffle}
        isPlaying={isPlaying}
        isMuted={isMuted}
        progress={progress}
        currentSeconds={currentSeconds}
        duration={duration}
        onToggle={toggle}
        onNext={next}
        onPrev={prev}
        onSeek={handleSeek}
        onMute={() => setMuted(!isMuted)}
        onPlay={(t) =>
          usePlayerStore
            .getState()
            .playTrack(t, effectiveQueue, effectiveSource)
        }
        peaks={waveformPeaks}
      />
    </AppShell>
  );
}

// ───────────────────────────────────────────────────────────────────────
// PlayerView (sub-component che riceve tutto come props per leggibilità)
// ───────────────────────────────────────────────────────────────────────

interface PlayerViewProps {
  track: Track;
  /** Brano precedente nella coda: copertina di sinistra (null se non c'è). */
  prevTrack: Track | null;
  /** Brano successivo nella coda: copertina di destra (null se non c'è). */
  nextTrack: Track | null;
  queue: Track[];
  /** False quando la coda è quella del pirate day: niente cuore preferiti. */
  showFavorite: boolean;
  /** Modalità shuffle attiva (icona accesa). */
  isShuffled: boolean;
  /** Lo shuffle è utilizzabile (serve almeno un brano oltre a quello in play). */
  canShuffle: boolean;
  onToggleShuffle: () => void;
  isPlaying: boolean;
  isMuted: boolean;
  progress: number;
  currentSeconds: number;
  duration: number;
  onToggle: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (ratio: number) => void;
  onMute: () => void;
  onPlay: (t: Track) => void;
  /** Picchi reali del brano (null → fallback decorativo). */
  peaks: number[] | null;
}

function PlayerView({
  track,
  prevTrack,
  nextTrack,
  queue,
  showFavorite,
  isShuffled,
  canShuffle,
  onToggleShuffle,
  isPlaying,
  isMuted,
  progress,
  currentSeconds,
  duration,
  onToggle,
  onNext,
  onPrev,
  onSeek,
  onMute,
  onPlay,
  peaks,
}: PlayerViewProps) {
  const [queueOpen, setQueueOpen] = useState(true);
  const fallbackBars = useFallbackBars(64);

  return (
    <>
      {/* Cover art — stack con la copertina precedente e successiva
          (stile "album view" di iTunes per Mac). */}
      <CoverCarousel
        current={track}
        prev={prevTrack}
        next={nextTrack}
        onSelect={onPlay}
      />

      {/* Title row */}
      <div className="mt-6 flex items-start justify-between gap-4 border-t border-white/10 pt-5">
        <div className="min-w-0">
          <h1 className="truncate text-2xl sm:text-3xl">
            {track.title}
          </h1>
          <p className="mt-1 truncate text-lg" style={{ color: "#FF5A1F" }}>
            {track.artist}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-4 pt-1">
          {showFavorite ? <FavoriteButton track={track} size={22} /> : null}
        </div>
      </div>

      {/* Meta row */}
      <div className="mt-3 flex items-center justify-between text-sm text-white/40">
        <span>{track.year ?? "—"}</span>
        <span>{track.genres?.join(", ") ?? "—"}</span>
      </div>

      {/* Waveform — click, drag e tastiera per il seek */}
      <Waveform
        progress={progress}
        onSeek={onSeek}
        peaks={peaks}
        fallbackBars={fallbackBars}
      />

      {/* Time row */}
      <div className="mt-2 flex items-center justify-between text-sm">
        <span style={{ color: "#FF5A1F" }}>{formatTime(currentSeconds)}</span>
        <span className="text-white/40">{formatTime(duration)}</span>
      </div>

      {/* Controls */}
      <div className="mt-6 flex items-center justify-between border-y border-white/10 py-5">
        <button
          aria-label="Volume"
          onClick={onMute}
          className="text-white/80 transition-opacity hover:opacity-60"
        >
          {isMuted ? <VolumeX size={22} /> : <Volume2 size={22} />}
        </button>
        <button
          aria-label="Brano precedente"
          onClick={onPrev}
          className="text-white/80 transition-opacity hover:opacity-60"
        >
          <SkipBack size={26} />
        </button>
        <button
          aria-label={isPlaying ? "Pausa" : "Play"}
          onClick={onToggle}
          className="flex h-14 w-14 items-center justify-center rounded-full border-2"
          style={{ borderColor: "#FF5A1F", color: "#FF5A1F" }}
        >
          {isPlaying ? (
            <Pause size={26} fill="#FF5A1F" />
          ) : (
            <Play size={26} fill="#FF5A1F" className="ml-1" />
          )}
        </button>
        <button
          aria-label="Brano successivo"
          onClick={onNext}
          className="text-white/80 transition-opacity hover:opacity-60"
        >
          <SkipForward size={26} />
        </button>
        <button
          aria-label={isShuffled ? "Shuffle attivo" : "Shuffle"}
          aria-pressed={isShuffled}
          onClick={onToggleShuffle}
          disabled={!canShuffle}
          className={
            isShuffled
              ? "text-accent"
              : "text-white/80 transition-opacity hover:opacity-60 disabled:text-white/40 disabled:opacity-40"
          }
        >
          <Shuffle size={22} />
        </button>
      </div>

      {/* Queue */}
      <div className="mt-4">
        <button
          onClick={() => setQueueOpen((v) => !v)}
          className="flex items-center gap-2 text-sm tracking-wide text-white/70"
        >
          <ChevronDown
            size={16}
            className={`transition-transform ${queueOpen ? "" : "-rotate-90"}`}
          />
          ON QUEUE
        </button>

        {queueOpen && (
          <ul className="mt-4 flex flex-col gap-6">
            {queue.map((item) => (
              <li key={item.id}>
                <TrackListItem
                  track={item}
                  onPlay={onPlay}
                  highlightPlaying
                  showFavorite={showFavorite}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
