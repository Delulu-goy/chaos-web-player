// Chaos Radio — Test: `store/notificationsStore.ts`
//
// F-03: il polling (che ricarica la pagina 0) non deve far duplicare le
// righe quando l'utente preme "CARICA ALTRE".

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({
  AUTH_EXPIRED_EVENT: "chaos:auth-expired",
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { api } from "../lib/api";
import { useNotificationsStore } from "./notificationsStore";
import type { NotificationItem } from "../types/api";

function item(id: number): NotificationItem {
  return {
    id,
    title: `T${id}`,
    body: "B",
    kind: "CUSTOM",
    createdAt: "2026-01-01T00:00:00.000Z",
    read: false,
    readAt: null,
    meta: null,
  };
}

function page(items: NotificationItem[], pageIndex: number, total = 40) {
  return {
    items,
    total,
    page: pageIndex,
    limit: 20,
    unreadCount: items.length,
  };
}

describe("notificationsStore", () => {
  beforeEach(() => {
    useNotificationsStore.getState().reset();
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
  });

  it("fetch() della prima pagina popola items e total", async () => {
    vi.mocked(api.get).mockResolvedValue(page([item(1), item(2)], 0, 2));
    await useNotificationsStore.getState().fetch();
    expect(useNotificationsStore.getState().items).toHaveLength(2);
    expect(useNotificationsStore.getState().total).toBe(2);
    expect(useNotificationsStore.getState().page).toBe(0);
  });

  it("loadMore() carica la pagina 1 e la concatena", async () => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path.includes("page=0")) return page([item(1), item(2)], 0, 40);
      return page([item(3), item(4)], 1, 40);
    });
    await useNotificationsStore.getState().fetch();
    await useNotificationsStore.getState().loadMore();
    expect(useNotificationsStore.getState().items).toHaveLength(4);
    expect(useNotificationsStore.getState().page).toBe(1);
  });

  it("F-03: il polling NON azzera la pagina e NON duplica le righe", async () => {
    const p0 = [item(1), item(2)];
    const p1 = [item(3), item(4)];
    vi.mocked(api.get).mockImplementation(async (path: string) =>
      path.includes("page=0") ? page(p0, 0, 40) : page(p1, 1, 40),
    );

    await useNotificationsStore.getState().fetch(); // pagina 0
    await useNotificationsStore.getState().loadMore(); // pagina 1
    expect(useNotificationsStore.getState().items).toHaveLength(4);
    expect(useNotificationsStore.getState().page).toBe(1);

    // Polling: ricarica la pagina 0.
    await useNotificationsStore.getState().fetch();
    expect(
      useNotificationsStore.getState().page,
      "il polling non deve azzerare la pagina caricata",
    ).toBe(1);
    expect(
      useNotificationsStore.getState().items,
      "il polling non deve duplicare le righe",
    ).toHaveLength(4);

    // E "CARICA ALTRE" non deve ricaricare la pagina 1 già in lista.
    await useNotificationsStore.getState().loadMore();
    const ids = useNotificationsStore.getState().items.map((i) => i.id);
    expect(new Set(ids).size, "nessun id duplicato: " + ids.join(",")).toBe(ids.length);
  });

  it("F-03: il polling con una notifica nuova non perde le pagine già caricate", async () => {
    vi.mocked(api.get).mockImplementation(async (path: string) =>
      path.includes("page=0")
        ? page([item(99), item(1), item(2)], 0, 40)
        : page([item(3), item(4)], 1, 40),
    );
    await useNotificationsStore.getState().fetch();
    await useNotificationsStore.getState().loadMore();
    // Polling: arriva una notifica nuova in testa alla pagina 0.
    await useNotificationsStore.getState().fetch();
    const ids = useNotificationsStore.getState().items.map((i) => i.id);
    expect(ids).toContain(99);
    expect(ids).toContain(3);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("reset() svuota tutto", async () => {
    vi.mocked(api.get).mockResolvedValue(page([item(1)], 0, 1));
    await useNotificationsStore.getState().fetch();
    useNotificationsStore.getState().reset();
    const s = useNotificationsStore.getState();
    expect(s.items).toHaveLength(0);
    expect(s.total).toBe(0);
    expect(s.unreadCount).toBe(0);
  });
});
