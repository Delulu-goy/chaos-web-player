# Review 08 — Frontend: store e stato globale

**Data**: 2026-12-05 · **Area**: `frontend/src/store/*`

## Verdetto

I 7 store Zustand sono la parte meglio progettata del frontend: unica
fonte di verità per player, preferiti, notifiche, libreria e auth,
con invarianti espliciti nei commenti. I difetti erano di **corsa**
(stale write) e di **stato che sopravvive al logout**.

## Cosa è stato fatto

- **F-04 — refetch che cancella un toggle**: `favoritesStore.fetch()`
  sovrascriveva `items`/`favoriteIds`. Se un refetch partiva prima di
  un toggle e arrivava dopo, il cuore spariva (la richiesta al server
  era già stata fatta → stato locale e server in disaccordo). Ora i
  toggle in corso vengono tenuti e il risultato del fetch viene
  **mergiato** sopra.
- **F-03 — polling che duplica righe**: il refresh della pagina 0
  azzerava il puntatore di pagina → "CARICA ALTRE" ricaricava la
  pagina 1 già in lista → righe e chiavi React duplicate. Ora `page` è
  la pagina **più alta** caricata e il merge è per ID, non per indice
  (con una notifica nuova in testa la slicing per indice lasciava un
  buco).
- **F-01/F-08 — riproduzione non richiesta**: `setQueue` accendeva
  `isPlaying`. Al login il motore audio chiamava `play()` senza
  interazione → il browser lo bloccava → toast "Autoplay bloccato" e
  niente musica. Ora `setQueue` **non** tocca lo stato di riproduzione:
  `playTrack` (azione esplicita) sì.
- **F-06/F-09 — logout**: le notifiche del vecchio utente restavano
  visibili e la coda restava in localStorage (la persistenza è
  throttled a 3 s: il flush scriveva la coda vecchia **dopo** il
  logout). Ora il logout azzera player, notifiche, preferiti e
  libreria, e chiama `persist.clearStorage()`.
- **F-05 — modalità legacy**: senza token di revisione i preferiti non
  venivano **mai** ricaricati. Ora c'è un'impronta del contenuto della
  libreria che fa da token in legacy.

## Rischi residui

- `libraryStore` e `favoritesStore` tengono stato di modulo (generation
  counter, pending toggles) **fuori** dallo store: non sono serializzati
  (corretto) ma rendono i test un po' più delicati.
- `playerStore` persiste in localStorage senza namespace per utente:
  dopo il logout il dato viene rimosso, ma un crash prima del logout
  lascia la coda sul disco (è il comportamento voluto: si ritrova la
  coda dopo un reload).

## Test

`frontend/src/store/*.test.ts` (16 casi su 4 store).
