// Chaos Radio — PlaylistPage
// Titolo "SHOW LIST" — la playlist principale della radio.
// I brani arrivano dal `libraryStore`, che è l'unica fonte di verità:
// la show list viene scaricata una volta sola e tenuta allineata con il
// server (polling del token di revisione + refetch su focus). I brani
// del Pirate Day non devono mai comparire qui (invariante I1): lo
// garantisce il backend, che li filtra dalla playlist.
// Click su un brano → avvia la riproduzione (vai al player).

import { useNavigate } from "react-router-dom";
import AppShell from "../../components/AppShell";
import type { TabKey } from "../../components/BottomNav";
import LoadingView from "../../components/ui/LoadingView";
import EmptyState from "../../components/ui/EmptyState";
import TrackListItem from "../../components/TrackListItem";
import { usePlayerStore } from "../../store/playerStore";
import { useNotificationsStore } from "../../store/notificationsStore";
import { useLibraryStore } from "../../store/libraryStore";
import type { Track } from "../../types/api";

export default function PlaylistPage() {
  const navigate = useNavigate();
  const unread = useNotificationsStore((s) => s.unreadCount);
  const onTabChange = (k: TabKey) => navigate(`/${k}`);

  const items = useLibraryStore((s) => s.showList);
  const isLoaded = useLibraryStore((s) => s.isLoaded);
  const error = useLibraryStore((s) => s.error);
  const syncLibrary = useLibraryStore((s) => s.sync);

  const handlePlay = (track: Track) => {
    if (items.length === 0) return;
    // La coda è la show list: mai una miscela con il pirate day.
    usePlayerStore.getState().playTrack(track, items, "show-list");
    navigate("/player");
  };

  return (
    <AppShell
      activeTab="playlist"
      onTabChange={onTabChange}
      hasNotifications={unread > 0}
    >
      <h1 className="text-2xl">SHOW LIST</h1>

      {!isLoaded && !error && <LoadingView />}

      {error && !isLoaded && (
        <div className="mt-8">
          <EmptyState
            variant="error"
            title="Errore"
            message={error}
            action={{ label: "Riprova", onClick: () => void syncLibrary() }}
          />
        </div>
      )}

      {isLoaded && items.length === 0 && (
        <div className="mt-8">
          <EmptyState
            variant="empty"
            title="Playlist vuota"
            message="Nessun brano disponibile al momento. Torna più tardi."
          />
        </div>
      )}

      {items.length > 0 && (
        <ul className="mt-6 flex flex-col gap-6">
          {items.map((track) => (
            <li key={track.id}>
              <TrackListItem
                track={track}
                onPlay={handlePlay}
                highlightPlaying
              />
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
