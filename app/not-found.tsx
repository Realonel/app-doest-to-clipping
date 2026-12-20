import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/Logo";

export default function NotFound() {
  return (
    <>
      <header className="studio-header">
        <div className="shell studio-header-inner">
          <Logo />
        </div>
      </header>
      <main className="studio-main">
        <div className="shell">
          <div className="missing-panel">
            <span className="missing-code">404</span>
            <p className="eyebrow">OFF THE CUTTING TABLE</p>
            <h1>THIS PAGE ISN&apos;T HERE.</h1>
            <p>The link may be mistyped, or the page has moved. Head back to the studio and paste a video link.</p>
            <Link href="/" className="btn btn-primary">
              Back to Snipwave <ArrowUpRight size={20} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </main>
    </>
  );
}
