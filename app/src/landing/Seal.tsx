/**
 * Sealbook's mark: a four-point seal in polished chrome, drawn in SVG.
 * Facets catch a moving highlight so it reads as metal, not as a flat icon.
 */
export function Seal({ size = 22, spin = false }: { size?: number; spin?: boolean }) {
  const id = `seal-${size}-${spin ? "s" : "n"}`;
  return (
    <svg className={spin ? "seal spin" : "seal"} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-a`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0b0d0f" />
          <stop offset="0.45" stopColor="#5d6a6f" />
          <stop offset="0.5" stopColor="#e9fffb" />
          <stop offset="0.56" stopColor="#3b4448" />
          <stop offset="1" stopColor="#0b0d0f" />
        </linearGradient>
        <linearGradient id={`${id}-b`} x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1a1f22" />
          <stop offset="0.5" stopColor="#9bfed8" />
          <stop offset="1" stopColor="#111416" />
        </linearGradient>
      </defs>
      <path d="M50 2 C53 36 64 47 98 50 C64 53 53 64 50 98 C47 64 36 53 2 50 C36 47 47 36 50 2 Z" fill={`url(#${id}-a)`} />
      <path d="M50 18 C52 41 59 48 82 50 C59 52 52 59 50 82 C48 59 41 52 18 50 C41 48 48 41 50 18 Z" fill={`url(#${id}-b)`} opacity="0.55" />
      <circle cx="50" cy="50" r="2.4" fill="#f4fffd" />
    </svg>
  );
}
