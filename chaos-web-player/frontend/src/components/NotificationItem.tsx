// Chaos Radio — NotificationItem
// Riga di una notifica: data e ora, pallino letto/non-letto, titolo e body.
//
// Il titolo si mostra SOLO per le notifiche custom: nelle automatiche
// (`NEW_TRACKS`, `PIRATE_DAY`) è ridondante, perché il body lo contiene
// già ("3 nuovi brani in Show List: …", "Pirate Day #25 is on the air").
// Per queste resta quindi solo la riga data + chip e il body.
//
// La notifica NON è cliccabile: lo stato "letto" dipende solo dalla
// visita alla pagina notifiche (vedi `markAllRead` nello store).

import { formatDateTime } from "../lib/format";
import { renderRichText } from "../lib/richText";
import type {
  NotificationItem as NotificationItemType,
  NotificationKind,
} from "../types/api";

/** Etichetta leggibile per l'origine della notifica. */
const KIND_LABEL: Record<NotificationKind, string | null> = {
  NEW_TRACKS: "NUOVI BRANI",
  PIRATE_DAY: "PIRATE DAY",
  CUSTOM: null,
};

interface NotificationItemProps {
  notification: NotificationItemType;
}

export default function NotificationItem({ notification }: NotificationItemProps) {
  const { title, body, kind, createdAt, read } = notification;
  const kindLabel = KIND_LABEL[kind] ?? null;
  // Il titolo è mostrato solo per le custom (unica intestazione): per
  // NEW_TRACKS e PIRATE_DAY è contenuto nel body, quindi si omette.
  const showTitle = kind === "CUSTOM" && Boolean(title);

  return (
    <article
      className="block w-full border-b border-white/10 py-6 text-left"
      style={{ opacity: read ? 0.6 : 1 }}
    >
      <div
        className="flex items-center gap-3 text-sm"
        style={{ color: read ? "rgba(255,255,255,0.4)" : "#FF5A1F" }}
      >
        <span
          className="inline-block h-3 w-3 rounded-full"
          style={{
            backgroundColor: read ? "rgba(255,255,255,0.4)" : "#FF5A1F",
          }}
        />
        {formatDateTime(createdAt)}
        {kindLabel && (
          <span
            className="border border-current px-2 py-0.5 text-[10px] tracking-widest"
            style={{ color: read ? "rgba(255,255,255,0.4)" : "#FF5A1F" }}
          >
            {kindLabel}
          </span>
        )}
      </div>

      {showTitle && (
        <h2
          className="mt-3 text-base"
          style={{ color: read ? "rgba(255,255,255,0.4)" : "#ffffff" }}
        >
          {title}
        </h2>
      )}

      <p
        className={`text-sm leading-[0.95rem] ${showTitle ? "mt-2" : "mt-3"}`}
        style={{ color: read ? "rgba(255,255,255,0.4)" : "rgba(255,255,255,0.7)" }}
      >
        {renderRichText(body)}
      </p>
    </article>
  );
}
