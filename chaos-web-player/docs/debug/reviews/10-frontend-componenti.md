# Review 10 — Frontend: componenti e accessibilità

**Data**: 2026-12-05 · **Area**: `frontend/src/components/*`, `frontend/src/features/*`

## Verdetto

I componenti sono piccoli e con un solo scopo, con `trackCoverUrl` /
`audioUrl` come unici costruttori di URL. Il difetto di sicurezza era
uno solo ed è chiuso; il resto è backlog accessibilità.

## Cosa è stato fatto

- **F-14 — `href` non validato**: i link del curatore arrivano dal
  server (`curatorLinks` del manifest). Un `javascript:alert(1)` in quel
  campo sarebbe stato eseguito al clic. Ora `lib/safeUrl.ts` accetta
  solo `http:`, `https:` e path interni; l'avatar ha lo stesso
  controllo.
- `coverPath` → `coverMime` in `TrackListItem` e `CoverCarousel`: la
  cover si scarica sempre da `/api/tracks/:id/cover`.

## Aperti (backlog accessibilità, F7)

- **F-16** `role="slider"` senza `aria-orientation` e valore in
  percentuale invece che in tempo.
- **F-17** target touch sotto 44 px e `user-scalable=no` nel viewport.
- **F-18** `AboutOverlay` scramble a 25 re-render/s anche con
  `prefers-reduced-motion`.
- **F-19** `LogoMark`: `alt` e `aria-hidden` contraddittori.
- **F-11** `CoverCarousel`: effetti con dipendenze disabilitate e target
  "pending" perso.
- **F-10** `PirateDayPage` mantiene una seconda copia di
  `/playlists/pirate-day`.

## Test

`frontend/src/components/CuratorCard.test.tsx` (5 casi),
`frontend/src/lib/safeUrl.test.ts` (7 casi).
