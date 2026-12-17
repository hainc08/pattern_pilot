import Markdown from "./Markdown";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AccountState,
  ApprovalRequest,
  AppStatus,
  ChatItem,
  FeedItem,
  Lang,
  LogEntry,
  SettingsView,
  TasksState,
  TaskSummary,
  UiInfo,
} from "../../shared/types";
import { dictionaries, type Dict } from "./i18n";
import SettingsPanel from "./Settings";
import Guide, { guideSeen } from "./Guide";
import Icon, { Logo, type IconName } from "./Icon";

const api = window.companion;

const THEME_KEY = "patternpilot.theme";

function savedTheme(): UiInfo["theme"] {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/** Follow Windows: Mica, light/dark and the accent colour chosen in Settings. */
function applyUi(ui: UiInfo): void {
  const root = document.documentElement;
  root.classList.toggle("mica", ui.mica);
  root.classList.toggle("dark", ui.dark);
  if (ui.accent) root.style.setProperty("--sys-accent", ui.accent);
  else root.style.removeProperty("--sys-accent");
}

type Feed = FeedItem;

export default function App() {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [status, setStatus] = useState<AppStatus>({
    mcp: "stopped",
    toolCount: 0,
  });
  const [feed, setFeed] = useState<Feed[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [tab, setTab] = useState<"chat" | "tasks" | "settings" | "account">(
    "chat",
  );
  const [ui, setUi] = useState<UiInfo>({
    mica: false,
    dark: false,
    accent: null,
    theme: "system",
  });
  const [tasks, setTasks] = useState<TasksState>({
    currentId: null,
    tasks: [],
  });
  const [guideOpen, setGuideOpen] = useState(() => !guideSeen());
  const [account, setAccount] = useState<AccountState | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [patternFile, setPatternFile] = useState<string | null>(null);
  // The file open before the last drop: the base style to compare with.
  const [baseFile, setBaseFile] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const lang: Lang = settings?.language || "vi";
  const t: Dict = dictionaries[lang];

  useEffect(() => {
    void api.getSettings().then(setSettings);
    void api.getStatus().then(setStatus);
    void api.listTasks().then(setTasks);
    void api.getAccount().then(setAccount);
    void api.setTheme(savedTheme()).then(setUi);
    const offs = [
      api.onUi(setUi),
      api.onAccount(setAccount),
      api.onTasks(setTasks),
      api.onStatus(setStatus),
      api.onLog((e) => setLogs((l) => [...l.slice(-499), e])),
      api.onChat((m) => setFeed((f) => [...f, { type: "chat", item: m }])),
      api.onApproval((req) =>
        setFeed((f) => [...f, { type: "approval", req, state: "pending" }]),
      ),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  useEffect(() => applyUi(ui), [ui]);

  const changeTheme = async (theme: UiInfo["theme"]) => {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* the choice then lasts until the app closes */
    }
    setUi(await api.setTheme(theme));
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [feed, busy]);

  // Save what the panel shows into the open task (main process writes the file).
  const taskId = tasks.currentId;
  useEffect(() => {
    if (!taskId) return;
    const timer = setTimeout(
      () => void api.saveTaskFeed(taskId, feed, patternFile),
      300,
    );
    return () => clearTimeout(timer);
  }, [taskId, feed, patternFile]);

  const addLocal = (role: ChatItem["role"], text: string) =>
    setFeed((f) => [
      ...f,
      {
        type: "chat",
        item: { id: `l${Date.now()}${Math.random()}`, role, text },
      },
    ]);

  const sendText = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || busy) return;
      setInput("");
      addLocal("user", text);
      setBusy(true);
      const res = await api.sendChat(text, patternFile || undefined);
      setBusy(false);
      if (!res.ok) {
        const msg =
          res.error === "NO_API_KEY"
            ? t.noApiKey
            : res.error === "NO_MODEL"
              ? t.noModel
              : res.error === "NO_ACCOUNT_ID"
                ? t.noAccountId
                : res.error === "EXTERNAL_PROVIDER"
                  ? t.externalProvider
                  : res.error === "CANCELLED"
                    ? t.cancelled
                    : res.error === "NOT_SIGNED_IN"
                      ? t.loginTitle
                      : res.error || "Error";
        addLocal("error", msg);
      }
    },
    [busy, t, patternFile],
  );

  const sendMessage = () => sendText(input);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (!file) return;
    const path = api.pathForFile(file);
    if (!/\.(pds|dsn)$/i.test(path)) {
      addLocal("error", t.patternBadType);
      return;
    }
    if (patternFile && patternFile !== path) setBaseFile(patternFile);
    setPatternFile(path);
  };

  const respond = (id: string, approved: boolean) => {
    void api.respondApproval(id, approved);
    setFeed((f) =>
      f.map((x) =>
        x.type === "approval" && x.req.id === id
          ? { ...x, state: approved ? "approved" : "rejected" }
          : x,
      ),
    );
  };

  const newChat = () => {
    void api.resetChat();
    setFeed([]);
    setPatternFile(null);
    setBaseFile(null);
    setTab("chat");
  };

  const openTask = async (id: string) => {
    if (busy) return addLocal("error", t.taskBusy);
    const res = await api.openTask(id);
    if (!res.ok || !res.task) return;
    setTasks((s) => ({ ...s, currentId: id }));
    setFeed(res.task.feed);
    setPatternFile(res.task.patternFile || null);
    setBaseFile(null);
    setTab("chat");
  };

  const deleteTask = async (task: TaskSummary) => {
    if (!window.confirm(t.taskDeleteConfirm(task.title))) return;
    const res = await api.deleteTask(task.id);
    if (!res.ok) return addLocal("error", t.taskBusy);
    if (task.id === tasks.currentId) {
      setFeed([]);
      setPatternFile(null);
      setBaseFile(null);
    }
  };

  const setLang = async (next: Lang) => {
    if (next !== lang) setSettings(await api.saveSettings({ language: next }));
  };
  const toggleLang = () => void setLang(lang === "vi" ? "en" : "vi");

  const logout = async () => {
    if (!window.confirm(t.logoutConfirm)) return;
    await api.logout();
    newChat();
  };

  const currentTitle = tasks.tasks.find((x) => x.id === tasks.currentId)?.title;

  // Nothing but the login screen until signed in (developer mode may skip it).
  const locked = account !== null && !account.signedIn && !account.devBypass;
  if (account === null) return <div className="app" />;
  if (locked) {
    return (
      <div className="app">
        <TitleBar t={t} />
        <LoginScreen
          t={t}
          devMode={account.devMode}
          cloudUrl={account.cloudUrl}
          lang={lang}
          onLang={toggleLang}
        />
      </div>
    );
  }

  return (
    <div
      className={`app ${dragging ? "dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragging) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {dragging && (
        <div className="drop-overlay">
          <Icon name="document" />
          <span>{t.dropHint}</span>
        </div>
      )}
      {guideOpen && (
        <Guide
          t={t}
          onClose={() => setGuideOpen(false)}
          onOpenSettings={() => {
            setGuideOpen(false);
            setTab("settings");
          }}
        />
      )}
      <TitleBar t={t} subtitle={tab === "chat" ? currentTitle : undefined} />
      <div className="shell">
        <nav className="rail" aria-label={t.appTitle}>
          <NavItem
            icon="chat"
            label={t.tabChat}
            active={tab === "chat"}
            onClick={() => setTab("chat")}
          />
          <NavItem
            icon="history"
            label={t.tabTasks}
            active={tab === "tasks"}
            onClick={() => setTab("tasks")}
            badge={tasks.tasks.length || undefined}
          />
          <div className="rail-spacer" />
          <NavItem
            icon="help"
            label={t.guideHelp}
            onClick={() => setGuideOpen(true)}
          />
          <NavItem
            icon="contact"
            label={t.tabAccount}
            active={tab === "account"}
            onClick={() => setTab("account")}
            avatar={initials(account)}
          />
          <NavItem
            icon="settings"
            label={t.tabSettings}
            active={tab === "settings"}
            onClick={() => setTab("settings")}
          />
        </nav>

        <div className="page">
          {tab === "settings" && settings ? (
            <div className="scroll">
              <PageHead title={t.tabSettings} />
              <section className="card group">
                <h3>{t.appearance}</h3>
                <label className="field">
                  <span>{t.theme}</span>
                  <select
                    value={ui.theme}
                    onChange={(e) =>
                      void changeTheme(e.target.value as UiInfo["theme"])
                    }
                  >
                    <option value="system">{t.themeSystem}</option>
                    <option value="light">{t.themeLight}</option>
                    <option value="dark">{t.themeDark}</option>
                  </select>
                </label>
                <label className="field">
                  <span>{t.language}</span>
                  <select
                    value={lang}
                    onChange={(e) => void setLang(e.target.value as Lang)}
                  >
                    <option value="vi">Tiếng Việt</option>
                    <option value="en">English</option>
                  </select>
                </label>
              </section>
              <SettingsPanel
                key={lang}
                t={t}
                settings={settings}
                onSaved={setSettings}
                showLlm={account.devBypass}
              />
            </div>
          ) : tab === "account" ? (
            <AccountPage
              account={account}
              t={t}
              lang={lang}
              onLogout={() => void logout()}
            />
          ) : tab === "tasks" ? (
            <TaskList
              state={tasks}
              t={t}
              lang={lang}
              busy={busy}
              onNew={newChat}
              onOpen={(id) => void openTask(id)}
              onRename={(id, title) => void api.renameTask(id, title)}
              onDelete={(task) => void deleteTask(task)}
            />
          ) : (
            <>
              <div className="chat-top">
                <PageHead title={t.tabChat}>
                  <button className="subtle" onClick={newChat} disabled={busy}>
                    <Icon name="add" />
                    {t.newChat}
                  </button>
                </PageHead>
                <StatusBar status={status} t={t} compact={feed.length > 0} />
                <AccountNotice
                  account={account}
                  t={t}
                  onOpen={() => setTab("account")}
                />
                <PatternBar
                  file={patternFile}
                  hideEmpty={feed.length > 0}
                  base={baseFile}
                  t={t}
                  disabled={busy || status.mcp !== "connected"}
                  onRemove={() => {
                    setPatternFile(null);
                    setBaseFile(null);
                  }}
                  onQuick={(prompt) => void sendText(prompt)}
                />
              </div>
              <main className="feed" aria-live="polite">
                {feed.length === 0 && <EmptyChat t={t} />}
                {feed.map((f) =>
                  f.type === "chat" ? (
                    <ChatBubble key={f.item.id} item={f.item} t={t} />
                  ) : (
                    <ApprovalCard
                      key={f.req.id}
                      req={f.req}
                      state={f.state}
                      t={t}
                      onRespond={respond}
                    />
                  ),
                )}
                {busy && (
                  <div className="thinking">
                    <span className="progress-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                    {t.thinking}
                  </div>
                )}
                <div ref={endRef} />
              </main>

              <div className="composer">
                <div className="composer-box">
                  <textarea
                    value={input}
                    placeholder={t.placeholder}
                    rows={3}
                    aria-label={t.placeholder}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void sendMessage();
                      }
                    }}
                  />
                  {busy ? (
                    <button
                      className="icon-btn danger"
                      onClick={() => void api.cancelChat()}
                      aria-label={t.stop}
                      title={t.stop}
                    >
                      <Icon name="stop" />
                    </button>
                  ) : (
                    <button
                      className="icon-btn accent"
                      onClick={() => void sendMessage()}
                      disabled={!input.trim() || status.mcp !== "connected"}
                      aria-label={t.send}
                      title={t.send}
                    >
                      <Icon name="send" />
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          <LogPanel
            open={logOpen}
            onToggle={() => setLogOpen(!logOpen)}
            logs={logs}
            onClear={() => setLogs([])}
            t={t}
          />
        </div>
      </div>
    </div>
  );
}

function initials(account: AccountState): string {
  const name = (account.fullName || account.email || "").trim();
  if (!name) return "";
  const parts = name.split(/[\s@.]+/).filter(Boolean);
  return (
    (parts[0]?.[0] || "") +
    (parts.length > 1 && account.fullName ? parts[parts.length - 1][0] : "")
  ).toUpperCase();
}

function TitleBar({ t, subtitle }: { t: Dict; subtitle?: string }) {
  return (
    <header className="titlebar">
      <Logo />
      <span className="titlebar-title">{t.appTitle}</span>
      {subtitle && <span className="titlebar-sub">{subtitle}</span>}
    </header>
  );
}

function NavItem({
  icon,
  label,
  active,
  onClick,
  badge,
  avatar,
}: {
  icon: IconName;
  label: string;
  active?: boolean;
  onClick: () => void;
  badge?: number;
  avatar?: string;
}) {
  return (
    <button
      className={`nav-item ${active ? "active" : ""}`}
      onClick={onClick}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      title={label}
    >
      {avatar ? (
        <span className="avatar small">{avatar}</span>
      ) : (
        <Icon name={icon} />
      )}
      {badge !== undefined && (
        <span className="nav-badge">{badge > 99 ? "99+" : badge}</span>
      )}
    </button>
  );
}

function PageHead({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}

function EmptyChat({ t }: { t: Dict }) {
  return (
    <div className="empty-chat">
      <svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true">
        <path
          d="M30 12h58l7 96H66L60 52l-7 56H24z"
          fill="var(--accent)"
          opacity="0.08"
        />
        <path
          d="M30 12h58l7 96H66L60 52l-7 56H24z"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M26 16h66l7 96"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1"
          strokeDasharray="3 3"
          opacity="0.5"
        />
        <path
          d="M44 30v34M40 35l4-6 4 6M40 59l4 6 4-6"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M74 12v8"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      <p>{t.emptyChat}</p>
    </div>
  );
}

function LoginScreen({
  t,
  devMode,
  cloudUrl,
  lang,
  onLang,
}: {
  t: Dict;
  devMode: boolean;
  cloudUrl: string;
  lang: Lang;
  onLang: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [otherAccount, setOtherAccount] = useState<string | null>(null);
  const registerUrl = `${cloudUrl.replace(/\/api\/v1\/?$/, "")}/dang-ky`;
  const canOpenRegister =
    /^https:\/\//.test(registerUrl) ||
    (devMode && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(registerUrl));

  const submit = async (force = false) => {
    if (!email.trim() || !password || busy) return;
    setBusy(true);
    setError(null);
    const res = await api.login(email, password, force);
    setBusy(false);
    if (res.ok) return;
    if (res.code === "machine_in_use" && !force) {
      setOtherAccount(res.signedInAs || "?");
      return;
    }
    setOtherAccount(null);
    setError(res.message);
  };

  return (
    <main className="login">
      <form
        className="login-card"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
      >
        <div className="login-brand">
          <Logo size={40} />
          <h1>{t.loginTitle}</h1>
          <p className="muted">{t.loginIntro}</p>
        </div>
        <label className="field">
          <span>{t.loginEmail}</span>
          <input
            type="email"
            autoComplete="username"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="field">
          <span>{t.loginPassword}</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <div className="infobar error" role="alert">
            <Icon name="error" />
            <span>{error}</span>
          </div>
        )}
        {otherAccount ? (
          <div className="infobar warning login-force">
            <Icon name="warning" />
            <div>
              <p>{t.loginForcePrompt(otherAccount)}</p>
              <div className="button-row">
                <button type="button" onClick={() => setOtherAccount(null)}>
                  {t.taskCancel}
                </button>
                <button
                  type="button"
                  className="accent"
                  disabled={busy}
                  onClick={() => void submit(true)}
                >
                  {t.loginForceButton}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <button
            type="submit"
            className="accent wide"
            disabled={busy || !email.trim() || !password}
          >
            {busy ? t.loginBusy : t.loginButton}
          </button>
        )}
        {canOpenRegister ? (
          <button
            type="button"
            className="subtle wide"
            onClick={() => window.open(registerUrl, "_blank")}
          >
            <Icon name="open" />
            {t.loginRegister}
          </button>
        ) : (
          <p className="caption muted">{t.loginNoAccount}</p>
        )}
        {devMode && (
          <button
            type="button"
            className="subtle"
            onClick={() => void api.skipLogin()}
          >
            {t.loginSkipDev}
          </button>
        )}
      </form>
      <button className="subtle lang-link" onClick={onLang} title={t.language}>
        <Icon name="language" />
        {lang === "vi" ? "English" : "Tiếng Việt"}
      </button>
    </main>
  );
}

function accountProblem(account: AccountState, t: Dict): string | null {
  const sub = account.subscription;
  if (!sub || sub.active) return null;
  return sub.reason === "locked"
    ? t.accountLocked
    : sub.reason === "unverified"
      ? t.accountUnverified
      : t.accountExpired;
}

/** Shown above the chat only when the plan needs attention. */
function AccountNotice({
  account,
  t,
  onOpen,
}: {
  account: AccountState;
  t: Dict;
  onOpen: () => void;
}) {
  if (account.devBypass) {
    return (
      <div className="infobar info">
        <Icon name="info" />
        <span>{t.accountDevBypass}</span>
      </div>
    );
  }
  const sub = account.subscription;
  const problem = accountProblem(account, t);
  const message = problem
    ? problem
    : sub && sub.remaining <= 0
      ? t.accountQuota(0, sub.quota)
      : sub?.expiringSoon && sub.paidUntil
        ? t.accountUntil(
            new Date(sub.paidUntil).toLocaleDateString(),
            sub.daysLeft,
          )
        : account.offline
          ? t.accountOffline
          : null;
  if (!message) return null;
  return (
    <button
      className={`infobar ${problem || (sub && sub.remaining <= 0) ? "error" : "warning"} clickable`}
      onClick={onOpen}
    >
      <Icon name={problem ? "error" : "warning"} />
      <span>{message}</span>
      <Icon name="chevronRight" className="end" />
    </button>
  );
}

function AccountPage({
  account,
  t,
  lang,
  onLogout,
}: {
  account: AccountState;
  t: Dict;
  lang: Lang;
  onLogout: () => void;
}) {
  const sub = account.subscription;
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(lang === "vi" ? "vi-VN" : "en-GB");
  const problem = accountProblem(account, t);
  const usedPct =
    sub && sub.quota > 0
      ? Math.min(100, Math.round((sub.used / sub.quota) * 100))
      : 0;
  return (
    <div className="scroll">
      <PageHead title={t.tabAccount} />
      {account.devBypass ? (
        <div className="infobar info">
          <Icon name="info" />
          <span>{t.accountDevBypass}</span>
        </div>
      ) : (
        <>
          <section className="card profile">
            <span className="avatar">
              {initials(account) || <Icon name="contact" />}
            </span>
            <div className="profile-text">
              <strong>{account.fullName || account.email}</strong>
              {account.fullName && (
                <span className="muted">{account.email}</span>
              )}
              {account.company && (
                <span className="muted">{account.company}</span>
              )}
            </div>
          </section>
          {problem && (
            <div className="infobar error">
              <Icon name="error" />
              <span>{problem}</span>
            </div>
          )}
          {account.offline && (
            <div className="infobar warning">
              <Icon name="warning" />
              <span>{t.accountOffline}</span>
            </div>
          )}
          {sub && (
            <section className="card group">
              <div className="row-between">
                <h3>
                  {t.accountPlan}: {sub.plan?.name || "—"}
                  {sub.plan?.isTrial ? ` (${t.accountTrial})` : ""}
                </h3>
                {account.links?.renew &&
                  /^https:\/\//.test(account.links.renew) && (
                    <button
                      className="subtle"
                      onClick={() =>
                        window.open(account.links!.renew!, "_blank")
                      }
                    >
                      <Icon name="open" />
                      {t.accountRenew}
                    </button>
                  )}
              </div>
              {sub.paidUntil && sub.active && (
                <p className={sub.expiringSoon ? "warn-text" : "muted"}>
                  {t.accountUntil(date(sub.paidUntil), sub.daysLeft)}
                </p>
              )}
              <div
                className="meter"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={sub.quota}
                aria-valuenow={sub.used}
                aria-label={t.accountQuota(sub.remaining, sub.quota)}
              >
                <span
                  style={{ width: `${usedPct}%` }}
                  className={sub.remaining <= 0 ? "full" : ""}
                />
              </div>
              <div className="row-between caption muted">
                <span>{t.accountUsage(sub.used, sub.quota)}</span>
                <strong>{t.accountQuota(sub.remaining, sub.quota)}</strong>
              </div>
            </section>
          )}
          {account.device && (
            <section className="card group">
              <h3>{t.accountDevice}</h3>
              <p className="muted">{account.device.name}</p>
            </section>
          )}
          <div className="button-row">
            <button onClick={onLogout}>
              <Icon name="signOut" />
              {t.logout}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function TaskList({
  state,
  t,
  lang,
  busy,
  onNew,
  onOpen,
  onRename,
  onDelete,
}: {
  state: TasksState;
  t: Dict;
  lang: Lang;
  busy: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (task: TaskSummary) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const when = (iso: string) =>
    new Date(iso).toLocaleString(lang === "vi" ? "vi-VN" : "en-GB", {
      dateStyle: "short",
      timeStyle: "short",
    });
  const save = (id: string) => {
    if (draft.trim()) onRename(id, draft);
    setEditing(null);
  };
  return (
    <div className="scroll">
      <PageHead title={t.tasksTitle}>
        <button className="accent" onClick={onNew} disabled={busy}>
          <Icon name="add" />
          {t.newChat}
        </button>
      </PageHead>
      {state.tasks.length === 0 && (
        <div className="empty-state">
          <Icon name="history" />
          <p>{t.tasksEmpty}</p>
        </div>
      )}
      <ul className="list">
        {state.tasks.map((task) => (
          <li
            key={task.id}
            className={`list-item ${task.id === state.currentId ? "current" : ""}`}
          >
            <Icon name="document" className="lead" />
            <div className="list-text">
              {editing === task.id ? (
                <input
                  autoFocus
                  value={draft}
                  maxLength={120}
                  aria-label={t.taskRename}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") save(task.id);
                    if (e.key === "Escape") setEditing(null);
                  }}
                />
              ) : (
                <button
                  className="task-title"
                  onClick={() => onOpen(task.id)}
                  disabled={busy}
                  title={task.title}
                >
                  {task.title}
                </button>
              )}
              <div className="caption muted">
                {when(task.updatedAt)}
                {task.id === state.currentId && (
                  <span className="tag">{t.taskCurrent}</span>
                )}
                {task.patternFile && (
                  <span className="file">
                    {task.patternFile.split(/[\\/]/).pop()}
                  </span>
                )}
              </div>
            </div>
            <div className="list-actions">
              {editing === task.id ? (
                <>
                  <button
                    className="icon-btn"
                    onClick={() => save(task.id)}
                    aria-label={t.taskSave}
                    title={t.taskSave}
                  >
                    <Icon name="check" />
                  </button>
                  <button
                    className="icon-btn"
                    onClick={() => setEditing(null)}
                    aria-label={t.taskCancel}
                    title={t.taskCancel}
                  >
                    <Icon name="close" />
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="icon-btn"
                    aria-label={t.taskRename}
                    title={t.taskRename}
                    onClick={() => {
                      setDraft(task.title);
                      setEditing(task.id);
                    }}
                  >
                    <Icon name="rename" />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={t.taskDelete}
                    title={t.taskDelete}
                    onClick={() => onDelete(task)}
                    disabled={busy && task.id === state.currentId}
                  >
                    <Icon name="delete" />
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatusBar({
  status,
  t,
  compact,
}: {
  status: AppStatus;
  t: Dict;
  compact?: boolean;
}) {
  const env = status.env;
  const mcpLabel = {
    connected: t.mcpConnected,
    connecting: t.mcpConnecting,
    error: t.mcpError,
    stopped: t.mcpStopped,
  }[status.mcp];
  const optitexOk = Boolean(
    env?.binaries?.["PDS.exe"] && env?.binaries?.["Mark.exe"],
  );
  const windows = env?.windows || [];
  return (
    <section className={`status card ${compact ? "compact" : ""}`}>
      <div className="status-row">
        <Pill
          ok={status.mcp === "connected"}
          warn={status.mcp === "connecting"}
          label={t.mcp}
          value={mcpLabel}
          title={status.mcpError}
        />
        <Pill
          ok={optitexOk}
          label={t.optitex}
          value={env ? (optitexOk ? t.detected : t.notDetected) : "—"}
        />
        <div className="status-buttons">
          <button
            className="icon-btn"
            onClick={() => void api.refreshStatus()}
            disabled={status.mcp !== "connected"}
            aria-label={t.refresh}
            title={t.refresh}
          >
            <Icon name="refresh" />
          </button>
          <button
            className="icon-btn"
            onClick={() => void api.reconnect()}
            aria-label={t.reconnect}
            title={t.reconnect}
          >
            <Icon name="sync" />
          </button>
        </div>
      </div>
      {!compact && (
      <div className="status-row caption">
        <Stat
          label={t.pdsCommands}
          value={
            env?.schemas?.PDS?.loaded ? env.schemas.PDS.command_count : "—"
          }
          err={env?.schemas?.PDS?.error}
        />
        <Stat
          label={t.markerCommands}
          value={
            env?.schemas?.Marker?.loaded
              ? env.schemas.Marker.command_count
              : "—"
          }
          err={env?.schemas?.Marker?.error}
        />
        <span className="windows muted">
          {windows.length === 0
            ? `${t.windows}: ${t.noWindows}`
            : windows.map((w) => (
                <span
                  key={w.handle}
                  className={`win ${w.foreground ? "fg" : ""}`}
                  title={w.title}
                >
                  {w.app}: {w.title}
                </span>
              ))}
        </span>
      </div>
      )}
      {status.mcp === "error" && status.mcpError && (
        <div className="error-line">{status.mcpError}</div>
      )}
    </section>
  );
}

function PatternBar({
  file,
  base,
  t,
  disabled,
  onRemove,
  onQuick,
  hideEmpty,
}: {
  hideEmpty?: boolean;
  file: string | null;
  base: string | null;
  t: Dict;
  disabled: boolean;
  onRemove: () => void;
  onQuick: (prompt: string) => void;
}) {
  if (!file && hideEmpty) return null;
  if (!file)
    return (
      <section className="pattern empty-pattern">
        <Icon name="document" />
        <span>{t.patternNone}</span>
      </section>
    );
  const nameOf = (p: string) => p.split(/[\\/]/).pop() || p;
  const name = nameOf(file);
  return (
    <section className="pattern">
      <div className="pattern-head">
        <Icon name="document" className="lead" />
        <div className="list-text">
          <strong title={file}>{name}</strong>
          <span className="caption muted">{t.patternOpen}</span>
        </div>
        <button
          className="icon-btn"
          onClick={onRemove}
          aria-label={t.patternRemove}
          title={t.patternRemove}
        >
          <Icon name="close" />
        </button>
      </div>
      {base && (
        <div className="caption muted" title={base}>
          {t.patternBase}: {nameOf(base)}
        </div>
      )}
      <div className="quick">
        <button
          className="chip"
          disabled={disabled}
          onClick={() => onQuick(t.quickReadPrompt)}
        >
          {t.quickRead}
        </button>
        <button
          className="chip"
          disabled={disabled}
          onClick={() => onQuick(t.quickScalePrompt)}
        >
          {t.quickScale}
        </button>
        <button
          className="chip"
          disabled={disabled}
          onClick={() => onQuick(t.quickLongerPrompt)}
        >
          {t.quickLonger}
        </button>
        <button
          className="chip"
          disabled={disabled}
          onClick={() => onQuick(t.quickWiderPrompt)}
        >
          {t.quickWider}
        </button>
        {base && (
          <button
            className="chip"
            disabled={disabled}
            onClick={() => onQuick(t.quickComparePrompt(base, file))}
          >
            {t.quickCompare(nameOf(base))}
          </button>
        )}
        {/* Flower motif quick action: on hold, the user will decide later. */}
      </div>
    </section>
  );
}

function Pill({
  ok,
  warn,
  label,
  value,
  title,
}: {
  ok: boolean;
  warn?: boolean;
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <div className="pill" title={title}>
      <span className={`dot ${ok ? "ok" : warn ? "warn" : "bad"}`} />
      <span className="muted">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function Stat({
  label,
  value,
  err,
}: {
  label: string;
  value: number | string;
  err?: string | null;
}) {
  return (
    <div className="stat" title={err || undefined}>
      <strong>{value}</strong>
      <span className="muted">{label}</span>
    </div>
  );
}

function ChatBubble({ item, t }: { item: ChatItem; t: Dict }) {
  if (item.role === "tool" && item.text === "context-reset")
    return (
      <div className="tool-line">
        <Icon name="info" />
        {t.contextReset}
      </div>
    );
  if (item.role === "tool") {
    const label =
      item.text === "ok"
        ? t.toolOk
        : item.text === "error"
          ? t.toolError
          : item.text.startsWith("approval")
            ? t.toolWaiting
            : item.text;
    return (
      <div className={`tool-line ${item.text === "error" ? "bad" : ""}`}>
        <Icon
          name={
            item.text === "error"
              ? "error"
              : item.text === "ok"
                ? "check"
                : "gear"
          }
        />
        <code>{item.tool}</code>
        <span>{label}</span>
      </div>
    );
  }
  if (item.role === "error")
    return (
      <div className="infobar error bubble-error" role="alert">
        <Icon name="error" />
        <span>{item.text}</span>
      </div>
    );
  if (item.role === "assistant")
    return (
      <div className="bubble assistant">
        <Markdown text={item.text} />
      </div>
    );
  return <div className={`bubble ${item.role}`}>{item.text}</div>;
}

function ApprovalCard({
  req,
  state,
  t,
  onRespond,
}: {
  req: ApprovalRequest;
  state: "pending" | "approved" | "rejected";
  t: Dict;
  onRespond: (id: string, ok: boolean) => void;
}) {
  const cmd = useMemo(
    () =>
      (req.commandLine || [])
        .map((a) => (/\s/.test(a) ? `"${a}"` : a))
        .join(" "),
    [req.commandLine],
  );
  return (
    <div className={`approval ${state}`}>
      <div className="approval-head">
        <Icon name="shield" className="lead" />
        <h3>
          {req.kind === "pattern"
            ? t.approvalTitlePattern
            : req.kind === "batch"
              ? t.approvalTitleBatch
              : t.approvalTitleLive}
        </h3>
      </div>
      <div className="approval-body">
        {req.kind === "pattern" && <PatternPlan req={req} t={t} />}
        {req.app && (
          <div className="kv">
            <span className="muted">{t.approvalApp}</span> {req.app}
          </div>
        )}
        {req.description && <p>{req.description}</p>}
        {req.scriptText && req.kind !== "pattern" && (
          <>
            <div className="muted label">{t.approvalScript}</div>
            <pre>{req.scriptText}</pre>
          </>
        )}
        {cmd && (
          <>
            <div className="muted label">{t.approvalCommand}</div>
            <pre className="cmd">{cmd}</pre>
          </>
        )}
        {req.warnings && req.warnings.length > 0 && (
          <div className="warnings">
            <div className="muted label">{t.approvalWarnings}</div>
            <ul>
              {req.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {state === "pending" ? (
        <div className="approval-actions">
          <button className="accent" onClick={() => onRespond(req.id, true)}>
            {t.approve}
          </button>
          <button onClick={() => onRespond(req.id, false)}>{t.reject}</button>
        </div>
      ) : (
        <div className={`approval-result ${state}`}>
          <Icon name={state === "approved" ? "check" : "close"} />
          {state === "approved" ? t.approved : t.rejected}
        </div>
      )}
    </div>
  );
}

function PatternPlan({ req, t }: { req: ApprovalRequest; t: Dict }) {
  // An <img> never runs scripts, so the server's SVG is shown safely as a data URL.
  const src = req.previewSvg
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(req.previewSvg)}`
    : null;
  return (
    <>
      <ol className="plan-steps">
        {req.steps && req.steps.length > 0
          ? req.steps.map((s, i) => <li key={i}>{t.planStep(s)}</li>)
          : (req.summary || []).map((s, i) => <li key={i}>{s}</li>)}
      </ol>
      {req.output && (
        <div className="kv">
          <span className="muted">{t.approvalOutput}:</span>{" "}
          <code>{req.output}</code>
        </div>
      )}
      {src && (
        <div className="preview">
          <div className="muted label">{t.approvalPreview}</div>
          <img src={src} alt={t.approvalPreview} />
        </div>
      )}
      {req.scriptText && (
        <details>
          <summary className="muted">{t.approvalDetails}</summary>
          <pre>{req.scriptText}</pre>
        </details>
      )}
    </>
  );
}

function LogPanel({
  open,
  onToggle,
  logs,
  onClear,
  t,
}: {
  open: boolean;
  onToggle: () => void;
  logs: LogEntry[];
  onClear: () => void;
  t: Dict;
}) {
  const errors = logs.filter((l) => l.level === "error").length;
  return (
    <section className={`logs ${open ? "open" : ""}`}>
      <div
        className="logs-head"
        onClick={onToggle}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onToggle()}
      >
        <span className="logs-title">
          <Icon name={open ? "chevronDown" : "chevronRight"} />
          {t.logs}
          <span className="count">{logs.length}</span>
          {errors > 0 && (
            <span className="count bad">
              <Icon name="error" /> {errors}
            </span>
          )}
        </span>
        {open && (
          <button
            className="subtle small"
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
          >
            {t.clear}
          </button>
        )}
      </div>
      {open && (
        <div className="logs-body">
          {logs.map((l) => (
            <details key={l.id} className={`log ${l.level}`}>
              <summary>
                <span className="time">{l.time.slice(11, 19)}</span>{" "}
                <span className="src">{l.source}</span> {l.message}
              </summary>
              {l.detail && <pre>{l.detail}</pre>}
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
