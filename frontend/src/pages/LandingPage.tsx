import { Link } from 'react-router-dom'
import { ROUTES } from '@/app/routes'

const steps = [
  { n: '01', title: 'Set your baseline', body: 'Add budget, schedule, social preferences and room status once.' },
  { n: '02', title: 'Review ranked matches', body: 'See profiles scored against your own priorities, with a plain-English reason for each.' },
  { n: '03', title: 'Chat once you both opt in', body: 'Messaging opens only after mutual interest, so every conversation is wanted.' },
]

const pillars = [
  { title: 'Weighted scoring', body: 'You set how much cleanliness, sleep, habits and social energy matter. The ranking follows your weights.' },
  { title: 'Explained matches', body: 'Each match comes with a short note on where you line up and what to talk through.' },
  { title: 'Mutual chat only', body: 'No cold messages. Chat opens after both people connect.' },
]

export function LandingPage() {
  return (
    <div className="min-h-screen bg-canvas text-navy-800">
      <section className="navy-ground relative overflow-hidden text-paper">
        <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
          <p className="text-sm font-semibold uppercase tracking-[0.28em]">Flately</p>
          <nav className="flex items-center gap-5 text-sm text-ink-soft">
            <a href="#how-it-works" className="hidden transition hover:text-paper md:inline">
              How it works
            </a>
            <a href="#why" className="hidden transition hover:text-paper md:inline">
              Why Flately
            </a>
            <Link to={ROUTES.login} className="font-semibold text-paper transition hover:text-gold-soft">
              Sign in
            </Link>
          </nav>
        </header>

        <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-6 pb-20 pt-10 md:pt-16 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <div className="gold-rule" />
            <h1 className="mt-6 max-w-2xl text-4xl font-semibold leading-[1.1] md:text-6xl">
              Find a flatmate who actually fits your life.
            </h1>
            <p className="mt-6 max-w-xl text-base leading-relaxed text-ink-soft md:text-lg">
              Flately ranks real people by lifestyle, budget and housing intent, then tells you in plain words why each match works.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to={ROUTES.start}
                className="rounded-lg bg-emerald-brand px-6 py-3 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_12px_30px_-12px_rgba(15,123,95,0.8)] transition hover:bg-emerald-bright"
              >
                Start the questionnaire
              </Link>
              <Link
                to={ROUTES.signup}
                className="rounded-lg border border-paper/30 px-6 py-3 text-sm font-semibold text-paper transition hover:border-gold-soft hover:text-gold-soft"
              >
                Create account
              </Link>
            </div>
            <p className="mt-5 text-sm text-ink-soft">Built as a 5-person team project. Sign up with email or Google.</p>
          </div>

          <aside className="glass rounded-3xl p-6 md:p-7">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-gold-soft">Sample match</p>
            <p className="mt-4 text-5xl font-semibold">92%</p>
            <p className="mt-1 text-sm text-ink-soft">Profile compatibility</p>
            <div className="mt-5 rounded-2xl border border-paper/15 bg-navy-900/40 p-4 text-sm leading-relaxed text-paper/90">
              You line up on matching sleep rhythms, the same smoking and drinking habits and a comfortable shared budget range. Worth talking through: different tidiness standards.
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl border border-paper/15 px-3 py-2">
                <p className="text-xs text-ink-soft">Budget fit</p>
                <p className="mt-1 font-mono text-paper">Rs 8,000 to 12,000</p>
              </div>
              <div className="rounded-xl border border-paper/15 px-3 py-2">
                <p className="text-xs text-ink-soft">Messaging</p>
                <p className="mt-1 text-paper">Mutual opt-in</p>
              </div>
            </div>
            <p className="mt-4 text-xs text-ink-soft">Illustrative example, not a real profile.</p>
          </aside>
        </div>
      </section>

      <section id="how-it-works" className="mx-auto w-full max-w-6xl px-6 py-16 md:py-20">
        <div className="gold-rule" />
        <h2 className="mt-5 max-w-2xl text-3xl font-semibold">Three steps from profile to shortlist.</h2>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {steps.map((step) => (
            <article key={step.n} className="gloss-card rounded-2xl p-6">
              <p className="font-mono text-sm text-emerald-brand">{step.n}</p>
              <h3 className="mt-3 text-xl font-semibold">{step.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">{step.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="why" className="border-y border-neutral-border bg-paper">
        <div className="mx-auto w-full max-w-6xl px-6 py-16 md:py-20">
          <div className="gold-rule" />
          <h2 className="mt-5 max-w-3xl text-3xl font-semibold">Transparent matching, cleaner conversations.</h2>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {pillars.map((pillar) => (
              <article key={pillar.title} className="gloss-card rounded-2xl p-6">
                <h3 className="text-lg font-semibold">{pillar.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-muted">{pillar.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="navy-ground text-paper">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-start justify-between gap-6 px-6 py-14 md:flex-row md:items-center">
          <div>
            <div className="gold-rule" />
            <h2 className="mt-4 text-2xl font-semibold md:text-3xl">Ready to meet a better match?</h2>
          </div>
          <Link
            to={ROUTES.signup}
            className="rounded-lg bg-emerald-brand px-6 py-3 text-sm font-semibold text-white transition hover:bg-emerald-bright"
          >
            Create your account
          </Link>
        </div>
      </section>

      <footer className="bg-navy-900 text-ink-soft">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-6 py-8 text-sm md:flex-row md:items-center md:justify-between">
          <p>Flately. Roommate matching, built by a student team.</p>
          <div className="flex flex-wrap items-center gap-4">
            <a href="#how-it-works" className="hover:text-paper">How it works</a>
            <a href="#why" className="hover:text-paper">Why Flately</a>
            <Link to={ROUTES.login} className="hover:text-paper">Sign in</Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
