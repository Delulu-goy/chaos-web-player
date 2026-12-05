// Chaos Radio — Test: `components/CuratorCard.tsx` (F-14)
//
// Un link `javascript:` dal server non deve finire nell'`href`.

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import CuratorCard from "./CuratorCard";
import type { Curator } from "../types/api";

const base: Curator = {
  name: "DJ Skeleton",
  role: "Resident Curator",
  avatar: null,
  links: null,
};

describe("CuratorCard", () => {
  it("non renderizza nulla senza nome", () => {
    const { container } = render(<CuratorCard curator={{ ...base, name: "" }} />);
    expect(container.firstChild).toBeNull();
  });

  it("renderizza nome e ruolo", () => {
    render(<CuratorCard curator={base} />);
    expect(screen.getByText("DJ Skeleton")).toBeInTheDocument();
    expect(screen.getByText("Resident Curator")).toBeInTheDocument();
  });

  it("F-14: un link javascript: NON viene renderizzato", () => {
    render(
      <CuratorCard
        curator={{
          ...base,
          links: { spotify: "javascript:alert(1)" },
        }}
      />,
    );
    expect(screen.queryByLabelText(/su spotify/i)).toBeNull();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("un link https viene renderizzato con rel=noopener", () => {
    render(
      <CuratorCard
        curator={{
          ...base,
          links: { spotify: "https://open.spotify.com/artist/x" },
        }}
      />,
    );
    const link = screen.getByLabelText(/su spotify/i) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://open.spotify.com/artist/x");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("F-14: un avatar javascript: non viene renderizzato come src", () => {
    const { container } = render(
      <CuratorCard curator={{ ...base, avatar: "javascript:alert(1)" }} />,
    );
    expect(container.querySelector("img")).toBeNull();
  });
});
