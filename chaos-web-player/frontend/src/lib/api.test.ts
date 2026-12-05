// Chaos Radio — Test: `lib/api.ts` (F-12)
//
// Una richiesta appesa deve diventare un errore (ApiError "timeout"),
// non lasciare il caller appeso per sempre.

import { afterEach, describe, expect, it, vi } from "vitest";

import { api, ApiError, AUTH_EXPIRED_EVENT } from "./api";

describe("api", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("GET restituisce il JSON", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await api.get<{ ok: boolean }>("/health");
    expect(res.ok).toBe(true);
  });

  it("un body non-JSON su 200 → ApiError 'invalid_response'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>502</html>", { status: 200 })),
    );
    await expect(api.get("/health")).rejects.toBeInstanceOf(ApiError);
  });

  it("un body HTML su 502 → ApiError con status 502 (non un errore generico)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>502</html>", { status: 502 })),
    );
    try {
      await api.get("/health");
      throw new Error("doveva fallire");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(502);
      expect((err as ApiError).code).toBe("invalid_response");
    }
  });

  it("F-12: una richiesta appesa diventa ApiError 'timeout'", async () => {
    // Il fetch non risolve mai: senza timeout il caller resterebbe appeso.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      ),
    );

    try {
      await api.get("/health", { timeoutMs: 50 });
      throw new Error("doveva fallire");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).code).toBe("timeout");
    }
  });

  it("F-12: la rete irraggiungibile diventa ApiError 'network_error'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    try {
      await api.get("/health");
      throw new Error("doveva fallire");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).code).toBe("network_error");
    }
  });

  it("un 401 su una rotta protetta dispatcha l'evento di sessione scaduta", async () => {
    const listener = vi.fn();
    window.addEventListener(AUTH_EXPIRED_EVENT, listener);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );

    await expect(api.get("/tracks")).rejects.toBeInstanceOf(ApiError);
    expect(listener).toHaveBeenCalled();
    window.removeEventListener(AUTH_EXPIRED_EVENT, listener);
  });

  it("un 401 su una rotta PUBBLICA non dispatcha l'evento", async () => {
    const listener = vi.fn();
    window.addEventListener(AUTH_EXPIRED_EVENT, listener);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );

    await expect(api.get("/auth/me")).rejects.toBeInstanceOf(ApiError);
    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener(AUTH_EXPIRED_EVENT, listener);
  });

  it("un 204 non produce body (undefined)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
    await expect(api.delete("/favorites/1")).resolves.toBeUndefined();
  });
});
