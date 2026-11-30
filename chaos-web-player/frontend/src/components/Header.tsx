// Chaos Radio — Header riusato in tutte le pagine protette.
// Due righe, come nel riferimento:
//
//   riga 1 → sx: logo + "CHAOS RADIO" | dx: "ON AIR" + pallino lampeggiante
//   riga 2 → sx: "logged as <username>" | dx: link di logout
//
// La riga 2 nasce da una separazione grigia (filetto bianco/10) e sparisce
// del tutto se non c'è un utente loggato.
//
// L'username non sta più accanto al pallino: il pallino segnala la
// trasmissione ("ON AIR"), l'identità sta nella riga 2. Il campo usato è il
// displayName, come nella versione precedente.
//
// Il padding con safe-area-inset-top resta solo sulla riga 1: applicarlo
// all'header intero spingerebbe anche la riga 2 sotto il notch di iOS.
//
// Il logo è cliccabile (prop `onLogoClick`): apre il popup "about" che
// copre tutto sotto l'header. Senza la prop resta un'immagine decorativa.

import { useNavigate } from "react-router-dom";
import LogoMark from "./LogoMark";
import { useAuthStore } from "../store/authStore";

interface HeaderProps {
  className?: string;
  /**
   * Se passata, il logo diventa un bottone che apre il popup "about".
   * Se omessa, il logo resta decorativo (stato di default: l'header
   * è usato anche fuori dal contesto protetto).
   */
  onLogoClick?: () => void;
}

export default function Header({ className = "", onLogoClick }: HeaderProps) {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  // Username mostrato all'utente: displayName se impostato, altrimenti email.
  const username = user?.displayName || user?.email || "";

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <header
      className={`flex shrink-0 flex-col border-b border-white/10 bg-chaos-black ${className}`}
    >
      {/* Riga 1 — logo e nome a sinistra, "ON AIR" e pallino a destra. */}
      <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+1rem)] sm:px-6">
        <div className="flex shrink-0 items-center gap-3">
          {onLogoClick ? (
            <button
              type="button"
              onClick={onLogoClick}
              aria-label="Informazioni su Chaos Radio"
              className="shrink-0 transition-opacity hover:opacity-70 focus:outline-none focus-visible:opacity-70"
            >
              <LogoMark size={36} />
            </button>
          ) : (
            <LogoMark size={36} />
          )}
          <span className="text-lg font-bold tracking-tight sm:text-xl">
            CHAOS RADIO
          </span>
        </div>

        <div
          className="flex shrink-0 items-center gap-2 text-sm"
          style={{ color: "#FF5A1F" }}
          aria-label="In onda"
        >
          <span className="text-xs uppercase tracking-wide">ON AIR</span>
          <span
            className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
            style={{ backgroundColor: "#FF5A1F" }}
            aria-hidden="true"
          />
        </div>
      </div>

      {/* Riga 2 — filetto grigio + sessione: username a sinistra, logout a destra.

          I tre grigi sono campionati dal mock di riferimento (pixel più
          chiari di ogni testo, che coincidono con il colore nominale):
            "logged as"   -> 60  = bianco al 20%  (#3D3D3D su #0d0d0d)
            username      -> 105 = bianco al 40%  (#6E6E6E su #0d0d0d)
            "logout"      -> 94  = bianco al 35%  (#626262 su #0d0d0d)
          L'etichetta resta quindi nettamente più spenta del nome utente. */}
      {username && (
        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-4 py-2 text-xs sm:px-6">
          <span className="min-w-0 flex-1 truncate">
            <span className="text-white/20">{"logged as "}</span>
            <span className="text-white/40">{username}</span>
          </span>
          <button
            type="button"
            onClick={handleLogout}
            className="shrink-0 underline underline-offset-2 text-white/35 transition-colors hover:text-white/80 focus:outline-none focus-visible:text-white"
          >
            logout
          </button>
        </div>
      )}
    </header>
  );
}
