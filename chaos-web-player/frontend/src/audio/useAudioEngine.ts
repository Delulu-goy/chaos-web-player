// Chaos Radio — Audio engine singleton
// Un solo HTMLAudioElement in tutta l'app, montato da AppShell.
// Espone API reattive via Zustand (playerStore) + Media Session API.
//
// ── Architettura: desired state vs actual state ─────────────────────────
// `playerStore.isPlaying` è il DESIRED state (l'intenzione dell'utente).
// L'HTMLAudioElement è l'attuatore. Gli eventi DOM del media element NON
// scrivono il desired state (salvo l'interrupt del sistema operativo),
// per evitare loop di feedback che desincronizzano store ed elemento.
//
// Tre race condition gestite esplicitamente:
//
//  1. AbortError — `audio.play()` rifiuta con AbortError quando un cambio
//     traccia (o un pause) aborted il caricamento in corso. NON è un errore:
//     ignorarlo evita di mettere in pausa la traccia appena selezionata.
//
//  2. Generazione — ogni cambio traccia incrementa un contatore. Gli errori
//     delle richieste obsolete (AbortError inclusi) non toccano più lo store.
//
//  3. Pause spurio — `audio.load()` firea un evento `pause` asincrono.
//     Quando readyState è HAVE_NOTHING quell'evento è causato dal load e
//     non da un'intenzione dell'utente → va ignorato.
//
// ── Precaricamento ───────────────────────────────────────────────────────
// La traccia successiva viene scaricata in background con un <audio> separato:
// il cambio traccia diventa istantaneo e non blocca sul download.

import { useEffect, useRef, useState } from "react";
import { usePlayerStore } from "../store/playerStore";
import { toast } from "../store/toastStore";
import { api, ApiError } from "../lib/api";
import { trackCoverUrl, trackStreamUrl } from "../lib/media";
import type { Track } from "../types/api";

/**
 * Nota sullo stream audio: il cookie httpOnly viene inviato
 * automaticamente a credentials: 'include' perché lo stesso fetch wrapper
 * è usato per la chiamata <audio>.src? No: <audio>.src NON supporta
 * credentials. Soluzione: usare un blob URL ottenuto da un fetch con
 * credenziali, oppure streamare attraverso un service worker.
 *
 * MVP: per semplicità il backend ESPONE lo stream con un check sul cookie
 * della SAME ORIGIN request (no CORS). Il browser invia automaticamente
 * i cookie same-origin all'attributo src di <audio>.
 *
 * Se il frontend gira su origin A e backend su origin B, serve un workaround
 * (proxy Vite in dev, oppure signed URL in prod). Per ora: same-origin.
 */

/**
 * Hook da chiamare UNA VOLTE nell'app (in AppShell).
 * Crea e gestisce il singleton HTMLAudioElement.
 */
export function useAudioEngine() {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const volume = usePlayerStore((s) => s.volume);
  const progress = usePlayerStore((s) => s.progress);
  const setPlaying = usePlayerStore((s) => s.setPlaying);
  const next = usePlayerStore((s) => s.next);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);

  // C'è un brano selezionato? Serve alla Media Session: senza brano lo
  // stato è "none" (nessun controllo attivo), non "paused".
  const hasTrack = currentTrack !== null;

  // Singleton audio element
  const audio = useSingletonAudio();

  // Contatore di generazione: invalida le richieste obsolete.
  const genRef = useRef(0);

  /**
   * Gestisce il rifiuto di audio.play().
   * - AbortError → cambio traccia / pause: esito normale, non un errore.
   * - generazione obsoleta → un cambio traccia più recente ha già preso
   *   il posto: ignoriamo.
   * - altrimenti → errore reale: fermiamo e avvisiamo l'utente.
   */
  const handlePlayError = (err: unknown, gen: number) => {
    if (err instanceof DOMException && err.name === "AbortError") return;
    if (gen !== genRef.current) return;

    setPlaying(false);

    if (err instanceof DOMException && err.name === "NotAllowedError") {
      toast.error("Autoplay bloccato dal browser. Tocca play per ripartire.");
    } else {
      toast.error("Impossibile avviare la riproduzione.");
    }
  };

  // ── Cambio traccia → nuova sorgente ──────────────────────────────────
  // Solo qui si tocca `src`: il reconcile play/pause è in un effect separato
  // per non ricaricare il brano a ogni pressione del tasto play/pause.
  useEffect(() => {
    if (!audio) return;

    genRef.current += 1;

    if (!currentTrack) {
      // Nessun brano in coda (es. reset dopo logout): ferma tutto e libera
      // l'elemento audio, altrimenti continua a suonare il brano vecchio.
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      return;
    }

    // Solo `src`: per lo spec HTML l'assegnazione dell'attributo invoca già
    // il media element load algorithm (azzera il readyState e aborta il
    // caricamento precedente). Chiamare anche load() fa un SECONDO reset:
    // aborta la resource selection appena avviata e firea un evento
    // `pause` spurio. Sul lock screen quel pause faceva lampeggiare la
    // notifica MediaSession.
    audio.src = trackStreamUrl(currentTrack.id);
  }, [audio, currentTrack?.id]);

  // ── Ripristino posizione di riproduzione ─────────────────────────────
  // Dopo un reload lo store conserva `progress`, ma l'elemento <audio>
  // riparte da currentTime = 0. Lo riportiamo alla posizione salvata appena
  // il brano è pronto (loadedmetadata), non prima: il valore di `duration`
  // è noto solo da quel momento.
  //
  // Lo snapshot va catturato qui, al cambio brano: su un cambio normale
  // `progress` è 0 (impostato da next/playTrack/setQueue nella stessa set()
  // atomica) e quindi non viene eseguito alcun seek. Solo il brano
  // ripristinato dal localStorage ha una posizione > 0.
  useEffect(() => {
    if (!audio || !currentTrack) return;

    const restoreAt = usePlayerStore.getState().progress;

    const onLoadedMetadata = () => {
      if (
        restoreAt <= 0.001 ||
        restoreAt >= 0.999 ||
        !Number.isFinite(audio.duration) ||
        audio.duration <= 0
      ) {
        return;
      }
      try {
        audio.currentTime = restoreAt * audio.duration;
      } catch {
        // currentTime non impostabile: il timeupdate successivo riporterà
        // comunque la posizione reale.
      }
    };

    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    return () => audio.removeEventListener("loadedmetadata", onLoadedMetadata);
  }, [audio, currentTrack?.id]);

  // ── Reconcile: desired state → elemento audio ─────────────────────────
  // play() viene chiamato senza condizioni: su un elemento già in
  // riproduzione è un no-op (la spec lo definisce così), quindi non serve
  // un guard su `audio.paused`. Anzi, guardarlo sarebbe pericoloso: dopo
  // un cambio traccia l'elemento potrebbe non essere ancora stato
  // sincronizzato e il guard salterebbe la play(), lasciando il brano
  // muto.
  useEffect(() => {
    if (!audio || !currentTrack) return;

    if (isPlaying) {
      const gen = genRef.current;
      audio.play().then(
        () => {
          // Tra la richiesta e l'avvio effettivo l'utente può aver
          // premuto pause: in quel caso fermiamo subito. Senza questo
          // guard, play() partirebbe comunque dopo il pause.
          if (!usePlayerStore.getState().isPlaying) {
            audio.pause();
          }
        },
        (err) => handlePlayError(err, gen),
      );
    } else {
      // Chiamare pause() su un elemento già in pausa è un no-op, ma è
      // comunque l'unico modo per abortire un play() pendente.
      audio.pause();
    }
  }, [audio, isPlaying, currentTrack?.id]);

  // ── Sync mute/volume ──────────────────────────────────────────────────
  useEffect(() => {
    if (!audio) return;
    audio.muted = isMuted;
    audio.volume = volume;
  }, [audio, isMuted, volume]);

  // ── Precarica la traccia successiva E quella precedente ───────────────
  // Un <audio> separato per ciascuna, non agganciato al DOM, con
  // preload="auto": il brano finisce nella cache HTTP e il cambio traccia
  // diventa una cache hit invece di un download da zero.
  //
  // Precaricare anche il PRECEDENTE conta: sul lock screen lo skip
  // indietro era il caso peggiore (14,5 MB da scaricare, con la
  // MediaSession che intanto viene staccata e fa sparire i controlli).
  useEffect(() => {
    const toPreload = [
      queue[queueIndex + 1],
      queue[queueIndex - 1],
    ].filter((t): t is Track => Boolean(t));

    if (toPreload.length === 0) return;

    const preloaders = toPreload.map((track) => {
      const preloader = new Audio();
      preloader.preload = "auto";
      preloader.src = trackStreamUrl(track.id);
      return preloader;
    });

    return () => {
      // Cleanup: aborta i download in corso quando la coda cambia.
      for (const preloader of preloaders) {
        preloader.removeAttribute("src");
        preloader.load();
      }
    };
  }, [queue, queueIndex]);

  // ── Media Session API (controlli lock screen / notification) ───────────
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;

    // Nessun brano (reset dopo logout, sessione scaduta): la notifica del
    // lock screen non deve più mostrare il brano precedente.
    if (!currentTrack) {
      try {
        navigator.mediaSession.metadata = null;
      } catch {
        // Browser senza supporto: si prosegue.
      }
      return;
    }

    // setActionHandler lancia NotSupportedError per le azioni che il
    // browser non implementa (Safari non supporta "seekto"). Senza il
    // try/catch l'eccezione aborta l'intero effect: i handler registrati
    // dopo quello non supportato non verrebbero mai installati.
    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler,
    ) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Azione non supportata da questo browser: si prosegue.
      }
    };

    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack.title,
      artist: currentTrack.artist,
      album: "Chaos Radio",
      ...(currentTrack.coverPath
        ? {
            artwork: [
              {
                src: trackCoverUrl(currentTrack.id),
                sizes: "512x512",
                // Il tipo segue il file reale: il backend può servire
                // una cover PNG (quando sull'host non c'è un convertitore
                // per il JPEG). Dichiarare "image/jpeg" su un PNG è
                // sbagliato: alcuni sistemi di lock screen rifiutano
                // l'artwork.
                type: currentTrack.coverPath.toLowerCase().endsWith(".png")
                  ? "image/png"
                  : "image/jpeg",
              },
            ],
          }
        : {}),
    });

    setHandler("play", () => setPlaying(true));
    setHandler("pause", () => setPlaying(false));
    setHandler("nexttrack", () => next());
    setHandler("previoustrack", () => {
      usePlayerStore.getState().prev();
    });
    setHandler("seekforward", () => {
      seekBy(10);
    });
    setHandler("seekbackward", () => {
      seekBy(-10);
    });
    setHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") {
        seekToTime(details.seekTime);
      }
    });
  }, [currentTrack?.id]);

  // ── Media Session: stato di riproduzione ───────────────────────────────
  // Senza playbackState esplicito il browser deduce lo stato dall'elemento
  // audio. Durante un cambio traccia l'elemento è momentaneamente senza
  // risorsa: il UA può staccare la MediaSession e rimuovere la notifica
  // del lock screen, e i controlli spariscono fino a quando il brano non
  // riparte. Dichiarare lo stato tiene la sessione viva.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    // Senza brano non c'è una sessione attiva: "none" stacca i controlli
    // invece di lasciarli su "paused" (che implica ancora un brano in pausa).
    try {
      navigator.mediaSession.playbackState = !hasTrack
        ? "none"
        : isPlaying
          ? "playing"
          : "paused";
    } catch {
      // playbackState non supportato: si prosegue.
    }
  }, [isPlaying, hasTrack]);

  // ── Media Session: posizione nella timeline ───────────────────────────
  // Con positionState il browser sa quanto è lungo il brano e a che punto
  // siamo: il widget del lock screen mostra lo scrubber corretto.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const duration = currentTrack?.durationSeconds ?? 0;
    if (!Number.isFinite(duration) || duration <= 0) return;

    const position = Math.min(duration, Math.max(0, progress * duration));
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position,
      });
    } catch {
      // positionState non supportato, o valori non validi: si prosegue.
    }
  }, [progress, currentTrack?.durationSeconds, currentTrack?.id]);
}

/**
 * Crea (o riusa in StrictMode/dev) l'<audio> singleton.
 * Ritorna l'elemento e aggancia i listener base.
 */
function useSingletonAudio(): HTMLAudioElement | null {
  // Lazy init: l'elemento viene creato una sola volta, non durante il
  // render come side effect. ensureAudioElement() è idempotente
  // (singleton module-level), quindi è sicuro anche in StrictMode.
  const [audio] = useState<HTMLAudioElement | null>(() =>
    typeof window !== "undefined" ? ensureAudioElement() : null,
  );

  useEffect(() => {
    if (!audio) return;
    const onTimeUpdate = () => {
      if (!audio.duration || Number.isNaN(audio.duration)) return;
      usePlayerStore.getState().setProgress(audio.currentTime / audio.duration);
    };
    const onEnded = () => {
      const state = usePlayerStore.getState();
      const isLast = state.queueIndex >= state.queue.length - 1;
      if (isLast) {
        state.setPlaying(false);
      } else {
        state.next();
      }
    };
    const onPause = () => {
      // readyState HAVE_NOTHING = l'elemento è in fase di (ri)caricamento:
      // l'evento `pause` è la conseguenza di load(), non un'intenzione
      // dell'utente → ignorato. Altrimenti è un interrupt reale
      // (telefonata, cuffie staccate) e il store va sincronizzato.
      if (audio.readyState === audio.HAVE_NOTHING) return;
      usePlayerStore.getState().setPlaying(false);
    };
    const onError = () => {
      // Errore durante il teardown (logout, sessione scaduta): non c'è più
      // nessun brano in riproduzione, quindi non è un errore da mostrare.
      const state = usePlayerStore.getState();
      const track = state.currentTrack;
      if (!track) return;

      // Il codice dell'errore va letto SUBITO, prima di qualsiasi await:
      // se nel frattempo l'elemento audio cambia risorsa, `error` viene
      // azzerato e il messaggio diventa quello generico.
      const code = audioEl?.error?.code;

      // `<audio>` non espone lo status HTTP della richiesta fallita: per
      // distinguere "il brano non esiste più" (404) da "errore di rete"
      // serve una verifica esplicita. Costa una richiesta in più, ma
      // SOLO in caso di errore audio (raro).
      void (async () => {
        const gone = await trackIsGone(track.id);

        // Nel frattempo l'utente può aver cambiato brano (o fatto
        // logout): non agire più su uno stato che non è quello di prima.
        const now = usePlayerStore.getState();
        if (!now.currentTrack || now.currentTrack.id !== track.id) return;

        if (gone) {
          // Il brano è sparito dal server: NON è un errore di rete, è un
          // brano che non esiste più → si avanza al successivo, senza
          // toast. (Se la coda è finita, il player si ferma in silenzio.)
          now.next();
          const after = usePlayerStore.getState();
          if (after.currentTrack?.id === track.id) {
            after.setPlaying(false);
          }
          return;
        }

        // Errore riproduzione (rete, formato non supportato, 401, ecc.)
        now.setPlaying(false);
        const msg =
          code === MediaError.MEDIA_ERR_NETWORK
            ? "Errore di rete durante la riproduzione."
            : "Impossibile riprodurre il brano.";
        toast.error(msg);
      })();
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("error", onError);

    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("error", onError);
    };
  }, [audio]);

  return audio;
}

let audioEl: HTMLAudioElement | null = null;
function ensureAudioElement(): HTMLAudioElement {
  if (audioEl) return audioEl;
  audioEl = new Audio();
  audioEl.preload = "auto";
  // NB: niente `crossOrigin`. Le richieste sono same-origin (stesso dominio
  // del backend in produzione, proxy Vite in dev): impostarlo metterebbe
  // l'elemento in CORS mode senza alcun vantaggio e complica il caching.
  return audioEl;
}

/**
 * Il brano è sparito dal server?
 *
 * `<audio>` non espone lo status HTTP della richiesta fallita, quindi
 * per distinguere due situazioni molto diverse serve una verifica:
 *
 *  - 404 → il brano non esiste più (scan/seed lo hanno rimosso, oppure
 *    è un brano del Pirate Day whose edition just expired): NON è un
 *    errore → il player avanza al successivo senza toast.
 *  - qualsiasi altra cosa (rete, 401, 500) → errore vero → il player si
 *    ferma e avvisa l'utente come prima.
 *
 * Se la verifica fallisce per un problema di rete, l'errore NON viene
 * trattato come "brano sparito": in quel caso vale il comportamento di
 * sempre (fermo + toast).
 */
async function trackIsGone(trackId: number): Promise<boolean> {
  try {
    await api.get(`/tracks/${trackId}`);
    return false;
  } catch (err) {
    return err instanceof ApiError && err.status === 404;
  }
}

/**
 * Ferma TUTTO: riproduzione, sessione multimediale e stato del player.
 *
 * Va chiamata quando termina la sessione utente (logout, sessione
 * scaduta). L'elemento <audio> è un singleton montato a livello app
 * (App.tsx), quindi sopravvive al cambio pagina: senza questo teardown il
 * brano continua a suonare anche sulla pagina di login, e la coda
 * dell'utente precedente resta nel localStorage del dispositivo.
 */
export function stopPlayback() {
  // Usa l'elemento solo se esiste già: non ha senso crearne uno (e quindi
  // aprire una connessione media) per fermare una riproduzione inesistente.
  const audio = audioEl;
  if (audio) {
    // Ferma il suono e libera la risorsa: `load()` senza sorgente aborta
    // l'eventuale download in corso e azzera il readyState (così l'evento
    // `pause` conseguente viene ignorato dai listener, che leggono
    // readyState === HAVE_NOTHING).
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch {
      // L'elemento potrebbe essere già stato liberato: si prosegue.
    }
  }

  // La Media Session è la stessa del lock screen: senza questo reset il
  // brano precedente resta in evidenza con i suoi controlli attivi.
  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
    } catch {
      // Browser senza supporto: si prosegue.
    }
  }

  // Svuota traccia corrente, coda e posizione (e li rimuove dal
  // localStorage grazie al middleware `persist`).
  usePlayerStore.getState().reset();
}

// ── Seek throttled ───────────────────────────────────────────────────────
// Ogni seek è una nuova HTTP Range request: il browser abbatte la precedente
// e ne apre un'altra. Click ripetuti sulla waveform (o un drag) genererebbero
// decine di richieste abortite in pochi secondi. Coalesciamo con un
// leading-edge immediato + trailing edge con l'ultima ratio.
const SEEK_THROTTLE_MS = 120;
let lastSeekAt = 0;
let pendingSeekRatio: number | null = null;
let seekTimer: number | null = null;

function applySeekRatio(ratio: number) {
  const audio = ensureAudioElement();
  if (!audio.duration || Number.isNaN(audio.duration)) return;
  const target = ratio * audio.duration;
  try {
    audio.currentTime = target;
  } catch {
    // currentTime non impostabile (readyState non valido): il timeupdate
    // successivo riporterà comunque la posizione reale.
  }
}

/**
 * Permette di seek-are programmaticamente dall'esterno (es. click sulla waveform).
 */
export function seekAudio(ratio: number) {
  const audio = ensureAudioElement();
  if (!audio.duration || Number.isNaN(audio.duration)) return;

  const now = Date.now();
  const elapsed = now - lastSeekAt;

  if (elapsed >= SEEK_THROTTLE_MS) {
    lastSeekAt = now;
    applySeekRatio(ratio);
    return;
  }

  // Finestra ancora aperta: accoda l'ultima ratio e applicala alla scadenza.
  pendingSeekRatio = ratio;
  if (seekTimer !== null) return;
  seekTimer = window.setTimeout(() => {
    seekTimer = null;
    if (pendingSeekRatio === null) return;
    const r = pendingSeekRatio;
    pendingSeekRatio = null;
    lastSeekAt = Date.now();
    applySeekRatio(r);
  }, SEEK_THROTTLE_MS - elapsed);
}

/**
 * Seek relativo in secondi (usato dai controlli Media Session).
 */
export function seekBy(deltaSeconds: number) {
  const audio = ensureAudioElement();
  if (!audio.duration || Number.isNaN(audio.duration)) return;
  const target = Math.min(
    audio.duration,
    Math.max(0, audio.currentTime + deltaSeconds),
  );
  seekToTime(target);
}

/**
 * Seek assoluto in secondi (usato dal Media Session "seekto").
 */
export function seekToTime(seconds: number) {
  const audio = ensureAudioElement();
  if (!audio.duration || Number.isNaN(audio.duration)) return;
  const ratio = Math.min(1, Math.max(0, seconds / audio.duration));
  seekAudio(ratio);
}
