// Chaos Radio — AppShell: layout principale con Header, contenuto scrollabile, BottomNav.
// Usato dalle pagine protette dopo il login.
//
// Layout: flex-col a tutta altezza viewport. Header e BottomNav restano
// fissi mentre solo il contenuto centrale scrolla. `overflow-hidden` sul
// root previene scroll-bounce della pagina intera in iOS PWA standalone.
//
// Header e (main + BottomNav) sono ora due righe del flex-col: il blocco
// sotto l'header è un wrapper `relative` che contiene <main> e <BottomNav>,
// così il popup "about" (absolute inset-0 dentro il wrapper) copre corpo e
// navbar senza toccare l'header.
//
// La larghezza è unica per tutto il layout: il root È la colonna (`app-col`:
// max 448px, 512px da 640px in su) e Header, <main> e BottomNav la ereditano
// come flex children, quindi hanno tutti la stessa larghezza del corpo delle
// tab. Prima il cap era applicato solo al div interno di <main>: su iPad e
// desktop header e navbar restavano a tutta larghezza mentre il corpo si
// fermava a 512px. Ora il cap vive in un solo punto (.app-col in index.css)
// e i tre blocchi non possono più divergere.

import { useCallback, useState, type ReactNode } from "react";
import Header from "./Header";
import BottomNav, { type TabKey } from "./BottomNav";
import AboutOverlay from "./AboutOverlay";

interface AppShellProps {
  children: ReactNode;
  activeTab: TabKey;
  onTabChange: (key: TabKey) => void;
  hasNotifications?: boolean;
}

export default function AppShell({
  children,
  activeTab,
  onTabChange,
  hasNotifications = false,
}: AppShellProps) {
  // Popup "about": aperto dal logo dell'header. Vive qui perché l'header
  // e la bottom nav sono figli dello stesso shell, e l'overlay deve
  // coprire la seconda ma non l'header.
  //
  // I handler sono `useCallback` perché l'overlay li usa come dipendenza
  // del suo effect (Escape + focus): senza identità stabile l'effect
  // girerebbe a ogni render e il focus tornerebbe al logo per poi
  // ripartire da CLOSE.
  const [aboutOpen, setAboutOpen] = useState(false);
  const openAbout = useCallback(() => setAboutOpen(true), []);
  const closeAbout = useCallback(() => setAboutOpen(false), []);

  return (
    <div className="app-col flex h-[100dvh] flex-col overflow-hidden bg-chaos-surface font-mono text-white">
      <Header onLogoClick={openAbout} />

      {/* Wrapper di main + bottom nav: è il containing block dell'overlay
          "about", che con `absolute inset-0` copre esattamente questa zona
          (corpo e navbar) lasciando visibile l'header.

          Senza questo wrapper l'overlay dovrebbe essere `fixed` (e
          coprirebbe anche l'header) oppure misurare l'altezza dell'header
          per posizionarsi sotto — che è fragile, perché l'header cambia
          altezza con la riga di sessione (presente solo se l'utente è
          loggato). */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <main className="flex-1 overflow-y-auto">
          {/* Solo il padding orizzontale: il cap di larghezza sta sul root. */}
          <div className="flex flex-col px-4 pb-content-safe pt-6 sm:px-6">
            {children}
          </div>
        </main>
        <BottomNav
          activeTab={activeTab}
          onTabChange={onTabChange}
          hasNotifications={hasNotifications}
        />

        {aboutOpen && <AboutOverlay onClose={closeAbout} />}
      </div>
    </div>
  );
}