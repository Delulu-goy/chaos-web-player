# Review 04 — Backend: DTO, path e streaming

**Data**: 2026-12-05 · **Area**: `backend/src/routes/tracks.routes.js`, `backend/src/lib/pirateDay.js`, `backend/src/lib/paths.js`

## Verdetto

Il DTO del brano esponeva i path **assoluti** del filesystem del server
(`/home/<user>/radio.chaosroom.online/.../private/audio/...`): il client
non ne ha bisogno e l'informazione non è innocua (utente cPanel, struttura
del deploy). E lo stream serviva il path del DB **senza controllo di
contenimento**: una riga corrotta o modificata a mano faceva servire
qualsiasi file del server.

## Cosa è stato fatto

- **DTO unico**: `toTrackDto` toglie `filePath` e `coverPath` ed espone
  `coverMime` (il MIME type). Il frontend scarica comunque la cover da
  `/api/tracks/:id/cover`: non serviva il path.
- **Contenimento**: lo stream richiede `isPathInside(musicDir(), path)`,
  la cover `isPathInside(coversDir(), path)`. Fuori → **404** (non 403:
  un 403 confermerebbe che il brano esiste).
- **Stesso DTO ovunque**: `GET /api/tracks` e `GET /api/tracks/:id`
  restituiscono la stessa forma (prima il singolo brano era grezzo:
  senza `favoriteable`, con i path).
- **Contratto API bumped a 2**: il bundle vecchio che legge
  `coverPath` riceve `undefined` → il version guard fa ricaricare il
  bundle nuovo.

## Rischi residui

- `GET /api/tracks` scarica la libreria intera a ogni sync: con 250+
  brani sono ~100 KB per richiesta ogni 60 s. Accettabile, ma da
  misurare (F7).
- Il predicato "brano del Pirate Day" usa due criteri (per path e per
  dati): sono complementari, non equivalenti. Il criterio per path
  richiede che `PIRATE_DAY_DIR` sia la stessa cartella per l'app e per
  lo scanner — in produzione va messa **assoluta** nelle env var
  (vedi `.env.example`).

## Test

`backend/test/unit/pirateDay.test.mjs`, `backend/test/unit/paths.test.mjs`,
`backend/test/integration/tracks.test.mjs`.
