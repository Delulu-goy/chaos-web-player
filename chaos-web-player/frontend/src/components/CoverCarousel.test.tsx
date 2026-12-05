// Chaos Radio — Test: `components/CoverCarousel.tsx`
//
// Il carousel delle copertine accetta due modi per cambiare brano:
// il click su una copertina laterale e il trascinamento (swipe).
//
// NB sui pointer event in jsdom: `PointerEvent` non esiste, quindi gli
// eventi sono costruiti come `MouseEvent` con il tipo giusto
// ("pointerdown", "pointermove", …) e il `pointerId` aggiunto a mano.
// `clientX`/`clientY`/`button` arrivano nativi, il `timeStamp` è
// sovrascritto per rendere deterministico il calcolo della velocità.

import { describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";

import CoverCarousel from "./CoverCarousel";
import type { Track } from "../types/api";

function track(id: number, title: string): Track {
  return {
    id,
    title,
    artist: "Artista",
    year: 2024,
    genres: null,
    durationSeconds: 180,
    coverMime: "image/jpeg",
    addedAt: "2024-01-01T00:00:00.000Z",
  };
}

const PREV = track(1, "Prima");
const CUR = track(2, "Cora");
const NEXT = track(3, "Dopo");

/** Costruisce un evento pointer (MouseEvent con `pointerId` e `timeStamp`). */
function pointer(
  type: string,
  init: {
    clientX: number;
    clientY?: number;
    pointerId?: number;
    timeStamp?: number;
  },
): MouseEvent {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY ?? 0,
    button: 0,
  });
  Object.defineProperty(ev, "pointerId", { value: init.pointerId ?? 1 });
  if (init.timeStamp !== undefined) {
    Object.defineProperty(ev, "timeStamp", { value: init.timeStamp });
  }
  return ev;
}

/**
 * Trascinamento: `pointerdown` → `pointermove` → `pointerup` sul
 * contenitore del carousel. I 1000 ms fra gli eventi tengono la velocità
 * sotto la soglia del "flick": il commit dipende solo dalla distanza.
 */
function swipe(
  el: Element,
  from: number,
  to: number,
  opts: { clientY?: number; timeStep?: number } = {},
): void {
  const step = opts.timeStep ?? 1000;
  act(() => {
    el.dispatchEvent(pointer("pointerdown", { clientX: from, timeStamp: 0 }));
    el.dispatchEvent(
      pointer("pointermove", {
        clientX: to,
        clientY: opts.clientY ?? 0,
        timeStamp: step,
      }),
    );
    el.dispatchEvent(
      pointer("pointerup", {
        clientX: to,
        clientY: opts.clientY ?? 0,
        timeStamp: step * 2,
      }),
    );
  });
}

/** Contenitore del carousel (il div radice renderizzato). */
function carouselOf(renderResult: { container: HTMLElement }): HTMLElement {
  return renderResult.container.firstChild as HTMLElement;
}

describe("CoverCarousel", () => {
  it("il tap su una copertina laterale seleziona quel brano", () => {
    const onSelect = vi.fn();
    render(
      <CoverCarousel
        current={CUR}
        prev={PREV}
        next={NEXT}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(screen.getByLabelText("Vai al brano Dopo"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(NEXT);
  });

  it("trascinare a sinistra seleziona il brano successivo", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <CoverCarousel
        current={CUR}
        prev={PREV}
        next={NEXT}
        onSelect={onSelect}
      />,
    );

    swipe(carouselOf({ container }), 300, 50);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(NEXT);
  });

  it("trascinare a destra seleziona il brano precedente", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <CoverCarousel
        current={CUR}
        prev={PREV}
        next={NEXT}
        onSelect={onSelect}
      />,
    );

    swipe(carouselOf({ container }), 50, 300);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(PREV);
  });

  it("un trascinamento troppo corto non seleziona nulla", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <CoverCarousel
        current={CUR}
        prev={PREV}
        next={NEXT}
        onSelect={onSelect}
      />,
    );

    swipe(carouselOf({ container }), 300, 250);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("un gesto verticale lascia scorrere la pagina e non seleziona nulla", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <CoverCarousel
        current={CUR}
        prev={PREV}
        next={NEXT}
        onSelect={onSelect}
      />,
    );

    // Spostamento prevalentemente verticale: il carousel non interviene.
    swipe(carouselOf({ container }), 300, 290, { clientY: 200 });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("senza brano successivo lo swipe verso sinistra non seleziona nulla", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <CoverCarousel current={CUR} prev={PREV} next={null} onSelect={onSelect} />,
    );

    swipe(carouselOf({ container }), 300, 50);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("il click che segue il trascinamento non seleziona un secondo brano", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <CoverCarousel
        current={CUR}
        prev={PREV}
        next={NEXT}
        onSelect={onSelect}
      />,
    );

    swipe(carouselOf({ container }), 300, 50);
    expect(onSelect).toHaveBeenCalledTimes(1);

    // Il click residuo del gesto NON deve selezionare di nuovo.
    fireEvent.click(screen.getByLabelText("Vai al brano Dopo"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("un flick breve seleziona il brano successivo", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <CoverCarousel
        current={CUR}
        prev={PREV}
        next={NEXT}
        onSelect={onSelect}
      />,
    );

    // 20 px in 10 ms: sotto la soglia di distanza, ma velocissimo.
    swipe(carouselOf({ container }), 300, 280, { timeStep: 10 });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(NEXT);
  });

  it("dopo lo swipe il brano selezionato diventa quello centrale", () => {
    const onSelect = vi.fn();
    const { container, rerender } = render(
      <CoverCarousel
        current={CUR}
        prev={PREV}
        next={NEXT}
        onSelect={onSelect}
      />,
    );

    swipe(carouselOf({ container }), 300, 50);
    expect(onSelect).toHaveBeenCalledWith(NEXT);

    // Il padre cambia il brano in ascolto: il rail deve scorrere e la
    // copertina del brano scelto diventa quella centrale.
    rerender(
      <CoverCarousel current={NEXT} prev={CUR} next={null} onSelect={onSelect} />,
    );
    expect(screen.getByAltText("Dopo")).toBeInTheDocument();
  });

  it("durante il trascinamento le copertine seguono il dito", () => {
    const { container } = render(
      <CoverCarousel current={CUR} prev={PREV} next={NEXT} onSelect={vi.fn()} />,
    );
    const el = carouselOf({ container });

    act(() => {
      el.dispatchEvent(pointer("pointerdown", { clientX: 300, timeStamp: 0 }));
      el.dispatchEvent(pointer("pointermove", { clientX: 200, timeStamp: 2000 }));
    });

    // La copertina centrale si è spostata a sinistra (verso il basso).
    const layers = el.querySelectorAll<HTMLElement>(".cover-layer");
    expect(layers[1].style.transform).toMatch(/translateX\(-/);

    // Rilascio sotto soglia (e senza flick): il rail torna al centro.
    act(() => {
      el.dispatchEvent(pointer("pointerup", { clientX: 200, timeStamp: 4000 }));
    });
    expect(layers[1].style.transform).toContain("translateX(0%)");
  });
});
