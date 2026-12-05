// Chaos Radio — Client HTTP per i test di integrazione
//
// Riprende l'approccio del cookie jar di `scripts/smoke-test.mjs`: il
// backend autentica con un cookie httpOnly, quindi il test deve
// conservare il cookie `token` e reinviarlo a ogni richiesta.

/**
 * Cookie jar minimale: tiene solo il cookie `token`.
 * @returns {{setFromHeader: (h: string) => void, clear: () => void, header: () => string|null, has: () => boolean}}
 */
export function makeJar() {
  let token = null;
  return {
    setFromHeader(setCookieHeader) {
      if (!setCookieHeader) return;
      const m = /token=([^;]+)/.exec(setCookieHeader);
      if (m) token = m[1];
    },
    clear() {
      token = null;
    },
    header() {
      return token ? `token=${token}` : null;
    },
    has() {
      return token !== null;
    },
  };
}

/**
 * Esegue una richiesta HTTP contro l'app di test.
 * @param {string} baseUrl
 * @param {string} method
 * @param {string} urlPath
 * @param {object} [opts]
 * @param {object} [opts.body] body JSON
 * @param {object} [opts.jar] cookie jar
 * @param {object} [opts.headers] header extra
 * @param {boolean} [opts.raw] non fare il parse JSON (risposte binarie)
 * @param {number} [opts.timeoutMs]
 * @returns {Promise<{status: number, json: any, text: string, resHeaders: object, bytes: number, error?: string}>}
 */
export async function http(baseUrl, method, urlPath, opts = {}) {
  const { body, jar, headers: extraHeaders, raw = false, timeoutMs = 15000 } = opts;
  const headers = { Accept: "application/json", ...extraHeaders };
  const cookie = jar?.header();
  if (cookie) headers.Cookie = cookie;

  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: payload,
      signal: ctrl.signal,
      redirect: "manual",
    });

    const setCookies =
      typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const c of setCookies) jar?.setFromHeader(c);

    const status = res.status;
    const resHeaders = Object.fromEntries(res.headers.entries());

    if (raw) {
      const buf = Buffer.from(await res.arrayBuffer());
      return { status, json: null, text: "", resHeaders, bytes: buf.length };
    }

    const text = status === 204 ? "" : await res.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        /* body non-JSON */
      }
    }
    return { status, json, text, resHeaders };
  } catch (err) {
    return {
      status: 0,
      json: null,
      text: "",
      resHeaders: {},
      bytes: 0,
      error: err.message ?? String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
