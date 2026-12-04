// Chaos Radio — Aggiornamento del service worker
//
// Flusso: il backend dice "c'è un bundle nuovo" → il SW viene
// aggiornato (registration.update()) → il nuovo SW passa in "waiting"
// → gli si manda SKIP_WAITING → il SW si attiva e PRENDE IL CONTROLLO
// → solo a quel punto la pagina si ricarica.
//
// Il reload è differito dal chiamante (coda di riproduzione) per non
// interrompere l'ascolto.
//
// ── Perché `registerType: "prompt"` e non "autoUpdate" ───────────────
//
// Con "autoUpdate" il plugin mette `skipWaiting` + `clientsClaim` nel
// service worker e inietta `registerSW.js`, che registra e basta:
// nessun callback, nessun reload. Risultato: il nuovo SW si rimpiazza
// in silenzio sulla sessione aperta e la pagina continua a girare il
// bundle VECCHIO per sempre. È la causa diretta dello skew tra frontend
// e backend (vedi plans/skew-libreria-e-deploy.md, Fase 2).

import { useCallback, useEffect, useRef } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

/** Quanto si aspetta l'attivazione del nuovo SW prima di rinunciare. */
const SW_ACTIVATION_TIMEOUT_MS = 10_000;

/** Ogni quanto si controlla se c'è un SW nuovo (senza navigazione). */
const SW_UPDATE_CHECK_MS = 5 * 60_000;

/**
 * Quanto si aspetta che il SW in installazione arrivi a "waiting".
 *
 * Senza un timeout la promessa può restare appesa per sempre (download
 * del precache bloccato, worker che non transita): `applyUpdate` non
 * restituirebbe mai e il reload non avverrebbe mai.
 */
const SW_WAIT_TIMEOUT_MS = 15_000;

/**
 * Aspetta che il service worker in installazione arrivi allo stato
 * "waiting" (pronto per essere attivato).
 *
 * Subito dopo `registration.update()` il nuovo SW può essere ancora
 * "installing": mandare SKIP_WAITING in quel momento verrebbe perso.
 */
function waitForWaitingWorker(
  registration: ServiceWorkerRegistration,
): Promise<ServiceWorker | null> {
  if (registration.waiting) return Promise.resolve(registration.waiting);

  const installing = registration.installing;
  if (!installing) return Promise.resolve(null);

  return new Promise<ServiceWorker | null>((resolve) => {
    let done = false;
    let timer: number | undefined;
    let onStateChange: () => void;

    const finish = (worker: ServiceWorker | null) => {
      if (done) return;
      done = true;
      installing.removeEventListener("statechange", onStateChange);
      if (timer !== undefined) window.clearTimeout(timer);
      resolve(worker);
    };

    onStateChange = () => {
      if (
        installing.state === "installed" ||
        installing.state === "redundant" ||
        installing.state === "activated"
      ) {
        finish(registration.waiting ?? null);
      }
    };

    timer = window.setTimeout(() => finish(null), SW_WAIT_TIMEOUT_MS);
    installing.addEventListener("statechange", onStateChange);
  });
}

/**
 * Espone il ciclo di vita del service worker al resto dell'app.
 *
 * Va chiamata in un componente React (usa `useRegisterSW`).
 */
export function useServiceWorkerUpdate() {
  // Promessa risolta quando il NUOVO service worker ha preso il
  // controllo della pagina. È il segnale che il reload può avvenire:
  // prima di quel momento il reload verrebbe servito dal VECCHIO SW
  // (e quindi con il bundle vecchio).
  const activationRef = useRef<{
    promise: Promise<void>;
    resolve: () => void;
  } | null>(null);

  const ensureActivation = useCallback(() => {
    if (!activationRef.current) {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      activationRef.current = { promise, resolve };
    }
    return activationRef.current;
  }, []);

  // L'intervallo di controllo periodico del SW: va pulito quando il
  // componente smonta.
  const swIntervalRef = useRef<number | null>(null);

  const { needRefresh, updateServiceWorker } = useRegisterSW({
    immediate: true,
    // Il plugin, in modalità "prompt", ricarica da SOLO quando il nuovo
    // SW prende il controllo. Noi vogliamo decidere QUANDO (per non
    // interrompere l'ascolto): intercettiamo l'evento e ricarichiamo
    // noi, al momento giusto.
    onNeedReload: () => {
      ensureActivation().resolve();
    },
    onRegisteredSW: (swUrl, registration) => {
      // Controlla aggiornamenti anche senza navigazione: un utente con
      // la PWA aperta da mezz'ora non triggherebbe mai il check.
      if (registration) {
        // Prima di settare il nuovo intervallo, chiudi il precedente:
        // in StrictMode la registrazione può accadere due volte e
        // senza questo resterebbe un timer vivo senza timer da
        // cancellare (difficile da disattivare).
        if (swIntervalRef.current !== null) {
          window.clearInterval(swIntervalRef.current);
        }
        swIntervalRef.current = window.setInterval(() => {
          void registration.update();
        }, SW_UPDATE_CHECK_MS);
      }
      console.log("[sw] registrato", swUrl);
    },
  });

  // L'intervallo va pulito quando il componente smonta.
  useEffect(() => {
    return () => {
      if (swIntervalRef.current !== null) {
        window.clearInterval(swIntervalRef.current);
        swIntervalRef.current = null;
      }
    };
  }, []);

  /**
   * Applica l'aggiornamento: attiva il SW in waiting e ricarica.
   *
   * Restituisce `true` se la pagina è stata ricaricata, `false` se
   * l'aggiornamento non è stato possibile (in quel caso NON si
   * ricarica: il banner resta e si riprova).
   *
   * Memizzata (`useCallback`): senza, cambierebbe identità a ogni render
   * e il `VersionGuard` — che la usa nelle dipendenze degli effetti —
   * ri-eseguirebbe il tentativo di reload a ogni render.
   */
  const applyUpdate = useCallback(async (): Promise<boolean> => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return false;
    }

    // Tutto dentro un try/catch: una promessa rifiutata che esce da
    // qui lascerebbe il chiamante (VersionGuard) con il marker di
    // reload già scritto → nessun reload per tutta la sessione.
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) return false;

      // 1. Forza il controllo della rete: il browser lo fa al massimo
      //    ogni 24h, ma il bundle nuovo è già su disco sul server (il
      //    dist è committato e servito da Express).
      try {
        await registration.update();
      } catch (err) {
        console.warn("[sw] registration.update() fallito", err);
        return false;
      }

      // 2. Aspetta che il nuovo SW sia in "waiting": subito dopo
      //    `registration.update()` può essere ancora "installing".
      const waiting = await waitForWaitingWorker(registration);
      if (!waiting) {
        // Nessun SW nuovo: il bundle servito è già quello aggiornato.
        return false;
      }

      // 3. Attiva il SW in waiting e ASPETTA che prenda il controllo.
      const activation = ensureActivation();

      try {
        // Manda SKIP_WAITING al SW in waiting. NON aspetta: il plugin
        // risolve quando la registrazione è pronta, non quando il SW ha
        // preso il controllo.
        void updateServiceWorker(true);
      } catch (err) {
        console.warn("[sw] aggiornamento fallito", err);
        return false;
      }

      const activated = await Promise.race([
        activation.promise.then(() => true),
        new Promise<boolean>((resolve) =>
          window.setTimeout(() => resolve(false), SW_ACTIVATION_TIMEOUT_MS),
        ),
      ]);

      if (!activated) {
        console.warn("[sw] il nuovo service worker non ha preso il controllo");
        return false;
      }

      // Ora il nuovo SW controlla la pagina: il reload serve il bundle
      // nuovo.
      window.location.reload();
      return true;
    } catch (err) {
      console.warn("[sw] applyUpdate fallita", err);
      return false;
    }
  }, [ensureActivation, updateServiceWorker]);

  return {
    /** C'è un service worker nuovo in attesa di essere attivato. */
    needRefresh: needRefresh[0],
    /**
     * Applica l'aggiornamento: attiva il SW in waiting e ricarica.
     * Restituisce `false` se non è stato possibile (nessun reload).
     */
    applyUpdate,
  };
}
