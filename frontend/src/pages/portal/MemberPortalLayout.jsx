import { useEffect, useState, useCallback } from 'react';
import { Outlet, NavLink, useNavigate, useParams, Navigate } from 'react-router-dom';
import {
  Home, User, DollarSign, Calendar, HandHeart, LogOut, Loader2,
  Heart, MessageCircle, Users, Menu, X, MapPin, BookOpen, GraduationCap,
  Cake, Film, Bell, Sparkles, ShieldAlert, Smartphone
} from 'lucide-react';
import { memberPortalAPI } from '../../api/memberClient';
import { getAssetUrl } from '../../api/client';
import { applyChurchTheme } from '../../utils/theme';
import { triggerActiveAlertPopup } from '../../components/ui/ActiveAlertPopup';
import toast from 'react-hot-toast';

const NAV = [
  { to: 'home',          label: 'Home',                 icon: Home },
  { to: 'devotionals',   label: 'Daily Devotionals',    icon: BookOpen,      moduleKey: 'devotionals' },
  { to: 'discipleship',  label: 'Discipleship School',  icon: GraduationCap, moduleKey: 'discipleship' },
  { to: 'announcements', label: 'Announcements',        icon: Bell,          moduleKey: 'announcements' },
  { to: 'media',         label: 'Media Library',        icon: Film,          moduleKey: 'media' },
  { to: 'birthdays',     label: 'Birthdays',            icon: Cake,          moduleKey: 'birthdays' },
  { to: 'giving',        label: 'My Giving',            icon: DollarSign,    moduleKey: 'giving' },
  { to: 'events',        label: 'Events & Services',    icon: Calendar,      moduleKey: 'events' },
  { to: 'fellowship',    label: 'Fellowship / Cells',   icon: MapPin,        moduleKey: 'fellowship' },
  { to: 'groups',        label: 'My Groups',            icon: Users,         moduleKey: 'groups' },
  { to: 'prayer',          label: 'Prayer Requests',      icon: HandHeart,     moduleKey: 'prayer' },
  { to: 'testimonies',     label: 'Testimonies & Praise', icon: Sparkles },
  { to: 'counseling',      label: 'Pastoral Counseling',  icon: MessageCircle, moduleKey: 'counseling' },
  { to: 'welfare',         label: 'Welfare Support',      icon: Heart,         moduleKey: 'welfare' },
  { to: 'facility-report', label: 'Report Facility Issue',icon: ShieldAlert },
  { to: 'profile',         label: 'My Profile',           icon: User },
];


export default function MemberPortalLayout() {
  const { churchSlug } = useParams();
  const navigate = useNavigate();
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [deferredInstall, setDeferredInstall] = useState(null);
  const token = localStorage.getItem('memberToken');

  const refresh = () => memberPortalAPI.getProfile().then(r => setMe(r.data.data));

  const pollActiveMemberAlerts = useCallback(async () => {
    if (!token) return;
    try {
      const [apptRes, annRes] = await Promise.all([
        memberPortalAPI.myPastoralAppointments().catch(() => ({ data: { data: [] } })),
        memberPortalAPI.announcements().catch(() => ({ data: { data: [] } })),
      ]);
      const pendingAppts = (apptRes.data?.data || []).filter((a) => a.status === 'pending');
      pendingAppts.slice(0, 1).forEach((appt) => {
        triggerActiveAlertPopup({
          id: `member-appt-${appt.id}`,
          title: `📌 Pastoral Notice: ${appt.title}`,
          message: `${appt.pastor_name} requests to see you at ${appt.venue}. Tap to acknowledge.`,
          actionUrl: `/portal/${churchSlug}/home`,
          onOpen: () => navigate(`/portal/${churchSlug}/home`),
        });
      });

      const latestAnn = (annRes.data?.data || [])[0];
      if (latestAnn?.id) {
        const ageMs = latestAnn.created_at ? (Date.now() - new Date(latestAnn.created_at).getTime()) : 0;
        if (ageMs < 48 * 60 * 60 * 1000) {
          triggerActiveAlertPopup({
            id: `member-ann-${latestAnn.id}`,
            title: `📢 ${latestAnn.title}`,
            message: latestAnn.body,
            actionUrl: `/portal/${churchSlug}/announcements`,
            onOpen: () => navigate(`/portal/${churchSlug}/announcements`),
          });
        }
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [token, churchSlug, navigate]);

  useEffect(() => {
    if (!token) { setLoading(false); return; }
    refresh()
      .catch(() => { localStorage.removeItem('memberToken'); })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    if (!token) return;
    pollActiveMemberAlerts();
    const timer = setInterval(pollActiveMemberAlerts, 20000);
    const onFocus = () => {
      if (document.visibilityState === 'visible') pollActiveMemberAlerts();
    };
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredInstall(e);
    };
    const onSwMessage = (event) => {
      if (event.data?.type === 'CHURCHOS_PUSH_ALERT') {
        const p = event.data.payload || {};
        triggerActiveAlertPopup({
          id: p.tag,
          title: p.title || 'Church Alert',
          message: p.message || '',
          actionUrl: p.actionUrl || `/portal/${churchSlug}/home`,
          fireSystemNotification: false,
          onOpen: () => navigate(p.actionUrl || `/portal/${churchSlug}/home`),
        });
      } else if (event.data?.type === 'CHURCHOS_NAVIGATE' && event.data.url) {
        navigate(event.data.url);
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [token, churchSlug, navigate, pollActiveMemberAlerts]);

  const handleInstallApp = async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    const { outcome } = await deferredInstall.userChoice;
    if (outcome === 'accepted') {
      toast.success('App installed to your phone home screen!');
      setDeferredInstall(null);
    }
  };

  useEffect(() => {
    if (me) {
      applyChurchTheme(me.churchSettings?.theme, {
        name: me.churchName,
        logoUrl: me.churchLogoUrl,
        bannerUrl: me.churchBannerUrl,
        tagline: me.churchTagline,
        portal: true,
        slug: churchSlug,
      });
    }
  }, [me, churchSlug]);

  if (!token) return <Navigate to={`/portal/${churchSlug}/login`} replace />;
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 size={28} className="animate-spin text-brand-500" />
      </div>
    );
  }
  if (!me) return <Navigate to={`/portal/${churchSlug}/login`} replace />;

  const logout = () => {
    localStorage.removeItem('memberToken');
    navigate(`/portal/${churchSlug}/login`, { replace: true });
  };

  const initials = `${me.firstName?.[0] || ''}${me.lastName?.[0] || ''}`.toUpperCase();
  const churchSettings = me.churchSettings || {};
  const enabledModules = churchSettings.portal?.enabledModules || {};
  const primaryColor = churchSettings.theme?.primaryColor || '#1d4ed8';
  const visibleNav = NAV.filter(it => !it.moduleKey || enabledModules[it.moduleKey] !== false);

  const SidebarBody = () => (
    <>
      <div
        className="p-5 text-white shadow-inner"
        style={{
          background: `linear-gradient(135deg, ${primaryColor} 0%, #090d16 100%)`
        }}
      >
        {me.churchLogoUrl && (
          <img
            src={getAssetUrl(me.churchLogoUrl)}
            alt={me.churchName}
            className="w-10 h-10 object-contain rounded-xl bg-white/95 p-1 mb-2.5 shadow-sm border border-white/20"
          />
        )}
        <div className="text-[10px] uppercase tracking-widest text-brand-200 font-semibold opacity-90">Member Portal</div>
        <div className="font-bold mt-1 truncate">{me.churchName}</div>
        <div className="flex items-center gap-3 mt-4">
          {me.profilePhotoUrl ? (
            <img src={me.profilePhotoUrl} alt="" className="w-12 h-12 rounded-full object-cover border-2 border-white/30" />
          ) : (
            <div className="w-12 h-12 rounded-full bg-white/15 backdrop-blur flex items-center justify-center font-bold text-base">{initials}</div>
          )}
          <div className="min-w-0">
            <div className="font-semibold truncate">{me.firstName} {me.lastName}</div>
            <div className="text-xs text-brand-200 truncate opacity-80">{me.memberNumber}</div>
          </div>
        </div>
      </div>
      <nav className="flex-1 p-3 space-y-0.5 overflow-auto">
        {visibleNav.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={() => setOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                isActive ? 'bg-brand-50 text-brand-700 font-semibold' : 'text-gray-600 hover:bg-gray-50'
              }`
            }
          >
            <Icon size={17} /> {label}
          </NavLink>
        ))}
      </nav>
      <div className="p-3 border-t border-gray-100 space-y-2">
        {deferredInstall && (
          <button
            onClick={handleInstallApp}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 transition-colors"
          >
            <Smartphone size={14} /> Install App on Phone
          </button>
        )}
        <button
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold text-gray-600 hover:bg-red-50 hover:text-red-600 transition-colors"
        >
          <LogOut size={15} /> Sign out
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="lg:hidden sticky top-0 z-30 bg-white border-b border-gray-100 flex items-center justify-between px-4 h-14">
        <button onClick={() => setOpen(true)} className="p-2 -ml-2 text-gray-600">
          <Menu size={20} />
        </button>
        <div className="font-bold text-gray-900 text-sm truncate">{me.churchName}</div>
        <div className="flex items-center gap-2">
          {deferredInstall && (
            <button
              onClick={handleInstallApp}
              className="px-2.5 py-1 rounded-full bg-brand-600 text-white text-[11px] font-bold"
            >
              Install
            </button>
          )}
          {me.profilePhotoUrl ? (
            <img src={me.profilePhotoUrl} alt="" className="w-8 h-8 rounded-full object-cover" />
          ) : (
            <div className="w-8 h-8 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center text-xs font-bold">{initials}</div>
          )}
        </div>
      </header>

      {open && (
        <div className="lg:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute left-0 top-0 bottom-0 w-72 bg-white flex flex-col">
            <button onClick={() => setOpen(false)} className="absolute top-3 right-3 z-10 p-1.5 rounded-full bg-white/20 text-white">
              <X size={18} />
            </button>
            <SidebarBody />
          </aside>
        </div>
      )}

      <div className="flex">
        <aside className="hidden lg:flex w-64 bg-white border-r border-gray-100 flex-col h-screen sticky top-0">
          <SidebarBody />
        </aside>
        <main className="flex-1 min-w-0">
          <Outlet context={{ me, refresh }} />
        </main>
      </div>
    </div>
  );
}
