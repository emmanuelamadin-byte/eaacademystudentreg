"use client";
import { useState, useEffect, useRef, useMemo, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import {
  LayoutDashboard,
  BookOpen,
  ClipboardList,
  Users,
  PanelsTopLeft,
  CalendarDays,
  Wallet,
  Settings,
  Bell,
  Search,
  Menu,
  X,
  LogOut,
  ArrowUpRight,
  ChevronRight,
  GraduationCap,
  Shield,
  FileCheck,
  Send,
  Heart,
  WifiOff,
  Video,
  ShoppingBag,
  Store,
  Bot,
  Tv,
  Lock,
  Radio,
} from "lucide-react";
import { useAcademy } from "./academy-provider";
import { Brand, Loading, SetupNotice } from "./ui";
import { useRecords, useOnline } from "@/lib/hooks";
import {
  TRACKS,
  isPremium,
  type AcademyNotification,
  type CourseModule,
  type LiveSession,
} from "@/lib/types";
import { LearningSync } from "@/features/learning/offline";
import { api } from "@/lib/api";
import { isBirthdayToday, localDateParts } from "@/lib/birthdays";

const studentLinks = [
  { href: "/app/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/shop", label: "Shop", icon: Store },
  { href: "/app/library", label: "My library", icon: ShoppingBag },
  { href: "/app/classes", label: "Classroom", icon: Video },
  { href: "/app/tracks", label: "My learning", icon: BookOpen },
  { href: "/app/assignments", label: "Assignments", icon: ClipboardList },
  { href: "/app/ai", label: "AI Mentor", icon: Bot, pro: true },
  { href: "/app/transcript", label: "Learning record", icon: GraduationCap },
];
const communityLinks = [
  { href: "/app/community", label: "Cohort lounge", icon: Users },
  { href: "/app/showcase", label: "Project showcase", icon: PanelsTopLeft },
  { href: "/app/sessions", label: "Live sessions", icon: CalendarDays },
  { href: "/donate", label: "Support a scholar", icon: Heart },
];
const adminLinks = [
  { href: "/app/admin", label: "Command center", icon: Shield },
  { href: "/app/revenue", label: "Revenue & sales", icon: Wallet },
  { href: "/app/shop-studio", label: "Shop studio", icon: Store },
  { href: "/app/ads", label: "Ad manager", icon: Tv },
  { href: "/app/users", label: "People", icon: Users },
  { href: "/app/courses", label: "Track editor", icon: BookOpen },
  { href: "/app/submissions", label: "Review submissions", icon: FileCheck },
  { href: "/app/notifications", label: "Announcements", icon: Send },
  { href: "/app/settings", label: "Platform settings", icon: Settings },
];
export function AppShell({ children }: { children: ReactNode }) {
  const {
    user,
    authUser,
    loading,
    configured,
    error,
    signOut,
    refreshProfile,
  } = useAcademy();
  const router = useRouter();
  const pathname = usePathname();
  const [menu, setMenu] = useState(false);
  const [bell, setBell] = useState(false);
  const [search, setSearch] = useState("");
  const [seen, setSeen] = useState("");
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const online = useOnline();

  useEffect(() => {
    setMenu(false);
  }, [pathname]);

  useEffect(() => {
    if (!showLogoutModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !signingOut) setShowLogoutModal(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showLogoutModal, signingOut]);
  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (window.innerWidth <= 1150) {
          setMobileSearchOpen(true);
        } else {
          searchInputRef.current?.focus();
        }
      } else if (e.key === "Escape") {
        setSearch("");
        setMobileSearchOpen(false);
      }
    };
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, []);
  const userId = user?.id;
  const purchaseOnly = user?.enrollmentStatus === "purchase_only";
  const isLiveRoom = /^\/app\/live\/[^/]+/.test(pathname);
  const isCoursePlayer = /^\/app\/(learn-course|lesson|live)\/[^/]+/.test(
    pathname,
  );
  const buyerRoute =
    /^\/app\/(library|learn-course|live|sessions|account|billing|membership)(\/|$)/.test(
      pathname,
    );
  const validPrimaryTrack =
    !!user && TRACKS.some((track) => track.id === user.enrolledClassId);
  const needsOnboarding =
    !!user &&
    user.role === "Student" &&
    !purchaseOnly &&
    (!validPrimaryTrack || !user.phoneNumber);
  useEffect(() => {
    if (!userId) return;
    void api("profile.ensure").catch(() => {});
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timeZone && timeZone !== user?.timeZone)
      void api("profile.timezone", { timeZone })
        .then(() => refreshProfile())
        .catch(() => {});
  }, [userId, user?.timeZone, refreshProfile]);
  const { data: notifications } = useRecords<AcademyNotification>(
    "notifications",
    [
      [
        "targetTrack",
        "in",
        user?.enrolledClassId ? ["all", user.enrolledClassId] : ["all"],
      ],
    ],
    !!user,
  );
  const { data: liveNowSessions } = useRecords<LiveSession>(
    "sessions",
    [["status", "==", "live"]],
    !!user,
  );
  const activeLiveSession = useMemo(() => {
    const publicLive = liveNowSessions.filter(
      (s) => s.audienceType !== "private",
    );
    if (!publicLive.length) return null;
    return [...publicLive].sort((a, b) =>
      (b.liveStartedAt || b.startsAt).localeCompare(
        a.liveStartedAt || a.startsAt,
      ),
    )[0];
  }, [liveNowSessions]);
  const { data: publishedModules } = useRecords<CourseModule>(
    "modules",
    [["published", "==", true]],
    !!user && !purchaseOnly,
  );
  const searchableLessons = useMemo(() => {
    if (!user || purchaseOnly) return [];
    const premiumUser = isPremium(user);
    return publishedModules
      .filter((m) => premiumUser || m.classId === user.enrolledClassId)
      .sort((a, b) => a.order - b.order)
      .flatMap((mod) =>
        [...(mod.lessons || [])]
          .sort((a, b) => a.order - b.order)
          .map((les) => ({
            id: les.id,
            title: les.title,
            moduleTitle: mod.title,
            unlocked:
              premiumUser ||
              (mod.classId === user.enrolledClassId && les.free && mod.free),
          })),
      );
  }, [publishedModules, user, purchaseOnly]);
  useEffect(() => {
    if (!loading && configured && !authUser) router.replace("/login");
    if (!loading && configured && authUser && !user && !error)
      router.replace("/signup");
    if (!loading && configured && authUser && needsOnboarding)
      router.replace("/signup");
    if (!loading && configured && authUser && purchaseOnly && !buyerRoute)
      router.replace(
        `/signup?enroll=1&redirect=${encodeURIComponent(pathname)}`,
      );
  }, [
    loading,
    configured,
    authUser,
    user,
    error,
    needsOnboarding,
    router,
    purchaseOnly,
    buyerRoute,
    pathname,
  ]);
  useEffect(() => {
    setMenu(false);
    setBell(false);
    setSearch("");
    setMobileSearchOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (user)
      setSeen(localStorage.getItem(`ea-notifications-seen:${user.id}`) || "");
  }, [user]);
  if (loading) return <Loading />;
  if (!configured)
    return (
      <div className="setup-page">
        <Brand />
        <SetupNotice />
      </div>
    );
  if (error)
    return (
      <div className="setup-page">
        <Brand />
        <div className="setup-notice">
          <h2>Your workspace couldn’t load.</h2>
          <p>{error}</p>
          <button className="btn btn-primary" onClick={() => location.reload()}>
            Try again
          </button>
          <button className="btn btn-secondary" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );
  if (!user || needsOnboarding || (purchaseOnly && !buyerRoute))
    return <Loading />;
  const staff = user.role !== "Student";
  const allLinks = [
    ...studentLinks,
    ...communityLinks,
    ...(staff
      ? adminLinks.filter(
          (l) =>
            user.role === "Admin" ||
            ["/app/courses", "/app/submissions"].includes(l.href),
        )
      : []),
    { href: "/app/billing", label: "Membership & billing", icon: Wallet },
    { href: "/app/account", label: "Account settings", icon: Settings },
  ];
  const current = allLinks.find((l) => l.href === pathname);
  const today = localDateParts(user.timeZone || "UTC");
  const todayKey = `${today.year}-${String(today.month).padStart(2, "0")}-${String(today.day).padStart(2, "0")}`;
  const personalNotifications: AcademyNotification[] = [];
  if (!user.birthday && !purchaseOnly)
    personalNotifications.push({
      id: "birthday-missing",
      title: "Add your birthday",
      message:
        "Add your birthday month and day so EA Academy can celebrate you.",
      type: "system",
      targetTrack: user.enrolledClassId || "all",
      priority: "normal",
      actionScreen: "/app/account",
      createdAt: user.enrolledAt,
    });
  if (isBirthdayToday(user.birthday, user.timeZone || "UTC"))
    personalNotifications.push({
      id: `birthday-${todayKey}`,
      title: `Happy birthday, ${user.name.split(" ")[0]}!`,
      message:
        "Everyone at EA Academy is celebrating you today. We hope this new year brings you growth, joy, and bold new opportunities.",
      type: "system",
      targetTrack: user.enrolledClassId || "all",
      priority: "high",
      createdAt: `${todayKey}T00:00:00.000Z`,
    });
  const allNotifications = [...personalNotifications, ...notifications];
  const unread = allNotifications.filter((n) => n.createdAt > seen).length;
  function nav(
    items: {
      href: string;
      label: string;
      icon: LucideIcon;
      pro?: boolean;
    }[],
  ) {
    return items.map(({ href, label, icon: Icon, pro }) => (
      <Link
        key={href}
        href={href}
        scroll={true}
        onClick={() => {
          setMenu(false);
          window.scrollTo({ top: 0, left: 0, behavior: "instant" });
        }}
        className={pathname === href ? "sidebar-link active" : "sidebar-link"}
      >
        <Icon size={19} />
        <span>{label}</span>
        {pro && (
          <span
            style={{
              marginLeft: "auto",
              fontSize: "10px",
              fontWeight: 700,
              padding: "1px 6px",
              borderRadius: "4px",
              background: "linear-gradient(135deg, #d97706 0%, #f59e0b 100%)",
              color: "#fff",
              letterSpacing: "0.05em",
            }}
          >
            PRO
          </span>
        )}
        {pathname === href && !pro && <span className="active-dot" />}
      </Link>
    ));
  }
  if (isLiveRoom) {
    return <>{children}</>;
  }
  return (
    <div className="app-layout">
      {menu && (
        <button
          className="sidebar-backdrop"
          onClick={() => setMenu(false)}
          aria-label="Close navigation"
        />
      )}
      <aside className={`sidebar ${menu ? "sidebar-open" : ""}`}>
        <div className="sidebar-brand">
          <Brand />
          <button
            className="icon-btn mobile-menu"
            onClick={() => setMenu(false)}
            aria-label="Close navigation"
          >
            <X size={20} />
          </button>
        </div>
        <div className="workspace-label">
          <span className="workspace-square">EA</span>
          <div>
            My academy
            <small>
              {user.role === "Student"
                ? "Student workspace"
                : `${user.role} workspace`}
            </small>
          </div>
        </div>
        <nav aria-label="Workspace navigation">
          <span className="sidebar-caption">YOUR LEARNING</span>
          {nav(
            purchaseOnly
              ? studentLinks.filter((link) =>
                  ["/shop", "/app/library"].includes(link.href),
                )
              : studentLinks,
          )}
          {purchaseOnly ? (
            <Link className="sidebar-link" href="/signup?enroll=1">
              Explore the academy ↗
            </Link>
          ) : (
            <>
              <span className="sidebar-caption">GROW TOGETHER</span>
              {nav(communityLinks)}
            </>
          )}
          {staff && (
            <>
              <span className="sidebar-caption">ACADEMY MANAGEMENT</span>
              {nav(
                adminLinks.filter(
                  (l) =>
                    user.role === "Admin" ||
                    ["/app/courses", "/app/submissions"].includes(l.href),
                ),
              )}
            </>
          )}
          <span className="sidebar-caption">YOUR ACCOUNT</span>
          {nav([
            { href: "/app/billing", label: "Membership", icon: Wallet },
            { href: "/app/account", label: "Settings", icon: Settings },
          ])}
        </nav>
        {!isPremium(user) && (
          <div className="sidebar-upgrade">
            <h4>Make room for more.</h4>
            <p>Every track. ₦10,000 / month.</p>
            <Link href="/app/billing">
              Explore Premium <ArrowUpRight size={16} />
            </Link>
          </div>
        )}
        <div className="sidebar-user">
          <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <strong>{user.name}</strong>
            <small>{isPremium(user) ? "Premium member" : "Free member"}</small>
          </div>
          <button
            type="button"
            className="sidebar-logout-btn"
            aria-label="Log out of account"
            title="Log out"
            onClick={() => setShowLogoutModal(true)}
          >
            <LogOut size={15} />
            <span className="logout-btn-label">Log out</span>
          </button>
        </div>
      </aside>
      <div className="app-main">
        <header className="workspace-header">
          <div className="workspace-breadcrumb">
            <button
              className="icon-btn mobile-menu"
              aria-label="Open navigation"
              onClick={() => setMenu(true)}
            >
              <Menu size={21} />
            </button>
            <span>Workspace</span>
            <ChevronRight size={14} />
            <strong>{current?.label || "Lesson"}</strong>
          </div>
          <div className="workspace-tools">
            <button
              type="button"
              className="icon-btn mobile-search-trigger"
              aria-label="Search workspace and lessons"
              onClick={() => setMobileSearchOpen((v) => !v)}
            >
              <Search size={19} />
            </button>
            <div className="workspace-search">
              <Search size={17} />
              <input
                ref={searchInputRef}
                aria-label="Search workspace pages and lessons"
                placeholder="Search pages or lessons…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {!search && <kbd className="search-shortcut">Ctrl K</kbd>}
              {search && (
                <div className="search-results">
                  {(() => {
                    const q = search.trim().toLowerCase();
                    const matchedPages = allLinks.filter((l) =>
                      l.label.toLowerCase().includes(q),
                    );
                    const matchedLessons = searchableLessons
                      .filter(
                        (les) =>
                          les.title.toLowerCase().includes(q) ||
                          les.moduleTitle.toLowerCase().includes(q),
                      )
                      .slice(0, 6);
                    if (!matchedPages.length && !matchedLessons.length) {
                      return <p>No matching pages or lessons.</p>;
                    }
                    return (
                      <>
                        {matchedPages.length > 0 && (
                          <>
                            <span className="search-group-label">Pages</span>
                            {matchedPages.map((l) => (
                              <Link
                                key={l.href}
                                href={l.href}
                                onClick={() => setSearch("")}
                              >
                                <span>{l.label}</span>
                                <ArrowUpRight size={14} />
                              </Link>
                            ))}
                          </>
                        )}
                        {matchedLessons.length > 0 && (
                          <>
                            <span className="search-group-label">
                              Lessons
                            </span>
                            {matchedLessons.map((les) => (
                              <Link
                                key={les.id}
                                href={
                                  les.unlocked
                                    ? `/app/lesson/${les.id}`
                                    : "/app/billing"
                                }
                                onClick={() => setSearch("")}
                              >
                                <span className="search-lesson-meta">
                                  <strong>{les.title}</strong>
                                  <small>{les.moduleTitle}</small>
                                </span>
                                {les.unlocked ? (
                                  <ArrowUpRight size={14} />
                                ) : (
                                  <Lock size={13} />
                                )}
                              </Link>
                            ))}
                          </>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
            {!online && <WifiOff size={17} aria-label="Offline" />}
            <div className="notification-anchor">
              <button
                className="icon-btn bell-button"
                aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
                aria-expanded={bell}
                onClick={() => {
                  setBell(!bell);
                  if (!bell) {
                    const now = new Date().toISOString();
                    setSeen(now);
                    localStorage.setItem(
                      `ea-notifications-seen:${user.id}`,
                      now,
                    );
                  }
                }}
              >
                <Bell size={20} />
                {unread > 0 && <i />}
              </button>
              {bell && (
                <div className="notification-panel">
                  <h3>Your updates</h3>
                  {allNotifications.length ? (
                    [...allNotifications]
                      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                      .slice(0, 12)
                      .map((n) => (
                        <div key={n.id} className="notification-item">
                          <strong>{n.title}</strong>
                          <p>{n.message}</p>
                          <small>
                            {new Date(n.createdAt).toLocaleDateString()}
                          </small>
                          {n.actionScreen &&
                            n.actionScreen.startsWith("/app/") && (
                              <Link href={n.actionScreen}>Open update →</Link>
                            )}
                        </div>
                      ))
                  ) : (
                    <p className="muted">
                      You’re all caught up. Academy announcements will appear
                      here.
                    </p>
                  )}
                </div>
              )}
            </div>
            <Link
              href="/app/account"
              className="avatar avatar-small"
              aria-label="Your account"
            >
              {user.name.slice(0, 1).toUpperCase()}
            </Link>
          </div>
        </header>
        {mobileSearchOpen && (
          <div className="mobile-search-bar">
            <div className="mobile-search-input-wrap">
              <Search size={16} />
              <input
                autoFocus
                aria-label="Search workspace pages and lessons"
                placeholder="Search pages or lessons…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button
                type="button"
                className="icon-btn"
                aria-label="Close search"
                onClick={() => {
                  setSearch("");
                  setMobileSearchOpen(false);
                }}
              >
                <X size={16} />
              </button>
            </div>
            {search && (
              <div className="mobile-search-results">
                {(() => {
                  const q = search.trim().toLowerCase();
                  const matchedPages = allLinks.filter((l) =>
                    l.label.toLowerCase().includes(q),
                  );
                  const matchedLessons = searchableLessons
                    .filter(
                      (les) =>
                        les.title.toLowerCase().includes(q) ||
                        les.moduleTitle.toLowerCase().includes(q),
                    )
                    .slice(0, 5);
                  if (!matchedPages.length && !matchedLessons.length) {
                    return <p>No matching pages or lessons.</p>;
                  }
                  return (
                    <>
                      {matchedPages.map((l) => (
                        <Link
                          key={l.href}
                          href={l.href}
                          onClick={() => {
                            setSearch("");
                            setMobileSearchOpen(false);
                          }}
                        >
                          <span>{l.label}</span>
                          <ArrowUpRight size={14} />
                        </Link>
                      ))}
                      {matchedLessons.map((les) => (
                        <Link
                          key={les.id}
                          href={
                            les.unlocked
                              ? `/app/lesson/${les.id}`
                              : "/app/billing"
                          }
                          onClick={() => {
                            setSearch("");
                            setMobileSearchOpen(false);
                          }}
                        >
                          <span className="search-lesson-meta">
                            <strong>{les.title}</strong>
                            <small>{les.moduleTitle}</small>
                          </span>
                          {les.unlocked ? (
                            <ArrowUpRight size={14} />
                          ) : (
                            <Lock size={13} />
                          )}
                        </Link>
                      ))}
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        )}
        {!isCoursePlayer && activeLiveSession && (
          <div
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              flexWrap: "wrap",
              padding: "10px 20px",
              background: "linear-gradient(90deg, #991b1b 0%, #b91c1c 45%, #002751 100%)",
              color: "#ffffff",
              fontSize: "13.5px",
              borderBottom: "1px solid rgba(255,255,255,0.16)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                minWidth: 0,
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "3px 9px",
                  borderRadius: "999px",
                  background: "rgba(255,255,255,0.18)",
                  fontSize: "11px",
                  fontWeight: 700,
                  letterSpacing: "0.05em",
                  textTransform: "uppercase",
                  flexShrink: 0,
                }}
              >
                <Radio size={13} />
                Live now
              </span>
              <span
                style={{
                  fontWeight: 600,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {activeLiveSession.title}
              </span>
              <span style={{ opacity: 0.85, fontSize: "12.5px" }}>
                · Hosted by {activeLiveSession.host}
              </span>
            </div>
            <Link
              href={`/app/live/${activeLiveSession.id}`}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                padding: "6px 14px",
                borderRadius: "999px",
                background: "#ffffff",
                color: "#991b1b",
                fontWeight: 700,
                fontSize: "12.5px",
                textDecoration: "none",
                flexShrink: 0,
              }}
            >
              {user.role === "Admin" ? "Open live studio" : "Join live class"}
              <ArrowUpRight size={14} />
            </Link>
          </div>
        )}
        <main
          key={pathname}
          className={`workspace-content${isCoursePlayer ? " workspace-content-classroom" : ""}`}
        >
          <LearningSync />
          {children}
        </main>
        <footer className="workspace-footer">
          <span>One step closer to what’s next.</span>
          <span>
            {TRACKS.find((t) => t.id === user.enrolledClassId)?.name}{" "}
            <span className="green-dot" />
          </span>
          <Link href="/donate">
            <Heart size={13} /> Support a scholar
          </Link>
        </footer>
      </div>
      {/* Native App Bottom Navigation Bar (Mobile only, hidden on desktop) */}
      <nav
        className="mobile-bottom-nav"
        aria-label="Mobile application navigation"
      >
        <Link
          href={purchaseOnly ? "/app/library" : "/app/dashboard"}
          scroll={true}
          onClick={() =>
            window.scrollTo({ top: 0, left: 0, behavior: "instant" })
          }
          className={`mobile-tab ${(purchaseOnly ? buyerRoute && /library|learn-course/.test(pathname) : pathname === "/app/dashboard") ? "active" : ""}`}
        >
          {purchaseOnly ? (
            <ShoppingBag size={20} />
          ) : (
            <LayoutDashboard size={20} />
          )}
          <span>{purchaseOnly ? "Library" : "Overview"}</span>
        </Link>
        <Link
          href={purchaseOnly ? "/shop" : "/app/classes"}
          scroll={true}
          onClick={() =>
            window.scrollTo({ top: 0, left: 0, behavior: "instant" })
          }
          className={`mobile-tab ${pathname.startsWith(purchaseOnly ? "/shop" : "/app/classes") ? "active" : ""}`}
        >
          {purchaseOnly ? <Store size={20} /> : <Video size={20} />}
          <span>{purchaseOnly ? "Shop" : "Classes"}</span>
        </Link>
        <Link
          href={purchaseOnly ? "/app/account" : "/app/tracks"}
          scroll={true}
          onClick={() =>
            window.scrollTo({ top: 0, left: 0, behavior: "instant" })
          }
          className={`mobile-tab ${pathname.startsWith(purchaseOnly ? "/app/account" : "/app/tracks") ? "active" : ""}`}
        >
          {purchaseOnly ? <Settings size={20} /> : <BookOpen size={20} />}
          <span>{purchaseOnly ? "Account" : "Tracks"}</span>
        </Link>
        <Link
          href={purchaseOnly ? "/signup?enroll=1" : "/shop"}
          scroll={true}
          onClick={() =>
            window.scrollTo({ top: 0, left: 0, behavior: "instant" })
          }
          className={`mobile-tab ${!purchaseOnly && pathname.startsWith("/shop") ? "active" : ""}`}
        >
          {purchaseOnly ? <GraduationCap size={20} /> : <Store size={20} />}
          <span>{purchaseOnly ? "Academy" : "Shop"}</span>
        </Link>
        <button
          type="button"
          className={`mobile-tab ${menu ? "active" : ""}`}
          onClick={() => setMenu(!menu)}
          aria-label={menu ? "Close menu drawer" : "Open menu drawer"}
          aria-expanded={menu}
        >
          <Menu size={20} />
          <span>More</span>
        </button>
      </nav>

      {/* Log Out Confirmation Dialog */}
      {showLogoutModal && (
        <div
          className="logout-modal-backdrop"
          role="presentation"
          onClick={() => !signingOut && setShowLogoutModal(false)}
        >
          <div
            className="logout-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="logout-dialog-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="logout-modal-icon">
              <LogOut size={24} />
            </div>
            <h3 id="logout-dialog-title">Log out of EA Academy?</h3>
            <p>
              Are you sure you want to log out? You will need to sign back in
              with your email ({user.email}) to access your enrolled tracks,
              classes, and assignments.
            </p>
            <div className="logout-modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowLogoutModal(false)}
                disabled={signingOut}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={signingOut}
                onClick={async () => {
                  setSigningOut(true);
                  try {
                    await signOut();
                    setShowLogoutModal(false);
                    setMenu(false);
                    router.push("/");
                  } catch {
                    setSigningOut(false);
                  }
                }}
              >
                {signingOut ? "Signing out…" : "Yes, Log out"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
