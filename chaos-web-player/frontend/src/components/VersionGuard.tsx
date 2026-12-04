// Chaos Radio — Version guard
//
// Il frontend confronta il proprio contratto API (baked nel bundle) con
// quello dichiarato dal server (GET /api/version) e agisce di
// conseguenza:
//
//   server-newer → il MIO bundle è vecchio → si aggiorna il service
//                  worker e si ricarica, ma SOLO quando l'utente non sta
//                  ascoltando (o dopo 10 minuti, comunque).
//   server-older → il SERVER è vecchio (deploy in corso) → NON si
//                  ricarica (riloaderemmo lo stesso bundle): si avvisa
//                  l'utente e si riprova più spesso.
//
// Il componente non renderizza nulla: scrive negli store e mostra un
// banner persistente (toast con durata 0).

import { useCallback, useEffect, useState } from "react";
import { useServiceWorkerUpdate } from "../lib/swUpdate";
import { fetchVersion } from "../lib/versionCheck";
import { useVersionStore } from "../store/versionStore";
import { usePlayerStore } from "../store/playerStore";
import { toast } from "../store/toastStore";

/** Polling normale del contratto. */
const POLL_MS = 60_000;
/** Polling ravvicinato mentre il server è vecchio (deploy in corso). */
const FAST_POLL_MS = 10_000;
/** Dopo quanto il reload viene forzato, anche se l'utente non mette in pausa. */
const FORCED_RELOAD_MS = 10 * 60_000;
/** Non più di un reload ogni 60s. */
const RELOAD_COOLDOWN_MS = 60_000;

/** Contratto per cui è già stato ricaricato in questa sessione. */
const RELOAD_MARKER_KEY = "chaos:reload-for";
/** Timestamp dell'ultimo reload (per il cooldown). */
const RELOAD_AT_KEY = "chaos:reload-at";

function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    // sessionStorage non disponibile (modalità privata rigida): si
    // continua senza guardia, ma il reload loop resta improbabile
    // (il bundle vecchio non può riprodurre un contratto più nuovo).
    return null;
  }
}

function writeSession(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // idem
  }
}

function clearSession(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // idem
  }
}

/** Già ricaricato per questo contratto? (guardia anti-loop) */
function hasReloadedFor(contract: number): boolean {
  return readSession(RELOAD_MARKER_KEY) === String(contract);
}

export default function VersionGuard() {
  const { needRefresh, applyUpdate } = useServiceWorkerUpdate();

  const relation = useVersionStore((s) => s.relation);
  const reloadPending = useVersionStore((s) => s.reloadPending);
  const setInfo = useVersionStore((s) => s.setInfo);

  // `isPlaying` NON è persistito: dopo un reload la riproduzione resta
  // in pausa. Questo è il segnale per ricaricare in un momento tranquillo.
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  // Contatore dei tentativi di reload: quando un tentativo fallisce si
  // riprova dopo il cooldown (vedi `performReload`).
  const [attempt, setAttempt] = useState(0);

  // ── Polling di /api/version ───────────────────────────────────────
  //
  // Il server vecchio viene interrogato più spesso (10s): il deploy in
  // corso dura pochi minuti e vogliamo che il banner sparisca appena il
  // backend è allineato.
  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      try {
        const info = await fetchVersion();
        if (!cancelled) setInfo(info);
      } catch {
        // Il server non risponde: non è uno skew, è un problema di rete.
        // Nessun banner: si riprova al giro dopo.
      }
    };

    void check();

    const interval =
      relation === "server-older" ? FAST_POLL_MS : POLL_MS;
    const id = window.setInterval(() => {
      void check();
    }, interval);

    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [relation, setInfo]);

  // ── Banner ────────────────────────────────────────────────────────
  //
  // `duration: 0` = persistente: lo stato deve restare finché non si
  // risolve (un toast che sparisce dopo 4s non servirebbe a nulla).
  useEffect(() => {
    if (relation === "server-older") {
      const id = toast.info(
        "Aggiornamento del server in corso. Attendi qualche istante.",
        0,
      );
      return () => toast.dismiss(id);
    }
    if (relation === "server-newer") {
      const id = toast.info(
        needRefresh
          ? "Aggiornamento dell'app in corso…"
          : "C'è una versione nuova dell'app. Aggiornamento in corso…",
        0,
      );
      return () => toast.dismiss(id);
    }
    return undefined;
  }, [relation, needRefresh]);

  // ── Reload ────────────────────────────────────────────────────────
  //
  // Tre guardie (piano Fase 6.2):
  //   1. una volta per contratto  → niente loop di reload;
  //   2. cooldown di 60s           → niente raffica di reload;
  //   3. il reload avviene solo se il service worker è stato
  //      aggiornato con successo: se fallisce, il banner resta.
  const performReload = useCallback(async () => {
    const contract = useVersionStore.getState().serverContract;
    if (contract === null) return;

    // 1. Una volta per contratto.
    if (hasReloadedFor(contract)) return;

    // 2. Cooldown.
    const lastReloadAt = Number(readSession(RELOAD_AT_KEY) ?? "0");
    if (Date.now() - lastReloadAt < RELOAD_COOLDOWN_MS) return;

    // Il marker va scritto PRIMA del reload: se il reload avviene, la
    // pagina viene ricaricata e il codice dopo potrebbe non girare.
    writeSession(RELOAD_MARKER_KEY, String(contract));
    writeSession(RELOAD_AT_KEY, String(Date.now()));

    // 3. Il reload avviene solo se il SW è stato aggiornato.
    let done = false;
    try {
      done = await applyUpdate();
    } catch (err) {
      // Difensivo: `applyUpdate` non deve mai rifiutare, ma se lo fa
      // il marker (già scritto) bloccherebbe ogni reload per tutta la
      // sessione. Meglio annullarlo e riprovare.
      console.warn("[version-guard] applyUpdate fallita", err);
      done = false;
    }
    if (!done) {
      // Aggiornamento fallito: si annulla il marker e si riprova dopo il
      // cooldown. Il banner resta nel frattempo.
      clearSession(RELOAD_MARKER_KEY);
      clearSession(RELOAD_AT_KEY);
      window.setTimeout(() => setAttempt((a) => a + 1), RELOAD_COOLDOWN_MS);
    }
  }, [applyUpdate]);

  // Reload appena l'utente NON sta ascoltando.
  useEffect(() => {
    if (relation !== "server-newer" || !reloadPending) return;
    if (isPlaying) return;
    void performReload();
  }, [relation, reloadPending, isPlaying, attempt, performReload]);

  // Reload forzato dopo 10 minuti: anche un ascoltatore perpetuo deve
  // prima o poi ricevere il bundle nuovo.
  useEffect(() => {
    if (relation !== "server-newer" || !reloadPending) return;
    const id = window.setTimeout(() => {
      void performReload();
    }, FORCED_RELOAD_MS);
    return () => window.clearTimeout(id);
  }, [relation, reloadPending, performReload]);

  // Se il server torna allineato, il reload pendente non serve più.
  useEffect(() => {
    if (relation === "match") {
      useVersionStore.getState().clearReload();
    }
  }, [relation]);

  return null;
}
