// Chaos Radio — Shared API types
// Risppecchiano i model Prisma del backend (vedi backend/README.md →
// "Endpoint API" → "Contratto Track").

export type ID = number;

export interface User {
  id: ID;
  email: string;
  displayName: string | null;
  createdAt: string;
}

export interface AuthResponse {
  user: User;
}

export interface Track {
  id: ID;
  filePath: string;
  title: string;
  artist: string;
  year: number | null;
  genres: string[] | null;
  durationSeconds: number | null;
  coverPath: string | null;
  addedAt: string;
  /**
   * False se il brano NON è preferitabile (brani del Pirate Day,
   * invariante I3). Il backend lo calcola con lo stesso predicato del
   * guard 403 di POST /api/favorites: la UI non può quindi mostrare un
   * cuore che il server rifiuterebbe.
   *
   * `undefined` = preferitabile (payload di un backend non aggiornato:
   * in quel caso valgono le regole contestuali, es. la lista Pirate Day).
   */
  favoriteable?: boolean;
}

/**
 * Provenienza della coda del player.
 *
 * - "show-list"  → la coda è la show list (brani della libreria).
 * - "pirate-day" → la coda è l'edizione Pirate Day corrente.
 *
 * La coda è SEMPRE una delle due (invariante I5): mai una miscela. Lo
 * shuffle non cambia questa regola: mescola i brani già in coda, non
 * unisce le due liste.
 */
export type QueueSource = "show-list" | "pirate-day";

export interface ShowListResponse {
  title: string;
  items: Track[];
}

export interface CuratorLinks {
  spotify?: string;
  youtube?: string;
  soundcloud?: string;
  instagram?: string;
}

export interface Curator {
  name: string | null;
  role: string | null;
  avatar: string | null;
  links: CuratorLinks | null;
}

export interface PirateDayResponse {
  title: string;
  curator: Curator;
  description: string | null;
  startsAt: string | null;
  endsAt: string | null;
  items: Track[];
}

/**
 * Origine della notifica (corrisponde all'enum `NotificationKind` del backend).
 * - NEW_TRACKS: nuovi brani entrati nella show list (cron scan.js)
 * - PIRATE_DAY: nuova edizione Pirate Day (cron pirate-day.js)
 * - CUSTOM: creata a mano via POST /api/notifications
 */
export type NotificationKind = "NEW_TRACKS" | "PIRATE_DAY" | "CUSTOM";

export interface NotificationItem {
  id: ID;
  /** Intestazione sintetica (opzionale). */
  title: string | null;
  body: string;
  kind: NotificationKind;
  createdAt: string;
  /** True se l'utente ha già visto la notifica (visita della pagina). */
  read: boolean;
  /** Quando l'utente l'ha vista (null se non letta). */
  readAt: string | null;
  /** Dati strutturati (brani, edizione, slug…): forma libera. */
  meta: unknown | null;
}

/** Risposta di GET /api/notifications (storico paginato). */
export interface NotificationsResponse {
  items: NotificationItem[];
  total: number;
  page: number;
  limit: number;
  unreadCount: number;
}

export type ApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "validation"
  | "conflict"
  | "rate_limited"
  | "internal"
  | "unknown_error";