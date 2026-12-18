import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Building2,
  Car,
  CheckCircle2,
  Clock,
  CloudSnow,
  Compass,
  Hospital,
  Landmark,
  ShieldCheck,
  ShoppingBag,
  Snowflake,
  Sparkles,
  Ticket,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function LandingPage() {
  const { isAuthenticated, user } = useAuth();

  const dashboardPath =
    user?.role === 'ADMIN' ? '/admin' : user?.role === 'OFFICER' ? '/officer' : '/citizen';

  return (
    <div className="min-h-screen bg-[#f8faf9] text-slate-900">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white">
              <Snowflake className="h-5 w-5" />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight text-slate-900">QueueMitra</span>
            </div>
          </Link>

          <nav aria-label="Primary" className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#home" className="hover:text-teal-700 transition">Home</a>
            <a href="#how-it-works" className="hover:text-teal-700 transition">How It Works</a>
            <a href="#services" className="hover:text-teal-700 transition">Services</a>
            <a href="#about" className="hover:text-teal-700 transition">About</a>
          </nav>

          <div className="flex items-center gap-2.5">
            {isAuthenticated && user ? (
              <Link
                to={dashboardPath}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 transition"
              >
                Open {user.role} Portal
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  Login
                </Link>
                <Link
                  to="/register"
                  className="hidden sm:inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 transition"
                >
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section id="home" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-20">
        <div className="grid items-center gap-10 lg:grid-cols-2">
          <div className="space-y-6">
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3.5 py-1 text-xs font-semibold text-amber-800">
              <CloudSnow className="h-3.5 w-3.5 text-amber-600" />
              One Platform. Every Public Service. Smarter Winter Waiting.
            </span>

            <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl">
              Skip the Queue. <span className="text-teal-700">Stay Warm.</span>
            </h1>

            <p className="text-base leading-relaxed text-slate-600 sm:text-lg">
              Avoid standing outdoors in freezing morning fog and long public service lines.
              QueueMitra lets citizens discover nearby centres, book digital tokens, and arrive
              at the right window based on live queue speed and winter weather conditions.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/facilities"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 transition"
              >
                Find Nearby Services
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to={isAuthenticated ? dashboardPath : '/login'}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition"
              >
                {isAuthenticated ? 'Go to Dashboard' : 'Get Started / Demo'}
              </Link>
            </div>
          </div>

          {/* Visual Token & Winter Advisory Preview */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-lg space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
                  <Ticket className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">Digital Queue Token</p>
                  <p className="text-lg font-bold text-slate-900">Token #14 · General OPD</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5" />
                BOOKED
              </span>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-2xl bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Now Serving</p>
                <p className="mt-1 text-xl font-bold text-slate-900">#11</p>
              </div>
              <div className="rounded-2xl bg-slate-50 p-3">
                <p className="text-xs text-slate-500">People Ahead</p>
                <p className="mt-1 text-xl font-bold text-slate-900">3</p>
              </div>
              <div className="rounded-2xl bg-teal-50 p-3">
                <p className="text-xs text-teal-700">Est. Wait</p>
                <p className="mt-1 text-xl font-bold text-teal-800">24–36m</p>
              </div>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold">
                <CloudSnow className="h-4 w-4 text-amber-600" />
                <span>Winter Arrival Intelligence · 4.5°C (Feels like 1.5°C, Fog)</span>
              </div>
              <p className="text-amber-800">
                Recommended arrival window: <strong>10:40 AM – 10:55 AM</strong>. Wait indoors
                and leave just in time for your turn.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="border-y border-slate-200 bg-white py-14">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="text-center max-w-2xl mx-auto">
            <h2 className="text-2xl font-bold text-slate-900 sm:text-3xl">How QueueMitra Works</h2>
            <p className="mt-2 text-sm text-slate-600">
              Three simple steps to replace outdoor crowding with predictable, weather-aware visits.
            </p>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {[
              {
                step: '1',
                title: 'Find a public service',
                desc: 'Search participating ration shops, hospitals, RTOs, or municipal centres by city or category.',
                icon: <Compass className="h-6 w-6" />,
              },
              {
                step: '2',
                title: 'Book your digital token',
                desc: 'Reserve an atomic, conflict-free queue number online or via assisted officer walk-in.',
                icon: <Ticket className="h-6 w-6" />,
              },
              {
                step: '3',
                title: 'Arrive at the recommended time',
                desc: 'Follow live queue ETA and winter weather advisories so you wait indoors, not outside.',
                icon: <Clock className="h-6 w-6" />,
              },
            ].map((item) => (
              <div
                key={item.step}
                className="rounded-2xl border border-slate-200 bg-[#f8faf9] p-6 space-y-3"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-700 text-white">
                  {item.icon}
                </div>
                <p className="text-xs font-bold uppercase tracking-wider text-teal-700">
                  Step {item.step}
                </p>
                <h3 className="text-lg font-semibold text-slate-900">{item.title}</h3>
                <p className="text-sm text-slate-600">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Supported Service Categories */}
      <section id="services" className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <div className="text-center max-w-2xl mx-auto">
          <h2 className="text-2xl font-bold text-slate-900 sm:text-3xl">
            Supported Public Service Categories
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Designed for high-footfall public counters across Indian cities and hill towns.
          </p>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { name: 'Ration Distribution Shops', cat: 'RATION_SHOP', icon: <ShoppingBag className="h-5 w-5" /> },
            { name: 'Government Hospitals', cat: 'HOSPITAL', icon: <Hospital className="h-5 w-5" /> },
            { name: 'RTO Offices', cat: 'RTO', icon: <Car className="h-5 w-5" /> },
            { name: 'Municipal Offices', cat: 'GOVERNMENT_OFFICE', icon: <Landmark className="h-5 w-5" /> },
            { name: 'Government Service Centres', cat: 'SERVICE_CENTER', icon: <Building2 className="h-5 w-5" /> },
          ].map((c) => (
            <Link
              key={c.cat}
              to={`/facilities?category=${c.cat}`}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:border-teal-500 transition space-y-3"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                {c.icon}
              </div>
              <p className="text-sm font-semibold text-slate-900">{c.name}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Winter Intelligence & Benefits */}
      <section id="about" className="border-t border-slate-200 bg-white py-14">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 grid gap-8 lg:grid-cols-3">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-6 space-y-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 text-white">
              <Sparkles className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Winter-Aware Arrival Intelligence</h3>
            <p className="text-sm text-slate-700">
              Combines historical counter speed with Open-Meteo temperature, apparent temperature,
              visibility, and precipitation forecasts to recommend safer arrival windows—falling
              back cleanly to queue ETA whenever weather data is unavailable.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-[#f8faf9] p-6 space-y-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white">
              <Users className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">For Citizens</h3>
            <p className="text-sm text-slate-600">
              Live position tracking, transparent estimated wait ranges, smart alternative
              facilities when a centre is crowded or closed, and instant in-app notifications.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-[#f8faf9] p-6 space-y-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">For Officers & Admins</h3>
            <p className="text-sm text-slate-600">
              One-click call-next, walk-in token assistance, pause/resume controls, facility
              approval workflows, and immutable audit logs.
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-slate-900 text-slate-300 py-8">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div>
            <p className="font-semibold text-white">QueueMitra — AWS Hackathon Prototype</p>
            <p className="mt-1 text-slate-400">
              Independent public-service queue management prototype (no official government affiliation implied).
            </p>
          </div>
          <div className="flex flex-wrap gap-4">
            <Link to="/facilities" className="hover:text-white">Find Services</Link>
            <Link to="/login" className="hover:text-white">Login</Link>
            <Link to="/register" className="hover:text-white">Register</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
