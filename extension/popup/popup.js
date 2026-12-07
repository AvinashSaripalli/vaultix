import { generateTOTP } from '../lib/crypto.js';
import { apiLogin } from '../lib/api.js';
import {
  DEFAULT_LOCK_MS,
  getVaultTimeoutConfig,
  getBaseUrl,
  verifyMasterPasswordWithServer,
  syncVaultCache,
  isCacheStructValid,
} from '../lib/vaultSync.js';

const $ = (id) => document.getElementById(id);

let baseUrl = '';
let token = '';
let refreshToken = '';
let user = null;
let creds = [];
let tab = null;
let tabHost = '';
let lockMs = DEFAULT_LOCK_MS;
let timeoutMode = 'duration';
let lockAt = 0;
let lockTimerId = null;
let showAllSites = false;
let lastAutoSyncFocusAt = 0;

async function updateLockTimeout() {
  const config = await getVaultTimeoutConfig();
  lockMs = config.ms;
  timeoutMode = config.mode;
}

function requestBackgroundSync(opts) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: 'VAULTIX_SYNC_NOW', ...opts }, (resp) => {
        if (chrome.runtime.lastError || !resp) {
          resolve(null);
          return;
        }
        resolve(resp);
      });
    } catch {
      resolve(null);
    }
  });
}

init();

async function init() {
  try {
    // Keep chrome.storage.session at its default TRUSTED_CONTEXTS level: the
    // decrypted page cache must never be readable from content scripts, which
    // run in untrusted contexts on arbitrary websites. Content scripts receive
    // only host-matched credentials via the background worker (VAULTIX_GET_CREDS).
  } catch {
    /* Firefox may not need this */
  }

  baseUrl = await getBaseUrl();

  // Session data (cached master, decrypted cache, RSA private key) is scoped to
  // the server it was created against. If the server URL changed, drop it all —
  // otherwise stale credentials from another deployment (e.g. prod vs dev) will
  // be treated as live data.
  const sessMeta = await chrome.storage.session.get('vaultServer');
  if (sessMeta.vaultServer && sessMeta.vaultServer !== baseUrl) {
    await chrome.storage.session.remove(['master', 'cache', 'privKey']);
  }
  await chrome.storage.session.set({ vaultServer: baseUrl });

  const local = await chrome.storage.local.get(['token', 'refreshToken', 'user']);
  token = local.token || '';
  refreshToken = local.refreshToken || '';
  user = local.user || null;
  await updateLockTimeout();

  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabHost = hostOf(tab?.url || '');

  $('loginServer').textContent = baseUrl;
  $('lnkSettings').addEventListener('click', () => chrome.runtime.openOptionsPage());
  if ($('btnSettings')) {
    $('btnSettings').addEventListener('click', () => chrome.runtime.openOptionsPage());
  }
  if ($('lnkSettingsUnlock')) {
    $('lnkSettingsUnlock').addEventListener('click', () => chrome.runtime.openOptionsPage());
  }
  $('lnkOpenVault').addEventListener('click', () => chrome.tabs.create({ url: baseUrl }));
  if ($('lnkOpenVaultLogin')) {
    $('lnkOpenVaultLogin').addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: baseUrl });
    });
  }
  $('lnkRefresh').addEventListener('click', () => loadCreds(true));
  $('btnLock').addEventListener('click', lockVault);
  if ($('btnLogout')) $('btnLogout').addEventListener('click', logout);
  if ($('lnkLogoutUnlock')) $('lnkLogoutUnlock').addEventListener('click', logout);
  if ($('lnkLogoutFooter')) $('lnkLogoutFooter').addEventListener('click', logout);
  $('btnLogin').addEventListener('click', onLogin);
  $('btnUnlock').addEventListener('click', onUnlock);
  $('search').addEventListener('input', () => renderList());
  $('unlockUser').textContent = user ? user.email : '';
  $('toggleLoginMaster').addEventListener('click', () => toggleField('loginMaster', 'toggleLoginMaster'));
  $('toggleUnlockMaster').addEventListener('click', () => toggleField('unlockMaster', 'toggleUnlockMaster'));

  const sess = await chrome.storage.session.get(['master', 'cache']);
  const cacheValid =
    sess.master && sess.cache && (lockMs === Infinity || Date.now() - sess.cache.ts < lockMs);

  // Live-update popup whenever background auto-sync updates session cache or locks vault
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'session') return;
    if (changes.master && !changes.master.newValue) {
      clearInterval(lockTimerId);
      lockAt = 0;
      creds = [];
      $('unlockMaster').value = '';
      $('unlockUser').textContent = user ? user.email : '';
      show('viewUnlock');
      return;
    }
    if (changes.cache?.newValue && Array.isArray(changes.cache.newValue.creds)) {
      creds = changes.cache.newValue.creds;
      lockAt = lockMs === Infinity ? Infinity : (changes.cache.newValue.ts || Date.now()) + lockMs;
      if ($('viewList').style.display !== 'none') {
        renderList();
      }
    }
  });

  // Auto-check for server updates if the popup window regains focus while open
  window.addEventListener('focus', () => {
    if ($('viewList').style.display !== 'none' && Date.now() - lastAutoSyncFocusAt > 10000) {
      lastAutoSyncFocusAt = Date.now();
      loadCreds(false, { silent: true });
    }
  });

  if (token && user && cacheValid) {
    // Slide activity window timestamp when popup is actively used
    sess.cache.ts = Date.now();
    chrome.storage.session.set({ cache: sess.cache }).catch(() => {});

    creds = sess.cache.creds || [];
    lockAt = lockMs === Infinity ? Infinity : sess.cache.ts + lockMs;
    showList();
    startLockTimer();
    const needsFolderUpgrade = !isCacheStructValid(sess.cache);
    // Always run a silent sync-status check on popup open so changes from web/mobile appear automatically
    loadCreds(needsFolderUpgrade, { silent: true });
  } else if (token && user) {
    await chrome.storage.session.remove(['master', 'cache', 'privKey']);
    show('viewUnlock');
  } else {
    show('viewLogin');
  }
}

function show(view) {
  for (const v of ['viewLogin', 'viewUnlock', 'viewList']) {
    $(v).style.display = v === view ? 'block' : 'none';
  }
  const isUnlocked = view === 'viewList';
  const isLocked = view === 'viewUnlock';
  $('btnLock').style.display = isUnlocked ? 'inline-flex' : 'none';
  $('footerBar').style.display = isUnlocked ? 'flex' : 'none';
  if ($('btnLogout')) {
    $('btnLogout').style.display = (isUnlocked || isLocked) ? 'inline-flex' : 'none';
  }
}

async function onLogin() {
  const email = $('loginEmail').value.trim();
  const password = $('loginPassword').value;
  const master = $('loginMaster').value;
  $('loginError').textContent = '';
  if (!email || !password || !master) {
    $('loginError').textContent = 'All three fields are required.';
    return;
  }
  $('btnLogin').disabled = true;
  try {
    const data = await apiLogin(baseUrl, email, password);
    token = data.token;
    refreshToken = data.refreshToken || '';
    user = data.user;
    if ($('unlockUser')) $('unlockUser').textContent = user ? user.email : '';
    await updateLockTimeout();
    await chrome.storage.local.set({ token, refreshToken, user });

    // Validate the master password against the server first, so a stale or
    // mistyped value fails loudly instead of silently producing an empty vault.
    try {
      await verifyMasterPasswordWithServer(master, user);
    } catch (verifyErr) {
      await chrome.storage.local.remove(['token', 'refreshToken', 'user']);
      token = '';
      refreshToken = '';
      user = null;
      $('loginError').textContent =
        verifyErr.message === 'SESSION_EXPIRED'
          ? 'Session expired — try again.'
          : verifyErr.message === 'Invalid master password'
            ? 'Invalid master password. Cannot unlock this vault.'
            : verifyErr.message;
      return;
    }

    await chrome.storage.session.set({ master });
    await chrome.storage.session.remove(['privKey', 'cache']);
    await loadCreds(false);
  } catch (err) {
    $('loginError').textContent = err.message;
  } finally {
    $('btnLogin').disabled = false;
  }
}

async function onUnlock() {
  const master = $('unlockMaster').value;
  if (!master) return;
  $('unlockError').textContent = '';
  $('btnUnlock').disabled = true;
  try {
    // Server-verify before storing, so a wrong master is never cached.
    try {
      await verifyMasterPasswordWithServer(master, user);
    } catch (verifyErr) {
      $('unlockError').textContent =
        verifyErr.message === 'Invalid master password'
          ? 'Invalid master password.'
          : verifyErr.message === 'SESSION_EXPIRED'
            ? 'Session expired — sign out and sign in again.'
            : verifyErr.message;
      return;
    }

    await updateLockTimeout();
    await chrome.storage.session.set({ master });
    await chrome.storage.session.remove(['privKey', 'cache']);
    await loadCreds(false);
  } catch (err) {
    await chrome.storage.session.remove('master');
    $('unlockError').textContent = err.message;
  } finally {
    $('btnUnlock').disabled = false;
  }
}

async function lockVault() {
  clearInterval(lockTimerId);
  lockAt = 0;
  await chrome.storage.session.remove(['master', 'cache', 'privKey']);
  creds = [];
  $('unlockMaster').value = '';
  $('unlockUser').textContent = user ? user.email : '';
  show('viewUnlock');
}

async function logout() {
  clearInterval(lockTimerId);
  lockAt = 0;
  const lastEmail = user?.email || $('unlockUser')?.textContent || '';

  token = '';
  refreshToken = '';
  user = null;
  creds = [];

  try {
    await chrome.storage.session.remove(['master', 'cache', 'privKey', 'pendingLogin', 'vaultServer']);
  } catch {
    /* session storage fallback */
  }
  await chrome.storage.local.remove(['token', 'refreshToken', 'user']);

  if ($('loginPassword')) $('loginPassword').value = '';
  if ($('loginMaster')) $('loginMaster').value = '';
  if ($('unlockMaster')) $('unlockMaster').value = '';
  if ($('unlockError')) $('unlockError').textContent = '';
  if ($('loginError')) $('loginError').textContent = '';
  if ($('loginEmail') && lastEmail) $('loginEmail').value = lastEmail;

  show('viewLogin');
}

async function loadCreds(force = false, { silent = false } = {}) {
  const statusEl = $('listStatus');
  if (!silent && statusEl) {
    showList();
    statusEl.style.display = 'block';
    statusEl.style.color = '';
    statusEl.textContent = 'Decrypting vault…';
  }

  let res = await requestBackgroundSync({
    force: Boolean(force),
    verifyMaster: !silent,
    slideActivity: true,
    reason: silent ? 'popup-auto' : 'popup-manual',
  });

  // Fallback directly if background service worker could not be reached
  if (!res) {
    res = await syncVaultCache({
      force: Boolean(force),
      verifyMaster: !silent,
      slideActivity: true,
      reason: silent ? 'popup-auto-fallback' : 'popup-manual-fallback',
    });
  }

  if (!res || !res.ok) {
    const reason = res?.reason || 'ERROR';
    if (reason === 'SESSION_EXPIRED' || reason === 'NOT_SIGNED_IN') {
      await chrome.storage.local.remove(['token', 'refreshToken', 'user']);
      token = '';
      refreshToken = '';
      user = null;
      show('viewLogin');
      return;
    }
    if (reason === 'LOCKED' || reason === 'INVALID_MASTER') {
      await chrome.storage.session.remove(['master', 'cache', 'privKey']);
      show('viewUnlock');
      if (reason === 'INVALID_MASTER' && $('unlockError')) {
        $('unlockError').textContent =
          'Invalid master password. Enter your current master password.';
      }
      return;
    }
    if ((!silent || creds.length === 0) && statusEl) {
      statusEl.style.display = 'block';
      statusEl.textContent = `Error: ${res?.error || 'Sync failed'} — try Refresh`;
    }
    return;
  }

  const local = await chrome.storage.local.get(['token', 'refreshToken', 'user']);
  if (local.token) token = local.token;
  if (local.refreshToken) refreshToken = local.refreshToken;
  if (local.user) user = local.user;

  if (res.cache) {
    creds = res.cache.creds || [];
    lockAt = lockMs === Infinity ? Infinity : (res.cache.ts || Date.now()) + lockMs;
    startLockTimer();
  }

  const warnings = Array.isArray(res.warnings) ? [...res.warnings] : [];
  const failures = Array.isArray(res.failures) ? res.failures : [];
  const stats = res.stats || {};

  if (res.updated && stats.sourceCounts) {
    console.debug(
      '[Vaultix]',
      stats.sourceCounts.join(', '),
      '| items:', stats.totalItems,
      '| decrypted:', stats.decryptedCount,
      '| skipped:', stats.skipped,
      '| masterVerified:', stats.masterVerified,
      '| salt:', stats.saltPrefix,
      '| privKey:', stats.privKeyLoaded ? 'loaded' : 'none',
      '| workingCombo:', stats.workingCombo
    );
  }

  if (failures.length > 0) {
    console.debug('[Vaultix] decrypt failures:', JSON.stringify(failures.slice(0, 5), null, 2));
    const diag = $('diag');
    const diagText = $('diagText');
    if (diag && diagText) {
      diagText.textContent = JSON.stringify(
        {
          items: stats.totalItems,
          decrypted: stats.decryptedCount,
          masterVerified: stats.masterVerified,
          salt: stats.saltPrefix,
          privKey: stats.privKeyLoaded ? 'loaded' : 'none',
          workingCombo: stats.workingCombo,
          failures: failures.slice(0, 5),
        },
        null,
        2
      );
      diag.style.display = 'block';
    }
  }

  if (stats.decryptedCount === 0 && stats.totalItems > 0) {
    const masterNote = stats.masterVerified
      ? 'Master verified — see decrypt diagnostics below.'
      : 'Master could not be verified — Lock, then unlock with your current master password.';
    warnings.push(`${stats.totalItems} loaded, 0 decrypted. ${masterNote}`);
  } else if (failures.length > 0 && stats.decryptedCount > 0) {
    warnings.push(`${failures.length} item(s) failed to decrypt — see decrypt diagnostics below.`);
  }

  if (statusEl) {
    if (warnings.length) {
      statusEl.style.display = 'block';
      statusEl.style.color = '#fbbf24';
      statusEl.textContent = warnings.join(' · ');
    } else if (!silent || res.updated) {
      statusEl.style.display = 'none';
    }
  }

  showList();
}

function startLockTimer() {
  const el = $('lockTimer');
  if (!el) return;
  clearInterval(lockTimerId);

  el.title = 'Vault Timeout: click to change in Settings';
  el.style.cursor = 'pointer';
  if (!el.dataset.clickBound) {
    el.dataset.clickBound = 'true';
    el.addEventListener('click', () => chrome.runtime.openOptionsPage());
  }

  const tick = () => {
    if (lockMs === Infinity) {
      if (timeoutMode === 'restart') {
        el.textContent = 'Locks on browser restart';
      } else {
        el.textContent = 'Never auto-locks';
      }
      return;
    }

    const left = Math.max(0, lockAt - Date.now());
    if (left <= 0) {
      el.textContent = 'Auto-lock active';
      clearInterval(lockTimerId);
      lockVault();
      return;
    }

    const totalSecs = Math.floor(left / 1000);
    const hours = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);
    const secs = totalSecs % 60;

    if (hours > 0) {
      el.textContent = `Auto-lock in ${hours}h ${mins}m`;
    } else {
      el.textContent = `Auto-lock in ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
  };
  tick();
  lockTimerId = setInterval(tick, 1000);
}

function toggleField(fieldId, btnId) {
  const field = $(fieldId);
  const btn = $(btnId);
  const reveal = field.type === 'password';
  field.type = reveal ? 'text' : 'password';
  btn.textContent = reveal ? 'Hide' : 'Show';
  field.focus();
}

function showList() {
  show('viewList');
  const label = $('siteLabel');
  const spacer = document.createElement('span');
  spacer.className = 'spacer';

  if (tabHost) {
    const site = document.createElement('span');
    site.innerHTML = '<b></b>';
    site.querySelector('b').textContent = tabHost;

    const toggle = document.createElement('a');
    toggle.id = 'lnkAll';
    toggle.textContent = showAllSites ? 'Only this site' : 'Show all';
    toggle.href = '#';
    toggle.addEventListener('click', (e) => {
      e.preventDefault();
      showAllSites = !showAllSites;
      renderList();
    });

    label.innerHTML = '';
    label.append(site, spacer, toggle);
  } else {
    label.textContent = 'No site detected — showing all items';
  }

  renderPendingSaveCard();
  renderSyncWarningCard();
  renderList();
}

async function renderSyncWarningCard() {
  const cardEl = $('syncWarningCard');
  if (!cardEl) return;

  try {
    const sess = await chrome.storage.session.get('cache');
    const count = sess?.cache?.unSyncedCount || 0;

    if (count > 0) {
      cardEl.style.display = 'block';
      cardEl.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;font-weight:600;margin-bottom:3px;color:#fbbf24;">
          <span style="font-size:13px;">⚠️</span>
          <span>${count} company item${count > 1 ? 's' : ''} awaiting key sync</span>
        </div>
        <div style="font-size:11px;color:#fde68a;line-height:1.35;">
          Have a vault administrator log in to the web vault (or click "Sync Keys") to synchronize encryption keys for your account.
        </div>
      `;
    } else {
      cardEl.style.display = 'none';
      cardEl.innerHTML = '';
    }
  } catch {
    cardEl.style.display = 'none';
  }
}

function renderPendingSaveCard() {
  const cardEl = $('pendingSaveCard');
  if (!cardEl) return;

  try {
    chrome.runtime.sendMessage(
      { type: 'VAULTIX_CHECK_PENDING_LOGIN', fromPopup: true },
      (resp) => {
        if (chrome.runtime.lastError || !resp || !resp.ok || !resp.pending) {
          cardEl.style.display = 'none';
          cardEl.innerHTML = '';
          return;
        }

        const {
          pending,
          folders = [],
          companyVaults = [],
          defaultFolderName = 'Saved from Browser',
        } = resp;
        const isUpdate = pending.mode === 'UPDATE';

        cardEl.style.display = 'block';
        cardEl.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <span style="font-weight:700;color:#a5b4fc;font-size:12px;">
              🔑 ${isUpdate ? 'Update login in Vaultix?' : 'Save new login to Vaultix?'}
            </span>
            <button id="btnDismissPending" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:12px;">✕</button>
          </div>
          <div style="font-size:11.5px;color:#e2e8f0;margin-bottom:6px;">
            <b>${pending.name || pending.hostname}</b> · <span style="color:#94a3b8;">${pending.username || '(no username)'}</span>
          </div>
          <div style="margin-bottom:7px;">
            <select id="selPendingFolder" style="width:100%;padding:6px 8px;border-radius:7px;border:1px solid #334155;background:#0b1222;color:#e2e8f0;font-size:11.5px;outline:none;"></select>
          </div>
          <div style="display:flex;gap:6px;">
            <button id="btnSavePending" class="primary" style="padding:6px 10px;font-size:11.5px;flex:1;">
              ${isUpdate ? 'Update Password' : 'Save Login'}
            </button>
          </div>
        `;

        const selectEl = $('selPendingFolder');
        const pGroup = document.createElement('optgroup');
        pGroup.label = '🔒 Personal Vault (Private)';

        const existingDefault = folders.find(
          (f) => (f.name || '').trim().toLowerCase() === defaultFolderName.toLowerCase()
        );
        const defOpt = document.createElement('option');
        defOpt.value = `personal:${existingDefault ? existingDefault.id : '__DEFAULT_BROWSER_FOLDER__'}`;
        defOpt.textContent = `📁 ${defaultFolderName} (Default)`;
        pGroup.appendChild(defOpt);

        for (const f of folders) {
          if (existingDefault && f.id === existingDefault.id) continue;
          const opt = document.createElement('option');
          opt.value = `personal:${f.id}`;
          opt.textContent = `📁 ${f.name}`;
          if (
            isUpdate &&
            pending.existingVaultType !== 'COMPANY' &&
            pending.existingFolderId &&
            f.id === pending.existingFolderId
          ) {
            opt.selected = true;
          }
          pGroup.appendChild(opt);
        }
        selectEl.appendChild(pGroup);

        for (const cv of companyVaults) {
          if (!cv.folders || !cv.folders.length) continue;
          const cGroup = document.createElement('optgroup');
          cGroup.label = `🏢 ${cv.name} (Company Vault)`;
          for (const f of cv.folders) {
            const opt = document.createElement('option');
            opt.value = `company:${cv.id}:${f.id}`;
            opt.textContent = `🏢 ${f.name}`;
            const isTarget =
              isUpdate &&
              pending.existingVaultType === 'COMPANY' &&
              ((pending.existingVaultId && cv.id === pending.existingVaultId && f.id === pending.existingFolderId) ||
               (!pending.existingVaultId && f.id === pending.existingFolderId));
            if (isTarget) {
              opt.selected = true;
            }
            cGroup.appendChild(opt);
          }
          selectEl.appendChild(cGroup);
        }

        $('btnDismissPending')?.addEventListener('click', () => {
          cardEl.style.display = 'none';
          chrome.runtime.sendMessage({
            type: 'VAULTIX_DISMISS_PENDING',
            hostname: pending.hostname,
          });
        });

        $('btnSavePending')?.addEventListener('click', () => {
          const btn = $('btnSavePending');
          btn.disabled = true;
          btn.textContent = 'Saving…';

          const rawChoice = selectEl.value || 'personal:__DEFAULT_BROWSER_FOLDER__';
          let vaultType = 'PERSONAL';
          let companyVaultId = '';
          let targetFolderId = '';

          if (rawChoice.startsWith('company:')) {
            vaultType = 'COMPANY';
            const parts = rawChoice.split(':');
            companyVaultId = parts[1] || '';
            targetFolderId = parts[2] || '';
          } else {
            const parts = rawChoice.split(':');
            targetFolderId = parts[1] || '';
          }

          chrome.runtime.sendMessage(
            {
              type: 'VAULTIX_SAVE_LOGIN',
              mode: pending.mode,
              existingId: pending.existingId,
              name: pending.name,
              username: pending.username,
              password: pending.password,
              url: pending.url,
              hostname: pending.hostname,
              vaultType,
              companyVaultId,
              folderId: targetFolderId,
            },
            async (saveResp) => {
              if (chrome.runtime.lastError || !saveResp || !saveResp.ok) {
                btn.disabled = false;
                btn.textContent = isUpdate ? 'Update Password' : 'Save Login';
                flash(saveResp?.error || 'Could not save login');
                return;
              }
              cardEl.style.display = 'none';
              flash(`Saved in 📁 "${saveResp.folderName || defaultFolderName}"`);
              await loadCreds(true);
            }
          );
        });
      }
    );
  } catch {
    cardEl.style.display = 'none';
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function urlHost(entryUrl) {
  if (!entryUrl) return '';
  try {
    return new URL(entryUrl.includes('://') ? entryUrl : `https://${entryUrl}`).hostname.replace(
      /^www\./,
      ''
    );
  } catch {
    return '';
  }
}

function matchesSite(cred) {
  if (!tabHost) return false;
  const credHost = urlHost(cred.url);
  return (
    !!credHost &&
    (credHost === tabHost ||
      credHost.endsWith(`.${tabHost}`) ||
      tabHost.endsWith(`.${credHost}`))
  );
}

function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const listEl = $('list');
  listEl.innerHTML = '';

  const matched = creds.filter(matchesSite);
  const others = creds.filter((c) => !matched.includes(c));
  const filtered = (c) =>
    !q ||
    c.name.toLowerCase().includes(q) ||
    c.login.toLowerCase().includes(q) ||
    (c.folderName && c.folderName.toLowerCase().includes(q)) ||
    (c.vaultName && c.vaultName.toLowerCase().includes(q)) ||
    urlHost(c.url).includes(q);

  const showEverything = !tabHost || showAllSites || !!q;
  const sections = [
    { title: tabHost ? 'For this site' : 'All items', items: matched.filter(filtered), match: true },
    ...(showEverything
      ? [{ title: 'Everything else', items: others.filter(filtered), match: false }]
      : []),
  ];

  let shown = 0;
  for (const section of sections) {
    if (!section.items.length) continue;
    if (section.title === 'Everything else' && matched.length) {
      const head = document.createElement('div');
      head.className = 'empty';
      head.style.padding = '10px 0 4px';
      head.textContent = '— Everything else —';
      listEl.appendChild(head);
    }
    for (const cred of section.items) {
      listEl.appendChild(itemRow(cred, section.match));
      shown++;
    }
  }

  if (!shown) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.innerHTML = tabHost && !showEverything
      ? 'No logins saved for this site.'
      : creds.length
        ? 'No items match your search.'
        : 'No logins found. Add passwords in the web vault first.';
    listEl.appendChild(empty);
  }
}

function itemRow(cred, isMatch) {
  const row = document.createElement('div');
  row.className = `item${isMatch ? ' matched' : ''}`;

  const row1 = document.createElement('div');
  row1.className = 'row1';

  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = cred.name + (cred.shared ? ' (shared)' : '');
  row1.appendChild(name);

  // Type badge for non-login items (Bank, Card, Identity)
  if (cred.type && cred.type !== 'LOGIN') {
    const typeBadge = document.createElement('span');
    typeBadge.className = 'badge';
    typeBadge.style.fontWeight = '600';
    typeBadge.style.letterSpacing = '0.04em';
    if (cred.type === 'BANK_ACCOUNT') {
      typeBadge.style.background = '#059669';
      typeBadge.style.color = '#ffffff';
      typeBadge.textContent = 'BANK';
    } else if (cred.type === 'CARD') {
      typeBadge.style.background = '#2563eb';
      typeBadge.style.color = '#ffffff';
      typeBadge.textContent = 'CARD';
    } else {
      typeBadge.style.background = '#475569';
      typeBadge.style.color = '#ffffff';
      typeBadge.textContent = cred.type;
    }
    row1.appendChild(typeBadge);
  }

  const canViewSecrets = cred.canViewSecrets !== false;

  if (isMatch) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = 'SITE MATCH';
    row1.appendChild(badge);
  }

  if (!canViewSecrets) {
    const roBadge = document.createElement('span');
    roBadge.className = 'badge';
    roBadge.style.background = '#78350f';
    roBadge.style.color = '#fde68a';
    roBadge.textContent = 'AUTOFILL ONLY';
    roBadge.title = 'Secrets are hidden by organization Read-Only policy';
    row1.appendChild(roBadge);
  }

  // Folder and Vault metadata pills
  const metaElements = [];
  if (cred.folderName) {
    metaElements.push(makeFolderBadge(cred.folderName));
  }
  if (cred.vaultName && cred.vaultName !== 'Personal' && cred.vaultName !== 'My Vault') {
    metaElements.push(makeVaultBadge(cred.vaultName));
  }

  let metaLine = null;
  if (metaElements.length > 0) {
    metaLine = document.createElement('div');
    metaLine.className = 'folder-line';
    for (const el of metaElements) {
      metaLine.appendChild(el);
    }
  }

  const loginLine = document.createElement('div');
  loginLine.className = 'login';
  if (cred.type === 'BANK_ACCOUNT') {
    const dm = cred.displayMeta || {};
    const custId = cred.fields?.customerId || dm.customerId || cred.login;
    const acLast4 = cred.fields?.accountNumber
      ? String(cred.fields.accountNumber).slice(-4)
      : (dm.last4 || '');
    const details = [
      cred.fields?.accountHolder,
      custId ? `ID: ${custId}` : '',
      acLast4 ? `A/C: ••••${acLast4}` : '',
    ].filter(Boolean);
    loginLine.textContent = details.length ? details.join(' • ') : (cred.login || 'Bank Account');
  } else if (cred.type === 'CARD') {
    const dm = cred.displayMeta || {};
    const rawLast4 = cred.fields?.cardNumber
      ? String(cred.fields.cardNumber).replace(/\D/g, '').slice(-4)
      : (dm.last4 || '');
    const cardLast4 = rawLast4 ? `•••• ${rawLast4}` : '';
    const cardholder = cred.fields?.cardholderName || dm.cardholderName || '';
    const brand = cred.fields?.brand || dm.brand || '';
    const details = canViewSecrets
      ? [
          cardholder,
          brand,
          cardLast4,
          cred.fields?.expiry,
        ].filter(Boolean)
      : [
          cardholder,
          brand,
          cardLast4 || 'Card (Secrets Hidden)',
        ].filter(Boolean);
    loginLine.textContent = details.length ? details.join(' • ') : (cred.login || 'Payment Card');
  } else {
    loginLine.textContent = cred.login || '(no username)';
  }

  const passLine = document.createElement('div');
  passLine.className = 'pass';
  if (!canViewSecrets) {
    passLine.textContent = '';
  } else if (cred.type === 'BANK_ACCOUNT') {
    const extraInfo = [];
    if (cred.password) extraInfo.push(`Pass: ${cred.password}`);
    if (cred.fields?.transactionPassword) extraInfo.push(`Trans PIN: ${cred.fields.transactionPassword}`);
    if (cred.fields?.accountNumber) extraInfo.push(`A/C: ${cred.fields.accountNumber}`);
    if (cred.fields?.routingNumber) extraInfo.push(`IFSC: ${cred.fields.routingNumber}`);
    passLine.textContent = extraInfo.join(' | ') || cred.password;
  } else if (cred.type === 'CARD') {
    const extraInfo = [];
    if (cred.fields?.cardNumber) extraInfo.push(`Card: ${cred.fields.cardNumber}`);
    if (cred.fields?.cvv) extraInfo.push(`CVV: ${cred.fields.cvv}`);
    if (cred.fields?.pin) extraInfo.push(`PIN: ${cred.fields.pin}`);
    passLine.textContent = extraInfo.join(' | ');
  } else {
    passLine.textContent = cred.password;
  }
  passLine.style.display = 'none';

  const actions = document.createElement('div');
  actions.className = 'actions';

  const savedHost = urlHost(cred.url);
  const autofillAllowed = canViewSecrets || isMatch;
  const makeLockedFillBadge = () => {
    const btn = actionBtn(
      savedHost ? 'Site Mismatch' : 'URL Required',
      '',
      () =>
        flash(
          savedHost
            ? `Autofill-Only: locked to ${savedHost}`
            : 'Autofill-Only items require a saved URL'
        )
    );
    btn.style.opacity = '0.55';
    btn.style.cursor = 'not-allowed';
    btn.title = savedHost
      ? `Autofill-Only items can only fill on ${savedHost}`
      : 'Saved URL required for Autofill-Only items';
    return btn;
  };

  if (cred.type === 'BANK_ACCOUNT') {
    const fillBtn = autofillAllowed
      ? actionBtn('Fill', 'fill', () => doFill(cred))
      : makeLockedFillBadge();
    actions.appendChild(fillBtn);

    if (canViewSecrets) {
      if (cred.fields?.customerId || cred.login) {
        actions.appendChild(actionBtn('Copy ID', '', () => {
          copy(cred.fields?.customerId || cred.login, 'Customer ID copied');
          logUse(cred, 'copy');
        }));
      }
      if (cred.password) {
        actions.appendChild(actionBtn('Copy pass', '', () => {
          copy(cred.password, 'NetBanking password copied');
          logUse(cred, 'copy');
        }));
      }
      if (cred.fields?.transactionPassword) {
        actions.appendChild(actionBtn('Copy PIN', '', () => {
          copy(cred.fields.transactionPassword, 'Transaction PIN copied');
          logUse(cred, 'copy');
        }));
      }
      if (cred.fields?.accountNumber) {
        actions.appendChild(actionBtn('Acc #', '', () => {
          copy(cred.fields.accountNumber, 'Account number copied');
          logUse(cred, 'copy');
        }));
      }
      if (cred.fields?.routingNumber) {
        actions.appendChild(actionBtn('IFSC', '', () => {
          copy(cred.fields.routingNumber, 'Routing/IFSC code copied');
          logUse(cred, 'copy');
        }));
      }

      let revealed = false;
      const showBtn = actionBtn('Show', '', () => {
        revealed = !revealed;
        passLine.style.display = revealed ? 'block' : 'none';
        showBtn.textContent = revealed ? 'Hide' : 'Show';
        if (revealed) logUse(cred, 'view');
      });
      actions.appendChild(showBtn);
    } else if (cred.login) {
      actions.appendChild(actionBtn('Copy ID', '', () => {
        copy(cred.login, 'Login ID copied');
      }));
    }
  } else if (cred.type === 'CARD') {
    if (canViewSecrets) {
      if (cred.fields?.cardNumber) {
        actions.appendChild(actionBtn('Card #', '', () => {
          copy(cred.fields.cardNumber, 'Card number copied');
          logUse(cred, 'copy');
        }));
      }
      if (cred.fields?.expiry) {
        actions.appendChild(actionBtn('Exp', '', () => {
          copy(cred.fields.expiry, 'Expiry copied');
          logUse(cred, 'copy');
        }));
      }
      if (cred.fields?.cvv) {
        actions.appendChild(actionBtn('CVV', '', () => {
          copy(cred.fields.cvv, 'CVV copied');
          logUse(cred, 'copy');
        }));
      }
      if (cred.fields?.pin) {
        actions.appendChild(actionBtn('PIN', '', () => {
          copy(cred.fields.pin, 'Card PIN copied');
          logUse(cred, 'copy');
        }));
      }

      let revealed = false;
      const showBtn = actionBtn('Show', '', () => {
        revealed = !revealed;
        passLine.style.display = revealed ? 'block' : 'none';
        showBtn.textContent = revealed ? 'Hide' : 'Show';
        if (revealed) logUse(cred, 'view');
      });
      actions.appendChild(showBtn);
    } else {
      const hiddenNote = document.createElement('span');
      hiddenNote.style.fontSize = '10.5px';
      hiddenNote.style.color = '#fbbf24';
      hiddenNote.textContent = '🔒 Protected by Read-Only Policy';
      actions.appendChild(hiddenNote);
    }
  } else {
    // Standard LOGIN item
    const fillBtn = autofillAllowed
      ? actionBtn('Fill', 'fill', () => doFill(cred))
      : makeLockedFillBadge();
    const copyUserBtn = actionBtn('Copy user', '', () => {
      copy(cred.login, 'Username copied');
    });
    if (canViewSecrets) {
      const copyPassBtn = actionBtn('Copy pass', '', () => {
        copy(cred.password, 'Password copied');
        logUse(cred, 'copy');
      });
      let revealed = false;
      const showBtn = actionBtn('Show', '', () => {
        revealed = !revealed;
        passLine.style.display = revealed ? 'block' : 'none';
        showBtn.textContent = revealed ? 'Hide' : 'Show';
        if (revealed) logUse(cred, 'view');
      });
      actions.append(fillBtn, copyUserBtn, copyPassBtn, showBtn);
    } else {
      actions.append(fillBtn, copyUserBtn);
    }
  }

  if (canViewSecrets && cred.totpSecret) {
    generateTOTP(cred.totpSecret).then((totp) => {
      if (!totp) return;
      const otpBtn = actionBtn(`OTP ${totp.code}`, '', () => {
        copy(totp.code, 'TOTP code copied');
        logUse(cred, 'copy');
      });
      actions.appendChild(otpBtn);
    });
  }

  if (metaLine) {
    row.append(row1, metaLine, loginLine, passLine, actions);
  } else {
    row.append(row1, loginLine, passLine, actions);
  }
  return row;
}

function createSvgIcon(type) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  if (type === 'folder') {
    svg.setAttribute('class', 'folder-icon');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute(
      'd',
      'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z'
    );
    svg.appendChild(path);
  } else if (type === 'vault') {
    svg.setAttribute('class', 'vault-icon');
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '2');
    rect.setAttribute('y', '7');
    rect.setAttribute('width', '20');
    rect.setAttribute('height', '14');
    rect.setAttribute('rx', '2');
    rect.setAttribute('ry', '2');

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16');

    svg.append(rect, path);
  }
  return svg;
}

function makeFolderBadge(folderName) {
  const badge = document.createElement('span');
  badge.className = 'folder-badge';
  badge.title = `Folder: ${folderName}`;

  const icon = createSvgIcon('folder');
  const text = document.createElement('span');
  text.className = 'folder-name';
  text.textContent = folderName;

  badge.append(icon, text);
  return badge;
}

function makeVaultBadge(vaultName) {
  const badge = document.createElement('span');
  badge.className = 'vault-badge';
  badge.title = `Vault: ${vaultName}`;

  const icon = createSvgIcon('vault');
  const text = document.createElement('span');
  text.className = 'vault-name';
  text.textContent = vaultName;

  badge.append(icon, text);
  return badge;
}

function actionBtn(label, cls, onClick) {
  const b = document.createElement('button');
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click', onClick);
  return b;
}

async function doFill(cred) {
  if (cred.canViewSecrets === false && !matchesSite(cred)) {
    const targetHost = urlHost(cred.url);
    flash(
      targetHost
        ? `Autofill-Only is locked to ${targetHost}`
        : 'Autofill-Only items require a saved URL'
    );
    return;
  }

  try {
    const userToFill = cred.type === 'BANK_ACCOUNT'
      ? (cred.login || cred.fields?.customerId || '')
      : cred.login;
    const passToFill = cred.password || cred.fields?.password || '';

    const results = await chrome.tabs.sendMessage(tab.id, {
      type: 'VAULTIX_FILL',
      itemType: cred.type || 'LOGIN',
      canViewSecrets: cred.canViewSecrets !== false,
      allowedHost: urlHost(cred.url),
      username: userToFill,
      password: passToFill,
      transactionPassword: cred.fields?.transactionPassword || '',
      accountNumber: cred.fields?.accountNumber || '',
      cardData: cred.type === 'CARD' ? {
        cardNumber: cred.fields?.cardNumber || '',
        cardholderName: cred.fields?.cardholderName || '',
        expiry: cred.fields?.expiry || '',
        cvv: cred.fields?.cvv || '',
      } : null,
    });
    const ok = Array.isArray(results) ? results.some((r) => r && r.ok) : results?.ok;
    if (ok) logUse(cred, 'autofill');
    flash(ok ? `Filled → ${cred.name}` : 'No matching fields found on this page');
  } catch {
    flash('Reload the page once, then try Fill again');
  }
}

async function logUse(cred, action = 'copy') {
  try {
    let domain = null;
    let url = null;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.url) {
        url = tab.url;
        domain = new URL(tab.url).hostname;
      }
    } catch {
      /* ignore tab query errors */
    }

    chrome.runtime.sendMessage(
      {
        type: 'VAULTIX_LOG',
        passwordId: cred.id,
        action,
        domain,
        url,
      },
      () => {
        void chrome.runtime.lastError;
      }
    );
  } catch {
    /* logging is best-effort */
  }
}

async function copy(text, message) {
  if (!text) return;
  await navigator.clipboard.writeText(text);
  flash(message);
}

let flashTimer = null;
function flash(message) {
  let el = $('flash');
  if (!el) {
    el = document.createElement('div');
    el.id = 'flash';
    el.style.cssText =
      'position:fixed;bottom:38px;left:14px;right:14px;background:#4f46e5;color:#fff;' +
      'padding:7px 10px;border-radius:8px;font-size:12px;text-align:center;z-index:99;';
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.style.display = 'block';
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => (el.style.display = 'none'), 1800);
}