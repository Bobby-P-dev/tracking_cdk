const API_ENDPOINT = new URL('../api/mimin.php', import.meta.url).href;
const QUEUE_PROXY_URL = new URL('../queue.php', import.meta.url).href;
const SYNC_INTERVAL_SECONDS = 12;
const REQUEST_TIMEOUT_MS = 20_000;
const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

const ERROR_MESSAGES_ID = {
  wrong_password: 'Kata sandi akun Google salah.',
  '2fa_not_enabled': '2FA belum diaktifkan pada akun.',
  invalid_2fa: 'Kode 2FA / Authenticator tidak valid.',
  '2fa_option_unavailable_need_backup': 'Perlu backup code (opsi 2FA tidak tersedia).',
  '2fa_option_unavailable_need_totp': 'Perlu Authenticator TOTP.',
  '2fa_option_unavailable': 'Metode 2FA tidak tersedia.',
  parental_supervision: 'Akun di bawah pengawasan orang tua.',
  payment_risk_blocked: 'Diblokir sistem risiko pembayaran Google.',
  system_channel_error: 'Gangguan kanal sistem, silakan coba lagi.',
  captcha_blocked: 'Terhalang verifikasi CAPTCHA Google.',
  payment_profile_exists: 'Profil pembayaran sudah ada / tidak cocok.',
  google_one_already_active: 'Google One / Gemini sudah aktif di akun ini.',
  login_notification_denied: 'Izin login ditolak oleh pemilik akun.',
  backup_code_not_enabled: 'Backup code belum diaktifkan.',
  network_error: 'Gangguan jaringan sementara.',
  invalid_cdk: 'Nomor CDK tidak valid atau tidak ditemukan.',
  unknown_error: 'Kesalahan tidak diketahui.',
};

const STATUS_META = {
  pending: {
    label: 'Dalam Antrean',
    badgeClass: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80',
    dotClass: 'bg-amber-500',
    progress: 50,
    barClass: 'bg-amber-400',
  },
  running: {
    label: 'Sedang Diproses',
    badgeClass: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/80',
    dotClass: 'bg-indigo-500',
    progress: 75,
    barClass: 'bg-indigo-500',
  },
  success: {
    label: 'Berhasil',
    badgeClass: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80',
    dotClass: 'bg-emerald-500',
    progress: 100,
    barClass: 'bg-emerald-500',
  },
  failed: {
    label: 'Gagal',
    badgeClass: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200/80',
    dotClass: 'bg-rose-500',
    progress: 100,
    barClass: 'bg-rose-400',
  },
  cancelled: {
    label: 'Dibatalkan',
    badgeClass: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200/80',
    dotClass: 'bg-slate-400',
    progress: 100,
    barClass: 'bg-slate-400',
  },
  empty: {
    label: 'Belum Ada Task',
    badgeClass: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200/80',
    dotClass: 'bg-slate-300',
    progress: 15,
    barClass: 'bg-slate-300',
  },
  invalid: {
    label: 'CDK Tidak Valid',
    badgeClass: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200/80',
    dotClass: 'bg-rose-500',
    progress: 100,
    barClass: 'bg-rose-400',
  },
};

const state = {
  items: [],
  filter: 'all',
  search: '',
  nextCursor: 0,
  syncTimerId: null,
  countdownTimerId: null,
  nextSyncAt: 0,
  isSyncing: false,
};

const el = {
  addForm: document.getElementById('add-cdk-form'),
  cdkTextarea: document.getElementById('cdk-textarea'),
  labelInput: document.getElementById('label-input'),
  addSubmitBtn: document.getElementById('add-submit-btn'),
  addSpinner: document.getElementById('add-spinner'),
  addBtnLabel: document.getElementById('add-btn-label'),
  alertBox: document.getElementById('mimin-alert'),
  statTotal: document.getElementById('stat-total'),
  statPending: document.getElementById('stat-pending'),
  statRunning: document.getElementById('stat-running'),
  statSuccess: document.getElementById('stat-success'),
  statFailed: document.getElementById('stat-failed'),
  filterGroup: document.getElementById('filter-group'),
  searchInput: document.getElementById('search-filter-input'),
  autoSyncToggle: document.getElementById('auto-sync-toggle'),
  syncNowBtn: document.getElementById('sync-now-btn'),
  syncIcon: document.getElementById('sync-icon'),
  syncStatusText: document.getElementById('sync-status-text'),
  nextSyncText: document.getElementById('next-sync-text'),
  emptyState: document.getElementById('empty-state'),
  cardsGrid: document.getElementById('cards-grid'),
  liveQueuePill: document.getElementById('live-queue-pill'),
  liveQueuePing: document.getElementById('live-queue-ping'),
  liveQueueDot: document.getElementById('live-queue-dot'),
  liveQueueIdleText: document.getElementById('live-queue-idle-text'),
  liveQueueCounts: document.getElementById('live-queue-counts'),
  liveQueueWaiting: document.getElementById('live-queue-waiting'),
  liveQueueProcessing: document.getElementById('live-queue-processing'),
};

function formatTime(date) {
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function maskCdk(cdk) {
  const clean = String(cdk || '').trim();
  if (clean.length <= 10) return clean;
  return `${clean.slice(0, 6)}••••${clean.slice(-4)}`;
}

function getItemStatusKey(item) {
  if (item.check && item.check.ok === false) return 'invalid';
  const st = item.task?.status;
  if (st && Object.hasOwn(STATUS_META, st)) return st;
  return 'empty';
}

function getQueuePos(task) {
  const raw = task?.queue_position;
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function formatDurationMinutes(totalMinutes) {
  const mins = Math.max(0, Math.round(Number(totalMinutes)));
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours === 0) return `${remMins}m`;
  if (remMins === 0) return `${hours}j`;
  return `${hours}j ${remMins}m`;
}

function formatEtaRange(task) {
  const minRaw = task?.eta_min_minutes;
  const maxRaw = task?.eta_max_minutes;
  const minVal = minRaw !== null && minRaw !== undefined && minRaw !== '' ? Number(minRaw) : null;
  const maxVal = maxRaw !== null && maxRaw !== undefined && maxRaw !== '' ? Number(maxRaw) : null;

  const hasMin = Number.isFinite(minVal) && minVal > 0;
  const hasMax = Number.isFinite(maxVal) && maxVal > 0;

  if (hasMin && hasMax) {
    if (Math.round(minVal) === Math.round(maxVal)) {
      return `~${formatDurationMinutes(minVal)}`;
    }
    return `~${formatDurationMinutes(minVal)} - ${formatDurationMinutes(maxVal)}`;
  }
  if (hasMin) return `~${formatDurationMinutes(minVal)}`;
  if (hasMax) return `~${formatDurationMinutes(maxVal)}`;
  return '';
}

function isRefunded(task) {
  if (!task || task.status === 'success') return false;
  return task.refunded === true || task.refunded === 1 || task.refunded === 'true';
}

function showAlert(message, tone = 'info') {
  const styles = {
    success: 'border-emerald-200 bg-emerald-50/90 text-emerald-800',
    error: 'border-rose-200 bg-rose-50/90 text-rose-800',
    info: 'border-indigo-200 bg-indigo-50/90 text-indigo-800',
  };
  el.alertBox.className = `rounded-2xl border px-4 py-3 text-sm font-medium ${styles[tone] || styles.info}`;
  el.alertBox.textContent = message;
  el.alertBox.hidden = false;
  setTimeout(() => {
    el.alertBox.hidden = true;
  }, 4500);
}

function updateStats() {
  let pending = 0;
  let running = 0;
  let success = 0;
  let failed = 0;

  for (const item of state.items) {
    const key = getItemStatusKey(item);
    if (key === 'pending') pending++;
    else if (key === 'running') running++;
    else if (key === 'success') success++;
    else if (key === 'failed' || key === 'cancelled' || key === 'invalid') failed++;
  }

  el.statTotal.textContent = String(state.items.length);
  el.statPending.textContent = String(pending);
  el.statRunning.textContent = String(running);
  el.statSuccess.textContent = String(success);
  el.statFailed.textContent = String(failed);
}

function matchesFilter(item) {
  const key = getItemStatusKey(item);
  if (state.filter === 'active' && key !== 'pending' && key !== 'running') return false;
  if (state.filter === 'success' && key !== 'success') return false;
  if (state.filter === 'failed' && key !== 'failed' && key !== 'cancelled' && key !== 'invalid') return false;
  if (state.filter === 'empty' && key !== 'empty') return false;

  if (state.search) {
    const q = state.search.toLowerCase();
    const haystack = [
      item.cdk,
      item.label,
      item.task?.email,
      item.task?.task_id ? `#${item.task.task_id}` : '',
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  return true;
}

function buildCardNode(item) {
  const statusKey = getItemStatusKey(item);
  const meta = STATUS_META[statusKey];
  const task = item.task;
  const check = item.check;

  const card = document.createElement('article');
  card.className = 'soft-card flex flex-col justify-between rounded-3xl border border-slate-200/80 p-5 transition hover:border-brand-200 hover:shadow-md';

  // Top row: status badge + delete button
  const topRow = document.createElement('div');
  topRow.className = 'flex items-start justify-between gap-2';

  const leftBadges = document.createElement('div');
  leftBadges.className = 'flex flex-wrap items-center gap-1.5';

  const statusBadge = document.createElement('span');
  statusBadge.className = `inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${meta.badgeClass}`;
  const dot = document.createElement('span');
  dot.className = `h-1.5 w-1.5 rounded-full ${meta.dotClass}`;
  statusBadge.append(dot, document.createTextNode(meta.label));
  leftBadges.append(statusBadge);

  if (task?.task_id) {
    const idChip = document.createElement('span');
    idChip.className = 'rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-600';
    idChip.textContent = `#${task.task_id}`;
    leftBadges.append(idChip);
  }

  if (isRefunded(task)) {
    const refChip = document.createElement('span');
    refChip.className = 'rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200/80';
    refChip.textContent = 'Refund';
    leftBadges.append(refChip);
  }

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.title = 'Hapus dari monitoring';
  deleteBtn.setAttribute('aria-label', `Hapus CDK ${maskCdk(item.cdk)}`);
  deleteBtn.className = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-rose-50 hover:text-rose-600';
  deleteBtn.innerHTML = '<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke-width="1.9" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" /></svg>';
  deleteBtn.addEventListener('click', () => deleteCdk(item.id, deleteBtn));

  topRow.append(leftBadges, deleteBtn);

  // Middle info: label, email, cdk, quota
  const middle = document.createElement('div');
  middle.className = 'mt-3.5 space-y-1.5';

  if (item.label) {
    const labelEl = document.createElement('p');
    labelEl.className = 'truncate text-xs font-semibold text-brand-600';
    labelEl.textContent = item.label;
    middle.append(labelEl);
  }

  const emailEl = document.createElement('p');
  emailEl.className = 'truncate text-sm font-bold text-slate-900';
  emailEl.textContent = task?.email || (statusKey === 'invalid' ? 'CDK Tidak Valid' : 'Belum ada akun disubmit');
  middle.append(emailEl);

  const cdkRow = document.createElement('div');
  cdkRow.className = 'flex items-center justify-between gap-2 text-xs text-slate-500';

  const cdkCode = document.createElement('span');
  cdkCode.className = 'truncate font-mono text-[11px] text-slate-500';
  cdkCode.title = item.cdk;
  cdkCode.textContent = maskCdk(item.cdk);

  const quotaSpan = document.createElement('span');
  quotaSpan.className = 'shrink-0 font-medium text-slate-600';
  if (check?.ok) {
    quotaSpan.textContent = `Sisa ${check.remaining ?? '-'} / ${check.total ?? '-'}`;
  } else {
    quotaSpan.textContent = '-';
  }

  cdkRow.append(cdkCode, quotaSpan);
  middle.append(cdkRow);

  // Progress bar + status detail text
  const progressWrap = document.createElement('div');
  progressWrap.className = 'mt-4 space-y-2';

  const barBg = document.createElement('div');
  barBg.className = 'h-1.5 w-full overflow-hidden rounded-full bg-slate-100';
  const barFill = document.createElement('div');
  barFill.className = `h-full rounded-full transition-all duration-500 ${meta.barClass}`;
  barFill.style.width = `${meta.progress}%`;
  barBg.append(barFill);

  const detailText = document.createElement('p');
  detailText.className = 'min-h-[2.25rem] text-xs leading-relaxed text-slate-600';

  if (statusKey === 'pending') {
    const pos = getQueuePos(task);
    const tot = task?.queue_total ? NUMBER_FORMAT.format(Number(task.queue_total)) : '-';
    detailText.textContent = pos !== null
      ? `Posisi antrean #${NUMBER_FORMAT.format(pos)} / ${tot}`
      : task?.queue_total
        ? `Dalam antrean (total ${tot} antrean di server).`
        : task?.status_text || 'Menunggu giliran perangkat.';
  } else if (statusKey === 'running') {
    detailText.textContent = task?.status_text || 'Sedang diproses aktivasi oleh perangkat...';
  } else if (statusKey === 'success') {
    detailText.textContent = task?.message || 'Aktivasi Gemini 3 Bulan selesai & berhasil.';
  } else if (statusKey === 'failed') {
    const code = task?.error_code || '';
    detailText.textContent = ERROR_MESSAGES_ID[code] || task?.status_text || task?.message || 'Aktivasi gagal.';
  } else if (statusKey === 'invalid') {
    detailText.textContent = check?.message || 'CDK tidak ditemukan atau dinonaktifkan.';
  } else if (statusKey === 'cancelled') {
    detailText.textContent = 'Task dibatalkan.';
  } else {
    detailText.textContent = 'CDK siap dipakai, belum ada task aktivasi.';
  }

  progressWrap.append(barBg, detailText);

  const etaStr = (statusKey === 'pending' || statusKey === 'running') ? formatEtaRange(task) : '';
  if (etaStr) {
    const etaBadge = document.createElement('div');
    etaBadge.className = 'inline-flex items-center gap-1.5 rounded-xl bg-amber-50/90 px-2.5 py-1 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200/70';
    etaBadge.textContent = `⏱ Perkiraan ${etaStr}`;
    progressWrap.append(etaBadge);
  }

  // Footer actions
  const footer = document.createElement('div');
  footer.className = 'mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'text-xs font-semibold text-slate-500 transition hover:text-slate-900';
  copyBtn.textContent = 'Salin CDK';
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(item.cdk);
      copyBtn.textContent = 'Tersalin!';
      setTimeout(() => {
        copyBtn.textContent = 'Salin CDK';
      }, 1500);
    } catch {
      showAlert('Gagal menyalin CDK ke clipboard.', 'error');
    }
  });

  const detailLink = document.createElement('a');
  detailLink.href = `../?cdk=${encodeURIComponent(item.cdk)}`;
  detailLink.target = '_blank';
  detailLink.rel = 'noopener noreferrer';
  detailLink.className = 'inline-flex items-center gap-1 rounded-xl bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-100';
  detailLink.textContent = 'Detail ↗';

  footer.append(copyBtn, detailLink);

  card.append(topRow, middle, progressWrap, footer);
  return card;
}

function renderCards() {
  updateStats();
  const visible = state.items.filter(matchesFilter);

  if (state.items.length === 0) {
    el.emptyState.hidden = false;
    el.cardsGrid.replaceChildren();
    return;
  }

  el.emptyState.hidden = true;
  if (visible.length === 0) {
    const noMatch = document.createElement('div');
    noMatch.className = 'soft-card col-span-full rounded-3xl border border-slate-200/75 p-8 text-center text-sm text-slate-500';
    noMatch.textContent = 'Tidak ada CDK yang cocok dengan filter / pencarian saat ini.';
    el.cardsGrid.replaceChildren(noMatch);
    return;
  }

  const nodes = visible.map(buildCardNode);
  el.cardsGrid.replaceChildren(...nodes);
}

function stopSyncTimers() {
  if (state.syncTimerId) {
    clearTimeout(state.syncTimerId);
    state.syncTimerId = null;
  }
  if (state.countdownTimerId) {
    clearInterval(state.countdownTimerId);
    state.countdownTimerId = null;
  }
  el.nextSyncText.textContent = '';
}

function scheduleNextSync() {
  stopSyncTimers();
  if (!el.autoSyncToggle.checked || state.items.length === 0) return;

  state.nextSyncAt = Date.now() + SYNC_INTERVAL_SECONDS * 1000;
  const tick = () => {
    const sec = Math.max(0, Math.ceil((state.nextSyncAt - Date.now()) / 1000));
    el.nextSyncText.textContent = sec > 0 ? `Auto-refresh dalam ${sec} dtk` : 'Menyinkronkan...';
  };
  tick();
  state.countdownTimerId = setInterval(tick, 1000);
  state.syncTimerId = setTimeout(() => {
    syncAll({ silent: true });
  }, SYNC_INTERVAL_SECONDS * 1000);
}

async function fetchLiveQueue() {
  try {
    const res = await fetch(QUEUE_PROXY_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.queue) {
      el.liveQueuePing.hidden = false;
      el.liveQueueDot.className = 'relative inline-flex h-2 w-2 rounded-full bg-emerald-500';
      el.liveQueueIdleText.hidden = true;
      el.liveQueueCounts.hidden = false;
      el.liveQueueWaiting.textContent = NUMBER_FORMAT.format(Number(data.queue.queued ?? 0));
      el.liveQueueProcessing.textContent = NUMBER_FORMAT.format(Number(data.queue.subscribing ?? 0));
    } else {
      el.liveQueueIdleText.textContent = 'Antrean live';
    }
  } catch {
    el.liveQueueIdleText.textContent = 'Antrean live';
  }
}

async function readJsonSafe(res) {
  const text = await res.text();
  if (!text.trim()) {
    throw new Error(`Server mengembalikan respons kosong (HTTP ${res.status}). Pastikan PHP & izin tulis folder data/ aktif.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Respons server bukan JSON valid (HTTP ${res.status}). Pastikan web dijalankan melalui server PHP/Docker.`);
  }
}

async function syncAll({ silent = false } = {}) {
  if (state.isSyncing) return;
  state.isSyncing = true;
  el.syncNowBtn.disabled = true;
  el.syncIcon.classList.add('animate-spin');

  try {
    const url = `${API_ENDPOINT}?cursor=${encodeURIComponent(state.nextCursor)}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = await readJsonSafe(res);

    if (!res.ok || !data.success) {
      throw new Error(data.message || 'Gagal memuat daftar monitoring.');
    }

    // Pertahankan queue_position & ETA lama jika respons sementara mengembalikan null pada task aktif
    const prevById = new Map(state.items.map((it) => [it.id, it]));
    state.items = (data.items || []).map((incoming) => {
      const prev = prevById.get(incoming.id);
      if (prev?.task && incoming.task && (incoming.task.status === 'pending' || incoming.task.status === 'running')) {
        const mergedTask = { ...incoming.task };
        if (incoming.task.status === 'pending' && getQueuePos(incoming.task) === null && getQueuePos(prev.task) !== null) {
          mergedTask.queue_position = prev.task.queue_position;
          mergedTask.queue_total = incoming.task.queue_total || prev.task.queue_total;
        }
        if (!formatEtaRange(incoming.task) && formatEtaRange(prev.task)) {
          mergedTask.eta_min_minutes = prev.task.eta_min_minutes;
          mergedTask.eta_max_minutes = prev.task.eta_max_minutes;
        }
        return { ...incoming, task: mergedTask };
      }
      return incoming;
    });

    state.nextCursor = Number(data.next_cursor || 0);
    el.syncStatusText.textContent = `Terakhir diperbarui pukul ${formatTime(new Date())} (${state.items.length} CDK)`;
    renderCards();
    fetchLiveQueue();
  } catch (err) {
    if (!silent) {
      showAlert(err.message || 'Gagal menyinkronkan data.', 'error');
    }
  } finally {
    state.isSyncing = false;
    el.syncNowBtn.disabled = false;
    el.syncIcon.classList.remove('animate-spin');
    scheduleNextSync();
  }
}

async function addCdks(e) {
  e.preventDefault();
  const rawCdk = el.cdkTextarea.value.trim();
  const label = el.labelInput.value.trim();

  if (!rawCdk) {
    showAlert('Masukkan minimal 1 nomor CDK terlebih dahulu.', 'error');
    el.cdkTextarea.focus();
    return;
  }

  el.addSubmitBtn.disabled = true;
  el.addSpinner.hidden = false;
  el.addBtnLabel.textContent = 'Menyimpan...';

  try {
    const res = await fetch(API_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ cdk: rawCdk, label }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = await readJsonSafe(res);
    if (!res.ok || !data.success) {
      throw new Error(data.message || 'Gagal menyimpan CDK.');
    }

    el.cdkTextarea.value = '';
    el.labelInput.value = '';
    showAlert(data.message || 'CDK berhasil ditambahkan.', 'success');
    await syncAll({ silent: false });
  } catch (err) {
    showAlert(err.message || 'Terjadi kesalahan saat menyimpan CDK.', 'error');
  } finally {
    el.addSubmitBtn.disabled = false;
    el.addSpinner.hidden = true;
    el.addBtnLabel.textContent = '+ Tambah';
  }
}

async function deleteCdk(id, btn) {
  btn.disabled = true;
  try {
    const res = await fetch(`${API_ENDPOINT}?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = await readJsonSafe(res);
    if (!res.ok || !data.success) {
      throw new Error(data.message || 'Gagal menghapus CDK.');
    }
    state.items = state.items.filter((it) => it.id !== id);
    renderCards();
    showAlert('CDK dihapus dari daftar monitoring.', 'info');
  } catch (err) {
    btn.disabled = false;
    showAlert(err.message || 'Gagal menghapus CDK.', 'error');
  }
}

// Event bindings
el.addForm.addEventListener('submit', addCdks);
el.syncNowBtn.addEventListener('click', () => syncAll({ silent: false }));
el.autoSyncToggle.addEventListener('change', () => {
  if (el.autoSyncToggle.checked) scheduleNextSync();
  else stopSyncTimers();
});

el.searchInput.addEventListener('input', () => {
  state.search = el.searchInput.value.trim();
  renderCards();
});

el.filterGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('.filter-btn');
  if (!btn) return;
  state.filter = btn.dataset.filter || 'all';
  for (const b of el.filterGroup.querySelectorAll('.filter-btn')) {
    const active = b === btn;
    b.className = active
      ? 'filter-btn rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition'
      : 'filter-btn rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-200/70';
  }
  renderCards();
});

// Initial load
syncAll({ silent: false });

