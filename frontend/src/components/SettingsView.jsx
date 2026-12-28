import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import Avatar from './Avatar.jsx';

const MAX_BIO_LENGTH = 1000;
export default function SettingsView({ user, onUserUpdate, onSaveBibleReadingLayout, onSaveReadingLineSpacing, onSaveReadingSync, onSaveReadingTextSize, onOpenChangePassword, defaultBibleModule, onSetDefaultBibleModule, defaultCommentaryModule, onSetDefaultCommentaryModule, defaultDictionaryModule, onSetDefaultDictionaryModule }) {
  const username = user?.username ?? '';

  // --- Profile (display name, bio, avatar) ---
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);

  const [showDeleteForm, setShowDeleteForm] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  async function handleDeleteAccount(e) {
    e.preventDefault();
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteMyAccount(deletePassword);
      await onUserUpdate();
    } catch (err) {
      setDeleteError(err.message);
      setDeleting(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    setExportError(null);
    try {
      const data = await api.exportMyData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `scriptkata-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err.message);
    } finally {
      setExporting(false);
    }
  }

  const [aiOptOut, setAiOptOut] = useState(user?.aiOptOut ?? false);
  const [aiToggleSaving, setAiToggleSaving] = useState(false);

  useEffect(() => {
    setAiOptOut(user?.aiOptOut ?? false);
  }, [user?.aiOptOut]);

  async function handleAiToggle() {
    const next = !aiOptOut;
    setAiToggleSaving(true);
    try {
      await api.updateMyProfile({ aiOptOut: next });
      setAiOptOut(next);
      await onUserUpdate();
    } finally {
      setAiToggleSaving(false);
    }
  }

  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarError, setAvatarError] = useState(null);
  const avatarInputRef = useRef(null);

  const [bannerUploading, setBannerUploading] = useState(false);
  const [bannerRemoving, setBannerRemoving] = useState(false);
  const [bannerError, setBannerError] = useState(null);
  const bannerInputRef = useRef(null);

  useEffect(() => {
    setDisplayName(user?.displayName ?? '');
    setBio(user?.bio ?? '');
  }, [user?.displayName, user?.bio]);

  async function handleProfileSave(e) {
    e.preventDefault();
    setProfileSaving(true);
    setProfileError(null);
    setProfileSaved(false);
    try {
      await api.updateMyProfile({ displayName: displayName || null, bio: bio || null });
      await onUserUpdate();
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 2000);
    } catch (err) {
      setProfileError(err.message);
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleBannerChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBannerUploading(true);
    setBannerError(null);
    try {
      await api.uploadUserBanner(file);
      await onUserUpdate();
    } catch (err) {
      setBannerError(err.message);
    } finally {
      setBannerUploading(false);
      e.target.value = '';
    }
  }

  async function handleBannerRemove() {
    setBannerRemoving(true);
    setBannerError(null);
    try {
      await api.removeUserBanner();
      await onUserUpdate();
    } catch (err) {
      setBannerError(err.message);
    } finally {
      setBannerRemoving(false);
    }
  }

  async function handleAvatarChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarUploading(true);
    setAvatarError(null);
    try {
      await api.uploadAvatar(file);
      await onUserUpdate();
    } catch (err) {
      setAvatarError(err.message);
    } finally {
      setAvatarUploading(false);
      e.target.value = '';
    }
  }

  // --- Bible module default ---
  const [bibleModules, setBibleModules] = useState([]);
  const [commentaryModules, setCommentaryModules] = useState([]);
  const [dictModules, setDictModules] = useState([]);
  const [loadingModules, setLoadingModules] = useState(true);

  useEffect(() => {
    Promise.all([
      api.listInstalledModules('BIBLE'),
      api.listInstalledModules('COMMENTARY'),
      api.listInstalledModules('DICT'),
    ]).then(([bible, commentary, dict]) => {
      setBibleModules(bible);
      setCommentaryModules(commentary);
      setDictModules(dict);
    }).catch(() => {}).finally(() => setLoadingModules(false));
  }, []);

  return (
    <div className="h-full w-full overflow-y-auto [scrollbar-gutter:stable]">
      <div className="mx-auto w-full max-w-lg p-8">
        <h2 className="mb-6 font-display text-2xl text-parchment">Settings</h2>

        {/* Profile */}
        <div className="mb-4 rounded-md border border-rule bg-panel p-4">
          <div className="mb-3 text-sm text-parchment">Profile</div>
          <form onSubmit={handleProfileSave}>
            {/* Banner */}
            <div className="mb-4">
              <div
                className="relative mb-2 h-24 w-full overflow-hidden rounded border border-rule bg-ink"
                style={user?.bannerUrl ? { backgroundImage: `url(${user.bannerUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}}
              >
                {!user?.bannerUrl && (
                  <span className="absolute inset-0 flex items-center justify-center text-xs text-muted">No banner</span>
                )}
                {bannerUploading && (
                  <div className="absolute inset-0 flex items-center justify-center bg-ink/60 text-xs text-parchment">Uploading…</div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => bannerInputRef.current?.click()}
                  disabled={bannerUploading || bannerRemoving}
                  className="rounded border border-rule px-3 py-1.5 text-xs hover:border-brass hover:text-parchment disabled:opacity-50"
                >
                  {bannerUploading ? 'Uploading…' : 'Upload banner'}
                </button>
                {user?.bannerUrl && (
                  <button
                    type="button"
                    onClick={handleBannerRemove}
                    disabled={bannerUploading || bannerRemoving}
                    className="rounded border border-rule px-3 py-1.5 text-xs hover:border-red-400 hover:text-red-400 disabled:opacity-50"
                  >
                    {bannerRemoving ? 'Removing…' : 'Remove'}
                  </button>
                )}
                <span className="text-xs text-muted">JPEG, PNG, WebP or GIF, max 10 MB</span>
              </div>
              {bannerError && <p className="mt-1 text-xs text-red-400">{bannerError}</p>}
              <input
                ref={bannerInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                onChange={handleBannerChange}
              />
            </div>

            {/* Avatar row */}
            <div className="mb-4 flex items-center gap-4">
              <div className="relative shrink-0">
                <Avatar username={username} avatarUrl={user?.avatarUrl} size={72} />
                {avatarUploading && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-full bg-ink/60 text-xs text-parchment">
                    …
                  </div>
                )}
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={avatarUploading}
                  className="rounded border border-rule px-3 py-1.5 text-xs hover:border-brass hover:text-parchment disabled:opacity-50"
                >
                  {avatarUploading ? 'Uploading…' : 'Upload photo'}
                </button>
                <p className="mt-1 text-xs text-muted">JPEG, PNG, WebP or GIF, max 5 MB</p>
                {avatarError && <p className="mt-1 text-xs text-red-400">{avatarError}</p>}
              </div>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                onChange={handleAvatarChange}
              />
            </div>

            {/* Display name */}
            <label className="mb-3 block">
              <span className="mb-1 block text-xs text-muted">Display name</span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={50}
                placeholder={username}
                className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted focus:border-brass focus:outline-none"
              />
            </label>

            {/* Bio */}
            <label className="mb-3 block">
              <span className="mb-1 block text-xs text-muted">Bio</span>
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={MAX_BIO_LENGTH}
                aria-describedby="bio-count bio-description"
                rows={3}
                className="w-full resize-none rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted focus:border-brass focus:outline-none"
              />
            </label>
            <div className="-mt-2 mb-3 text-xs text-muted">
              <div id="bio-count" className="text-right">{bio.length} / {MAX_BIO_LENGTH}</div>
              <p id="bio-description" className="mt-1">Describe your background, beliefs, Bible study interests, and preferences. When AI features are enabled, this information is used to personalize AI responses.</p>
            </div>

            {profileError && <p className="mb-2 text-xs text-red-400">{profileError}</p>}
            <button
              type="submit"
              disabled={profileSaving}
              className="rounded border border-rule px-3 py-1.5 text-xs hover:border-brass hover:text-parchment disabled:opacity-50"
            >
              {profileSaving ? 'Saving…' : profileSaved ? 'Saved' : 'Save profile'}
            </button>
          </form>
        </div>

        {/* Account */}
        <div className="mb-4 rounded-md border border-rule bg-panel p-4">
          <div className="mb-1 text-sm text-parchment">Account</div>
          <div className="mb-4 text-xs text-muted">
            Signed in as <span className="text-parchment">{username}</span>
          </div>
          <div className="mb-4 flex flex-wrap gap-2">
            <button
              onClick={onOpenChangePassword}
              className="rounded border border-rule px-3 py-1.5 text-xs hover:border-brass hover:text-parchment"
            >
              Change password
            </button>
            <button
              onClick={handleExport}
              disabled={exporting}
              className="rounded border border-rule px-3 py-1.5 text-xs hover:border-brass hover:text-parchment disabled:opacity-50"
            >
              {exporting ? 'Exporting…' : 'Export my data'}
            </button>
          </div>
          {exportError && <p className="mb-3 text-xs text-red-400">{exportError}</p>}
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs text-parchment">AI features</div>
              <div className="text-xs text-muted">{user?.aiEnabled && !aiOptOut ? 'Enabled' : 'Disabled'}</div>
            </div>
            {user?.aiEnabled && (
              <button
                type="button"
                onClick={handleAiToggle}
                disabled={aiToggleSaving}
                className={`ml-4 shrink-0 rounded border px-3 py-1.5 text-xs disabled:opacity-50 ${aiOptOut ? 'border-brass text-brass hover:border-rule hover:text-parchment' : 'border-rule hover:border-brass hover:text-parchment'}`}
              >
                {aiToggleSaving ? '…' : aiOptOut ? 'Re-enable' : 'Opt out'}
              </button>
            )}
          </div>
        </div>

        {/* Reading */}
        <div className="rounded-md border border-rule bg-panel p-4">
          <div className="mb-1 text-sm text-parchment">Reading</div>
          <div className="mb-3 text-xs text-muted">
            Default modules pre-load into new panes so you go straight to your preferred sources.
          </div>
          {loadingModules ? (
            <p className="text-xs text-muted">Loading…</p>
          ) : (
            <div className="flex flex-col gap-3">
              <label className="block">
                <span className="mb-1 block text-xs text-muted">Default Bible</span>
                {bibleModules.length === 0 ? (
                  <p className="text-xs text-muted">No Bible modules installed.</p>
                ) : (
                  <select
                    value={defaultBibleModule}
                    onChange={(e) => onSetDefaultBibleModule(e.target.value)}
                    className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment focus:border-brass"
                  >
                    <option value="">No default set</option>
                    {bibleModules.map((m) => (
                      <option key={m.name} value={m.name}>{m.description || m.name}</option>
                    ))}
                  </select>
                )}
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-muted">Default Commentary</span>
                {commentaryModules.length === 0 ? (
                  <p className="text-xs text-muted">No commentary modules installed.</p>
                ) : (
                  <select
                    value={defaultCommentaryModule}
                    onChange={(e) => onSetDefaultCommentaryModule(e.target.value)}
                    className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment focus:border-brass"
                  >
                    <option value="">No default set</option>
                    {commentaryModules.map((m) => (
                      <option key={m.name} value={m.name}>{m.description || m.name}</option>
                    ))}
                  </select>
                )}
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-muted">Default Dictionary</span>
                {dictModules.length === 0 ? (
                  <p className="text-xs text-muted">No dictionary modules installed.</p>
                ) : (
                  <select
                    value={defaultDictionaryModule}
                    onChange={(e) => onSetDefaultDictionaryModule(e.target.value)}
                    className="w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment focus:border-brass"
                  >
                    <option value="">No default set</option>
                    {dictModules.map((m) => (
                      <option key={m.name} value={m.name}>{m.description || m.name}</option>
                    ))}
                  </select>
                )}
              </label>
            </div>
          )}
          <ReadingSelect
            id="bible-reading-layout" label="Bible reading layout"
            description="Choose how Scripture text is displayed in the Bible reader."
            key={`layout-${user?.id}`}
            saved={user?.bibleReadingLayout ?? 'paragraph'}
            onSave={onSaveBibleReadingLayout}
          >
            <option value="paragraph">Paragraph</option>
            <option value="verse-by-verse">Verse-by-verse</option>
          </ReadingSelect>
          <ReadingSelect
            id="reading-line-spacing" label="Reading line spacing"
            key={`spacing-${user?.id}`}
            saved={user?.readingLineSpacing ?? 'normal'}
            onSave={onSaveReadingLineSpacing}
          >
            <option value="compact">Compact</option>
            <option value="normal">Normal (default)</option>
            <option value="relaxed">Relaxed</option>
            <option value="spacious">Spacious</option>
          </ReadingSelect>
          <ReadingSelect
            id="reading-position" label="Reading Position"
            key={`position-${user?.id}`}
            saved={user?.syncReadingPosition ? 'sync' : 'local'}
            description={user?.syncReadingPosition
              ? 'Resume where you last stopped reading on any device.'
              : 'Each device resumes its own previous reading position.'}
            onSave={value => onSaveReadingSync(value === 'sync')}
          >
            <option value="local">Remember separately on each device</option>
            <option value="sync">Synchronize across devices</option>
          </ReadingSelect>
          <ReadingTextSize key={user?.id} savedSize={user?.readingTextSize ?? 100} onSave={onSaveReadingTextSize} />
        </div>

        {/* Danger Zone */}
        <div className="mt-4 rounded-md border border-red-900/50 bg-panel p-4">
          <div className="mb-1 text-sm text-red-400">Danger Zone</div>
          {!showDeleteForm ? (
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted">Permanently delete your account and all your data.</p>
              <button
                onClick={() => setShowDeleteForm(true)}
                className="ml-4 shrink-0 rounded border border-red-900/50 px-3 py-1.5 text-xs text-red-400 hover:border-red-400"
              >
                Delete account
              </button>
            </div>
          ) : (
            <form onSubmit={handleDeleteAccount}>
              <p className="mb-3 text-xs text-muted">
                This will permanently delete your account, notes, highlights, bookmarks, and all other data. This cannot be undone. Enter your password to confirm.
              </p>
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Your password"
                autoFocus
                autoComplete="current-password"
                className="mb-3 w-full rounded border border-red-900/50 bg-ink px-3 py-2 text-sm text-parchment placeholder:text-muted focus:border-red-400 focus:outline-none"
              />
              {deleteError && <p className="mb-2 text-xs text-red-400">{deleteError}</p>}
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={deleting || !deletePassword}
                  className="rounded border border-red-900/50 px-3 py-1.5 text-xs text-red-400 hover:border-red-400 disabled:opacity-50"
                >
                  {deleting ? 'Deleting…' : 'Permanently delete my account'}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowDeleteForm(false); setDeletePassword(''); setDeleteError(null); }}
                  className="rounded border border-rule px-3 py-1.5 text-xs hover:text-parchment"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

function ReadingTextSize({ savedSize, onSave }) {
  const [readingTextSize, setReadingTextSize] = useState(savedSize);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => setReadingTextSize(savedSize), [savedSize]);

  function updatePreview(size) {
    setReadingTextSize(size);
    setSaved(false);
    setError(null);
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave(readingTextSize);
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-4 border-t border-rule pt-4">
      <fieldset disabled={saving} className="min-w-0 space-y-3">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="reading-text-size" className="text-xs text-muted">Reading text size</label>
            <div className="flex items-center gap-3">
              <output htmlFor="reading-text-size" className="text-sm tabular-nums text-parchment">{readingTextSize}%</output>
              <button
                type="button"
                onClick={() => updatePreview(100)}
                className="rounded border border-rule px-2 py-1 text-xs text-parchment hover:border-brass"
              >
                Reset size
              </button>
            </div>
          </div>
          <input
            id="reading-text-size"
            type="range"
            min={80}
            max={150}
            step={5}
            value={readingTextSize}
            aria-valuetext={`${readingTextSize} percent`}
            onChange={(event) => updatePreview(Number(event.target.value))}
            className="block w-full cursor-pointer accent-brass"
          />
          <figure className="rounded border border-rule bg-ink p-3">
            <figcaption className="mb-1 text-xs text-muted">Psalm 119:105 · NASB 1995</figcaption>
            <blockquote
              className="font-display text-parchment"
              style={{ fontSize: `${readingTextSize / 100}rem`, lineHeight: 1.6 }}
            >
              Your word is a lamp to my feet and a light to my path.
            </blockquote>
          </figure>
        </div>
        <button
          type="submit"
          disabled={readingTextSize === savedSize}
          className="rounded border border-rule px-3 py-1.5 text-xs text-parchment hover:border-brass disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save reading size'}
        </button>
        {saved && <p role="status" className="text-xs text-parchment">Reading size saved.</p>}
        {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
      </fieldset>
    </form>
  );
}

function ReadingSelect({ id, label, description, saved, onSave, children }) {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);

  async function change(event) {
    const next = event.target.value;
    setPending(next);
    setError(null);
    try {
      await onSave(next);
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="mt-4 space-y-2 border-t border-rule pt-4">
      <label htmlFor={id} className="block text-xs text-parchment">{label}</label>
      {description && <p id={id + '-description'} className="text-xs text-muted">{description}</p>}
      <select
        id={id}
        aria-describedby={description ? id + '-description' : undefined}
        value={pending ?? saved}
        onChange={change}
        disabled={pending !== null}
        className="block w-full rounded border border-rule bg-ink px-3 py-2 text-sm text-parchment focus:border-brass disabled:opacity-50"
      >
        {children}
      </select>
      {pending !== null && <p role="status" className="text-xs text-muted">Saving…</p>}
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
