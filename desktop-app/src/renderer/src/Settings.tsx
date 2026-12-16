import { useState } from "react";
import type { Settings, SettingsView } from "../../shared/types";
import type { Dict } from "./i18n";
import {
  isBundledServer,
  PROVIDERS,
  providerMeta,
} from "../../shared/providers";

const api = window.companion;

export default function SettingsPanel({
  t,
  settings,
  onSaved,
  showLlm = true,
}: {
  showLlm?: boolean;
  t: Dict;
  settings: SettingsView;
  onSaved: (s: SettingsView) => void;
}) {
  const [form, setForm] = useState<Settings>(() => pick(settings));
  const [apiKey, setApiKey] = useState("");
  const [note, setNote] = useState("");

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const save = async (keyAction?: "remove") => {
    try {
      const next = await api.saveSettings(
        pick(form),
        keyAction === "remove" ? "" : apiKey.trim() || undefined,
      );
      setApiKey("");
      onSaved(next);
      setNote(t.saved);
    } catch (e) {
      setNote((e as Error).message);
    }
  };

  const meta = providerMeta(form.llmProvider);
  // The key state shown belongs to the saved provider; it refreshes after Save.
  const keyState = settings.hasStoredKey
    ? t.apiKeyStored
    : settings.hasEnvKey
      ? t.apiKeyEnv
      : t.apiKeyNone;

  return (
    <div className="settings">
      <section className="card group">
        <h3>{t.sectionOptitex}</h3>
        <Field
          label={t.appDir}
          value={form.optitexAppDir}
          onChange={(v) => set("optitexAppDir", v)}
        />
        <Field
          label={t.sbcDir}
          value={form.optitexSbcDir}
          onChange={(v) => set("optitexSbcDir", v)}
        />
        <label className="field">
          <span>{t.runner}</span>
          <select
            value={form.runner}
            onChange={(e) =>
              set("runner", e.target.value as Settings["runner"])
            }
          >
            <option value="auto">{t.runnerAuto}</option>
            <option value="shell">{t.runnerShell}</option>
          </select>
        </label>
        {form.runner === "shell" && (
          <Field
            label={t.shellArgs}
            value={form.shellArgs}
            onChange={(v) => set("shellArgs", v)}
          />
        )}
      </section>
      <section className="card group">
        <h3>{t.sectionServer}</h3>
        <Field
          label={t.pythonPath}
          value={form.pythonPath}
          onChange={(v) => set("pythonPath", v)}
        />
        <Field
          label={t.serverDir}
          value={form.serverDir}
          onChange={(v) => set("serverDir", v)}
        />
      </section>
      {showLlm && (
        <section className="card group">
          <h3>{t.sectionLlm}</h3>
          <label className="field">
            <span>{t.provider}</span>
            <select
              value={form.llmProvider}
              onChange={(e) => {
                const p = e.target.value as Settings["llmProvider"];
                setForm((f) => ({
                  ...f,
                  llmProvider: p,
                  model: providerMeta(p).defaultModel,
                  baseUrl: "",
                }));
              }}
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {t.providers[p.id]}
                </option>
              ))}
            </select>
          </label>
          {meta.mode === "external" ? (
            <ExternalSetup
              t={t}
              provider={form.llmProvider}
              pythonPath={form.pythonPath}
              serverDir={form.serverDir}
            />
          ) : (
            <>
              {form.llmProvider === "cloudflare" && (
                <Field
                  label={t.cloudflareAccount}
                  value={form.cloudflareAccountId}
                  onChange={(v) => set("cloudflareAccountId", v)}
                />
              )}
              <Field
                label={t.model}
                value={form.model}
                placeholder={meta.modelHint}
                list="model-suggestions"
                onChange={(v) => set("model", v)}
              />
              <datalist id="model-suggestions">
                {meta.models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              <Field
                label={t.baseUrl}
                value={form.baseUrl}
                placeholder={meta.baseUrl || ""}
                onChange={(v) => set("baseUrl", v)}
              />
              <label className="field">
                <span>
                  {t.apiKey} <em className="muted">({keyState})</em>
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  placeholder={t.apiKeyPlaceholder}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </label>
              <p className="muted small-text">
                {t.providerNotes[form.llmProvider]}
              </p>
            </>
          )}
        </section>
      )}

      <div className="settings-actions">
        {showLlm && settings.hasStoredKey && (
          <button className="subtle" onClick={() => void save("remove")}>
            {t.removeKey}
          </button>
        )}
        <button
          onClick={() =>
            setForm({ ...settings.defaults, language: form.language })
          }
        >
          {t.reset}
        </button>
        <button className="accent" onClick={() => void save()}>
          {t.save}
        </button>
      </div>
      {note && <p className="note">{note}</p>}
      <p className="muted caption">{t.byol}</p>
    </div>
  );
}

function pick(s: Settings): Settings {
  const {
    language,
    pythonPath,
    serverDir,
    optitexAppDir,
    optitexSbcDir,
    runner,
    shellArgs,
    llmProvider,
    model,
    baseUrl,
    cloudflareAccountId,
  } = s;
  return {
    language,
    pythonPath,
    serverDir,
    optitexAppDir,
    optitexSbcDir,
    runner,
    shellArgs,
    llmProvider,
    model,
    baseUrl,
    cloudflareAccountId,
  };
}

function Field({
  label,
  value,
  placeholder,
  list,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  list?: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={value}
        spellCheck={false}
        placeholder={placeholder}
        list={list}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** Setup steps for apps that load the MCP server themselves (Claude Desktop, ChatGPT app). */
function ExternalSetup({
  t,
  provider,
  pythonPath,
  serverDir,
}: {
  t: Dict;
  provider: Settings["llmProvider"];
  pythonPath: string;
  serverDir: string;
}) {
  const [copied, setCopied] = useState(false);
  const bundled = isBundledServer(pythonPath);
  const snippet =
    provider === "claude-desktop"
      ? JSON.stringify(
          {
            mcpServers: {
              optitex: bundled
                ? { command: pythonPath, args: [] }
                : {
                    command: pythonPath,
                    args: ["-m", "ocp_mcp"],
                    env: { PYTHONPATH: serverDir },
                  },
            },
          },
          null,
          2,
        )
      : [
          "[mcp_servers.optitex]",
          `command = ${JSON.stringify(pythonPath)}`,
          bundled ? "args = []" : 'args = ["-m", "ocp_mcp"]',
          ...(bundled
            ? []
            : [`env = { PYTHONPATH = ${JSON.stringify(serverDir)} }`]),
        ].join("\n");
  const steps =
    provider === "claude-desktop" ? t.claudeDesktopSteps : t.chatgptAppSteps;
  const copy = async () => {
    await navigator.clipboard.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="external-setup">
      <p className="small-text">{t.externalIntro}</p>
      <ol className="small-text">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <pre className="snippet">{snippet}</pre>
      <button className="ghost" onClick={() => void copy()}>
        {copied ? t.copied : t.copySnippet}
      </button>
    </div>
  );
}
