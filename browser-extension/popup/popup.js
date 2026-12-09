/**
 * MagpieAuth Popup - Main Logic
 * 
 * State machine: CONNECTING → OFFLINE | LOCKED | READY
 *   LOCKED  → (pattern unlock) → READY
 *   OFFLINE → (retry/launch)   → CONNECTING
 *   READY   → show vault list
 */

// ── State Constants ─────────────────────────────────────────────────
const State = {
  CONNECTING: 'CONNECTING',
  OFFLINE: 'OFFLINE',
  LOCKED: 'LOCKED',
  READY: 'READY',
};

// ── DOM References ──────────────────────────────────────────────────
const views = {
  connecting: document.getElementById('connecting-view'),
  offline: document.getElementById('offline-view'),
  locked: document.getElementById('locked-view'),
  vault: document.getElementById('vault-view'),
};

const els = {
  btnRetry: document.getElementById('btn-retry'),
  btnRetryLocked: document.getElementById('btn-retry-locked'),
  btnThemeToggle: document.getElementById('btn-theme-toggle'),
  patternContainer: document.getElementById('pattern-lock-container'),
  noPatternNotice: document.getElementById('no-pattern-notice'),
  patternCanvas: document.getElementById('pattern-canvas'),
  patternError: document.getElementById('pattern-error'),
  searchInput: document.getElementById('search-input'),
  searchClear: document.getElementById('search-clear'),
  vaultItems: document.getElementById('vault-items'),
  vaultEmpty: document.getElementById('vault-empty'),
  vaultLoading: document.getElementById('vault-loading'),
  toast: document.getElementById('toast'),
  toastMessage: document.getElementById('toast-message'),
};

// ── App State ───────────────────────────────────────────────────────
let currentState = State.CONNECTING;
let patternLock = null;
let hasPatternConfigured = true;
let activeTabHostKeyword = '';
let vaultData = [];
let expandedItemId = null;
let searchDebounceTimer = null;
let totpIntervals = {};  // itemId -> intervalId
let statusPollTimer = null;
let passwordRevealTimers = {};  // itemId -> timeoutId

// ── View Management ─────────────────────────────────────────────────

/**
 * Switch to a new state, showing the appropriate view.
 */
function setState(newState) {
  currentState = newState;

  // Hide all views
  Object.values(views).forEach((v) => v.classList.remove('active'));

  // Show the correct view
  switch (newState) {
    case State.CONNECTING:
      views.connecting.classList.add('active');
      break;
    case State.OFFLINE:
      views.offline.classList.add('active');
      break;
    case State.LOCKED:
      views.locked.classList.add('active');
      initPatternLock();
      break;
    case State.READY:
      views.vault.classList.add('active');
      loadVaultItems();
      break;
  }
}

// ── Connection Check ────────────────────────────────────────────────

/**
 * Check the desktop app status and transition to the correct state.
 */
async function checkStatus() {
  setState(State.CONNECTING);

  try {
    const status = await magpieAPI.getStatus();

    const isLocked = typeof status.locked === 'boolean' ? status.locked : !status.unlocked;
    hasPatternConfigured = status.hasPattern !== false;

    const hasToken = await magpieAPI.hasToken();
    if (!isLocked && hasToken) {
      try {
        await magpieAPI.getVaultItems();
        setState(State.READY);
      } catch (e) {
        setState(State.LOCKED);
      }
    } else {
      setState(State.LOCKED);
    }

    // Notify service worker of status
    chrome.runtime.sendMessage({
      type: 'UPDATE_BADGE',
      status: isLocked ? 'locked' : 'online',
    }).catch(() => {});

  } catch (err) {
    setState(State.OFFLINE);
    chrome.runtime.sendMessage({
      type: 'UPDATE_BADGE',
      status: 'offline',
    }).catch(() => {});
  }
}

// ── Pattern Lock ────────────────────────────────────────────────────

/**
 * Initialize the pattern lock canvas component.
 */
function initPatternLock() {
  if (patternLock) {
    patternLock.destroy();
    patternLock = null;
  }

  els.patternError.style.display = 'none';

  if (!hasPatternConfigured) {
    if (els.patternContainer) els.patternContainer.style.display = 'none';
    if (els.noPatternNotice) els.noPatternNotice.style.display = 'block';
    return;
  }

  if (els.patternContainer) els.patternContainer.style.display = 'block';
  if (els.noPatternNotice) els.noPatternNotice.style.display = 'none';

  patternLock = new PatternLock(els.patternCanvas, {
    gridSize: 4,
    dotRadius: 7,
    hitRadius: 22,
    lineWidth: 2.5,
    resetDelay: 600,
    onComplete: handlePatternComplete,
  });
}

/**
 * Handle completed pattern input.
 */
async function handlePatternComplete(pattern) {
  if (pattern.length < 2) return;

  patternLock.setDisabled(true);

  try {
    const result = await magpieAPI.authenticatePattern(pattern);

    if (result.token || result.success) {
      // Success! Transition to vault
      els.patternError.style.display = 'none';
      setState(State.READY);
    } else {
      // Wrong pattern
      patternLock.setError();
      els.patternError.style.display = 'block';
      els.patternError.textContent = result.error || 'Invalid pattern. Try again.';
      // Re-trigger shake animation
      els.patternError.style.animation = 'none';
      els.patternError.offsetHeight; // force reflow
      els.patternError.style.animation = '';
    }
  } catch (err) {
    if (err.status === 401) {
      patternLock.setError();
      els.patternError.style.display = 'block';
      els.patternError.textContent = 'Invalid pattern. Try again.';
    } else {
      patternLock.setError();
      els.patternError.style.display = 'block';
      els.patternError.textContent = 'Connection error. Please try again.';
    }
  } finally {
    patternLock.setDisabled(false);
  }
}

// ── Vault Items ─────────────────────────────────────────────────────

async function detectActiveSiteKeyword() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const urlStr = tabs?.[0]?.url;
    if (!urlStr || !/^https?:\/\//i.test(urlStr)) {
      activeTabHostKeyword = '';
      return;
    }
    const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
    const parts = host.split('.').filter(Boolean);
    if (parts.length >= 2) {
      const candidate = parts[parts.length - 2];
      activeTabHostKeyword = candidate.length >= 3 ? candidate : host;
    } else {
      activeTabHostKeyword = host;
    }
  } catch {
    activeTabHostKeyword = '';
  }
}

function itemMatchesCurrentSite(item) {
  if (!activeTabHostKeyword) return false;
  const title = (item.name || item.title || '').toLowerCase();
  const account = (item.username || item.account || '').toLowerCase();
  return title.includes(activeTabHostKeyword) || account.includes(activeTabHostKeyword);
}

/**
 * Load all vault items from the API.
 */
async function loadVaultItems() {
  els.vaultLoading.style.display = 'flex';
  els.vaultItems.style.display = 'none';
  els.vaultEmpty.style.display = 'none';

  try {
    await detectActiveSiteKeyword();
    vaultData = await magpieAPI.getVaultItems();
    renderVaultItems(vaultData);
  } catch (err) {
    if (err.status === 401) {
      setState(State.LOCKED);
    } else {
      els.vaultLoading.style.display = 'none';
      els.vaultEmpty.style.display = 'flex';
      els.vaultEmpty.querySelector('p').textContent = 'Failed to load vault';
    }
  }
}

/**
 * Render the vault items list (sorting current-site matches to the top).
 * @param {Array} items
 */
function renderVaultItems(items) {
  els.vaultLoading.style.display = 'none';

  if (!items || items.length === 0) {
    els.vaultItems.style.display = 'none';
    els.vaultEmpty.style.display = 'flex';
    els.vaultEmpty.querySelector('p').textContent = 'No items found';
    return;
  }

  const sorted = [...items].sort((a, b) => {
    const am = itemMatchesCurrentSite(a) ? 1 : 0;
    const bm = itemMatchesCurrentSite(b) ? 1 : 0;
    return bm - am;
  });

  els.vaultItems.style.display = 'block';
  els.vaultEmpty.style.display = 'none';
  els.vaultItems.innerHTML = '';

  sorted.forEach((item, index) => {
    const el = createVaultItemElement(item, itemMatchesCurrentSite(item));
    el.style.animationDelay = `${Math.min(index * 25, 200)}ms`;
    els.vaultItems.appendChild(el);
  });
}

/**
 * Create a vault item card element.
 */
function createVaultItemElement(item, isCurrentSite = false) {
  const div = document.createElement('div');
  div.className = 'vault-item';
  div.dataset.itemId = item.id;
  div.style.animation = 'fadeIn 250ms ease forwards';
  div.style.opacity = '0';

  const initial = (item.name || item.title || '?')[0];

  const labelDot = item.labelColor
    ? `<span class="label-dot" style="background: ${escapeHtml(item.labelColor)}"></span>`
    : '';

  const siteBadge = isCurrentSite
    ? `<span class="site-match-badge">This Site</span>`
    : '';

  div.innerHTML = `
    <div class="vault-item-header">
      <div class="vault-item-icon" ${item.labelColor ? `style="background: ${escapeHtml(item.labelColor)}22; color: ${escapeHtml(item.labelColor)}"` : ''}>
        ${escapeHtml(initial)}
      </div>
      <div class="vault-item-info">
        <div class="vault-item-name">
          ${escapeHtml(item.name || item.title || 'Untitled')}
          ${labelDot}
          ${siteBadge}
        </div>
        <div class="vault-item-account">${escapeHtml(item.username || item.account || '')}</div>
      </div>
      <svg class="vault-item-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="6 9 12 15 18 9"/>
      </svg>
    </div>
    <div class="vault-item-details" id="details-${escapeHtml(item.id)}"></div>
  `;

  div.addEventListener('click', () => toggleItemExpand(item, div));

  return div;
}

/**
 * Toggle the expanded state of a vault item.
 */
async function toggleItemExpand(item, element) {
  const detailsEl = element.querySelector('.vault-item-details');

  // If clicking the same item, collapse it
  if (expandedItemId === item.id) {
    element.classList.remove('expanded');
    expandedItemId = null;
    cleanupTotpInterval(item.id);
    return;
  }

  // Collapse previously expanded item
  if (expandedItemId) {
    const prevEl = document.querySelector(`.vault-item[data-item-id="${expandedItemId}"]`);
    if (prevEl) prevEl.classList.remove('expanded');
    cleanupTotpInterval(expandedItemId);
  }

  expandedItemId = item.id;
  element.classList.add('expanded');

  // Build details content
  detailsEl.innerHTML = buildDetailsHTML(item);

  // Attach detail event listeners
  attachDetailListeners(item, detailsEl);

  // Load TOTP if available
  if (item.hasTotp || item.totpSecret) {
    await loadTotpCode(item.id, detailsEl);
  }
}

/**
 * Build the HTML for item details.
 */
function buildDetailsHTML(item) {
  const accountValue = item.username || item.account || '';
  const hasTotp = item.hasTotp || item.totpSecret;

  let html = '';

  // Account/Username row
  if (accountValue) {
    html += `
      <div class="detail-row">
        <span class="detail-label">Account</span>
        <div class="detail-value">
          <span>${escapeHtml(accountValue)}</span>
          <button class="btn-copy" data-copy="${escapeHtml(accountValue)}" title="Copy account">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
            </svg>
          </button>
        </div>
      </div>
    `;
  }

  // Password row (only rendered when item actually stores a password)
  if (item.hasPassword !== false) {
    html += `
      <div class="detail-row">
        <span class="detail-label">Password</span>
        <div class="detail-value">
          <span class="password-display password-dots" data-item-id="${escapeHtml(item.id)}">••••••••</span>
          <button class="btn-reveal" data-item-id="${escapeHtml(item.id)}" title="Reveal password">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
            </svg>
          </button>
          <button class="btn-copy btn-copy-password" data-item-id="${escapeHtml(item.id)}" title="Copy password">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
            </svg>
          </button>
        </div>
      </div>
    `;
  }

  // TOTP row (placeholder, filled by loadTotpCode)
  if (hasTotp) {
    html += `
      <div class="detail-row totp-row">
        <span class="detail-label">TOTP</span>
        <div class="totp-container" id="totp-display-${escapeHtml(item.id)}">
          <div class="spinner" style="width: 18px; height: 18px;"></div>
        </div>
      </div>
    `;
  }

  return html;
}

/**
 * Attach click listeners to detail buttons.
 */
function attachDetailListeners(item, container) {
  // Copy buttons (for account)
  container.querySelectorAll('.btn-copy[data-copy]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyToClipboard(btn.dataset.copy, btn);
    });
  });

  // Reveal password button
  const revealBtn = container.querySelector('.btn-reveal');
  if (revealBtn) {
    revealBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      revealPassword(item.id, container);
    });
  }

  // Copy password button
  const copyPwBtn = container.querySelector('.btn-copy-password');
  if (copyPwBtn) {
    copyPwBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyPassword(item.id, copyPwBtn);
    });
  }
}

// ── Password Reveal ─────────────────────────────────────────────────

/**
 * Reveal the password for an item (auto-hide after 5s).
 */
async function revealPassword(itemId, container) {
  const display = container.querySelector(`.password-display[data-item-id="${itemId}"]`);
  if (!display) return;

  // If already revealed, hide it
  if (display.classList.contains('password-revealed')) {
    display.textContent = '••••••••';
    display.classList.remove('password-revealed');
    display.classList.add('password-dots');
    clearTimeout(passwordRevealTimers[itemId]);
    return;
  }

  try {
    display.textContent = '...';
    const result = await magpieAPI.getPassword(itemId);
    const password = result.plaintext || '';

    display.textContent = password;
    display.classList.remove('password-dots');
    display.classList.add('password-revealed');

    // Auto-hide after 5 seconds
    clearTimeout(passwordRevealTimers[itemId]);
    passwordRevealTimers[itemId] = setTimeout(() => {
      display.textContent = '••••••••';
      display.classList.remove('password-revealed');
      display.classList.add('password-dots');
    }, 5000);
  } catch (err) {
    display.textContent = 'Error loading';
    setTimeout(() => {
      display.textContent = '••••••••';
    }, 2000);
  }
}

/**
 * Copy a password to clipboard.
 */
async function copyPassword(itemId, btn) {
  try {
    const result = await magpieAPI.getPassword(itemId);
    await copyToClipboard(result.plaintext || '', btn);
  } catch (err) {
    showToast('Failed to copy password');
  }
}

// ── OTP (TOTP / HOTP / Steam) ───────────────────────────────────────

const TOTP_ARC_CIRCUMFERENCE = 2 * Math.PI * 13; // radius = 13
let otpStates = {}; // itemId -> { code, nextCode, otpType, step, validUntil, counter, algorithm, digits, fetching }

function formatOtpCode(code, otpType) {
  if (!code) return '------';
  if (otpType === 'steam' || /[^0-9]/.test(code)) return code;
  switch (code.length) {
    case 6:
      return `${code.slice(0, 3)} ${code.slice(3)}`;
    case 7:
      return `${code.slice(0, 3)} ${code.slice(3)}`;
    case 8:
      return `${code.slice(0, 4)} ${code.slice(4)}`;
    case 9:
      return `${code.slice(0, 3)} ${code.slice(3, 6)} ${code.slice(6)}`;
    case 10:
      return `${code.slice(0, 5)} ${code.slice(5)}`;
    default:
      return code;
  }
}

/**
 * Load and display OTP code for an item.
 */
async function loadTotpCode(itemId, container) {
  const totpEl = container.querySelector(`#totp-display-${itemId}`);
  if (!totpEl) return;

  try {
    const result = await magpieAPI.getTotpCode(itemId);
    if (!result.success || !result.code) {
      totpEl.innerHTML = `<span class="totp-error">${escapeHtml(result.error || 'OTP unavailable')}</span>`;
      return;
    }

    const step = result.step && result.step > 0 ? result.step : 30;
    const otpType = result.otpType || 'totp';
    const validUntil =
      result.validUntil ||
      (otpType !== 'hotp' && typeof result.remaining === 'number'
        ? Date.now() + result.remaining * 1000
        : null);

    otpStates[itemId] = {
      code: result.code,
      nextCode: result.nextCode || null,
      otpType,
      step,
      validUntil,
      counter: typeof result.counter === 'number' ? result.counter : 0,
      algorithm: result.algorithm || 'SHA1',
      digits: result.digits || result.code.length,
      fetching: false,
    };

    renderTotpDisplay(totpEl, itemId, otpStates[itemId], container);

    if (otpType !== 'hotp') {
      startTotpRefresh(itemId, container);
    } else {
      cleanupTotpInterval(itemId);
    }
  } catch (err) {
    totpEl.innerHTML = '<span class="totp-error">OTP unavailable</span>';
  }
}

/**
 * Render the OTP display with code, dynamic period arc timer (or HOTP Next button), and badges.
 */
function renderTotpDisplay(container, itemId, state, detailsContainer) {
  const formattedCode = formatOtpCode(state.code, state.otpType);
  const isHotp = state.otpType === 'hotp';
  const period = state.step || 30;

  let remaining = period;
  let fraction = 1;
  let isUrgent = false;
  if (!isHotp && state.validUntil) {
    const remMs = Math.max(0, state.validUntil - Date.now());
    remaining = Math.max(0, Math.ceil(remMs / 1000));
    fraction = Math.max(0, Math.min(1, remMs / (period * 1000)));
    const urgentThreshold = Math.min(5, Math.max(2, Math.floor(period / 6)));
    isUrgent = remaining <= urgentThreshold;
  }

  const dashOffset = TOTP_ARC_CIRCUMFERENCE * (1 - fraction);
  const badges = [];
  if (state.otpType === 'steam') badges.push('STEAM');
  else if (isHotp) badges.push(`HOTP #${state.counter}`);
  if (state.otpType !== 'steam' && state.algorithm && state.algorithm !== 'SHA1') {
    badges.push(state.algorithm);
  }
  if (state.otpType === 'totp' && period !== 30) badges.push(`${period}s`);

  const badgeHtml = badges.length
    ? `<div class="totp-badges">${badges.map((b) => `<span class="totp-badge">${escapeHtml(b)}</span>`).join('')}</div>`
    : '';

  const nextHtml =
    !isHotp && isUrgent && state.nextCode
      ? `<button class="totp-next-chip" data-copy="${escapeHtml(state.nextCode)}" title="Copy next code">Next: ${escapeHtml(formatOtpCode(state.nextCode, state.otpType))}</button>`
      : '';

  const controlHtml = isHotp
    ? `<button class="btn-hotp-next" data-item-id="${escapeHtml(itemId)}" title="Generate next HOTP code">Next</button>`
    : `<div class="totp-timer">
        <svg width="32" height="32" viewBox="0 0 32 32">
          <circle class="totp-arc-bg" cx="16" cy="16" r="13"/>
          <circle
            class="totp-arc ${isUrgent ? 'urgent' : ''}"
            cx="16" cy="16" r="13"
            stroke-dasharray="${TOTP_ARC_CIRCUMFERENCE}"
            stroke-dashoffset="${dashOffset}"
          />
        </svg>
        <span class="totp-seconds">${remaining}</span>
      </div>`;

  const codeClass = state.code.length >= 8 ? 'totp-code compact' : 'totp-code';

  container.innerHTML = `
    <div class="totp-wrapper">
      <div class="totp-main-line">
        <span class="${codeClass}">${escapeHtml(formattedCode)}</span>
        ${controlHtml}
        <button class="btn-copy btn-copy-totp" data-copy="${escapeHtml(state.code)}" title="Copy OTP code">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
        </button>
      </div>
      ${badgeHtml || nextHtml ? `<div class="totp-meta-line">${badgeHtml}${nextHtml}</div>` : ''}
    </div>
  `;

  const copyBtn = container.querySelector('.btn-copy-totp');
  if (copyBtn) {
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyToClipboard(copyBtn.dataset.copy, copyBtn);
    });
  }

  const nextChip = container.querySelector('.totp-next-chip');
  if (nextChip) {
    nextChip.addEventListener('click', (e) => {
      e.stopPropagation();
      copyToClipboard(nextChip.dataset.copy, nextChip);
    });
  }

  const hotpBtn = container.querySelector('.btn-hotp-next');
  if (hotpBtn) {
    hotpBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      hotpBtn.disabled = true;
      try {
        const nextRes = await magpieAPI.nextHotpCode(itemId);
        if (nextRes.success && nextRes.code) {
          otpStates[itemId] = {
            ...state,
            code: nextRes.code,
            counter: typeof nextRes.counter === 'number' ? nextRes.counter : state.counter + 1,
          };
          renderTotpDisplay(container, itemId, otpStates[itemId], detailsContainer);
        } else {
          showToast(nextRes.error || 'Failed to advance HOTP');
        }
      } catch {
        showToast('Failed to advance HOTP');
      }
    });
  }
}

/**
 * Local countdown ticker for TOTP/Steam: updates UI smoothly and only fetches
 * from the desktop backend when the current period expires (no 1Hz polling).
 */
function startTotpRefresh(itemId, detailsContainer) {
  cleanupTotpInterval(itemId);

  totpIntervals[itemId] = setInterval(async () => {
    if (expandedItemId !== itemId) {
      cleanupTotpInterval(itemId);
      return;
    }

    const totpEl = detailsContainer.querySelector(`#totp-display-${itemId}`);
    const state = otpStates[itemId];
    if (!totpEl || !state || state.otpType === 'hotp') {
      cleanupTotpInterval(itemId);
      return;
    }

    const now = Date.now();
    if (!state.validUntil || now >= state.validUntil) {
      if (state.fetching) return;
      state.fetching = true;
      try {
        await loadTotpCode(itemId, detailsContainer);
      } finally {
        if (otpStates[itemId]) otpStates[itemId].fetching = false;
      }
    } else {
      renderTotpDisplay(totpEl, itemId, state, detailsContainer);
    }
  }, 500);
}

/**
 * Clean up OTP refresh interval and state for an item.
 */
function cleanupTotpInterval(itemId) {
  if (totpIntervals[itemId]) {
    clearInterval(totpIntervals[itemId]);
    delete totpIntervals[itemId];
  }
  delete otpStates[itemId];
}

// ── Search ──────────────────────────────────────────────────────────

/**
 * Handle search input with 200ms debounce.
 */
function handleSearch() {
  const query = els.searchInput.value.trim();

  // Show/hide clear button
  els.searchClear.style.display = query ? 'flex' : 'none';

  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(async () => {
    if (!query) {
      // Empty query – show all items
      renderVaultItems(vaultData);
      return;
    }

    try {
      const results = await magpieAPI.searchItems(query);
      renderVaultItems(results);
    } catch (err) {
      // Fallback: client-side filter
      const filtered = vaultData.filter((item) => {
        const name = (item.name || item.title || '').toLowerCase();
        const account = (item.username || item.account || '').toLowerCase();
        const q = query.toLowerCase();
        return name.includes(q) || account.includes(q);
      });
      renderVaultItems(filtered);
    }
  }, 200);
}

// ── Clipboard ───────────────────────────────────────────────────────

/**
 * Copy text to clipboard and show visual feedback.
 */
async function copyToClipboard(text, buttonEl) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('Copied!');

    if (buttonEl) {
      buttonEl.classList.add('copied');
      setTimeout(() => buttonEl.classList.remove('copied'), 1500);
    }
  } catch (err) {
    showToast('Failed to copy');
  }
}

// ── Toast ───────────────────────────────────────────────────────────

let toastTimer = null;

/**
 * Show a brief toast notification.
 */
function showToast(message) {
  clearTimeout(toastTimer);
  els.toastMessage.textContent = message;
  els.toast.classList.add('show');

  toastTimer = setTimeout(() => {
    els.toast.classList.remove('show');
  }, 1800);
}

// ── Status Polling ──────────────────────────────────────────────────

/**
 * Start periodic status polling (every 30s while popup is open).
 */
function startStatusPolling() {
  stopStatusPolling();
  statusPollTimer = setInterval(async () => {
    if (currentState === State.CONNECTING) return;

    try {
      const status = await magpieAPI.getStatus();
      const isLocked = typeof status.locked === 'boolean' ? status.locked : !status.unlocked;
      if (isLocked && currentState === State.READY) {
        // App was locked externally
        setState(State.LOCKED);
      }
    } catch (err) {
      if (currentState === State.READY || currentState === State.LOCKED) {
        setState(State.OFFLINE);
      }
    }
  }, 30000);
}

function stopStatusPolling() {
  if (statusPollTimer) {
    clearInterval(statusPollTimer);
    statusPollTimer = null;
  }
}

// ── Utilities ───────────────────────────────────────────────────────

/**
 * Escape HTML special characters to prevent XSS.
 */
function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = String(str);
  return div.innerHTML;
}

// ── Event Listeners ─────────────────────────────────────────────────

// Offline & locked refresh actions
if (els.btnRetry) {
  els.btnRetry.addEventListener('click', () => {
    checkStatus();
  });
}

if (els.btnRetryLocked) {
  els.btnRetryLocked.addEventListener('click', () => {
    checkStatus();
  });
}

// Search
els.searchInput.addEventListener('input', handleSearch);
els.searchClear.addEventListener('click', () => {
  els.searchInput.value = '';
  els.searchClear.style.display = 'none';
  renderVaultItems(vaultData);
  els.searchInput.focus();
});

// Keyboard shortcut: Escape to clear search
els.searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    els.searchInput.value = '';
    els.searchClear.style.display = 'none';
    renderVaultItems(vaultData);
    els.searchInput.blur();
  }
});

// Cleanup on popup close
window.addEventListener('beforeunload', () => {
  stopStatusPolling();
  Object.keys(totpIntervals).forEach(cleanupTotpInterval);
  Object.values(passwordRevealTimers).forEach(clearTimeout);
});

// ── Theme Management ────────────────────────────────────────────────

/**
 * Theme modes: 'system' (follow OS), 'light', 'dark'
 * Cycle: system → dark → light → system
 */
let currentThemeMode = 'system';

/**
 * Apply the theme to the document root.
 */
function applyTheme(mode) {
  const root = document.documentElement;
  root.classList.remove('light', 'dark');

  if (mode === 'dark') {
    root.classList.add('dark');
  } else if (mode === 'light') {
    root.classList.add('light');
  }
  // 'system' — no class added, CSS media query takes over
}

/**
 * Initialize theme from storage or default to 'system'.
 */
async function initTheme() {
  try {
    const result = await chrome.storage.local.get('themeMode');
    currentThemeMode = result.themeMode || 'system';
  } catch (e) {
    currentThemeMode = 'system';
  }
  applyTheme(currentThemeMode);
}

/**
 * Toggle theme: system → dark → light → system
 */
async function toggleTheme() {
  if (currentThemeMode === 'system') {
    currentThemeMode = 'dark';
  } else if (currentThemeMode === 'dark') {
    currentThemeMode = 'light';
  } else {
    currentThemeMode = 'system';
  }
  applyTheme(currentThemeMode);
  try {
    await chrome.storage.local.set({ themeMode: currentThemeMode });
  } catch (e) {}
}

if (els.btnThemeToggle) {
  els.btnThemeToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleTheme();
  });
}

// ── Initialize ──────────────────────────────────────────────────────
initTheme();
checkStatus();
startStatusPolling();
