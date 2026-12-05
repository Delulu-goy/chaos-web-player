// Chaos Radio — CoverCarousel
//
// Stack di copertine in stile "album view" di iTunes per Mac: la copertina
// del brano in ascolto al centro (ridimensionata rispetto alla colonna
// contenuto) e le copertine del brano precedente e successivo che
// sbordano ai lati, in evidenza ridotta.
//
// Quando il brano cambia (skip avanti/indietro, fine brano, scelta dalla
// coda) lo stack SCORRE: la copertina successiva entra al centro e quella
// uscente esce a lato.
//
// Come funziona lo scorrimento
// -----------------------------
// Le copertine stanno su un "rail" di 3 slot: [precedente, centrale,
// successiva]. La posizione di ogni copertina è `slot - 1 + shift`, dove
// `shift` è la traslazione del rail:
//   shift =  0 → [-1, 0, +1]  (copertina centrale al centro)
//   shift = -1 → [-2, -1,  0]  (scorrimento in avanti: la successiva entra)
//   shift = +1 → [ 0, +1, +2]  (scorrimento indietro: la precedente entra)
// A scorrimento finito il rail viene ricomposto con la nuova coda: la
// copertina entrata al centro ci resta, quella uscita passa a lato e la
// nuova vicina appare nello slot libero. Le trasformazioni delle copertine
// già a schermo restano identiche → nessun salto.
//
// Le copertine laterali sono cliccabili (come in iTunes): cliccarle
// salta al brano corrispondente.
//
// Trascinamento (swipe)
// ---------------------
// Oltre al click, l'utente può trascinare le copertine a destra o a
// sinistra per selezionare il brano vicino. Il gesto è in pointer event
// (mouse, touch, penna) e si distingue dal tap per la soglia di movimento:
//
// - sotto 8 px di spostamento è un tap: il click del bottone fa il suo
//   lavoro. I listener del gesto sono su `window` e NON c'è pointer
//   capture, così il tap arriva ancora al bottone;
// - il trascinamento sposta il RAIL di una frazione di slot (la stessa
//   unità di misura dello scorrimento automatico): la copertina segue il
//   dito e i due spostamenti si compongono;
// - al rilascio, oltre la soglia di commit (0.35 slot, ≈ 18% della
//   larghezza del contenitore) o con un "flick" (velocità > 0.5 px/ms),
//   si seleziona il brano vicino; sotto la soglia il rail torna al centro;
// - lo scorrimento vero e proprio lo fa il meccanismo già esistente: il
//   brano selezionato diventa `current` e `applyTarget` fa scorrere il
//   rail. L'offset del trascinamento viene azzerato in quel momento, così
//   la copertina prosegue da dove il dito l'aveva lasciata (nessun salto).
//
// Un gesto verticale non tocca il carousel: sotto la soglia di movimento il
// carousel resta fermo e lascia scorrere la pagina (`touch-pan-y` sul
// contenitore).

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Track } from "../types/api";
import { trackCoverUrl } from "../lib/media";
import usePrefersReducedMotion from "../hooks/usePrefersReducedMotion";

/** Scala delle copertine laterali rispetto a quella centrale. */
const SIDE_SCALE = 0.57;
/** Opacità delle copertine laterali (evidenza ridotta). */
const SIDE_OPACITY = 0.45;
/**
 * Scarto fra lo slot centrale e uno slot laterale, in percentuale della
 * larghezza della copertina (non del contenitore): la copertina laterale è
 * adiacente a quella centrale (il suo bordo interno tocca il bordo esterno
 * della centrale), quindi lo scarto vale (1 + SIDE_SCALE) / 2.
 */
const SLOT_SHIFT = ((1 + SIDE_SCALE) / 2) * 100; // 78.5
/** Durata dello scorrimento (ms): deve combaciare con la transizione CSS. */
const SLIDE_MS = 450;
/**
 * Uno slot in percentuale della larghezza del CONTENITORE: la copertina è
 * il 65% del contenitore e lo scarto fra due slot è il 78.5% della
 * larghezza della copertina. Serve a convertire i pixel del trascinamento
 * nella stessa unità di misura dello scorrimento automatico.
 */
const SLOT_RATIO = (SLOT_SHIFT / 100) * 0.65; // 0.51
/**
 * Soglia di movimento (px) oltre la quale il gesto è un trascinamento e
 * non un tap. Sotto questa soglia il click normale fa il suo lavoro.
 */
const DRAG_START_PX = 8;
/**
 * Soglia di commit dello swipe, in slot: 0.35 slot ≈ 18% della larghezza
 * del contenitore (≈ 67 px su un contenitore da 375 px).
 */
const SWIPE_COMMIT_SLOTS = 0.35;
/** Velocità (px/ms) oltre la quale il gesto breve vale come "flick". */
const FLICK_VELOCITY = 0.5;
/**
 * Tempo (ms) entro il quale lo swipe deve aver fatto partire lo
 * scorrimento. Serve solo come rete di sicurezza: se il brano non
 * cambia, l'offset del rail viene comunque azzerato.
 */
const SWIPE_GUARD_MS = 800;

interface CoverCarouselProps {
  /** Brano in ascolto: copertina centrale. */
  current: Track;
  /** Brano precedente nella coda: copertina di sinistra (null se non c'è). */
  prev?: Track | null;
  /** Brano successivo nella coda: copertina di destra (null se non c'è). */
  next?: Track | null;
  /** Chiamata quando l'utente clicca una copertina laterale. */
  onSelect?: (track: Track) => void;
}

/** Obiettivo dello stack: brano al centro + i due vicini. */
interface Target {
  prev: Track | null;
  cur: Track;
  next: Track | null;
}

/** Stato dello stack. */
interface Rail {
  /** [precedente, centrale, successiva] */
  slots: [Track | null, Track | null, Track | null];
  /** Traslazione del rail in slot: 0 allineato, -1 avanti, +1 indietro. */
  shift: number;
  /** Direzione dello scorrimento in corso: -1 avanti, +1 indietro, 0 fermo. */
  dir: -1 | 0 | 1;
}

/** Dati del gesto di trascinamento in corso. */
interface Gesture {
  /** Id del pointer che sta trascinando. */
  pointerId: number;
  /** X di partenza (px). */
  startX: number;
  /** Y di partenza (px). */
  startY: number;
  /** Pixel per uno slot (larghezza del contenitore × SLOT_RATIO). */
  slotPx: number;
  /** Ultimo offset applicato al rail, in slot (-1..1). */
  shift: number;
  /** Velocità recente del dito (px/ms), smorzata. */
  velocity: number;
  /** X del move precedente (px). */
  lastX: number;
  /** Timestamp del move precedente (ms). */
  lastTime: number;
  /** Il gesto è un trascinamento (ha superato la soglia orizzontale). */
  active: boolean;
  /** Il gesto è verticale: la pagina scorre, il carousel non interviene. */
  vertical: boolean;
}

/** id del brano (null se assente): confronto omogeneo tra slot. */
function idOf(track: Track | null): number | null {
  return track ? track.id : null;
}

export default function CoverCarousel({
  current,
  prev = null,
  next = null,
  onSelect,
}: CoverCarouselProps) {
  const reduceMotion = usePrefersReducedMotion();

  const [rail, setRail] = useState<Rail>(() => ({
    slots: [prev, current, next],
    shift: 0,
    dir: 0,
  }));

  // Mirror dello stato: gli handler vivono fuori dal ciclo di render e
  // devono leggere il rail corrente senza chiudere uno stato vecchio.
  const railRef = useRef<Rail>(rail);
  // Timer di fine scorrimento.
  const timerRef = useRef<number | null>(null);
  // Obiettivo in corso di scorrimento (serve al momento del riassestamento).
  const flightRef = useRef<Target | null>(null);
  // Obiettivo in attesa: applicato appena lo scorrimento corrente si assesta.
  const pendingRef = useRef<Target | null>(null);

  // ── Trascinamento ─────────────────────────────────────────────────────
  //
  // Offset del rail in slot, frazionario: durante il trascinamento le
  // copertine seguono il dito. Vale 0 quando non si trascina.
  const [dragShift, setDragShift] = useState(0);
  // True mentre il gesto è un trascinamento (disattiva la transizione CSS:
  // con 450 ms le copertine inseguirebbero il dito con troppo ritardo).
  const [dragging, setDragging] = useState(false);
  // Contenitore: serve a misurare la larghezza (px per uno slot).
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Gesto in corso.
  const gestureRef = useRef<Gesture | null>(null);
  // Rimozione dei listener del gesto (serve anche allo smontaggio).
  const detachRef = useRef<(() => void) | null>(null);
  // Sopprime il click che segue un trascinamento: lo swipe ha già
  // selezionato il brano, il click non deve farlo una seconda volta.
  const suppressClickRef = useRef(false);
  // Rete di sicurezza dello swipe (vedi SWIPE_GUARD_MS).
  const swipeGuardRef = useRef<number | null>(null);
  // Vicini correnti: il commit dello swipe li legge da qui (i listener
  // vivono fuori dal ciclo di render e non devono chiudere uno stato
  // vecchio).
  const neighborsRef = useRef({ prev, next });

  useEffect(() => {
    railRef.current = rail;
  }, [rail]);

  useEffect(() => {
    neighborsRef.current = { prev, next };
  }, [prev, next]);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  /** Annulla la rete di sicurezza dello swipe. */
  const clearSwipeGuard = () => {
    if (swipeGuardRef.current !== null) {
      window.clearTimeout(swipeGuardRef.current);
      swipeGuardRef.current = null;
    }
  };

  /**
   * Azzera l'offset del trascinamento: da qui in avanti comanda il rail.
   * Se il dito è ancora sullo schermo l'offset resta (non si tocca sotto
   * le dita dell'utente).
   */
  const clearDragOffset = () => {
    if (gestureRef.current?.active) return;
    setDragShift(0);
  };

  /**
   * Riassesta il rail a scorrimento finito: la copertina entrata al centro
   * resta al centro, quella uscita passa a lato, la nuova vicina entra
   * nello slot libero. Le trasformazioni delle copertine già a schermo non
   * cambiano → nessun salto visibile.
   */
  const settle = () => {
    clearTimer();
    setRail((r) => {
      const target = flightRef.current;
      flightRef.current = null;
      if (target && r.dir === -1) {
        // avanti: [vecchio precedente, vecchio centrale, vecchio successivo]
        //        → [vecchio centrale, vecchio successivo, nuovo successivo]
        return { slots: [r.slots[1], r.slots[2], target.next], shift: 0, dir: 0 };
      }
      if (target && r.dir === 1) {
        // indietro: → [nuovo precedente, vecchio precedente, vecchio centrale]
        return { slots: [target.prev, r.slots[0], r.slots[1]], shift: 0, dir: 0 };
      }
      return { slots: r.slots, shift: 0, dir: 0 };
    });
  };

  /**
   * Allinea lo stack all'obiettivo: scorrimento se si avanza/indietra di un
   * brano, sostituzione diretta se si salta a un brano non adiacente.
   */
  const applyTarget = (target: Target) => {
    const r = railRef.current;

    // Il rail è stato rimesso a posto: il trascinamento (se c'era) non ha
    // più voce in capitolo e la rete di sicurezza non serve più.
    clearSwipeGuard();
    clearDragOffset();

    if (r.dir !== 0) {
      // Scorrimento in corso: vale l'obiettivo più recente (l'utente ha
      // premuto "avanti" due volte di fila), gli intermedi si perdono.
      pendingRef.current = target;
      return;
    }

    if (idOf(r.slots[1]) === target.cur.id) {
      // Stesso brano al centro: si aggiornano solo i vicini.
      if (
        idOf(r.slots[0]) !== idOf(target.prev) ||
        idOf(r.slots[2]) !== idOf(target.next)
      ) {
        setRail({ slots: [target.prev, r.slots[1], target.next], shift: 0, dir: 0 });
      }
      return;
    }

    if (idOf(r.slots[2]) === target.cur.id) {
      // Si avanza: la copertina successiva entra al centro.
      flightRef.current = target;
      setRail((rr) => ({ ...rr, shift: -1, dir: -1 }));
      clearTimer();
      timerRef.current = window.setTimeout(settle, reduceMotion ? 0 : SLIDE_MS);
      return;
    }

    if (idOf(r.slots[0]) === target.cur.id) {
      // Si indietra: la copertina precedente entra al centro.
      flightRef.current = target;
      setRail((rr) => ({ ...rr, shift: 1, dir: 1 }));
      clearTimer();
      timerRef.current = window.setTimeout(settle, reduceMotion ? 0 : SLIDE_MS);
      return;
    }

    // Salto a un brano non adiacente (scelta dalla coda): nessuno
    // scorrimento, lo stack viene ricomposto.
    setRail({ slots: [target.prev, target.cur, target.next], shift: 0, dir: 0 });
  };

  // Cambiamento del brano in ascolto (o dei suoi vicini): allinea lo stack.
  useEffect(() => {
    applyTarget({ prev, cur: current, next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.id, prev?.id, next?.id]);

  // Obiettivo in attesa: applicato appena lo scorrimento in corso si assesta.
  useEffect(() => {
    if (rail.dir !== 0) return;
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    applyTarget(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rail]);

  // Cleanup: nessun timer pendente a fine vita del componente.
  useEffect(() => clearTimer, []);

  // Cleanup: i listener del gesto non devono sopravvivere al componente.
  useEffect(
    () => () => {
      detachRef.current?.();
      detachRef.current = null;
    },
    [],
  );

  // ── Gesto di trascinamento ─────────────────────────────────────────────

  /**
   * Fine del gesto senza selezione (il browser ha preso il pan verticale
   * o il gesto è stato annullato): il rail torna al centro (il ritorno è
   * animato dalla transizione CSS).
   */
  const cancelGesture = () => {
    setDragging(false);
    setDragShift(0);
  };

  /**
   * Fine del gesto: decide se lo swipe seleziona il brano vicino.
   *
   * - senza movimento era un tap: il click del bottone fa il suo lavoro;
   * - oltre la soglia (o con un "flick") si seleziona il vicino;
   * - altrimenti il rail torna al centro.
   *
   * L'offset del rail NON viene azzerato qui: resta congelato dove il
   * dito ha lasciato le copertine e viene azzerato da `applyTarget`, quando
   * il brano selezionato fa partire lo scorrimento (la copertina prosegue
   * da dove era, senza salti).
   */
  const commitGesture = (gesture: Gesture) => {
    setDragging(false);

    if (!gesture.active) {
      // Non era un trascinamento: era un tap. Il click arriva al bottone.
      setDragShift(0);
      return;
    }

    const distPx = gesture.shift * gesture.slotPx;
    // "Flick": gesto breve ma veloce → vale come swipe pieno.
    const flick =
      Math.abs(gesture.velocity) > FLICK_VELOCITY &&
      Math.sign(gesture.velocity) === Math.sign(distPx || gesture.velocity);
    let dir: -1 | 0 | 1 = 0;
    if (flick) {
      dir = gesture.velocity < 0 ? -1 : 1;
    } else if (Math.abs(distPx) >= gesture.slotPx * SWIPE_COMMIT_SLOTS) {
      dir = distPx < 0 ? -1 : 1;
    }

    if (dir === 0) {
      // Sotto soglia: il rail torna al centro.
      setDragShift(0);
      return;
    }

    const target =
      dir === -1 ? neighborsRef.current.next : neighborsRef.current.prev;
    if (!target || !onSelect) {
      // Non c'è un brano in quella direzione: il rail torna al centro.
      setDragShift(0);
      return;
    }

    // Il click che segue il trascinamento non deve selezionare un brano.
    suppressClickRef.current = true;

    // Rete di sicurezza: se il brano non cambia (non dovrebbe succedere)
    // l'offset del rail viene comunque azzerato.
    clearSwipeGuard();
    swipeGuardRef.current = window.setTimeout(() => {
      swipeGuardRef.current = null;
      if (railRef.current.dir === 0) setDragShift(0);
    }, SWIPE_GUARD_MS);

    onSelect(target);
  };

  /**
   * Inizio del gesto. I listener sono su `window` e NON c'è pointer
   * capture: un tap sulle copertine laterali deve ancora arrivare al
   * bottone, e il click che segue un trascinamento viene soppresso
   * esplicitamente (`suppressClickRef`).
   */
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Solo tasto principale: niente tasto destro o middle.
    if (e.button !== 0) return;
    // Un gesto alla volta.
    if (gestureRef.current) return;
    // Senza vicini (o senza modo per selezionarli) non c'è niente da
    // trascinare: niente gesto.
    if (!onSelect) return;
    if (!neighborsRef.current.next && !neighborsRef.current.prev) return;

    const el = containerRef.current;
    const width = el?.clientWidth ?? 0;
    const usable = width > 0 ? width : window.innerWidth || 320;

    const gesture: Gesture = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      slotPx: usable * SLOT_RATIO,
      shift: 0,
      velocity: 0,
      lastX: e.clientX,
      // Timestamp del evento NATIVO: i move/up arrivano come eventi
      // nativi e devono stare sullo stesso orologio.
      lastTime: e.nativeEvent.timeStamp,
      active: false,
      vertical: false,
    };
    gestureRef.current = gesture;
    suppressClickRef.current = false;

    function detach() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      detachRef.current = null;
    }

    function onMove(ev: PointerEvent) {
      if (ev.pointerId !== gesture.pointerId) return;
      const dx = ev.clientX - gesture.startX;
      const dy = ev.clientY - gesture.startY;

      if (!gesture.active) {
        if (gesture.vertical) return;
        // Movimento ancora troppo piccolo: può ancora essere un tap.
        if (Math.abs(dx) < DRAG_START_PX) return;
        if (Math.abs(dy) > Math.abs(dx)) {
          // Gesto verticale: la pagina scorre, il carousel non interviene.
          gesture.vertical = true;
          return;
        }
        // Da qui in poi è un trascinamento.
        gesture.active = true;
        setDragging(true);
      }

      // Velocità recente (smorzata): distingue il "flick" dal drag lento.
      // Il primo campione è grezzo: con un solo move il gesto breve
      // (il "flick") deve comunque contare.
      const dt = ev.timeStamp - gesture.lastTime;
      if (dt > 0) {
        const v = (ev.clientX - gesture.lastX) / dt;
        gesture.velocity =
          gesture.velocity === 0 ? v : gesture.velocity * 0.5 + v * 0.5;
        gesture.lastX = ev.clientX;
        gesture.lastTime = ev.timeStamp;
      }

      // Offset del rail in slot, limitato a uno slot: oltre non c'è
      // nessuna copertina da mostrare.
      const shift = Math.max(-1, Math.min(1, dx / gesture.slotPx));
      gesture.shift = shift;
      setDragShift(shift);
    }

    function onUp(ev: PointerEvent) {
      if (ev.pointerId !== gesture.pointerId) return;
      detach();
      gestureRef.current = null;
      commitGesture(gesture);
    }

    function onCancel(ev: PointerEvent) {
      if (ev.pointerId !== gesture.pointerId) return;
      detach();
      gestureRef.current = null;
      cancelGesture();
    }

    detachRef.current = detach;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  // Ordine di sovrapposizione: durante lo scorrimento la copertina che
  // entra al centro passa sopra quella che esce.
  const zOrder =
    rail.dir === -1 ? [10, 20, 30] : rail.dir === 1 ? [30, 20, 10] : [10, 30, 10];

  // Spostamento totale del rail: lo scorrimento automatico più l'offset
  // del trascinamento (frazione di slot). Stessa unità di misura, quindi
  // i due si compongono.
  const effShift = rail.shift + dragShift;

  return (
    <div
      ref={containerRef}
      // `touch-pan-y`: la pagina scorre in verticale, il pan orizzontale
      // (il trascinamento) resta al carousel. `select-none`: il drag non
      // seleziona il testo.
      className={`relative aspect-[100/65] w-full touch-pan-y select-none overflow-hidden ${
        dragging ? "cover-drag-active cursor-grabbing" : "cursor-grab"
      }`}
      onPointerDown={handlePointerDown}
    >
      {rail.slots.map((track, index) => {
        if (!track) return null;

        // Posizione della copertina nel rail: -1 = sinistra, 0 = centro,
        // +1 = destra (float durante lo scorrimento e il trascinamento).
        const pos = index - 1 + effShift;
        const abs = Math.abs(pos);
        const sign = Math.sign(pos);
        // Le copertine che escono dal centro si allontanano e sbiadiscono.
        const translate = sign * SLOT_SHIFT * abs;
        const scale = Math.max(0.2, 1 - (1 - SIDE_SCALE) * abs);
        const opacity = Math.max(0, 1 - (1 - SIDE_OPACITY) * abs);
        // Posizione "a riposo" (senza trascinamento): serve per decidere
        // se la copertina è quella centrale e se il bottone di salto
        // compare. Durante il trascinamento questi dati NON cambiano: i
        // bottoni non devono comparire e sparire sotto le dita.
        const restAbs = Math.abs(index - 1 + rail.shift);
        const isCenter = restAbs < 0.5;
        // Il bottone compare solo a copertina già insediata a lato: durante
        // lo scorrimento non deve sottrarre i click alla copertina centrale.
        const isSide = restAbs >= 0.9;
        const coverUrl = track.coverMime ? trackCoverUrl(track.id) : null;

        const style: CSSProperties = {
          transform: `translate(-50%, -50%) translateX(${translate}%) scale(${scale})`,
          opacity,
          zIndex: zOrder[index],
        };

        return (
          <div
            key={track.id}
            className="cover-layer cover-fade-in absolute left-1/2 top-1/2 aspect-square w-[65%] overflow-hidden rounded-sm bg-neutral-900"
            style={style}
          >
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={isCenter ? track.title : ""}
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : null}

            {/* Copertine laterali cliccabili: saltano al brano corrispondente
                (come in iTunes). La parte sotto la copertina centrale non è
                cliccabile: ci passa sopra il layer centrale. */}
            {!isCenter && isSide && onSelect ? (
              <button
                type="button"
                onClick={() => {
                  // Il click che segue un trascinamento non deve
                  // selezionare un brano: lo swipe l'ha già fatto.
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  onSelect(track);
                }}
                aria-label={`Vai al brano ${track.title}`}
                className="absolute inset-0 cursor-pointer"
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
