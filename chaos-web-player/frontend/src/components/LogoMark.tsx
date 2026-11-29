// Chaos Radio — Logo riusato in Header e Login (immagine chaos-logo.png)
// Animazione di rotazione lenta continua per dare il senso "live radio".
//
// Con `glitch` il logo viene triplicato: la base più due copie rosso e
// ciano sovrapposte (mix-blend-mode: screen) con fette animate. Serve al
// popup "about", dove il logo è il pezzo forte del trattamento glitch.

interface LogoMarkProps {
  size?: number;
  className?: string;
  /** Copie RGB sovrapposte: effetto glitch. */
  glitch?: boolean;
}

export default function LogoMark({
  size = 36,
  className = "",
  glitch = false,
}: LogoMarkProps) {
  const base = (
    <img
      src="/chaos-logo.png"
      alt="Chaos Radio"
      width={size}
      height={size}
      aria-hidden="true"
      className={`animate-spin-slow ${className}`}
    />
  );

  if (!glitch) return base;

  // I layer RGB sono wrapper: il glitch (clip + offset) sta sul wrapper,
  // l'immagine dentro continua a ruotare come la base, così i due canali
  // restano allineati.
  const copy = (extra: string) => (
    <span className={extra}>
      <img
        src="/chaos-logo.png"
        alt=""
        width={size}
        height={size}
        aria-hidden="true"
        className="animate-spin-slow"
      />
    </span>
  );

  return (
    <span className="glitch-img">
      {base}
      {copy("glitch-img__r")}
      {copy("glitch-img__c")}
    </span>
  );
}
