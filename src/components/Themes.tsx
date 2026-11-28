import { Fragment, useState } from "react";
import { ArrowLeft, Check, ChevronRight, Copy, Download, Pencil, Plus, Share2, Trash2 } from "lucide-react";
import { useT } from "../i18n";
import { copyText, uid, useStore } from "../lib/store";
import { canManage } from "../lib/teams";
import type { VaultTheme } from "../lib/types";
import { SAME_AS_APP, SYSTEM, appColors, builtinThemes, findTheme, isHex, readableOn, normHex, parseTheme, terminalColors, themeCode, type Theme } from "../lib/themes";
import { Button, Field, IconButton, Modal } from "./ui";

type Kind = "app" | "terminal";

/** Detour's own two looks, for previews (the stylesheet holds them for the app). */
const DETOUR_LOOK: Record<string, Look> = {
  "detour-dark": { bg: "#111215", sidebar: "#0c0d0f", raised: "#1d1f24", text: "#ececef", muted: "#6c707a", accent: "#7a8cff", line: "rgba(255, 255, 255, 0.07)" },
  "detour-light": { bg: "#fbfbfc", sidebar: "#f2f2f4", raised: "#ffffff", text: "#17181c", muted: "#8a8d96", accent: "#4d5ee8", line: "rgba(10, 12, 20, 0.08)" },
};
interface Look {
  bg: string;
  sidebar: string;
  raised: string;
  text: string;
  muted: string;
  accent: string;
  line: string;
}
const lookOf = (theme: Theme): Look => {
  const v = appColors(theme);
  if (!v) return DETOUR_LOOK[theme.id]!;
  return { bg: v["--bg"]!, sidebar: v["--sidebar"]!, raised: v["--raised"]!, text: v["--text"]!, muted: v["--muted"]!, accent: v["--accent"]!, line: v["--line-strong"]! };
};

const settingKey = (kind: Kind) => (kind === "app" ? "theme" : "terminalTheme");

/* ---------- the rows in Settings ---------- */

/** A Theme row: the theme in use, and the picker behind it. */
export function ThemeSetting({ kind }: { kind: Kind }) {
  const t = useT().settings;
  const { settings, themes } = useStore();
  const [picking, setPicking] = useState(false);
  const value = settings[settingKey(kind)];
  const shown = kind === "app" ? themes.app : themes.terminal;
  const label = value === SYSTEM ? t.picker.system : value === SAME_AS_APP ? t.picker.sameAsApp : shown.name;
  return (
    <div className="setting">
      <span>{kind === "app" ? t.theme : t.terminalTheme}</span>
      <button className="theme-current" onClick={() => setPicking(true)}>
        <Swatch theme={shown} />
        <span>{label}</span>
        <ChevronRight size={14} className="muted" />
      </button>
      {picking && <ThemePicker kind={kind} onClose={() => setPicking(false)} />}
    </div>
  );
}

/* ---------- a host's theme ---------- */

/**
 * A host's terminal theme: "" for the setting's, a theme of its vault, or a built-in one.
 * `themes`: the vault's own, `vaultLabel` names them.
 */
export function HostThemeField({ value, themes: own, vaultLabel, onChange }: { value: string; themes: Theme[]; vaultLabel: string; onChange: (id: string) => void }) {
  const all = useT();
  const t = all.settings.picker;
  const { themes } = useStore();
  const [picking, setPicking] = useState(false);
  const chosen = value ? findTheme(value, own) : undefined;
  const shown = chosen ?? themes.terminal;

  const card = (id: string, name: string, preview: Theme) => {
    const on = (chosen ? value : "") === id;
    return (
      <div key={id || "setting"} className={`theme-card ${on ? "on" : ""}`}>
        <button type="button" className="theme-card-pick" aria-pressed={on} onClick={() => onChange(id)}>
          <Preview kind="terminal" theme={preview} />
        </button>
        <span className="theme-card-name">
          <span className="ellipsis">{name}</span>
          {on && <Check size={14} className="theme-card-check" />}
        </span>
      </div>
    );
  };

  return (
    <>
      <button type="button" className="theme-current" onClick={() => setPicking(true)}>
        <Swatch theme={shown} />
        <span>{chosen ? chosen.name : all.hosts.form.themeFromSettings}</span>
        <ChevronRight size={14} className="muted" />
      </button>
      {picking && (
        <Modal title={all.hosts.form.terminalTheme} width={780} onClose={() => setPicking(false)} onSubmit={() => setPicking(false)} footer={<><span className="grow" /><Button type="submit" variant="primary">{t.done}</Button></>}>
          <div className="theme-scroll">
            <div className="theme-grid">
              {card("", all.hosts.form.themeFromSettings, themes.terminal)}
              {builtinThemes.map((th) => card(th.id, th.name, th))}
            </div>
            {own.length > 0 && (
              <>
                <div className="theme-section">{vaultLabel}</div>
                <div className="theme-grid">{own.map((th) => card(th.id, th.name, th))}</div>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function Swatch({ theme }: { theme: Theme }) {
  const c = terminalColors(theme);
  return (
    <span className="theme-swatch" style={{ background: c.background }}>
      {[c.red, c.green, c.yellow, c.blue, c.magenta, c.cyan].map((col, i) => <i key={i} style={{ background: col }} />)}
    </span>
  );
}

/* ---------- picking, making, sharing and importing ---------- */

type View = { kind: "grid" } | { kind: "edit"; draft: VaultTheme } | { kind: "import" };

const PERSONAL = "personal";

function ThemePicker({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const all = useT();
  const t = all.settings.picker;
  const { settings, setSettings, themes, toast, ws, update } = useStore();
  const [view, setView] = useState<View>({ kind: "grid" });
  const key = settingKey(kind);
  const value = settings[key];
  const choose = (id: string) => setSettings({ [key]: id });
  // Your own themes, then each team's; a team's are changed by its owners and admins.
  const sections = ws.vaults
    .map((v) => ({ vault: v, list: ws.themes.filter((th) => th.vaultId === v.id) }))
    .filter((sec) => sec.list.length > 0);
  const targets = ws.vaults.filter((v) => v.kind === "personal" || (v.joined && canManage(v.myRole)));
  const editable = (th: VaultTheme) => targets.some((v) => v.id === th.vaultId);
  const same = (a: VaultTheme) => (b: VaultTheme) => a.id === b.id && a.vaultId === b.vaultId;

  const share = async (theme: Theme) =>
    toast((await copyText(themeCode(theme))) ? { text: t.copied(theme.name), tone: "success" } : { text: all.common.copyFailed, tone: "error" });

  const remove = (theme: VaultTheme) => {
    const before = settings;
    const fallbackId = kind === "app" ? "detour-dark" : SAME_AS_APP;
    update((w) => ({ ...w, themes: w.themes.filter((x) => !same(theme)(x)) }));
    setSettings({
      theme: settings.theme === theme.id ? "detour-dark" : settings.theme,
      terminalTheme: settings.terminalTheme === theme.id ? SAME_AS_APP : settings.terminalTheme,
      ...(value === theme.id ? { [key]: fallbackId } : {}),
    });
    toast({
      text: t.deleted(theme.name),
      action: {
        label: t.undo,
        run: () => {
          update((w) => ({ ...w, themes: w.themes.some(same(theme)) ? w.themes : [...w.themes, theme] }));
          setSettings({ theme: before.theme, terminalTheme: before.terminalTheme });
        },
      },
    });
  };

  const save = (draft: VaultTheme) => {
    update((w) => ({ ...w, themes: w.themes.some(same(draft)) ? w.themes.map((x) => (same(draft)(x) ? draft : x)) : [...w.themes, draft] }));
    setSettings({ [key]: draft.id });
    setView({ kind: "grid" });
  };

  const current = kind === "app" ? themes.app : themes.terminal;
  const copyOf = (theme: Theme): VaultTheme => ({ id: uid("theme-"), name: t.copyName(theme.name), c: [...theme.c], vaultId: PERSONAL });

  if (view.kind === "edit") {
    const isNew = !ws.themes.some(same(view.draft));
    return <ThemeEditor draft={view.draft} targets={isNew ? targets : []} onSave={save} onBack={() => setView({ kind: "grid" })} onClose={onClose} />;
  }
  if (view.kind === "import")
    return (
      <ImportTheme
        onBack={() => setView({ kind: "grid" })}
        onClose={onClose}
        onImported={(theme) => {
          // Imported into your own; "Edit copy" puts it in a team.
          save({ id: theme.id, name: theme.name, c: theme.c, vaultId: PERSONAL });
          toast({ text: t.added(theme.name), tone: "success" });
        }}
      />
    );

  const special = kind === "app" ? { id: SYSTEM, name: t.system } : { id: SAME_AS_APP, name: t.sameAsApp };
  const card = (theme: Theme, actions: { icon: typeof Copy; label: string; run: () => void }[]) => {
    const on = value === theme.id;
    return (
      <div key={theme.id} className={`theme-card ${on ? "on" : ""}`}>
        <button type="button" className="theme-card-pick" aria-pressed={on} onClick={() => choose(theme.id)}>
          <Preview kind={kind} theme={theme} />
        </button>
        <span className="theme-card-name">
          <span className="ellipsis">{theme.name}</span>
          <span className="theme-card-actions">
            {actions.map((a) => <IconButton key={a.label} type="button" icon={a.icon} label={a.label} onClick={a.run} />)}
          </span>
          {on && <Check size={14} className="theme-card-check" />}
        </span>
      </div>
    );
  };

  return (
    <Modal
      title={kind === "app" ? t.appTitle : t.terminalTitle}
      width={780}
      onClose={onClose}
      onSubmit={onClose}
      footer={
        <>
          <Button type="button" icon={Plus} onClick={() => setView({ kind: "edit", draft: copyOf(current) })}>{t.newTheme}</Button>
          <Button type="button" icon={Download} onClick={() => setView({ kind: "import" })}>{t.import}</Button>
          <span className="grow" />
          <Button type="submit" variant="primary">{t.done}</Button>
        </>
      }
    >
      <div className="theme-scroll">
        <div className="theme-grid">
          <div className={`theme-card ${value === special.id ? "on" : ""}`}>
            <button type="button" className="theme-card-pick" aria-pressed={value === special.id} onClick={() => choose(special.id)}>
              {kind === "app" ? (
                <span className="theme-split">
                  <Preview kind="app" theme={builtinThemes[0]!} />
                  <Preview kind="app" theme={builtinThemes[1]!} />
                </span>
              ) : (
                <Preview kind="terminal" theme={themes.app} />
              )}
            </button>
            <span className="theme-card-name">
              <span className="ellipsis">{special.name}</span>
              {value === special.id && <Check size={14} className="theme-card-check" />}
            </span>
          </div>
          {builtinThemes.map((th) => card(th, [
            { icon: Share2, label: t.share, run: () => void share(th) },
            { icon: Pencil, label: t.editCopy, run: () => setView({ kind: "edit", draft: copyOf(th) }) },
          ]))}
        </div>
        {sections.map(({ vault, list }) => (
          <Fragment key={vault.id}>
            <div className="theme-section">{vault.kind === "personal" ? t.yours : vault.name}</div>
            <div className="theme-grid">
              {list.map((th) =>
                card(
                  th,
                  editable(th)
                    ? [
                        { icon: Share2, label: t.share, run: () => void share(th) },
                        { icon: Pencil, label: t.edit, run: () => setView({ kind: "edit", draft: { ...th, c: [...th.c] } }) },
                        { icon: Trash2, label: all.common.delete, run: () => remove(th) },
                      ]
                    : [
                        { icon: Share2, label: t.share, run: () => void share(th) },
                        { icon: Pencil, label: t.editCopy, run: () => setView({ kind: "edit", draft: copyOf(th) }) },
                      ],
                ),
              )}
            </div>
          </Fragment>
        ))}
      </div>
    </Modal>
  );
}

/* ---------- making a theme ---------- */

/** `targets`: where a new theme can be kept, when there is a choice (your own, teams you manage). */
function ThemeEditor({ draft: initial, targets, onSave, onBack, onClose }: { draft: VaultTheme; targets: { id: string; name: string; kind: string }[]; onSave: (t: VaultTheme) => void; onBack: () => void; onClose: () => void }) {
  const t = useT().settings.picker;
  const [draft, setDraft] = useState(initial);
  const set = (i: number, v: string) => setDraft((d) => ({ ...d, c: d.c.map((x, j) => (j === i ? v : x)) }));
  const base = [t.background, t.text, t.cursor, t.selection];
  const ready = !!draft.name.trim();
  return (
    <Modal
      title={t.editTitle}
      width={780}
      onClose={onClose}
      onSubmit={() => ready && onSave({ ...draft, name: draft.name.trim() })}
      footer={
        <>
          <Button type="button" variant="ghost" icon={ArrowLeft} onClick={onBack}>{t.back}</Button>
          <span className="grow" />
          <Button type="submit" variant="primary" disabled={!ready}>{t.save}</Button>
        </>
      }
    >
      <div className="theme-editor">
        <div className="theme-editor-previews">
          <Preview kind="app" theme={draft} />
          <Preview kind="terminal" theme={draft} />
        </div>
        <div className="row">
          <Field label={t.name}>
            <input className="input" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} maxLength={60} />
          </Field>
          {targets.length > 1 && (
            <Field label={t.saveTo}>
              <select className="input" value={draft.vaultId} onChange={(e) => setDraft((d) => ({ ...d, vaultId: e.target.value }))}>
                {targets.map((v) => <option key={v.id} value={v.id}>{v.kind === "personal" ? t.yours : v.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        <div className="theme-base">
          {base.map((label, i) => (
            <ColorField key={label} label={label} value={draft.c[i]!} onChange={(v) => set(i, v)} />
          ))}
        </div>
        <div className="theme-ansi">
          {[0, 1].map((col) => (
            <div key={col} className="theme-ansi-col">
              <span />
              <span className="theme-ansi-head">{t.normal}</span>
              <span className="theme-ansi-head">{t.bright}</span>
              {t.roles.slice(col * 4, col * 4 + 4).map((role, k) => {
                const i = col * 4 + k;
                return (
                  <Fragment key={role}>
                    <span className="theme-ansi-label">{role}</span>
                    <ColorDot value={draft.c[4 + i]!} onChange={(v) => set(4 + i, v)} />
                    <ColorDot value={draft.c[12 + i]!} onChange={(v) => set(12 + i, v)} />
                  </Fragment>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

/** A colour with a picker and its hex code, for pasting. */
function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  const rgbOnly = value.slice(0, 7);
  return (
    <Field label={label}>
      <div className="color-field">
        <label className="color-dot" style={{ background: value }}>
          <input type="color" value={rgbOnly} onChange={(e) => { onChange(e.target.value); setText(e.target.value); }} />
        </label>
        <input
          className="input mono"
          value={text}
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            if (isHex(e.target.value)) onChange(normHex(e.target.value));
          }}
          onBlur={() => setText(value)}
        />
      </div>
    </Field>
  );
}

/** A colour to click and pick, its code written on it. */
function ColorDot({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="color-dot big" style={{ background: value, color: readableOn(value) }}>
      <span className="mono">{value.slice(1, 7)}</span>
      <input type="color" value={value.slice(0, 7)} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/* ---------- importing ---------- */

function ImportTheme({ onImported, onBack, onClose }: { onImported: (t: Theme) => void; onBack: () => void; onClose: () => void }) {
  const t = useT().settings.picker;
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const theme = parseTheme(text, uid("theme-"));
    if (!theme) return setError(t.notATheme);
    onImported(theme);
  };
  return (
    <Modal
      title={t.importTitle}
      width={560}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button type="button" variant="ghost" icon={ArrowLeft} onClick={onBack}>{t.back}</Button>
          <span className="grow" />
          <Button type="submit" variant="primary" disabled={!text.trim()}>{t.import}</Button>
        </>
      }
    >
      <Field label={t.importLabel} error={error}>
        <textarea
          className="input textarea mono"
          rows={6}
          value={text}
          autoFocus
          spellCheck={false}
          placeholder="detour-theme:1:…"
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            // Enter adds a line; Ctrl+Enter imports.
            if (e.key === "Enter" && !(e.ctrlKey || e.metaKey)) e.stopPropagation();
          }}
        />
      </Field>
    </Modal>
  );
}

/* ---------- previews ---------- */

/** The theme as a small window (the app) or a small terminal. */
function Preview({ kind, theme }: { kind: Kind; theme: Theme }) {
  return kind === "app" ? <AppPreview theme={theme} /> : <TermPreview theme={theme} />;
}

function AppPreview({ theme }: { theme: Theme }) {
  const l = lookOf(theme);
  const term = terminalColors(theme);
  return (
    <span className="app-preview" style={{ background: l.bg, color: l.text, borderColor: l.line }}>
      <span className="app-preview-side" style={{ background: l.sidebar, borderColor: l.line }}>
        <i style={{ background: l.accent }} />
        <i style={{ background: l.muted }} />
        <i style={{ background: l.muted }} />
        <i style={{ background: l.muted }} />
      </span>
      <span className="app-preview-main">
        <span className="app-preview-title" style={{ background: l.text }} />
        <span className="app-preview-row" style={{ background: l.raised, borderColor: l.line }}>
          <i style={{ background: l.muted }} />
          <b style={{ background: l.accent }} />
        </span>
        <span className="app-preview-term mono" style={{ background: term.background, color: term.foreground, borderColor: l.line }}>
          <span style={{ color: term.green }}>me@api-1</span>:<span style={{ color: term.blue }}>~</span>$ <span className="theme-cursor" style={{ background: term.cursor }} />
        </span>
      </span>
    </span>
  );
}

/** A prompt, an `ls` and the cursor, in the theme's colours. */
function TermPreview({ theme }: { theme: Theme }) {
  const c = terminalColors(theme);
  const prompt = (
    <>
      <span style={{ color: c.green }}>me@api-1</span>
      <span>:</span>
      <span style={{ color: c.blue }}>~</span>
      <span>$ </span>
    </>
  );
  return (
    <span className="theme-preview mono" style={{ background: c.background, color: c.foreground }}>
      <span>{prompt}ls</span>
      <span>
        <span style={{ color: c.blue }}>app</span>{"  "}
        <span style={{ color: c.blue }}>logs</span>{"  "}
        <span style={{ color: c.green }}>deploy.sh</span>{"  "}
        <span>notes.md</span>
      </span>
      <span>
        <span style={{ color: c.red }}>error</span>{" "}
        <span style={{ color: c.yellow }}>warn</span>{" "}
        <span style={{ color: c.magenta }}>v2.4</span>{" "}
        <span style={{ color: c.cyan }}>200 OK</span>
      </span>
      <span>
        {prompt}
        <span className="theme-cursor" style={{ background: c.cursor }} />
      </span>
    </span>
  );
}

