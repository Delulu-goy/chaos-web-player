// Chaos Radio — AboutOverlay
// Popup "about" aperto cliccando il logo nell'header.
//
// Copre TUTTO quello che sta sotto l'header (corpo della pagina e bottom
// nav) e lascia l'header visibile: è montato in AppShell dentro il wrapper
// che contiene <main> + <BottomNav>, con `absolute inset-0`, quindi il
// bounding box coincide con quella zona e non invade l'header.
//
// Il contenuto è statico (testo di presentazione, link di contatto): non
// cambia con la rotta né con lo stato dell'utente, quindi nessuno store e
// nessuna fetch — l'unico stato che vive qui è "aperto/chiuso" e la
// gestione della tastiera.
//
// Accessibilità:
//   - role="dialog" + aria-modal: il resto della pagina è coperto e
//     inutilizzabile.
//   - Escape chiude, Tab resta intrappolato dentro il dialog.
//   - All'apertura il focus va su "CLOSE"; alla chiusura il focus torna
//     sull'elemento che aveva il focus prima (il logo dell'header).

import { useEffect, useRef } from "react";
import { X, ChevronRight } from "lucide-react";
import LogoMark from "./LogoMark";

interface AboutOverlayProps {
  onClose: () => void;
}

/** Versione mostrata sotto il logo: cambia a mano a ogni release. */
const VERSION = "chaosradio_v1.0";

export default function AboutOverlay({ onClose }: AboutOverlayProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Tastiera + focus.
  //
  // `previous` è l'elemento che aveva il focus all'apertura: alla chiusura
  // (unmount) gli restituiamo il focus, così l'utente torna sul logo
  // dell'header da cui aveva aperto il popup.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;

    closeRef.current?.focus();

    const getFocusable = () => {
      const node = panelRef.current;
      if (!node) return [] as HTMLElement[];
      return Array.from(
        node.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;

      // Focus trap: il Tab non deve uscire dal dialog (l'header resterebbe
      // raggiungibile col mouse, ma non è scorretto navigarci dentro).
      const items = getFocusable();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;

      if (!active || !panelRef.current?.contains(active)) {
        e.preventDefault();
        first.focus();
        return;
      }
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label="Informazioni su Chaos Radio"
      className="about-fade-in absolute inset-0 z-50 flex flex-col overflow-y-auto bg-chaos-black px-4 pb-[calc(env(safe-area-inset-bottom,0px)+2rem)] pt-3 sm:px-6"
    >
      {/* Logo grande + CLOSE */}
      <div className="flex items-center justify-between gap-4">
        <LogoMark size={80} />

        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Chiudi"
          className="flex shrink-0 items-center gap-1.5 text-sm uppercase tracking-wide transition-opacity hover:opacity-70 focus:outline-none focus-visible:underline"
          style={{ color: "#FF5A1F" }}
        >
          <X size={16} strokeWidth={2.5} aria-hidden="true" />
          CLOSE
        </button>
      </div>

      {/* Versione + testo di presentazione */}
      <div className="mt-5 border-t border-white/10 pt-5">
        <p className="text-sm text-white/40">{VERSION}</p>

        <div className="mt-5 flex flex-col gap-6 text-[13px] leading-[0.875rem] text-white/90">
          <p>
            Chaos Radio is an independent, self-run audio streaming platform,
            built as a private digital space for sharing and listening to music
            without data tracking, ads, or monetization.
          </p>
          <p>
            Every week, the radio keys are handed over to different curators
            to share a selection of tracks that shaped their story and vision,
            giving you a chance to discover new music. Only for 24 hours.
          </p>
          <p>
            The stream is open to collaborations and community contributions —
            send your mixtapes or submit a curation proposal.
          </p>
        </div>

        {/* Link di contatto */}
        <div className="mt-7 flex flex-wrap items-center gap-x-16 gap-y-3">
          <a
            href="mailto:radio@chaosroom.online"
            className="flex items-center gap-1 text-sm uppercase tracking-wide transition-opacity hover:opacity-70 focus:outline-none focus-visible:underline"
            style={{ color: "#FF5A1F" }}
          >
            <ChevronRight size={16} strokeWidth={2.5} aria-hidden="true" />
            SEND MESSAGE
          </a>
          <a
            href="https://chaosroom.online"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 text-sm uppercase tracking-wide transition-opacity hover:opacity-70 focus:outline-none focus-visible:underline"
            style={{ color: "#FF5A1F" }}
          >
            <ChevronRight size={16} strokeWidth={2.5} aria-hidden="true" />
            CHAOSROOM.ONLINE
          </a>
        </div>
      </div>

      {/* Credits */}
      <div className="mt-8 border-t border-white/10 pt-5">
        <p className="text-sm text-white/40">Developed by GGSabani</p>
      </div>
    </div>
  );
}
