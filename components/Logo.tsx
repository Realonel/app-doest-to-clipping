import Link from "next/link";

export function Logo({ inverted = false, href = "/" }: { inverted?: boolean; href?: string }) {
  return (
    <Link href={href} className={`logo ${inverted ? "logo--inverted" : ""}`} aria-label="Snipwave home">
      <span className="logo-mark" aria-hidden="true">
        <svg viewBox="0 0 36 36" role="presentation">
          <path d="M5 8h15l-5.4 8H27l-3.2 4.8H11l5.4-8H3.8L5 8Z" fill="currentColor" />
          <path d="M14 22h17l-2.4 6H12l2-6Z" fill="currentColor" opacity="0.55" />
        </svg>
      </span>
      <span className="logo-word">SNIPWAVE</span>
    </Link>
  );
}
