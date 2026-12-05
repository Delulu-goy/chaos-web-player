// Chaos Radio — Test: `lib/safeUrl.ts` (F-14)
//
// I link del curatore vengono dal server: uno `javascript:` eseguirebbe
// codice al clic.

import { describe, expect, it } from "vitest";

import { safeExternalUrl, safeImageSrc } from "./safeUrl";

describe("safeExternalUrl", () => {
  it("accetta https e http", () => {
    expect(safeExternalUrl("https://open.spotify.com/artist/x")).toBe(
      "https://open.spotify.com/artist/x",
    );
    expect(safeExternalUrl("http://example.com")).toBe("http://example.com");
  });

  it("rifiuta javascript: (F-14)", () => {
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("JavaScript:alert(1)")).toBeNull();
    expect(safeExternalUrl("  javascript:alert(1)  ")).toBeNull();
  });

  it("rifiuta data: e vbscript:", () => {
    expect(safeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeExternalUrl("vbscript:msgbox(1)")).toBeNull();
  });

  it("accetta i path interni", () => {
    expect(safeExternalUrl("/api/tracks/1/cover")).toBe("/api/tracks/1/cover");
  });

  it("rifiuta i protocol-relative (possono puntare a javascript: via quirks)", () => {
    expect(safeExternalUrl("//evil.example")).toBeNull();
  });

  it("rifiuta valori non stringa o vuoti", () => {
    expect(safeExternalUrl("")).toBeNull();
    expect(safeExternalUrl("   ")).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
    expect(safeExternalUrl(undefined)).toBeNull();
    expect(safeExternalUrl(42)).toBeNull();
    expect(safeExternalUrl({})).toBeNull();
  });

  it("safeImageSrc ha le stesse regole", () => {
    expect(safeImageSrc("https://x/y.png")).toBe("https://x/y.png");
    expect(safeImageSrc("javascript:alert(1)")).toBeNull();
  });
});
