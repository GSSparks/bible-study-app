import { useEffect, useMemo, useRef, useState } from 'react';
import AiConfigurationTab from './AiConfigurationTab.jsx';
import { X } from 'lucide-react';
import { api } from '../api/client.js';
import { FONTS, applyFont, applyCustomThemeColors, clearCustomThemeColors } from '../utils/themes.js';

const TABS = ['Users', 'Modules', 'Posts', 'Media', 'Metrics', 'Branding', 'Devotionals', 'Reading Plans', 'Codex', 'AI'];
const MODULE_TYPES = ['BIBLE', 'COMMENTARY', 'DICT', 'BOOK'];

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(iso) {
  if (!iso) return 'never';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function AdminView() {
  const [tab, setTab] = useState('Users');

  return (
    <div className="h-full overflow-y-auto px-6 py-6 [scrollbar-gutter:stable]">
      <div className="mx-auto max-w-5xl">
        <h2 className="mb-4 font-display text-2xl text-parchment">Admin</h2>
        <div className="mb-6 flex flex-wrap gap-x-1 border-b border-rule">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`whitespace-nowrap px-4 py-2 text-sm font-medium transition-colors ${tab === t ? 'border-b-2 border-brass text-parchment' : 'text-muted hover:text-parchment'}`}
            >
              {t}
            </button>
          ))}
        </div>
        {tab === 'Users' && <UsersTab />}
        {tab === 'Modules' && <ModulesTab />}
        {tab === 'Posts' && <PostsTab />}
        {tab === 'Media' && <MediaTab />}
        {tab === 'Metrics' && <MetricsTab />}
        {tab === 'Branding' && <BrandingTab />}
        {tab === 'Devotionals' && <DevotionalsTab />}
        {tab === 'Reading Plans' && <ReadingPlansTab />}
        {tab === 'Codex' && <CodexTab />}
        {tab === 'AI' && <AiConfigurationTab />}
      </div>
    </div>
  );
}

function UsersTab() {
  const [users, setUsers] = useState([]);
  const [currentUserId, setCurrentUserId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [newRole, setNewRole] = useState('user');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState(null);
  const [updating, setUpdating] = useState(new Set()); // "${userId}:field"
  const [confirmDelete, setConfirmDelete] = useState(null); // userId

  function refresh() {
    setLoading(true);
    Promise.all([api.listUsers(), api.me()])
      .then(([userList, me]) => {
        setUsers(userList);
        setCurrentUserId(me.user?.id ?? null);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }

  useEffect(refresh, []);

  async function handleCreate(e) {
    e.preventDefault();
    if (password.length < 10) {
      setFormError('Password must be at least 10 characters.');
      return;
    }
    setCreating(true);
    setFormError(null);
    try {
      await api.createUser({ username, password, role: newRole });
      setUsername('');
      setPassword('');
      setNewRole('user');
      setShowForm(false);
      refresh();
    } catch (e) {
      setFormError(e.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleUpdate(userId, field, value) {
    const key = `${userId}:${field}`;
    setUpdating((prev) => new Set([...prev, key]));
    setError(null);
    try {
      const updated = await api.updateUser(userId, { [field]: value });
      setUsers((prev) => prev.map((u) => (u.id === userId ? updated : u)));
    } catch (e) {
      setError(e.message);
    } finally {
      setUpdating((prev) => { const next = new Set(prev); next.delete(key); return next; });
    }
  }

  async function handleDelete(userId) {
    setConfirmDelete(null);
    setError(null);
    try {
      await api.deleteUser(userId);
      setUsers((prev) => prev.filter((u) => u.id !== userId));
    } catch (e) {
      setError(e.message);
    }
  }

  if (loading) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-xs text-muted">{users.length} account{users.length === 1 ? '' : 's'}</p>
        <button
          onClick={() => setShowForm((v) => !v)}
          className="rounded bg-brass/90 px-3 py-1.5 text-xs font-medium text-ink hover:bg-brass"
        >
          {showForm ? 'cancel' : '+ create user'}
        </button>
      </div>

      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}

      {showForm && (
        <form onSubmit={handleCreate} className="mb-4 space-y-2 rounded-md border border-rule p-3">
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Username"
            className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (at least 10 characters)"
            className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted"
          />
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value)}
            className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment"
          >
            <option value="user">user</option>
            <option value="admin">admin</option>
          </select>
          {formError && <p className="text-sm text-red-400">{formError}</p>}
          <button
            type="submit"
            disabled={creating}
            className="w-full rounded bg-verdigris/80 px-3 py-1.5 text-xs text-parchment hover:bg-verdigris disabled:opacity-50"
          >
            {creating ? 'creating…' : 'create'}
          </button>
        </form>
      )}

      <div className="overflow-hidden rounded-md border border-rule">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-rule text-xs uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Username</th>
              <th className="px-3 py-2">Role</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">AI</th>
              <th className="px-3 py-2">Created</th>
              <th className="px-3 py-2">Last login</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const isSelf = u.id === currentUserId;
              return (
                <tr key={u.id} className={`border-b border-rule last:border-0 ${u.suspended ? 'opacity-60' : ''}`}>
                  <td className="px-3 py-2 text-parchment">
                    {u.username}
                    {isSelf && <span className="ml-1.5 text-xs text-muted">(you)</span>}
                  </td>

                  <td className="px-3 py-2">
                    <button
                      disabled={isSelf || updating.has(`${u.id}:role`)}
                      onClick={() => handleUpdate(u.id, 'role', u.role === 'admin' ? 'user' : 'admin')}
                      title={isSelf ? 'Cannot modify your own role' : u.role === 'admin' ? 'Admin — click to demote to user' : 'User — click to promote to admin'}
                      className={`rounded border px-2 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                        u.role === 'admin'
                          ? 'border-brass text-brass hover:border-rule hover:text-muted'
                          : 'border-rule text-muted hover:border-brass hover:text-brass'
                      }`}
                    >
                      {updating.has(`${u.id}:role`) ? '…' : u.role}
                    </button>
                  </td>

                  <td className="px-3 py-2">
                    <button
                      disabled={isSelf || updating.has(`${u.id}:suspended`)}
                      onClick={() => handleUpdate(u.id, 'suspended', !u.suspended)}
                      title={isSelf ? 'Cannot suspend your own account' : u.suspended ? 'Suspended — click to reinstate' : 'Active — click to suspend'}
                      className={`rounded border px-2 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                        u.suspended
                          ? 'border-red-500/60 text-red-400 hover:border-verdigris hover:text-verdigris'
                          : 'border-verdigris/60 text-verdigris hover:border-red-500/60 hover:text-red-400'
                      }`}
                    >
                      {updating.has(`${u.id}:suspended`) ? '…' : u.suspended ? 'suspended' : 'active'}
                    </button>
                  </td>

                  <td className="px-3 py-2">
                    <button
                      disabled={isSelf || updating.has(`${u.id}:aiEnabled`)}
                      onClick={() => handleUpdate(u.id, 'aiEnabled', !u.aiEnabled)}
                      title={isSelf ? 'Cannot modify your own AI access' : u.aiEnabled ? 'AI enabled — click to disable' : 'AI disabled — click to enable'}
                      className={`rounded border px-2 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                        u.aiEnabled
                          ? 'border-verdigris/60 text-verdigris hover:border-rule hover:text-muted'
                          : 'border-rule text-muted hover:border-verdigris/60 hover:text-verdigris'
                      }`}
                    >
                      {updating.has(`${u.id}:aiEnabled`) ? '…' : u.aiEnabled ? 'on' : 'off'}
                    </button>
                  </td>

                  <td className="px-3 py-2 text-muted">{formatDate(u.createdAt)}</td>
                  <td className="px-3 py-2 text-muted">{formatDate(u.lastLoginAt)}</td>

                  <td className="px-3 py-2 text-right">
                    {confirmDelete === u.id ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="text-xs text-muted">Delete?</span>
                        <button
                          onClick={() => handleDelete(u.id)}
                          className="rounded border border-red-500/60 px-2 py-0.5 text-xs text-red-400 hover:bg-red-500/10"
                        >
                          yes
                        </button>
                        <button
                          onClick={() => setConfirmDelete(null)}
                          className="rounded border border-rule px-2 py-0.5 text-xs text-muted hover:text-parchment"
                        >
                          no
                        </button>
                      </span>
                    ) : (
                      <button
                        disabled={isSelf}
                        onClick={() => setConfirmDelete(u.id)}
                        title={isSelf ? 'Cannot delete your own account' : 'Delete user and all their data'}
                        className="rounded border border-rule px-2 py-0.5 text-xs text-muted hover:border-red-400 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        delete
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const langNames = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' });
  } catch {
    return null;
  }
})();

const LANG_OVERRIDES = {
  grc: 'Ancient Greek',
  hbo: 'Ancient Hebrew',
  ojp: 'Old Japanese',
  enm: 'Middle English',
  lat: 'Latin',
  cop: 'Coptic',
  syr: 'Syriac',
  arc: 'Aramaic',
  got: 'Gothic',
};

function langLabel(code) {
  if (!code) return code;
  if (LANG_OVERRIDES[code]) return LANG_OVERRIDES[code];
  try {
    const name = langNames?.of(code);
    return name && name !== code ? name : code;
  } catch {
    return code;
  }
}

const ESWORD_REPO = 'e-Sword Library';

function filterESwordByType(catalog, t) {
  return catalog
    .filter((e) => e.type === t)
    .map((e) => ({ name: e.filename, description: e.title, _downloadUrl: e.downloadUrl }));
}

function ModulesTab() {
  const [type, setType] = useState('BIBLE');
  const [repos, setRepos] = useState([]);
  const [selectedRepo, setSelectedRepo] = useState('');
  const [swordAvailable, setSwordAvailable] = useState([]);
  const [installed, setInstalled] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingAvailable, setLoadingAvailable] = useState(false);
  const [error, setError] = useState(null);
  const [installing, setInstalling] = useState(null);
  const [installProgress, setInstallProgress] = useState(null);
  const [availableSearch, setAvailableSearch] = useState('');
  const [langFilter, setLangFilter] = useState('');
  const [hideInstalled, setHideInstalled] = useState(true);
  const [removing, setRemoving] = useState(null);
  const [toggling, setToggling] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadNote, setUploadNote] = useState(null);
  const [eswordCatalog, setESwordCatalog] = useState(null);

  const fetchingESword = useRef(false);

  const isESword = selectedRepo === ESWORD_REPO;

  // For e-Sword, derive the filtered list directly from state — no separate setAvailable needed.
  const available = useMemo(
    () => (isESword ? filterESwordByType(eswordCatalog ?? [], type) : swordAvailable),
    [isESword, eswordCatalog, type, swordAvailable],
  );

  function refresh() {
    setLoading(true);
    setError(null);
    api
      .listModuleVisibility(type)
      .then(setInstalled)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    api.listRepositories()
      .then((r) => setRepos([...r, ESWORD_REPO]))
      .catch((e) => setError(e.message));
  }, []);

  // Refresh installed list whenever the type tab changes.
  useEffect(() => {
    refresh();
    setAvailableSearch('');
    setLangFilter('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  // Load available modules when repo or type changes.
  useEffect(() => {
    if (!selectedRepo) return;
    setAvailableSearch('');
    setLangFilter('');

    if (isESword) {
      // e-Sword filtered list is derived via useMemo — just fetch the catalog once.
      if (eswordCatalog || fetchingESword.current) return;
      fetchingESword.current = true;
      setLoadingAvailable(true);
      api.fetchESwordCatalog()
        .then((catalog) => { setESwordCatalog(catalog); })
        .catch((e) => setError(e.message))
        .finally(() => { fetchingESword.current = false; setLoadingAvailable(false); });
      return;
    }

    // SWORD repo: fetch available modules and cancel stale requests.
    setSwordAvailable([]);
    let cancelled = false;
    api.listAvailableModules(selectedRepo, type)
      .then((mods) => { if (!cancelled) setSwordAvailable(mods); })
      .catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRepo, type]);

  async function handleInstall(mod) {
    const isESwordMod = typeof mod === 'object' && mod._downloadUrl;
    const moduleKey = isESwordMod ? mod.name : mod;
    setInstalling(moduleKey);
    setInstallProgress(isESwordMod
      ? { indeterminate: true, message: 'Starting…' }
      : { totalPercent: 0, filePercent: 0, message: '' });
    setError(null);
    try {
      if (isESwordMod) {
        const { jobId } = await api.installFromESwordLibrary(mod._downloadUrl);
        await new Promise((resolve, reject) => {
          const es = new EventSource(`/api/esword-library/install/progress/${jobId}`);
          es.addEventListener('progress', (e) => {
            try { setInstallProgress({ indeterminate: true, message: JSON.parse(e.data).message }); } catch { /* */ }
          });
          es.addEventListener('complete', () => { es.close(); resolve(); });
          es.addEventListener('job-error', (e) => {
            es.close();
            try { reject(new Error(JSON.parse(e.data).message)); } catch { reject(new Error('Install failed')); }
          });
          es.onerror = () => { es.close(); reject(new Error('Connection lost during install')); };
        });
      } else {
        const result = await api.installModule(selectedRepo, moduleKey);
        const { jobId } = result ?? {};
        if (!jobId) throw new Error('Server did not return a job ID — try restarting the backend.');
        await new Promise((resolve, reject) => {
          const es = new EventSource(`/api/modules/install/progress/${jobId}`);
          es.addEventListener('progress', (e) => {
            const data = JSON.parse(e.data);
            setInstallProgress({ totalPercent: data.totalPercent, filePercent: data.filePercent, message: data.message });
          });
          es.addEventListener('complete', () => { es.close(); resolve(); });
          es.addEventListener('job-error', (e) => {
            es.close();
            try { reject(new Error(JSON.parse(e.data).message)); } catch { reject(new Error('Install failed')); }
          });
          es.onerror = () => { es.close(); reject(new Error('Connection lost during install')); };
        });
      }
      refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setInstalling(null);
      setInstallProgress(null);
    }
  }

  async function handleRemove(moduleCode) {
    if (!confirm(`Remove ${moduleCode}? This deletes the installed files — it would need to be reinstalled to use again.`)) {
      return;
    }
    setRemoving(moduleCode);
    setError(null);
    try {
      await api.removeModule(moduleCode);
      refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setRemoving(null);
    }
  }

  async function handleToggle(moduleCode, current) {
    setToggling(moduleCode);
    try {
      await api.setModuleVisibility(moduleCode, !current);
      refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setToggling(null);
    }
  }

  async function handleUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setUploadNote(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/modules/upload', { method: 'POST', body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Upload failed');
      setUploadNote(body.note || 'Installed.');
      refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  return (
    <div>
      <div className="mb-4 flex gap-2">
        {MODULE_TYPES.map((t) => (
          <button
            key={t}
            onClick={() => setType(t)}
            className={`rounded px-3 py-1.5 text-xs ${
              type === t ? 'bg-brass/90 text-ink' : 'border border-rule text-muted hover:border-brass hover:text-parchment'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="mb-4 flex items-center gap-3">
        <label className="cursor-pointer rounded border border-dashed border-rule px-3 py-1.5 text-xs text-verdigris hover:border-verdigris hover:text-brass">
          {uploading ? 'uploading…' : '⇪ Upload a module'}
          <input type="file" accept=".zip,.bblx,.bbli,.cmtx,.dctx,.topx" className="hidden" onChange={handleUpload} disabled={uploading} />
        </label>
        {uploadNote && <p className="text-xs text-muted">{uploadNote}</p>}
        {!uploadNote && <p className="text-xs text-muted">Accepts SWORD .zip, Markdown module .zip, CCEL ThML .zip, or e-Sword files (.bblx/.bbli Bible, .cmtx commentary, .dctx dictionary, .topx topic notes).</p>}
      </div>

      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}

      {installing && installProgress && (
        <div className="mb-4 rounded-md border border-rule bg-ink/50 px-4 py-3">
          <div className="mb-1.5 flex items-center justify-between text-xs text-muted">
            <span>Installing <span className="font-mono text-parchment">{installing}</span>…</span>
            {!installProgress.indeterminate && (
              <span className="tabular-nums">{installProgress.totalPercent}%</span>
            )}
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-rule">
            {installProgress.indeterminate ? (
              <div className="h-full w-full animate-pulse rounded-full bg-brass/60" />
            ) : (
              <div
                className="h-full rounded-full bg-brass transition-all duration-300"
                style={{ width: `${installProgress.totalPercent}%` }}
              />
            )}
          </div>
          {installProgress.message && (
            <p className="mt-1 truncate text-xs text-muted">{installProgress.message}</p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-2 block text-xs uppercase tracking-wide text-muted">Browse &amp; install</label>
          <select
            value={selectedRepo}
            onChange={(e) => setSelectedRepo(e.target.value)}
            className="mb-3 w-full rounded-md border border-rule bg-ink px-3 py-2 text-sm"
          >
            <option value="">Select a repository…</option>
            {repos.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          {!isESword && available.length > 0 && (() => {
            const langs = [...new Set(available.map((m) => m.language).filter(Boolean))].sort((a, b) => {
              if (a === 'en') return -1;
              if (b === 'en') return 1;
              return langLabel(a).localeCompare(langLabel(b));
            });
            return langs.length > 1 ? (
              <select
                value={langFilter}
                onChange={(e) => setLangFilter(e.target.value)}
                className="mb-2 w-full rounded-md border border-rule bg-ink px-3 py-1.5 text-sm text-parchment focus:border-brass focus:outline-none"
              >
                <option value="">All languages ({available.length})</option>
                {langs.map((l) => (
                  <option key={l} value={l}>
                    {langLabel(l)} ({available.filter((m) => m.language === l).length})
                  </option>
                ))}
              </select>
            ) : null;
          })()}
          {(available.length > 0 || loadingAvailable) && (
            <input
              value={availableSearch}
              onChange={(e) => setAvailableSearch(e.target.value)}
              placeholder={isESword ? `Search ${available.length} modules…` : 'Filter modules…'}
              className="mb-2 w-full rounded-md border border-rule bg-ink px-3 py-1.5 text-sm text-parchment placeholder:text-muted focus:border-brass focus:outline-none"
              disabled={loadingAvailable}
            />
          )}
          {available.length > 0 && (
            <label className="mb-2 flex cursor-pointer items-center gap-2 text-xs text-muted hover:text-parchment">
              <input
                type="checkbox"
                checked={hideInstalled}
                onChange={(e) => setHideInstalled(e.target.checked)}
                className="accent-brass"
              />
              Hide already installed
            </label>
          )}
          <div className="max-h-96 overflow-y-auto overflow-x-hidden rounded-md border border-rule">
            {(() => {
              const installedNames = new Set(installed.map((m) => m.name));
              const installedSourceFiles = isESword
                ? new Set(installed.map((m) => m.sourceFile).filter(Boolean))
                : null;
              const q = availableSearch.toLowerCase();
              let shown = hideInstalled
                ? available.filter((m) => {
                    if (isESword && installedSourceFiles) return !installedSourceFiles.has(m.name);
                    return !installedNames.has(m.name);
                  })
                : available;
              if (langFilter) shown = shown.filter((m) => m.language === langFilter);
              if (q) shown = shown.filter((m) => m.name.toLowerCase().includes(q) || (m.description || '').toLowerCase().includes(q));
              if (!selectedRepo) return <p className="p-3 text-sm text-muted">Pick a repository to browse what's available.</p>;
              if (loadingAvailable) return <p className="p-3 text-sm text-muted">Fetching catalog…</p>;
              if (available.length === 0) return <p className="p-3 text-sm text-muted">No {type.toLowerCase()} modules found{isESword ? ' in the e-Sword Library' : ' in this repository'}.</p>;
              if (shown.length === 0 && hideInstalled && (installedNames.size > 0 || (isESword && (installedSourceFiles?.size ?? 0) > 0)) && !langFilter && !q) return <p className="p-3 text-sm text-muted">All available modules of this type are already installed.</p>;
              if (shown.length === 0) return <p className="p-3 text-sm text-muted">No matches{langFilter ? ` in ${langLabel(langFilter)}` : ''}{q ? ` for "${availableSearch}"` : ''}.</p>;
              return shown.map((m) => (
                <div key={m.name} className="flex items-center justify-between border-b border-rule px-3 py-2 text-sm last:border-0">
                  <div className="min-w-0 flex-1">
                    <div className="text-parchment">{m.description || m.name}</div>
                    <div className="flex items-center gap-2 font-mono text-xs text-muted">
                      <span className="truncate">{m.name}</span>
                      {m.language && <span className="shrink-0 rounded bg-ink px-1 py-px font-sans text-micro uppercase tracking-wide">{m.language}</span>}
                    </div>
                  </div>
                  <button
                    disabled={installing === m.name}
                    onClick={() => handleInstall(m._downloadUrl ? m : m.name)}
                    className="ml-2 shrink-0 rounded bg-verdigris/80 px-2 py-1 text-xs text-parchment hover:bg-verdigris disabled:opacity-50"
                  >
                    {installing === m.name ? 'installing…' : 'install'}
                  </button>
                </div>
              ));
            })()}
          </div>
        </div>

        <div>
          <label className="mb-2 block text-xs uppercase tracking-wide text-muted">Installed</label>
          {loading && <p className="text-sm text-muted">Loading…</p>}
          {!loading && (
            <div className="overflow-hidden rounded-md border border-rule">
              {installed.map((m) => (
                <div key={m.name} className="flex items-center justify-between border-b border-rule px-3 py-2 text-sm last:border-0">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-parchment">{m.description || m.name}</div>
                    <div className="font-mono text-xs text-muted">{m.name}</div>
                  </div>
                  <div className="ml-2 flex shrink-0 gap-1">
                    {!m.isMd && (
                      <button
                        disabled={toggling === m.name}
                        onClick={() => handleToggle(m.name, m.availableToUsers)}
                        className={`rounded border px-2 py-1 text-xs disabled:opacity-50 ${
                          m.availableToUsers
                            ? 'border-verdigris text-verdigris hover:border-red-400 hover:text-red-400'
                            : 'border-rule text-muted hover:border-brass hover:text-brass'
                        }`}
                        title={m.availableToUsers ? 'Visible to users — click to hide' : 'Hidden from users — click to show'}
                      >
                        {toggling === m.name ? '…' : m.availableToUsers ? 'available' : 'hidden'}
                      </button>
                    )}
                    <button
                      disabled={removing === m.name}
                      onClick={() => handleRemove(m.name)}
                      className="rounded border border-rule px-2 py-1 text-xs text-muted hover:border-red-400 hover:text-red-400 disabled:opacity-50"
                    >
                      {removing === m.name ? 'removing…' : 'remove'}
                    </button>
                  </div>
                </div>
              ))}
              {installed.length === 0 && <p className="p-3 text-sm text-muted">No modules installed of this type.</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


function PostsTab() {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [deleting, setDeleting] = useState(null);

  function refresh() {
    setLoading(true);
    api.listAdminPosts()
      .then(setPosts)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }
  useEffect(refresh, []);

  async function handleDelete(id) {
    if (!confirm('Delete this post and all its comments?')) return;
    setDeleting(id);
    try {
      await api.deleteAdminPost(id);
      setPosts((prev) => prev.filter((p) => p.id !== id));
    } catch (e) {
      setError(e.message);
    } finally {
      setDeleting(null);
    }
  }

  if (loading) return <p className="text-sm text-muted">Loading…</p>;
  if (error) return <p className="text-sm text-red-400">{error}</p>;

  return (
    <div>
      <p className="mb-4 text-xs text-muted">{posts.length} post{posts.length === 1 ? '' : 's'}</p>
      <div className="overflow-hidden rounded-md border border-rule">
        {posts.map((p) => (
          <div key={p.id} className="flex items-start gap-3 border-b border-rule px-4 py-3 last:border-0">
            <div className="min-w-0 flex-1">
              <div className="mb-0.5 flex items-center gap-2 text-xs text-muted">
                <span className="text-parchment">{p.author.username}</span>
                <span>·</span>
                <span>{formatDate(p.createdAt)}</span>
                {p._count.comments > 0 && <span>· {p._count.comments} comment{p._count.comments === 1 ? '' : 's'}</span>}
                {Array.isArray(p.mediaUrls) && p.mediaUrls.length > 0 && <span>· {p.mediaUrls.length} media</span>}
              </div>
              <p className="line-clamp-2 text-sm text-parchment/80">{p.body}</p>
            </div>
            <button
              disabled={deleting === p.id}
              onClick={() => handleDelete(p.id)}
              className="shrink-0 rounded border border-rule px-2 py-1 text-xs text-muted hover:border-red-400 hover:text-red-400 disabled:opacity-50"
            >
              {deleting === p.id ? '…' : 'delete'}
            </button>
          </div>
        ))}
        {posts.length === 0 && <p className="p-4 text-sm text-muted">No posts yet.</p>}
      </div>
    </div>
  );
}

const MEDIA_TYPE_LABELS = {
  avatar: 'Avatar',
  userBanner: 'User banner',
  scriptoriumBanner: 'Scriptorium banner',
  postMedia: 'Post image',
};

function MediaTab() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [removing, setRemoving] = useState(null);

  function refresh() {
    setLoading(true);
    api.listAdminMedia()
      .then(setItems)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }
  useEffect(refresh, []);

  async function handleRemove(item) {
    if (!confirm(`Remove this ${MEDIA_TYPE_LABELS[item.type]?.toLowerCase() ?? 'file'} for ${item.ownerName}?`)) return;
    const key = item.url;
    setRemoving(key);
    try {
      await api.deleteAdminMedia({ type: item.type, ownerId: item.ownerId, url: item.url });
      setItems((prev) => prev.filter((i) => !(i.url === item.url && i.ownerId === item.ownerId)));
    } catch (e) {
      setError(e.message);
    } finally {
      setRemoving(null);
    }
  }

  if (loading) return <p className="text-sm text-muted">Loading…</p>;
  if (error) return <p className="text-sm text-red-400">{error}</p>;

  return (
    <div>
      <p className="mb-4 text-xs text-muted">{items.length} uploaded file{items.length === 1 ? '' : 's'}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((item) => (
          <div key={`${item.type}-${item.ownerId}-${item.url}`} className="overflow-hidden rounded-md border border-rule bg-panel">
            <div className="relative aspect-video bg-ink">
              <img
                src={item.url}
                alt=""
                className="h-full w-full object-cover"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
              />
            </div>
            <div className="p-2">
              <div className="truncate text-xs text-parchment">{item.ownerName}</div>
              <div className="text-xs text-muted">{MEDIA_TYPE_LABELS[item.type] ?? item.type}</div>
              <button
                disabled={removing === item.url}
                onClick={() => handleRemove(item)}
                className="mt-1.5 w-full rounded border border-rule px-2 py-1 text-xs text-muted hover:border-red-400 hover:text-red-400 disabled:opacity-50"
              >
                {removing === item.url ? '…' : 'remove'}
              </button>
            </div>
          </div>
        ))}
        {items.length === 0 && <p className="col-span-full text-sm text-muted">No uploaded media yet.</p>}
      </div>
    </div>
  );
}

function MetricsTab() {
  const [metrics, setMetrics] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.getAdminMetrics().then(setMetrics).catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!metrics) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <MetricCard title="Database">
        <Stat label="Size" value={formatBytes(metrics.dbHealth.sizeBytes)} />
        <Stat label="Active connections" value={metrics.dbHealth.connections} />
      </MetricCard>

      <MetricCard title="Users">
        <Stat label="Total accounts" value={metrics.users.total} />
        <Stat label="Admins" value={metrics.users.admins} />
        <Stat label="Active (24h)" value={metrics.users.activeLast24h} />
        <Stat label="Active (7d)" value={metrics.users.activeLast7d} />
        <Stat label="Active (30d)" value={metrics.users.activeLast30d} />
      </MetricCard>

      <MetricCard title="Content">
        <Stat label="Notes" value={metrics.content.notes} />
        <Stat label="Highlights" value={metrics.content.highlights} />
        <Stat label="Bookmarks" value={metrics.content.bookmarks} />
        <Stat label="Personal modules" value={metrics.content.personalModules} />
      </MetricCard>
    </div>
  );
}

const BUILT_IN_THEMES = [
  { id: 'classic', label: 'Classic', bg: '#0D1B29', accent: '#E8A441', desc: 'Dark navy & gold' },
  { id: 'ember',   label: 'Ember',   bg: '#15171C', accent: '#C23B22', desc: 'Dark ink & seal red' },
  { id: 'vesper',  label: 'Vesper',  bg: '#140D07', accent: '#D49D3C', desc: 'Warm sepia & amber' },
  { id: 'vesper-dusk', label: 'Vesper Dusk', bg: '#140D07', accent: '#E1DAC7', desc: 'Amber & deeper parchment' },
  { id: 'aegean',  label: 'Aegean',  bg: '#081424', accent: '#38B2AC', desc: 'Deep ocean & teal' },
  { id: 'codex',   label: 'Codex',   bg: '#0D0D12', accent: '#C0392B', desc: 'Charcoal & crimson' },
  { id: 'gruvbox', label: 'Gruvbox', bg: '#1d2021', accent: '#fabd2f', desc: 'Earthy dark & yellow' },
];

function BrandingTab() {
  const [name, setName] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [logoUrl, setLogoUrl] = useState(null);
  const [theme, setThemeState] = useState('classic');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [error, setError] = useState(null);
  const [logoError, setLogoError] = useState(null);
  const [saved, setSaved] = useState(false);
  const logoInputRef = useRef(null);
  const [displayFont, setDisplayFont] = useState('inter');
  const [uiFont, setUiFont] = useState('inter');
  const [customThemes, setCustomThemes] = useState([]);
  const [showInstaller, setShowInstaller] = useState(false);
  const [installJson, setInstallJson] = useState('');
  const [installError, setInstallError] = useState(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    api
      .getBrandingSettings()
      .then((b) => {
        setName(b.name);
        setSiteUrl(b.siteUrl || '');
        setLogoUrl(b.logoUrl || null);
        setThemeState(b.theme || 'classic');
        setDisplayFont(b.displayFont || 'inter');
        setUiFont(b.uiFont || 'inter');
        setCustomThemes(b.customThemes || []);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  async function handleSave(e) {
    e?.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const knownFontIds = new Set(FONTS.map(f => f.id));
      const updated = await api.saveBrandingSettings({
        name,
        siteUrl,
        theme: theme === 'classic' ? null : theme,
        displayFont: (!displayFont || displayFont === 'inter' || !knownFontIds.has(displayFont)) ? null : displayFont,
        uiFont: (!uiFont || uiFont === 'inter' || !knownFontIds.has(uiFont)) ? null : uiFont,
      });
      if (updated.name !== undefined) setName(updated.name);
      if (updated.siteUrl !== undefined) setSiteUrl(updated.siteUrl || '');
      setSaved(true);
      setTimeout(() => window.location.reload(), 800);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleLogoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoUploading(true);
    setLogoError(null);
    try {
      const { logoUrl: url } = await api.uploadBrandLogo(file);
      setLogoUrl(url);
    } catch (e) {
      setLogoError(e.message);
    } finally {
      setLogoUploading(false);
      e.target.value = '';
    }
  }

  async function handleLogoRemove() {
    setLogoError(null);
    try {
      await api.deleteBrandLogo();
      setLogoUrl(null);
    } catch (e) {
      setLogoError(e.message);
    }
  }

  function handleThemeSelect(id, customThemeData) {
    setThemeState(id);
    clearCustomThemeColors();
    if (id === 'classic') {
      document.documentElement.removeAttribute('data-theme');
    } else if (customThemeData?.colors) {
      document.documentElement.removeAttribute('data-theme');
      applyCustomThemeColors(customThemeData.colors);
      if (customThemeData.fonts?.display && FONTS.some(f => f.id === customThemeData.fonts.display)) { setDisplayFont(customThemeData.fonts.display); applyFont('display', customThemeData.fonts.display); }
      if (customThemeData.fonts?.ui && FONTS.some(f => f.id === customThemeData.fonts.ui)) { setUiFont(customThemeData.fonts.ui); applyFont('ui', customThemeData.fonts.ui); }
    } else {
      document.documentElement.setAttribute('data-theme', id);
    }
  }

  function handleDisplayFontChange(fontId) {
    setDisplayFont(fontId);
    applyFont('display', fontId);
  }

  function handleUiFontChange(fontId) {
    setUiFont(fontId);
    applyFont('ui', fontId);
    applyFont('heading', fontId);
  }

  async function handleInstallTheme() {
    setInstallError(null);
    setInstalling(true);
    try {
      const parsed = JSON.parse(installJson);
      const saved = await api.saveCustomTheme(parsed);
      setCustomThemes((prev) => {
        const idx = prev.findIndex((t) => t.id === saved.id);
        if (idx >= 0) { const copy = [...prev]; copy[idx] = saved; return copy; }
        return [...prev, saved];
      });
      setInstallJson('');
      setShowInstaller(false);
    } catch (e) {
      setInstallError(e.message || 'Invalid JSON — check the format and try again.');
    } finally {
      setInstalling(false);
    }
  }

  async function handleDeleteCustomTheme(id) {
    try {
      await api.deleteCustomTheme(id);
      setCustomThemes((prev) => prev.filter((t) => t.id !== id));
      if (theme === id) {
        setThemeState('classic');
        clearCustomThemeColors();
        document.documentElement.removeAttribute('data-theme');
      }
    } catch (e) {
      setError(e.message);
    }
  }

  if (loading) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div className="space-y-4">
      {/* Name + URL */}
      <div className="space-y-3 rounded-md border border-rule p-4">
        <div>
          <label htmlFor="brand-name" className="mb-1 block text-xs uppercase tracking-wide text-muted">
            App name
          </label>
          <input
            id="brand-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted focus:border-brass focus:outline-none"
          />
          <p className="mt-1 text-xs text-muted">Shown in the sidebar for every visitor, including anonymous ones.</p>
        </div>

        <div>
          <label htmlFor="site-url" className="mb-1 block text-xs uppercase tracking-wide text-muted">
            Site URL
          </label>
          <input
            id="site-url"
            type="url"
            value={siteUrl}
            onChange={(e) => setSiteUrl(e.target.value)}
            placeholder="https://scriptkata.com"
            maxLength={255}
            className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted focus:border-brass focus:outline-none"
          />
          <p className="mt-1 text-xs text-muted">
            The public URL of this instance. Used to restrict cross-origin requests — leave blank to allow all origins.
          </p>
        </div>
      </div>

      {/* Logo */}
      <div className="rounded-md border border-rule p-4">
        <p className="mb-3 text-xs uppercase tracking-wide text-muted">Logo</p>
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 items-center justify-center rounded-md border border-rule bg-ink/60">
            {logoUrl ? (
              <img src={logoUrl} alt="Logo" className="h-full w-full rounded-md object-contain" />
            ) : (
              <span className="text-xs text-muted">None</span>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <input ref={logoInputRef} type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              disabled={logoUploading}
              className="rounded border border-rule px-3 py-1.5 text-xs text-muted hover:border-brass hover:text-parchment disabled:opacity-50"
            >
              {logoUploading ? 'Uploading…' : 'Upload logo'}
            </button>
            {logoUrl && (
              <button
                type="button"
                onClick={handleLogoRemove}
                className="rounded border border-rule px-3 py-1.5 text-xs text-muted hover:border-red-500/60 hover:text-red-400"
              >
                Remove
              </button>
            )}
          </div>
        </div>
        {logoError && <p className="mt-2 text-xs text-red-400">{logoError}</p>}
        <p className="mt-2 text-xs text-muted">PNG, JPG, or WebP — max 2 MB. Displayed at 32×32 in the sidebar.</p>
      </div>

      {/* Theme */}
      <div className="rounded-md border border-rule p-4">
        <p className="mb-3 text-xs uppercase tracking-wide text-muted">Theme</p>

        {/* Built-in themes */}
        <div className={`grid gap-2 grid-cols-3 sm:grid-cols-6`}>
          {/* A previously installed custom theme keeps precedence until removed. */}
          {BUILT_IN_THEMES.filter((t) => !customThemes.some((c) => c.id === t.id)).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleThemeSelect(t.id)}
              className={`flex flex-col items-center gap-1.5 rounded-lg border p-2 transition-colors ${
                theme === t.id ? 'border-brass/60 bg-brass/10' : 'border-rule/40 hover:border-rule'
              }`}
            >
              <span
                className="h-8 w-full rounded"
                style={{ background: `linear-gradient(135deg, ${t.bg} 60%, ${t.accent} 100%)` }}
              />
              <span className="text-xs text-parchment/80">{t.label}</span>
            </button>
          ))}
        </div>

        {/* Custom themes */}
        {customThemes.length > 0 && (
          <div className="mt-3">
            <p className="mb-1.5 text-xs uppercase tracking-wide text-muted">Installed</p>
            <div className="grid gap-2 grid-cols-3 sm:grid-cols-6">
              {customThemes.map((t) => {
                const bg = `rgb(${t.colors?.ink || '13 27 41'})`;
                const accent = `rgb(${t.colors?.brass || '232 164 65'})`;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleThemeSelect(t.id, t)}
                    className={`group relative flex flex-col items-center gap-1.5 rounded-lg border p-2 transition-colors ${
                      theme === t.id ? 'border-brass/60 bg-brass/10' : 'border-rule/40 hover:border-rule'
                    }`}
                  >
                    <span
                      className="h-8 w-full rounded"
                      style={{ background: `linear-gradient(135deg, ${bg} 60%, ${accent} 100%)` }}
                    />
                    <span className="text-xs text-parchment/80 truncate w-full text-center">{t.name}</span>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handleDeleteCustomTheme(t.id); }}
                      className="absolute right-1 top-1 hidden rounded p-0.5 text-muted hover:text-red-400 group-hover:flex"
                    >
                      <X size={10} />
                    </button>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <p className="mt-3 text-xs text-muted">Theme changes preview immediately — save to persist.</p>
      </div>

      {/* Fonts */}
      <div className="space-y-3 rounded-md border border-rule p-4">
        <p className="text-xs uppercase tracking-wide text-muted">Fonts</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-muted">Display / Reading</label>
            <select
              value={displayFont}
              onChange={(e) => handleDisplayFontChange(e.target.value)}
              className="w-full appearance-none rounded border border-rule bg-ink px-2 py-1.5 text-sm text-parchment focus:border-brass focus:outline-none cursor-pointer"
            >
              {FONTS.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">UI / Navigation</label>
            <select
              value={uiFont}
              onChange={(e) => handleUiFontChange(e.target.value)}
              className="w-full appearance-none rounded border border-rule bg-ink px-2 py-1.5 text-sm text-parchment focus:border-brass focus:outline-none cursor-pointer"
            >
              {FONTS.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Install custom theme */}
      <div className="space-y-2 rounded-md border border-rule p-4">
        <div className="flex items-center justify-between">
          <p className="text-xs uppercase tracking-wide text-muted">Install theme</p>
          <button
            type="button"
            onClick={() => { setShowInstaller((v) => !v); setInstallError(null); setInstallJson(''); }}
            className="text-xs text-verdigris hover:text-brass"
          >
            {showInstaller ? 'cancel' : '+ Install from JSON'}
          </button>
        </div>

        {showInstaller && (
          <div className="space-y-2">
            <textarea
              value={installJson}
              onChange={(e) => setInstallJson(e.target.value)}
              rows={6}
              spellCheck={false}
              placeholder={'{\n  "id": "my-theme",\n  "name": "My Theme",\n  "colors": {\n    "ink": "13 27 41",\n    "brass": "232 164 65"\n  }\n}'}
              className="w-full rounded border border-rule bg-ink px-3 py-2 font-mono text-xs text-parchment placeholder:text-muted/40 focus:border-brass focus:outline-none"
            />
            {installError && <p className="text-xs text-red-400">{installError}</p>}
            <div className="text-xs text-muted">
              Required keys: <code className="text-parchment/70">id</code> (slug), <code className="text-parchment/70">name</code>, <code className="text-parchment/70">colors</code> (object with any subset of the 12 color tokens).
              Optional: <code className="text-parchment/70">fonts</code> {'{'} <code className="text-parchment/70">display</code>, <code className="text-parchment/70">ui</code> {'}'}.
            </div>
            <button
              type="button"
              onClick={handleInstallTheme}
              disabled={installing || !installJson.trim()}
              className="rounded bg-verdigris/80 px-3 py-1.5 text-xs font-medium text-parchment hover:bg-verdigris disabled:opacity-40"
            >
              {installing ? 'Installing…' : 'Install theme'}
            </button>
          </div>
        )}
      </div>

      {/* Save */}
      {error && <p className="text-sm text-red-400">{error}</p>}
      {saved && <p className="text-sm text-verdigris">Saved.</p>}
      <div className="flex justify-end rounded-md border border-rule p-4">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="rounded bg-brass/90 px-4 py-2 text-sm font-medium text-ink hover:bg-brass disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save branding'}
        </button>
      </div>
    </div>
  );
}

function MetricCard({ title, children }) {
  return (
    <div className="rounded-md border border-rule bg-panel p-4">
      <h3 className="mb-3 text-xs uppercase tracking-wide text-muted">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="flex items-baseline justify-between">
      <span className="text-sm text-muted">{label}</span>
      <span className="font-display text-lg text-parchment">{value}</span>
    </div>
  );
}

const SCHEDULE_PLACEHOLDER = `[
  { "day": 1, "label": "Genesis 1–2", "passages": ["Gen 1", "Gen 2"] },
  { "day": 2, "label": "Genesis 3–5", "passages": ["Gen 3", "Gen 4", "Gen 5"] }
]`;

function parseSchedule(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw.trim());
  } catch {
    throw new Error('Invalid JSON — check for missing commas, quotes, or brackets');
  }
  if (!Array.isArray(parsed)) throw new Error('Schedule must be a JSON array');
  for (const entry of parsed) {
    if (typeof entry.day !== 'number') throw new Error('Each entry needs a numeric "day" field');
    if (!Array.isArray(entry.passages)) throw new Error('Each entry needs a "passages" array');
  }
  return parsed;
}

function ReadingPlansTab() {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // create
  const [showCreate, setShowCreate] = useState(false);
  const [cName, setCName] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cSchedule, setCSchedule] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(null);

  // edit
  const [editId, setEditId] = useState(null);
  const [eName, setEName] = useState('');
  const [eDesc, setEDesc] = useState('');
  const [eSchedule, setESchedule] = useState('');
  const [eOrigSchedule, setEOrigSchedule] = useState('');
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState(null);

  // delete
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(null);

  function refresh() {
    setLoading(true);
    api.listReadingPlans()
      .then(setPlans)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }
  useEffect(refresh, []);

  async function handleCreate(e) {
    e.preventDefault();
    setCreateError(null);
    let schedule;
    try {
      schedule = parseSchedule(cSchedule);
    } catch (err) {
      setCreateError(`Invalid schedule JSON: ${err.message}`);
      return;
    }
    setCreating(true);
    try {
      await api.createReadingPlan({ name: cName, description: cDesc || undefined, schedule });
      setCName(''); setCDesc(''); setCSchedule('');
      setShowCreate(false);
      refresh();
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function startEdit(plan) {
    setEditId(plan.id);
    setEName(plan.name);
    setEDesc(plan.description || '');
    setESchedule('');
    setEOrigSchedule('');
    setEditError(null);
    try {
      const full = await api.getReadingPlan(plan.id);
      const pretty = JSON.stringify(full.schedule, null, 2);
      setESchedule(pretty);
      setEOrigSchedule(pretty);
    } catch {
      // non-fatal — schedule textarea just stays empty
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setEditError(null);
    const data = { name: eName, description: eDesc || null };
    if (eSchedule.trim() && eSchedule !== eOrigSchedule) {
      try {
        data.schedule = parseSchedule(eSchedule);
      } catch (err) {
        setEditError(`Invalid schedule JSON: ${err.message}`);
        return;
      }
    }
    setSaving(true);
    try {
      await api.updateReadingPlan(editId, data);
      setEditId(null);
      refresh();
    } catch (err) {
      setEditError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id) {
    setConfirmDelete(null);
    setDeleting(id);
    try {
      await api.deleteReadingPlan(id);
      setPlans((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setError(err.message);
    } finally {
      setDeleting(null);
    }
  }

  if (loading) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-xs text-muted">{plans.length} plan{plans.length === 1 ? '' : 's'}</p>
        <button
          onClick={() => { setShowCreate((v) => !v); setCreateError(null); }}
          className="rounded bg-brass/90 px-3 py-1.5 text-xs font-medium text-ink hover:bg-brass"
        >
          {showCreate ? 'cancel' : '+ create plan'}
        </button>
      </div>

      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}

      {showCreate && (
        <form onSubmit={handleCreate} className="mb-4 space-y-2 rounded-md border border-rule p-3">
          <input
            value={cName}
            onChange={(e) => setCName(e.target.value)}
            placeholder="Plan name"
            required
            className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted focus:border-brass focus:outline-none"
          />
          <input
            value={cDesc}
            onChange={(e) => setCDesc(e.target.value)}
            placeholder="Description (optional)"
            className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted focus:border-brass focus:outline-none"
          />
          <div>
            <label className="mb-1 block text-xs text-muted">
              Schedule (JSON array of <code className="font-mono">{`{ day, label, passages[] }`}</code>)
            </label>
            <textarea
              value={cSchedule}
              onChange={(e) => setCSchedule(e.target.value)}
              placeholder={SCHEDULE_PLACEHOLDER}
              rows={6}
              required
              className="w-full rounded border border-rule bg-ink px-3 py-2 font-mono text-xs text-parchment placeholder:text-muted/50 focus:border-brass focus:outline-none"
            />
          </div>
          {createError && <p className="text-sm text-red-400">{createError}</p>}
          <button
            type="submit"
            disabled={creating}
            className="rounded bg-verdigris/80 px-3 py-1.5 text-xs text-parchment hover:bg-verdigris disabled:opacity-50"
          >
            {creating ? 'creating…' : 'create'}
          </button>
        </form>
      )}

      <div className="overflow-hidden rounded-md border border-rule">
        {plans.length === 0 && <p className="p-4 text-sm text-muted">No reading plans yet.</p>}
        {plans.map((plan) => (
          <div key={plan.id} className="border-b border-rule last:border-0">
            <div className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-parchment">{plan.name}</span>
                  {plan.isBuiltIn && (
                    <span className="rounded border border-brass/40 px-1.5 py-px text-micro uppercase tracking-wide text-brass">
                      built-in
                    </span>
                  )}
                  <span className="text-xs text-muted">{plan.dayCount} days</span>
                </div>
                {plan.description && (
                  <p className="mt-0.5 text-xs text-muted">{plan.description}</p>
                )}
              </div>
              <div className="flex shrink-0 gap-1">
                {!plan.isBuiltIn && (
                  <button
                    onClick={() => editId === plan.id ? setEditId(null) : startEdit(plan)}
                    className="rounded border border-rule px-2 py-1 text-xs text-muted hover:border-brass hover:text-parchment"
                  >
                    {editId === plan.id ? 'cancel' : 'edit'}
                  </button>
                )}
                {!plan.isBuiltIn && (
                  confirmDelete === plan.id ? (
                    <span className="inline-flex items-center gap-1">
                      <span className="text-xs text-muted">Delete?</span>
                      <button
                        onClick={() => handleDelete(plan.id)}
                        disabled={deleting === plan.id}
                        className="rounded border border-red-500/60 px-2 py-0.5 text-xs text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                      >
                        {deleting === plan.id ? '…' : 'yes'}
                      </button>
                      <button
                        onClick={() => setConfirmDelete(null)}
                        className="rounded border border-rule px-2 py-0.5 text-xs text-muted hover:text-parchment"
                      >
                        no
                      </button>
                    </span>
                  ) : (
                    <button
                      onClick={() => setConfirmDelete(plan.id)}
                      className="rounded border border-rule px-2 py-1 text-xs text-muted hover:border-red-400 hover:text-red-400"
                    >
                      delete
                    </button>
                  )
                )}
              </div>
            </div>

            {editId === plan.id && (
              <form onSubmit={handleSave} className="border-t border-rule bg-panel/30 px-4 py-3 space-y-2">
                <input
                  value={eName}
                  onChange={(e) => setEName(e.target.value)}
                  placeholder="Plan name"
                  required
                  className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted focus:border-brass focus:outline-none"
                />
                <input
                  value={eDesc}
                  onChange={(e) => setEDesc(e.target.value)}
                  placeholder="Description (optional)"
                  className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted focus:border-brass focus:outline-none"
                />
                <div>
                  <label className="mb-1 block text-xs text-muted">
                    Schedule JSON — edit to change, leave unmodified to keep as-is
                  </label>
                  <textarea
                    value={eSchedule}
                    onChange={(e) => setESchedule(e.target.value)}
                    rows={8}
                    className="w-full rounded border border-rule bg-ink px-3 py-2 font-mono text-xs text-parchment placeholder:text-muted/50 focus:border-brass focus:outline-none"
                  />
                </div>
                {editError && <p className="text-sm text-red-400">{editError}</p>}
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded bg-brass/90 px-3 py-1.5 text-xs font-medium text-ink hover:bg-brass disabled:opacity-50"
                >
                  {saving ? 'saving…' : 'save'}
                </button>
              </form>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function DevotionalsTab() {
  const [modules, setModules] = useState([]);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    Promise.all([api.listDevotionalModules(), api.getDevotionalSettings()])
      .then(([mods, settings]) => {
        setModules(mods);
        setSelected(settings.moduleCode || '');
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await api.setDevotionalModule(selected);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div>
      <form onSubmit={handleSave} className="space-y-3 rounded-md border border-rule p-4">
        <div>
          <label htmlFor="dev-module" className="mb-1 block text-xs uppercase tracking-wide text-muted">
            Active devotional module
          </label>
          {modules.length === 0 ? (
            <p className="text-sm text-muted">No devotional modules installed. Install a SWORD devotional (e.g. Daily Light, Spurgeon's Morning &amp; Evening) from the Modules tab.</p>
          ) : (
            <select
              id="dev-module"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment focus:border-brass focus:outline-none"
            >
              <option value="">— select module —</option>
              {modules.map((m) => (
                <option key={m.name} value={m.name}>{m.description || m.name}</option>
              ))}
            </select>
          )}
          <p className="mt-1 text-xs text-muted">Shown on the home screen daily reading. All users see the same module.</p>
        </div>

        {error && <p className="text-sm text-red-400">{error}</p>}
        {saved && <p className="text-sm text-verdigris">Saved.</p>}

        <button
          type="submit"
          disabled={saving || modules.length === 0}
          className="rounded bg-brass/90 px-3 py-1.5 text-xs font-medium text-ink hover:bg-brass disabled:opacity-50"
        >
          {saving ? 'saving…' : 'save'}
        </button>
      </form>
    </div>
  );
}

function CodexTab() {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  // Word study settings
  const [bibleModules, setBibleModules] = useState([]);
  const [defaultModule, setDefaultModule] = useState('KJV');
  const [savingModule, setSavingModule] = useState(false);
  const [moduleSettingMsg, setModuleSettingMsg] = useState(null);

  function refresh() {
    setLoading(true);
    api.listCodexCache()
      .then(setEntries)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => { refresh(); }, []);

  useEffect(() => {
    api.listInstalledModules('BIBLE').then((mods) => setBibleModules(mods || [])).catch(() => {});
    api.getCodexSettings().then((s) => setDefaultModule(s.defaultModule || 'KJV')).catch(() => {});
  }, []);

  async function saveDefaultModule() {
    setSavingModule(true);
    setModuleSettingMsg(null);
    try {
      await api.setCodexSettings({ defaultModule });
      setModuleSettingMsg('Saved.');
    } catch (e) {
      setModuleSettingMsg(`Error: ${e.message}`);
    } finally {
      setSavingModule(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    try {
      const blob = await api.exportCodexModule();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'codex-ai-summaries.zip';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  }

  async function handleDelete(id) {
    setDeletingId(id);
    try {
      await api.deleteCodexEntry(id);
      setEntries((prev) => prev.filter((e) => e.id !== id));
    } catch (e) {
      setError(e.message);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div>
      {/* ── Word Study Settings ─────────────────────────────────── */}
      <div className="mb-6 rounded border border-rule p-4">
        <h3 className="mb-1 text-sm text-parchment">Word Study Settings</h3>
        <p className="mb-3 text-xs text-muted">
          When a word study is triggered from the Bible reader, occurrences are scanned from this
          module. All users share one canonical result, so it must be a standardized translation.
        </p>
        <div className="flex items-center gap-3">
          <label className="text-xs text-muted">Default module</label>
          <select
            value={defaultModule}
            onChange={(e) => setDefaultModule(e.target.value)}
            className="rounded border border-rule bg-ink px-2 py-1 text-xs text-parchment focus:border-brass focus:outline-none"
          >
            {bibleModules.length === 0 && (
              <option value="KJV">KJV (default)</option>
            )}
            {bibleModules.map((m) => (
              <option key={m.name} value={m.name}>{m.description || m.name}</option>
            ))}
          </select>
          <button
            onClick={saveDefaultModule}
            disabled={savingModule}
            className="rounded border border-rule px-3 py-1 text-xs text-muted hover:border-brass hover:text-parchment disabled:opacity-40"
          >
            {savingModule ? 'Saving…' : 'Save'}
          </button>
          {moduleSettingMsg && (
            <span className="text-xs text-muted">{moduleSettingMsg}</span>
          )}
        </div>
      </div>

      {/* ── AI Overview Cache ────────────────────────────────────── */}
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h3 className="text-sm text-parchment">AI Overview Cache</h3>
          <p className="mt-0.5 text-xs text-muted">
            Summaries are generated by AI on first lookup and cached here. Export as a Markdown module to use as a custom DICT resource.
          </p>
        </div>
        <button
          onClick={handleExport}
          disabled={exporting || entries.length === 0}
          className="rounded border border-rule px-3 py-1.5 text-xs text-muted hover:border-brass hover:text-parchment disabled:opacity-40"
        >
          {exporting ? 'Exporting…' : 'Download Module (.zip)'}
        </button>
      </div>

      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}

      {loading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted">No overviews cached yet. Search topics in Codex to generate them.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-rule text-left text-xs uppercase tracking-wide text-muted">
              <th className="pb-2 pr-4">Topic</th>
              <th className="pb-2 pr-4">Query</th>
              <th className="pb-2 pr-4">Type</th>
              <th className="pb-2 pr-4">Generated</th>
              <th className="pb-2" />
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id} className="border-b border-rule/40">
                <td className="py-2 pr-4 text-parchment">{entry.title}</td>
                <td className="py-2 pr-4 font-mono text-xs text-muted">{entry.query}</td>
                <td className="py-2 pr-4">
                  {entry.studyType ? (
                    <span className="rounded bg-brass/20 px-1.5 py-0.5 text-xs text-brass">
                      {entry.studyType === 'original' ? 'original lang' : 'word study'}
                    </span>
                  ) : (
                    <span className="text-xs text-muted/50">topic</span>
                  )}
                </td>
                <td className="py-2 pr-4 text-muted">{formatDate(entry.createdAt)}</td>
                <td className="py-2 text-right">
                  <button
                    onClick={() => handleDelete(entry.id)}
                    disabled={deletingId === entry.id}
                    className="rounded px-2 py-0.5 text-xs text-muted hover:text-red-400 disabled:opacity-40"
                    title="Delete from cache (will regenerate next time it's viewed)"
                  >
                    {deletingId === entry.id ? '…' : 'Delete'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}