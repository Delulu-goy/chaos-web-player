// Chaos Radio — AppShell: layout principale con Header, contenuto scrollabile, BottomNav.
// Usato dalle pagine protette dopo il login.
//
// Layout: flex-col a tutta altezza viewport. Header e BottomNav sono flex siblings
// di <main> che ha overflow-y-auto → Header e BottomNav restano fissi mentre solo
// il contenuto centrale scrolla. `overflow-hidden` sul root previene scroll-bounce
// della pagina intera in iOS PWA standalone.
//
// La larghezza è unica per tutto il layout: il root È la colonna (`app-col`:
// max 448px, 512px da 640px in su) e Header, <main> e BottomNav la ereditano
// come flex children, quindi hanno tutti la stessa larghezza del corpo delle
// tab. Prima il cap era applicato solo al div interno di <main>: su iPad e
// desktop header e navbar restavano a tutta larghezza mentre il corpo si
// fermava a 512px. Ora il cap vive in un solo punto (.app-col in index.css)
// e i tre blocchi non possono più divergere.

import type { ReactNode } from "react";
import Header from "./Header";
import BottomNav, { type TabKey } from "./BottomNav";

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
  return (
    <div className="app-col flex h-[100dvh] flex-col overflow-hidden bg-chaos-surface font-mono text-white">
      <Header />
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
    </div>
  );
}