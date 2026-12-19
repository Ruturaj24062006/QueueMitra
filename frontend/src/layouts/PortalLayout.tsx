import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  ShieldCheck,
  Snowflake,
  Ticket,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { NotificationBell } from '../components/notifications/NotificationBell';
import type { UserRole } from '../types/auth';

interface NavItem {
  label: string;
  to: string;
  icon: ReactNode;
}

function getNavForRole(role: UserRole): NavItem[] {
  if (role === 'CITIZEN') {
    return [
      { label: 'Citizen Dashboard', to: '/citizen', icon: <LayoutDashboard className="h-4 w-4" /> },
      { label: 'Find Services', to: '/facilities', icon: <Search className="h-4 w-4" /> },
      { label: 'My Tokens', to: '/citizen/tokens', icon: <Ticket className="h-4 w-4" /> },
      { label: 'Account', to: '/account', icon: <User className="h-4 w-4" /> },
    ];
  }
  if (role === 'OFFICER') {
    return [
      { label: 'Facility & Services', to: '/officer', icon: <Building2 className="h-4 w-4" /> },
      { label: 'Queue Management', to: '/officer/queues', icon: <ClipboardList className="h-4 w-4" /> },
      { label: 'Account', to: '/account', icon: <User className="h-4 w-4" /> },
    ];
  }
  return [
    { label: 'Admin Oversight', to: '/admin', icon: <ShieldCheck className="h-4 w-4" /> },
    { label: 'Public Discovery', to: '/facilities', icon: <Search className="h-4 w-4" /> },
    { label: 'Account', to: '/account', icon: <User className="h-4 w-4" /> },
  ];
}

export function PortalLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { user, logout, isDemoMode, loginDemo } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = user ? getNavForRole(user.role) : [];

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  function handleSwitchDemo(role: UserRole) {
    loginDemo(role);
    navigate(role === 'ADMIN' ? '/admin' : role === 'OFFICER' ? '/officer' : '/citizen');
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <Link to="/" className="flex items-center gap-2.5 px-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white">
            <Snowflake className="h-5 w-5" />
          </div>
          <div>
            <span className="block text-base font-bold text-slate-900">QueueMitra</span>
            <span className="block text-[11px] font-medium text-teal-700">
              {user?.role ?? 'PORTAL'}
            </span>
          </div>
        </Link>

        <nav aria-label="Portal Navigation" className="space-y-1">
          {navItems.map((item) => {
            const active = location.pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {user && (
        <div className="border-t border-slate-200 pt-4 space-y-3">
          <div className="px-2">
            <p className="truncate text-sm font-semibold text-slate-900">{user.fullName}</p>
            <p className="truncate text-xs text-slate-500">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f8faf9] text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block lg:sticky lg:top-0 lg:h-screen w-64 shrink-0 border-r border-slate-200 bg-white">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 bg-white shadow-xl">
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {isDemoMode && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Local Demo Mode (Sample Data — Not Connected to AWS Cognito or Live Government Systems)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-amber-800">Switch Demo Role:</span>
                {(['CITIZEN', 'OFFICER', 'ADMIN'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => handleSwitchDemo(r)}
                    className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                      user?.role === r
                        ? 'bg-amber-700 text-white'
                        : 'bg-white text-amber-900 border border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <header className="border-b border-slate-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-6xl lg:max-w-7xl items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                aria-label="Open navigation"
                onClick={() => setMobileOpen(true)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 text-slate-700 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-xl font-bold text-slate-900 sm:text-2xl">{title}</h1>
                {subtitle && <p className="truncate text-sm text-slate-600">{subtitle}</p>}
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <NotificationBell />
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl lg:max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
