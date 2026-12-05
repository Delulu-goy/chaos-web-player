// Chaos Radio — API client
// Wrapper su fetch con:
//  - base URL da VITE_API_URL (fallback /api per quando Vite proxy è attivo)
//  - credentials: 'include' per inviare il cookie httpOnly
//  - Content-Type JSON di default
//  - parsing errori standard dal backend ({ error, details })
//  - handler 401 globale: se la sessione è scaduta, dispatch auth:expired event
//    (l'auth store ascolta e fa logout, ProtectedRoute rimanda al login)

import { API_BASE } from "./media";

/**
 * Event dispatched quando un 401 colpisce una chiamata auth-protected.
 * L'authStore ascolta questo evento per fare logout silenzioso e far
 * redirect al login senza aspettare il prossimo render.
 */
export const AUTH_EXPIRED_EVENT = "chaos:auth-expired";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, details?: unknown) {
    super(code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type RequestInitWithJson = Omit<RequestInit, "body"> & {
  body?: unknown;
  /** Timeout in ms per questa richiesta (default: DEFAULT_TIMEOUT_MS). */
  timeoutMs?: number;
};

/**
 * Timeout di default delle richieste (ms).
 *
 * Senza timeout una richiesta appesa (rete instabile, host condiviso
 * che non risponde) lasciava lo stato "caricamento" attivo PER SEMPRE:
 * nessun errore, nessun toast, nessun retry (finding F-12).
 *
 * 20 s è abbondante per le API del backend (che rispondono in pochi
 * ms) e abbastanza corto da non sembrare un'app "appesa".
 */
export const DEFAULT_TIMEOUT_MS = 20_000;

/** Endpoint pubblici che NON triggerano auth-expired su 401. */
const PUBLIC_PATHS = ["/auth/me", "/auth/login", "/auth/register", "/auth/logout"];

function isPublicPath(path: string): boolean {
  return PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}?`));
}

async function request<T>(
  method: string,
  path: string,
  init: RequestInitWithJson = {},
): Promise<T> {
  const url = `${API_BASE}${path}`;

  const headers = new Headers(init.headers);
  if (init.body !== undefined && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  // Timeout: `AbortSignal.timeout` non è supportato ovunque (Safari
  // < 16), quindi si usa un AbortController manuale con `signal` se il
  // chiamante ne ha già passato uno.
  const { timeoutMs: requestedTimeout, ...fetchInit } = init;
  const timeoutMs = requestedTimeout ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = fetchInit.signal ?? controller.signal;

  let response: Response;
  try {
    response = await fetch(url, {
      ...fetchInit,
      method,
      credentials: "include",
      headers,
      signal,
      body:
        init.body === undefined || init.body instanceof FormData
          ? (init.body as BodyInit | undefined)
          : JSON.stringify(init.body),
    });
  } catch (err) {
    // Timeout o rete irraggiungibile: un ApiError con lo stesso
    // contratto degli altri errori (i caller fanno `instanceof ApiError`).
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(0, "timeout", { timeoutMs });
    }
    throw new ApiError(0, "network_error", err instanceof Error ? err.message : undefined);
  } finally {
    clearTimeout(timer);
  }

  // 401 globale: se non è un endpoint pubblico, dispatch evento
  if (response.status === 401 && !isPublicPath(path)) {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT));
    }
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();

  // Il body può non essere JSON: su Apache/Stellar una 502 o una pagina di
  // errore del proxy rispondono HTML. Senza questo try/catch il parse
  // lancerebbe un SyntaxError (che NON è un ApiError): i catch esistenti
  // `err instanceof ApiError` non scatterebbero e il chiamante riceverebbe
  // un errore generico invece dello status reale.
  let data: unknown = null;
  let parseFailed = false;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      parseFailed = true;
    }
  }

  if (!response.ok) {
    const err = data as { error?: string; details?: unknown } | null;
    throw new ApiError(
      response.status,
      err?.error ?? (parseFailed ? "invalid_response" : "unknown_error"),
      err?.details ?? (parseFailed ? text.slice(0, 200) : undefined),
    );
  }

  if (parseFailed) {
    // 2xx ma body non-JSON: meglio un errore esplicito che restituire null
    // e far fallire il chiamante con un errore generico e incomprensibile.
    console.warn("[api] risposta non-JSON:", text.slice(0, 200));
    throw new ApiError(response.status, "invalid_response", text.slice(0, 200));
  }

  return data as T;
}

export const api = {
  get: <T>(path: string, init?: RequestInitWithJson) =>
    request<T>("GET", path, init),
  post: <T>(path: string, body?: unknown, init?: RequestInitWithJson) =>
    request<T>("POST", path, { ...init, body }),
  put: <T>(path: string, body?: unknown, init?: RequestInitWithJson) =>
    request<T>("PUT", path, { ...init, body }),
  patch: <T>(path: string, body?: unknown, init?: RequestInitWithJson) =>
    request<T>("PATCH", path, { ...init, body }),
  delete: <T>(path: string, init?: RequestInitWithJson) =>
    request<T>("DELETE", path, init),
};

export default api;