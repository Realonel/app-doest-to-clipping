import {
  ArrowDown,
  ArrowUpRight,
  Captions,
  Check,
  Crop,
  Film,
  Gauge,
  MonitorPlay,
  Scissors,
  Smartphone,
  Sparkles,
  Zap,
} from "lucide-react";
import { LaunchForm } from "@/components/LaunchForm";
import { Logo } from "@/components/Logo";

const SIGNALS = [
  {
    n: "01",
    name: "Hook strength",
    weight: "30%",
    value: 92,
    copy: "Does the first line stop a thumb? Questions, numbers, pattern interrupts and direct address all earn points.",
    color: "lime",
  },
  {
    n: "02",
    name: "Energy lift",
    weight: "25%",
    value: 84,
    copy: "We compare loudness and delivery with the rest of the video. Laugh cues and exclamation marks count too.",
    color: "coral",
  },
  {
    n: "03",
    name: "Payoff",
    weight: "25%",
    value: 88,
    copy: "Great clips land a point. We look for turns, concrete details, punchlines and repeated topic words.",
    color: "sky",
  },
  {
    n: "04",
    name: "Pacing",
    weight: "20%",
    value: 79,
    copy: "Tight, complete thoughts with no dead air — helped along when a visual scene change lands on the opening.",
    color: "paper",
  },
];

const TICKER_ITEMS = [
  "HOOKS",
  "LAUGHS",
  "HOT TAKES",
  "PUNCHLINES",
  "QUESTIONS",
  "PATTERN INTERRUPTS",
  "PAYOFFS",
  "GOOD IDEAS",
];

function Ticker() {
  return (
    <div className="ticker" aria-hidden="true">
      <div className="ticker-track">
        {TICKER_ITEMS.map((item) => (
          <span className="ticker-item" key={item}>
            {item}
            <Sparkles size={22} strokeWidth={2.4} />
          </span>
        ))}
      </div>
    </div>
  );
}

function SiteHeader() {
  return (
    <header className="site-header">
      <div className="shell site-header-inner">
        <Logo />
        <nav className="site-nav" aria-label="Main">
          <a href="#how">How it works</a>
          <a href="#signals">The signals</a>
          <a href="#formats">Formats</a>
        </nav>
        <a className="btn btn-ink btn-sm header-cta" href="#clip">
          Clip a video <ArrowDown size={18} aria-hidden="true" />
        </a>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="hero">
      <div className="shell hero-grid">
        <div className="hero-copy">
          <p className="eyebrow">
            <span className="live-dot" aria-hidden="true" />
            YOUTUBE → TEN READY-TO-POST CLIPS
          </p>
          <h1 className="hero-title">
            <span>ONE LINK.</span>
            <span className="hl-wrap">
              <mark className="hl">TEN MOMENTS</mark>
            </span>
            <span>WORTH CLIPPING.</span>
          </h1>
          <p className="hero-lede">
            Paste a YouTube link. Snipwave finds the hooks, laughs and punchlines, then cuts up to ten captioned
            clips in English, Hindi or Hinglish — in vertical or widescreen, ready to post.
          </p>
          <div id="clip" className="hero-launch">
            <LaunchForm />
          </div>
          <ul className="trust-row" aria-label="What you get">
            <li>
              <Check size={16} aria-hidden="true" /> Built-in signal engine
            </li>
            <li>
              <Check size={16} aria-hidden="true" /> No account or API key
            </li>
            <li>
              <Check size={16} aria-hidden="true" /> Files stay on this machine
            </li>
          </ul>
        </div>

        <div className="hero-stage" aria-label="Sample Snipwave clip preview">
          <div className="stage-shape stage-shape--lime" aria-hidden="true" />
          <div className="stage-shape stage-shape--coral" aria-hidden="true" />
          <div className="stage-shape stage-shape--ink" aria-hidden="true" />
          <div className="stage-caption" aria-hidden="true">
            <span>CUTTING TABLE</span>
            <span>№ 001</span>
          </div>

          <div className="sample-phone">
            <div className="sample-phone-screen">
              <video
                src="/demo/sample-vertical.mp4"
                poster="/demo/sample-vertical.jpg"
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                aria-label="Sample vertical clip with burned-in captions"
              />
            </div>
            <span className="phone-notch" aria-hidden="true" />
          </div>

          <div className="chip chip-score">
            <span className="chip-label">Virality</span>
            <span className="chip-value">
              94<small>/100</small>
            </span>
          </div>
          <div className="chip chip-time">
            <Scissors size={18} aria-hidden="true" />
            <span>00:42 → 01:07</span>
          </div>
          <div className="chip chip-formats">
            <Smartphone size={17} aria-hidden="true" />
            <span>9:16</span>
            <i aria-hidden="true" />
            <MonitorPlay size={18} aria-hidden="true" />
            <span>16:9</span>
          </div>
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section id="how" className="section how">
      <div className="shell">
        <div className="section-lead">
          <p className="eyebrow">HOW IT WORKS</p>
          <h2 className="section-title">FROM ONE LINK TO A POSTING SCHEDULE.</h2>
          <p className="section-copy">
            No timeline scrubbing, no guessing where the good part starts. Snipwave reads the whole video so you
            only have to watch the best bits.
          </p>
        </div>

        <ol className="how-grid">
          <li className="how-card how-card--paper">
            <div className="how-card-top">
              <span className="how-num">01</span>
              <span className="how-icon">
                <ArrowUpRight size={26} aria-hidden="true" />
              </span>
            </div>
            <h3>Drop the link.</h3>
            <p>
              Paste a YouTube video, a Short, or a youtu.be link. No editing settings, no file wrangling. If
              YouTube blocks the server, upload the video file right there and keep going.
            </p>
            <span className="how-foot">youtube.com · youtu.be · Shorts · upload</span>
          </li>

          <li className="how-card how-card--ink">
            <div className="how-card-top">
              <span className="how-num">02</span>
              <span className="how-icon">
                <Gauge size={26} aria-hidden="true" />
              </span>
            </div>
            <h3>We read the room.</h3>
            <p>
              Local speech recognition finds every word, then our signal engine weighs each complete thought on
              hook strength, energy lift, payoff and pacing. Non-overlapping cuts only, ranked by score.
            </p>
            <span className="how-foot">4 signals · 1 score · 0 API keys</span>
          </li>

          <li className="how-card how-card--lime">
            <div className="how-card-top">
              <span className="how-num">03</span>
              <span className="how-icon">
                <Scissors size={26} aria-hidden="true" />
              </span>
            </div>
            <h3>Post the best bits.</h3>
            <p>
              Pick 2–15 clips, a caption language (English, Hindi or Hinglish), one output format and what text
              appears on screen — title + captions, captions only, title only, or nothing. Each moment is rendered
              once. Preview in the studio, download one clip, or grab the whole set as a ZIP.
            </p>
            <span className="how-foot">2 formats · optional on-screen text · one click</span>
          </li>
        </ol>
      </div>
    </section>
  );
}

function Signals() {
  return (
    <section id="signals" className="signals">
      <div className="shell signals-grid">
        <div className="signals-copy">
          <p className="eyebrow eyebrow--lime">THE BUILT-IN SIGNAL ENGINE</p>
          <h2 className="section-title section-title--light">
            NOT A RANDOM
            <br />
            CUTTER.
          </h2>
          <p className="section-copy section-copy--light">
            Every cut comes with its score and the reasons behind it. Nothing is a black box, and no clip is
            allowed to overlap another — so your ten clips are ten separate chances to land.
          </p>
          <ul className="signal-points">
            <li>
              <Check size={18} aria-hidden="true" /> Complete thoughts, never mid-sentence cuts
            </li>
            <li>
              <Check size={18} aria-hidden="true" /> Scored against the rest of the same video
            </li>
            <li>
              <Check size={18} aria-hidden="true" /> Music and silent videos fall back to audio and scene peaks
            </li>
          </ul>
        </div>

        <div className="signal-board" role="table" aria-label="Example signal weights and scores">
          <div className="signal-board-head" role="row">
            <span role="columnheader">Signal</span>
            <span role="columnheader">Weight</span>
            <span role="columnheader">Example score</span>
          </div>
          {SIGNALS.map((s) => (
            <div className="signal-row" role="row" key={s.n}>
              <div className="signal-row-main" role="cell">
                <span className="signal-n">{s.n}</span>
                <div className="signal-name-wrap">
                  <span className="signal-name">{s.name}</span>
                  <span className="signal-desc">{s.copy}</span>
                </div>
              </div>
              <span className="signal-weight" role="cell">
                {s.weight}
              </span>
              <div className="signal-bar-cell" role="cell">
                <span className="signal-value">{s.value}</span>
                <div className="signal-bar" aria-hidden="true">
                  <span className={`signal-fill signal-fill--${s.color}`} style={{ ["--v" as string]: `${s.value}%` }} />
                </div>
              </div>
            </div>
          ))}
          <p className="signal-note">
            The final virality score weights the four signals. A clip can still be picked for a standout hook
            even when the rest of the video is quiet.
          </p>
        </div>
      </div>
    </section>
  );
}

function Formats() {
  return (
    <section id="formats" className="section formats">
      <div className="shell">
        <div className="section-lead section-lead--split">
          <div>
            <p className="eyebrow">PICK YOUR FORMAT</p>
            <h2 className="section-title">POST IT WHERE YOU GROW.</h2>
          </div>
          <p className="section-copy">
            Choose the format before you clip: a vertical 9:16 short for TikTok, Reels and Shorts — widescreen
            sources auto-frame the speaker — or a widescreen 16:9 cut for YouTube, LinkedIn or a deck. Only the
            format you pick is rendered, and you choose what text appears on screen: title + captions, captions
            only, title only, or no text at all.
          </p>
        </div>

        <div className="formats-grid">
          <article className="format-card">
            <div className="format-frame format-frame--vertical">
              <img src="/demo/sample-vertical.jpg" alt="Sample 9:16 clip with headline and burned-in captions" loading="lazy" />
            </div>
            <div className="format-meta">
              <span className="format-size">9:16</span>
              <div>
                <h3>Vertical short</h3>
                <p>TikTok · Instagram Reels · YouTube Shorts</p>
              </div>
              <Captions size={26} aria-hidden="true" />
            </div>
          </article>

          <article className="format-card">
            <div className="format-frame format-frame--wide">
              <img src="/demo/sample-wide.jpg" alt="Sample 16:9 clip with headline and burned-in captions" loading="lazy" />
            </div>
            <div className="format-meta">
              <span className="format-size">16:9</span>
              <div>
                <h3>Widescreen cut</h3>
                <p>YouTube · LinkedIn · X · presentations</p>
              </div>
              <Film size={26} aria-hidden="true" />
            </div>
          </article>
        </div>

        <div className="formats-strip">
          <span>
            <Crop size={19} aria-hidden="true" /> Wide sources get a framed, blurred backdrop — faces stay in frame.
          </span>
          <span>
            <Zap size={19} aria-hidden="true" /> Vertical sources fill the 9:16 frame edge to edge.
          </span>
          <span>
            <Captions size={19} aria-hidden="true" /> Captions follow every word, not just whole sentences.
          </span>
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="final-cta">
      <div className="final-cta-ghost" aria-hidden="true">
        10
      </div>
      <div className="shell final-cta-inner">
        <p className="eyebrow eyebrow--lime">READY WHEN YOU ARE</p>
        <h2 className="final-title">
          YOUR NEXT TEN CLIPS
          <br />
          ARE ALREADY IN THERE.
        </h2>
        <p className="final-copy">
          One link in, ten ranked moments out. Start with the five-minute demo if you want to see the cutting
          table before using your own video.
        </p>
        <LaunchForm tone="dark" />
      </div>
    </section>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="shell site-footer-inner">
        <Logo />
        <p className="footer-note">One link. Ten clips. Built to run on this machine.</p>
        <nav className="footer-nav" aria-label="Footer">
          <a href="#how">How it works</a>
          <a href="#signals">The signals</a>
          <a href="#formats">Formats</a>
          <a href="#clip">Back to top ↑</a>
        </nav>
      </div>
    </footer>
  );
}

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main>
        <Hero />
        <Ticker />
        <HowItWorks />
        <Signals />
        <Formats />
        <FinalCta />
      </main>
      <SiteFooter />
    </>
  );
}
