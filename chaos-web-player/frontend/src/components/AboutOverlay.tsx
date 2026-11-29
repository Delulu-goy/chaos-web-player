// Chaos Radio — AboutOverlay
// Popup "about" aperto cliccando il logo nell'header.
//
// Copre TUTTO quello che sta sotto l'header (corpo della pagina e bottom
// nav) e lascia l'header visibile: è montato in AppShell dentro il wrapper
// che contiene <main> + <BottomNav>, con `absolute inset-0`, quindi il
// bounding box coincide con quella zona e non invade l'header.
//
// Il popup è "hostile": il bottone CLOSE non chiude niente, si sposta in
// una posizione casuale a ogni click. Per chiudere basta cliccare
// ovunque — sul testo, sul logo, sul vuoto — tranne che sul bottone (che
// scappa) e sui link (che restano utilizzabili: sono l'unica azione
// vera del popup).
//
// Il bottone vive FUORI dal contenitore scrollabile e la sua posizione è
// una frazione (0..1) dell'area overlay: così non può mai uscire dal
// pannello, non scompare scrollando e si riadatta da sola a un resize.
//
// Trattamento glitch: logo e testi brevi con copie RGB sovrapposte
// (mix-blend-mode: screen) e fette animate, scanline + rumore sopra
// tutto, scarto orizzontale sui paragrafi.
//
// Accessibilità:
//   - role="dialog" + aria-modal.
//   - Escape chiude: è l'unico modo per chiudere da tastiera (il bottone
//     scappa, i link si limitano ad aprire la mail e il sito).
//   - Tab resta intrappolato dentro il dialog.
//   - All'apertura il focus va sul bottone; alla chiusura il focus torna
//     all'elemento che aveva il focus prima (il logo dell'header).

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { X, ChevronRight } from "lucide-react";
import LogoMark from "./LogoMark";

interface AboutOverlayProps {
  onClose: () => void;
}

const VERSION = "chaosradio_v1.0";
const CREDIT = "Developed by GGsabani";
const MAIL_LABEL = "SEND MESSAGE";
const SITE_LABEL = "CHAOSROOM.ONLINE";

const PARAGRAPHS = [
  "Chaos Radio is an independent, self-run audio streaming platform, built as a private digital space for sharing and listening to music without data tracking, ads, or monetization.",
  "Every week, the radio keys are handed over to different curators to share a selection of tracks that shaped their story and vision, giving you a chance to discover new music. Only for 24 hours.",
  "The stream is open to collaborations and community contributions — send your mixtapes or submit a curation proposal.",
];

/** Caratteri usati dallo scramble. */
const GLITCH_CHARS = "!<>-_\\/[]{}—=+*^?#01";

/**
 * Distanza minima (px) dalla posizione precedente: garantisce che il
 * bottone "scappi" davvero e non resti fermo.
 */
const MIN_JUMP = 120;

/** Durata dell'uscita glitch: deve combaciare con `glitch-out` in index.css. */
const EXIT_MS = 300;

/**
 * Scramble: il testo viene riscritto a caratteri casuali e si assesta.
 * Usato sulla versione (all'apertura) e sull'etichetta del bottone (a ogni
 * spostamento). Il font è monospaziato, quindi la larghezza non cambia
 * durante l'animazione.
 */
function useScramble(text: string, trigger: number, duration = 500) {
  const [out, setOut] = useState(text);

  useEffect(() => {
    if (trigger <= 0) return;
    const started = performance.now();
    const id = window.setInterval(() => {
      const p = Math.min(1, (performance.now() - started) / duration);
      const settled = Math.floor(p * text.length);
      setOut(
        text
          .split("")
          .map((ch, i) =>
            i < settled
              ? ch
              : GLITCH_CHARS[Math.floor(Math.random() * GLITCH_CHARS.length)],
          )
          .join(""),
      );
      if (p >= 1) window.clearInterval(id);
    }, 40);
    return () => window.clearInterval(id);
  }, [text, trigger, duration]);

  return out;
}

/**
 * Testo con copie RGB sovrapposte (rosso + ciano). Le copie sono elementi
 * verdi e non pseudo-elementi: i pseudo finirebbero nel nome accessibile
 * dell'elemento e lo screen reader leggerebbe il testo tre volte.
 */
function GlitchText({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  return (
    <span className={`glitch-text ${className}`}>
      <span>{text}</span>
      <span className="glitch-text__r" aria-hidden="true">
        {text}
      </span>
      <span className="glitch-text__c" aria-hidden="true">
        {text}
      </span>
    </span>
  );
}

export default function AboutOverlay({ onClose }: AboutOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const linksRef = useRef<HTMLDivElement>(null);

  const [closing, setClosing] = useState(false);
  const [moves, setMoves] = useState(0);
  // Posizione del bottone in frazione dell'area overlay (0..1).
  const [pos, setPos] = useState({ x: 0.86, y: 0.06 });

  const closingRef = useRef(false);

  const versionText = useScramble(VERSION, 1, 700);
  const closeLabel = useScramble("CLOSE", moves, 320);

  /** Chiude davvero: prima parte l'animazione di uscita, poi si smonta. */
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    window.setTimeout(() => onClose(), EXIT_MS);
  }, [onClose]);

  /** Posizione iniziale: angolo in alto a destra, come nel riferimento. */
  useLayoutEffect(() => {
    const root = overlayRef.current;
    const btn = btnRef.current;
    if (!root || !btn) return;
    const rr = root.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    if (!rr.width || !rr.height) return;
    setPos({
      x: 1 - (br.width / 2 + 16) / rr.width,
      y: (br.height / 2 + 16) / rr.height,
    });
  }, []);

  /**
   * Sposta il bottone in una posizione casuale: dentro l'area dell'overlay,
   * lontano dalla posizione precedente e lontano dalla riga dei link (che
   * restano l'unica azione utile del popup).
   *
   * Se nessun candidato soddisfa i vincoli si resta dove si è: il bottone
   * non deve mai uscire dal pannello.
   */
  const move = useCallback(() => {
    const root = overlayRef.current;
    const btn = btnRef.current;
    if (!root || !btn) return;

    const rr = root.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    if (!rr.width || !rr.height) return;

    // Margine dal bordo = metà bottone + 10px: resta sempre intero dentro
    // il pannello, quindi sempre cliccabile.
    const padX = (br.width / 2 + 10) / rr.width;
    const padY = (br.height / 2 + 10) / rr.height;
    const minX = padX;
    const maxX = 1 - padX;
    const minY = padY;
    const maxY = 1 - padY;
    if (maxX <= minX || maxY <= minY) return;

    // Zona da evitare: la riga dei link.
    const lr = linksRef.current?.getBoundingClientRect();
    const zone = lr
      ? {
          x0: (lr.left - rr.left - 48) / rr.width,
          x1: (lr.right - rr.left + 48) / rr.width,
          y0: (lr.top - rr.top - 28) / rr.height,
          y1: (lr.bottom - rr.top + 28) / rr.height,
        }
      : null;

    let next = pos;
    for (let i = 0; i < 24; i++) {
      const x = minX + Math.random() * (maxX - minX);
      const y = minY + Math.random() * (maxY - minY);
      const jump = Math.hypot((x - next.x) * rr.width, (y - next.y) * rr.height);
      const onLinks =
        zone !== null &&
        x > zone.x0 &&
        x < zone.x1 &&
        y > zone.y0 &&
        y < zone.y1;
      if (jump > MIN_JUMP && !onLinks) {
        next = { x, y };
        break;
      }
    }
    setPos(next);
    setMoves((m) => m + 1);

    // Flash di glitch allo spostamento (Web Animations API: non tocca lo
    // stato React, quindi il bottone non viene smontato e non perde il
    // focus).
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      btn.animate(
        [
          { transform: "translate(-50%, -50%) translate(0, 0)" },
          {
            transform: "translate(-50%, -50%) translate(-7px, 3px)",
            filter: "hue-rotate(120deg) saturate(3)",
          },
          {
            transform: "translate(-50%, -50%) translate(6px, -4px)",
            filter: "hue-rotate(-60deg) saturate(2)",
          },
          {
            transform: "translate(-50%, -50%) translate(0, 0)",
            filter: "none",
          },
        ],
        { duration: 240, easing: "steps(3, end)" },
      );
    }
  }, [pos]);

  // Tastiera + focus.
  //
  // `previous` è l'elemento che aveva il focus all'apertura: alla chiusura
  // (unmount) gli restituiamo il focus, così l'utente torna sul logo
  // dell'header da cui aveva aperto il popup.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;

    btnRef.current?.focus();

    const getFocusable = () => {
      const node = overlayRef.current;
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
        requestClose();
        return;
      }
      if (e.key !== "Tab") return;

      // Focus trap: il Tab non deve uscire dal dialog.
      const items = getFocusable();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;

      if (!active || !overlayRef.current?.contains(active)) {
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
  }, [requestClose]);

  /**
   * Click ovunque sul pannello → chiude. Il bottone e i link fermano la
   * propagazione: il bottone scappa, i link restano cliccabili.
   */
  const handleOverlayClick = (e: MouseEvent<HTMLDivElement>) => {
    if (closing) return;
    // Click sulla scrollbar del contenuto: non deve chiudere il popup.
    const scroller = contentRef.current;
    if (scroller) {
      const sr = scroller.getBoundingClientRect();
      if (e.clientX >= sr.left + scroller.clientWidth) return;
    }
    requestClose();
  };

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label="Informazioni su Chaos Radio"
      onClick={handleOverlayClick}
      className={`absolute inset-0 z-50 flex flex-col overflow-hidden bg-chaos-black ${
        closing ? "glitch-out" : "about-fade-in"
      }`}
    >
      {/* Contenuto scrollabile */}
      <div
        ref={contentRef}
        className="flex-1 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom,0px)+2rem)] pt-3 sm:px-6"
      >
        {/* Logo grande */}
        <div>
          <LogoMark size={80} glitch />
        </div>

        {/* Versione + testo di presentazione */}
        <div className="mt-5 border-t border-white/10 pt-5">
          <GlitchText text={versionText} className="text-sm text-white/40" />

          <div className="mt-5 flex flex-col gap-6 text-[13px] leading-[0.875rem] text-white/90">
            {PARAGRAPHS.map((p) => (
              <p key={p} className="glitch-slice text-justify">
                {p}
              </p>
            ))}
          </div>

          {/* Link di contatto */}
          <div
            ref={linksRef}
            className="mt-7 flex flex-wrap items-center gap-x-16 gap-y-3"
          >
            <a
              href="mailto:radio@chaosroom.online"
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-1 text-sm uppercase tracking-wide transition-opacity hover:opacity-70 focus:outline-none focus-visible:underline"
              style={{ color: "#FF5A1F" }}
            >
              <ChevronRight size={16} strokeWidth={2.5} aria-hidden="true" />
              <GlitchText text={MAIL_LABEL} />
            </a>
            <a
              href="https://chaosroom.online"
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-1 text-sm uppercase tracking-wide transition-opacity hover:opacity-70 focus:outline-none focus-visible:underline"
              style={{ color: "#FF5A1F" }}
            >
              <ChevronRight size={16} strokeWidth={2.5} aria-hidden="true" />
              <GlitchText text={SITE_LABEL} />
            </a>
          </div>
        </div>

        {/* Credits */}
        <div className="mt-8 border-t border-white/10 pt-5">
          <GlitchText text={CREDIT} className="text-sm text-white/40" />
        </div>
      </div>

      {/* Bottone "CLOSE": non chiude, si sposta. Sta fuori dal contenitore
          scrollabile e la sua posizione è una frazione del pannello, quindi
          non può mai sparire. */}
      <button
        ref={btnRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          move();
        }}
        aria-label="Chiudi (non funziona: clicca altrove per chiudere)"
        style={{
          left: `${pos.x * 100}%`,
          top: `${pos.y * 100}%`,
          color: "#FF5A1F",
        }}
        className="absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 text-sm uppercase tracking-wide transition-opacity hover:opacity-70 focus:outline-none focus-visible:underline"
      >
        <X size={16} strokeWidth={2.5} aria-hidden="true" />
        {closeLabel}
      </button>

      {/* Scanline + rumore sopra tutto (non intercettano i click) */}
      <div className="glitch-scanlines z-10" aria-hidden="true" />
      <div className="glitch-noise z-10" aria-hidden="true" />
    </div>
  );
}
