const API_BASE = 'https://bullshit.services/api/v1/gemini-3m';
// Proxy server lokal agar antrean live langsung tampil saat halaman dibuka tanpa mengekspos CDK di JS.
const PUBLIC_QUEUE_PROXY_URL = './queue.php';
const REQUEST_TIMEOUT_MS = 15_000;
const AUTO_POLL_SECONDS = 12;
const QUEUE_POLL_SECONDS = 12;
const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

/**
 * Terjemahan error_code dari Gemini 3 Months Reseller API ke Bahasa Indonesia.
 */
const ERROR_MESSAGES_ID = {
  wrong_password: 'Kata sandi akun Google tidak sesuai. Mohon periksa kembali password akun.',
  '2fa_not_enabled': 'Verifikasi 2 langkah (2FA) belum diaktifkan pada akun Google ini.',
  invalid_2fa: 'Kode 2FA / Authenticator tidak valid atau sudah kedaluwarsa.',
  '2fa_option_unavailable_need_backup': 'Opsi 2FA tidak tersedia, diperlukan kode cadangan (backup code).',
  '2fa_option_unavailable_need_totp': 'Opsi 2FA tidak tersedia, diperlukan kode Authenticator (TOTP).',
  '2fa_option_unavailable': 'Metode verifikasi 2FA tidak tersedia untuk akun ini.',
  parental_supervision: 'Akun berada di bawah pengawasan orang tua (Family Link).',
  payment_risk_blocked: 'Proses diblokir oleh sistem keamanan pembayaran Google.',
  system_channel_error: 'Terjadi gangguan sementara pada jalur aktivasi. Silakan coba lagi nanti.',
  captcha_blocked: 'Proses terhalang verifikasi CAPTCHA dari Google.',
  payment_profile_exists: 'Akun sudah memiliki profil pembayaran yang tidak mendukung promo ini.',
  google_one_already_active: 'Langganan Google One / Gemini sudah aktif pada akun ini.',
  login_notification_denied: 'Permintaan konfirmasi login ditolak oleh pemilik akun.',
  backup_code_not_enabled: 'Kode cadangan (backup code) belum diaktifkan pada akun.',
  name_field_not_found: 'Kolom nama tidak ditemukan saat proses pendaftaran.',
  cannot_cancel_in_queue: 'Task sudah masuk antrean eksekusi dan tidak dapat dibatalkan.',
  task_not_cancelable: 'Task tidak dapat dibatalkan pada status saat ini.',
  network_error: 'Gangguan jaringan sementara pada server penyedia.',
  rate_limited: 'Terlalu banyak permintaan. Mohon tunggu beberapa saat sebelum memuat ulang.',
  upstream_unavailable: 'Server penyedia sedang sibuk atau tidak tersedia sementara.',
  provider_status_unconfirmed: 'Status terbaru belum terkonfirmasi, menampilkan status terakhir yang tercatat.',
  submission_outcome_unknown: 'Hasil pengiriman belum terkonfirmasi oleh server penyedia.',
  invalid_cdk: 'Nomor CDK tidak valid atau tidak ditemukan.',
  cancelled: 'Task telah dibatalkan.',
  unknown_error: 'Terjadi kesalahan yang tidak diketahui saat memproses aktivasi.',
};

const STATUS_META = {
  pending: {
    label: 'Dalam Antrean',
    badgeClass: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80',
    dotClass: 'bg-amber-500',
    stepIndex: 1,
    active: true,
  },
  running: {
    label: 'Sedang Diproses',
    badgeClass: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/80',
    dotClass: 'bg-indigo-500',
    stepIndex: 2,
    active: true,
  },
  success: {
    label: 'Aktivasi Berhasil',
    badgeClass: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80',
    dotClass: 'bg-emerald-500',
    stepIndex: 3,
    active: false,
  },
  failed: {
    label: 'Aktivasi Gagal',
    badgeClass: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200/80',
    dotClass: 'bg-rose-500',
    stepIndex: 3,
    active: false,
  },
  cancelled: {
    label: 'Dibatalkan',
    badgeClass: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200/80',
    dotClass: 'bg-slate-400',
    stepIndex: 3,
    active: false,
  },
};

const state = {
  cdk: '',
  balance: null,
  queue: null,
  tasks: [],
  selectedTaskId: null,
  lastUpdatedAt: null,
  activeAbort: null,
  pollTimerId: null,
  countdownTimerId: null,
  queuePollTimerId: null,
  nextPollAt: 0,
  rateLimitUntil: 0,
};

// DOM References
const el = {
  form: document.getElementById('track-form'),
  cdkInput: document.getElementById('cdk-input'),
  clearBtn: document.getElementById('clear-cdk-btn'),
  cdkError: document.getElementById('cdk-error'),
  submitBtn: document.getElementById('submit-btn'),
  submitSpinner: document.getElementById('submit-spinner'),
  submitLabel: document.getElementById('submit-label'),
  alertBox: document.getElementById('alert-box'),
  liveQueuePill: document.getElementById('live-queue-pill'),
  liveQueuePing: document.getElementById('live-queue-ping'),
  liveQueueDot: document.getElementById('live-queue-dot'),
  liveQueueIdleText: document.getElementById('live-queue-idle-text'),
  liveQueueCounts: document.getElementById('live-queue-counts'),
  liveQueueWaiting: document.getElementById('live-queue-waiting'),
  liveQueueProcessing: document.getElementById('live-queue-processing'),
  loadingSection: document.getElementById('loading-section'),
  resultSection: document.getElementById('result-section'),
  summaryCdk: document.getElementById('summary-cdk'),
  summaryQuota: document.getElementById('summary-quota'),
  taskPickerCard: document.getElementById('task-picker-card'),
  taskCountBadge: document.getElementById('task-count-badge'),
  taskPickerList: document.getElementById('task-picker-list'),
  emptyTaskCard: document.getElementById('empty-task-card'),
  trackingCard: document.getElementById('tracking-card'),
  detailTaskId: document.getElementById('detail-task-id'),
  detailRefundBadge: document.getElementById('detail-refund-badge'),
  detailEmail: document.getElementById('detail-email'),
  detailStatusBadge: document.getElementById('detail-status-badge'),
  stepperList: document.getElementById('stepper-list'),
  queueBanner: document.getElementById('queue-banner'),
  queueBannerText: document.getElementById('queue-banner-text'),
  queueEtaText: document.getElementById('queue-eta-text'),
  autoRefreshIndicator: document.getElementById('auto-refresh-indicator'),
  lastUpdatedText: document.getElementById('last-updated-text'),
  timelineList: document.getElementById('timeline-list'),
  resultUrlBox: document.getElementById('result-url-box'),
  resultUrlLink: document.getElementById('result-url-link'),
  resultUrlText: document.getElementById('result-url-text'),
  autoRefreshToggle: document.getElementById('auto-refresh-toggle'),
  copySummaryBtn: document.getElementById('copy-summary-btn'),
  copySummaryLabel: document.getElementById('copy-summary-label'),
  refreshLiveBtn: document.getElementById('refresh-live-btn'),
  refreshLiveIcon: document.getElementById('refresh-live-icon'),
};

class ApiError extends Error {
  constructor(message, { status = 0, errorCode = '', retryAfter = 0, cause } = {}) {
    super(message, { cause });
    this.name = 'ApiError';
    this.status = status;
    this.errorCode = errorCode;
    this.retryAfter = retryAfter;
  }
}

function maskCdk(cdk) {
  const clean = cdk.trim();
  if (clean.length <= 8) return clean;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function formatTime(date) {
  if (!date) return '';
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function getFriendlyErrorMessage(errorCode, fallbackMessage, httpStatus) {
  if (errorCode && Object.hasOwn(ERROR_MESSAGES_ID, errorCode)) {
    return ERROR_MESSAGES_ID[errorCode];
  }
  if (httpStatus === 401) return 'Nomor CDK tidak valid atau tidak ditemukan.';
  if (httpStatus === 403) return 'CDK dinonaktifkan atau bukan untuk produk Gemini 3 Bulan.';
  if (httpStatus === 404) return 'Task tidak ditemukan pada CDK ini.';
  if (httpStatus === 429) return ERROR_MESSAGES_ID.rate_limited;
  if (httpStatus === 502 || httpStatus === 504) return ERROR_MESSAGES_ID.upstream_unavailable;
  return fallbackMessage || 'Gagal terhubung ke server. Silakan coba beberapa saat lagi.';
}

async function apiGet(path, cdk, userSignal) {
  const signal = userSignal
    ? AbortSignal.any([userSignal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
    : AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cdk}`,
        Accept: 'application/json',
      },
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new ApiError('Permintaan melebihi batas waktu (timeout). Silakan coba lagi.', {
        cause: err,
      });
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError('Tidak dapat terhubung ke server API. Periksa koneksi internet Anda.', {
      cause: err,
    });
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  const retryHeader = Number.parseInt(response.headers.get('Retry-After') || '0', 10);
  const retryAfter = Number(data?.retry_after) || (Number.isFinite(retryHeader) ? retryHeader : 0);

  if (!response.ok || (data && data.success === false)) {
    const errorCode = data?.error_code || '';
    const message = getFriendlyErrorMessage(errorCode, data?.message, response.status);
    throw new ApiError(message, {
      status: response.status,
      errorCode,
      retryAfter,
    });
  }

  return data;
}

function showAlert(message, tone = 'error') {
  const toneClasses = {
    error: 'border-rose-200 bg-rose-50 text-rose-800',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    info: 'border-sky-200 bg-sky-50 text-sky-900',
  };
  el.alertBox.className = `mt-4 rounded-xl border px-4 py-3 text-sm font-medium ${toneClasses[tone] || toneClasses.error}`;
  el.alertBox.textContent = message;
  el.alertBox.hidden = false;
}

function hideAlert() {
  el.alertBox.hidden = true;
  el.alertBox.textContent = '';
}

function setFieldError(message) {
  if (message) {
    el.cdkInput.setAttribute('aria-invalid', 'true');
    el.cdkInput.classList.add('border-brand-600');
    el.cdkError.textContent = message;
    el.cdkError.hidden = false;
  } else {
    el.cdkInput.removeAttribute('aria-invalid');
    el.cdkInput.classList.remove('border-brand-600');
    el.cdkError.textContent = '';
    el.cdkError.hidden = true;
  }
}

function setLoading(isLoading) {
  el.submitBtn.disabled = isLoading;
  el.submitSpinner.hidden = !isLoading;
  el.submitLabel.textContent = isLoading ? 'Melacak...' : 'Lacak Progress';
  el.loadingSection.hidden = !isLoading;
  if (isLoading) {
    el.resultSection.hidden = true;
  }
}

function stopPolling() {
  if (state.pollTimerId) {
    clearTimeout(state.pollTimerId);
    state.pollTimerId = null;
  }
  if (state.countdownTimerId) {
    clearInterval(state.countdownTimerId);
    state.countdownTimerId = null;
  }
  state.nextPollAt = 0;
  el.autoRefreshIndicator.textContent = '';
}

function getSelectedTask() {
  return state.tasks.find((t) => t.task_id === state.selectedTaskId) || null;
}

function isTaskActive(task) {
  return Boolean(task && (task.status === 'pending' || task.status === 'running'));
}

function getQueuePosition(task) {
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

function mergeTaskPreserveQueue(prev, next) {
  const merged = { ...prev, ...next };
  // Jangan timpa queue_position / ETA yang sudah diketahui dengan null saat task masih aktif
  if (merged.status === 'pending' && getQueuePosition(next) === null && getQueuePosition(prev) !== null) {
    merged.queue_position = prev.queue_position;
  }
  if (merged.status === 'pending' && !merged.queue_total && prev?.queue_total) {
    merged.queue_total = prev.queue_total;
  }
  if (isTaskActive(merged) && !formatEtaRange(next) && formatEtaRange(prev)) {
    merged.eta_min_minutes = prev.eta_min_minutes;
    merged.eta_max_minutes = prev.eta_max_minutes;
  }
  return merged;
}

function isTaskRefunded(task) {
  if (!task || task.status === 'success') return false;
  return task.refunded === true || task.refunded === 1 || task.refunded === 'true';
}

function stopQueuePolling() {
  if (state.queuePollTimerId) {
    clearTimeout(state.queuePollTimerId);
    state.queuePollTimerId = null;
  }
}

function renderLiveQueue(queueData) {
  if (!queueData) {
    el.liveQueuePing.hidden = true;
    el.liveQueueDot.className = 'relative inline-flex h-2 w-2 rounded-full bg-slate-300';
    el.liveQueueIdleText.hidden = false;
    el.liveQueueCounts.hidden = true;
    return;
  }

  state.queue = queueData;
  el.liveQueuePing.hidden = false;
  el.liveQueueDot.className = 'relative inline-flex h-2 w-2 rounded-full bg-emerald-500';
  el.liveQueueIdleText.hidden = true;
  el.liveQueueCounts.hidden = false;
  el.liveQueueWaiting.textContent = NUMBER_FORMAT.format(Number(queueData.queued ?? 0));
  el.liveQueueProcessing.textContent = NUMBER_FORMAT.format(Number(queueData.subscribing ?? 0));

  const updatedDate = queueData.updated_at ? new Date(queueData.updated_at * 1000) : new Date();
  el.liveQueuePill.title = `Antrean server live • Diperbarui ${formatTime(updatedDate)}`;
}

async function fetchLiveQueue() {
  if (Date.now() < state.rateLimitUntil) {
    scheduleQueuePoll(Math.ceil((state.rateLimitUntil - Date.now()) / 1000));
    return;
  }

  try {
    let data = null;
    if (PUBLIC_QUEUE_PROXY_URL) {
      const res = await fetch(PUBLIC_QUEUE_PROXY_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.ok) {
        data = await res.json();
        if (data && data.configured === false && !state.cdk) {
          el.liveQueueIdleText.textContent = 'Antrean live setelah cek CDK';
          return;
        }
      }
    }

    if ((!data || !data.queue) && state.cdk) {
      data = await apiGet('/queue', state.cdk);
    }

    if (data?.queue) {
      renderLiveQueue(data.queue);
      scheduleQueuePoll(QUEUE_POLL_SECONDS);
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 429) {
      const waitSec = err.retryAfter > 0 ? err.retryAfter : 30;
      state.rateLimitUntil = Date.now() + waitSec * 1000;
      scheduleQueuePoll(waitSec);
    } else if (state.cdk) {
      scheduleQueuePoll(QUEUE_POLL_SECONDS);
    } else {
      el.liveQueueIdleText.textContent = 'Antrean live setelah cek CDK';
    }
  }
}

function scheduleQueuePoll(delaySeconds = QUEUE_POLL_SECONDS) {
  stopQueuePolling();
  if (!PUBLIC_QUEUE_PROXY_URL && !state.cdk) return;
  const delayMs = Math.max(delaySeconds * 1000, state.rateLimitUntil - Date.now());
  state.queuePollTimerId = setTimeout(() => {
    fetchLiveQueue();
  }, delayMs);
}

function scheduleNextPoll(delaySeconds = AUTO_POLL_SECONDS) {
  stopPolling();
  const task = getSelectedTask();
  if (!el.autoRefreshToggle.checked || !isTaskActive(task) || !state.cdk) {
    return;
  }

  const now = Date.now();
  const minDelayMs = Math.max(delaySeconds * 1000, state.rateLimitUntil - now);
  state.nextPollAt = now + minDelayMs;

  const updateCountdown = () => {
    const remainingSec = Math.max(0, Math.ceil((state.nextPollAt - Date.now()) / 1000));
    el.autoRefreshIndicator.textContent = remainingSec > 0 ? `Update otomatis dalam ${remainingSec} dtk` : 'Memperbarui...';
  };
  updateCountdown();
  state.countdownTimerId = setInterval(updateCountdown, 1000);

  state.pollTimerId = setTimeout(() => {
    refreshSelectedTaskLive({ silent: true });
  }, minDelayMs);
}

function renderSummary() {
  el.summaryCdk.textContent = maskCdk(state.cdk);

  if (state.balance) {
    const rem = state.balance.remaining_uses ?? '-';
    const total = state.balance.total_uses ?? '-';
    const used = state.balance.used_uses ?? '-';
    el.summaryQuota.textContent = `Sisa ${rem} / ${total} (Terpakai ${used})`;

    if (state.balance.queue) {
      renderLiveQueue(state.balance.queue);
    }
  } else {
    el.summaryQuota.textContent = '-';
  }
}

function createStatusBadgeNode(status) {
  const meta = STATUS_META[status] || {
    label: status || 'Tidak Diketahui',
    badgeClass: 'bg-slate-100 text-slate-700',
    dotClass: 'bg-slate-400',
  };

  const badge = document.createElement('span');
  badge.className = `inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`;

  const dot = document.createElement('span');
  dot.className = `h-1.5 w-1.5 rounded-full ${meta.dotClass}`;
  dot.setAttribute('aria-hidden', 'true');

  badge.append(dot, document.createTextNode(meta.label));
  return badge;
}

function renderTaskPicker() {
  if (state.tasks.length <= 1) {
    el.taskPickerCard.hidden = true;
    el.taskPickerList.replaceChildren();
    return;
  }

  el.taskPickerCard.hidden = false;
  el.taskCountBadge.textContent = String(state.tasks.length);

  const buttons = state.tasks.map((task) => {
    const isSelected = task.task_id === state.selectedTaskId;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = [
      'flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-brand-600',
      isSelected
        ? 'border-brand-500 bg-brand-50/60 ring-1 ring-brand-500/20'
        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50',
    ].join(' ');
    btn.setAttribute('aria-pressed', String(isSelected));

    const left = document.createElement('div');
    left.className = 'min-w-0';

    const title = document.createElement('p');
    title.className = 'truncate text-sm font-semibold text-slate-900';
    title.textContent = task.email || `Task #${task.task_id}`;

    const sub = document.createElement('p');
    sub.className = 'font-mono text-xs text-slate-500';
    sub.textContent = `Task #${task.task_id}`;

    left.append(title, sub);
    btn.append(left, createStatusBadgeNode(task.status));

    btn.addEventListener('click', () => {
      if (state.selectedTaskId === task.task_id) return;
      state.selectedTaskId = task.task_id;
      renderTaskPicker();
      renderTrackingCard();
      if (isTaskActive(task)) {
        refreshSelectedTaskLive({ silent: false });
      } else {
        stopPolling();
      }
    });

    return btn;
  });

  el.taskPickerList.replaceChildren(...buttons);
}

function renderStepper(task) {
  const status = task.status;
  const isFailed = status === 'failed';
  const isCancelled = status === 'cancelled';
  const isSuccess = status === 'success';
  const currentIdx = STATUS_META[status]?.stepIndex ?? 1;

  const finalLabel = isFailed ? 'Gagal' : isCancelled ? 'Dibatalkan' : 'Selesai';
  const steps = [
    { label: 'Diterima', short: '1' },
    { label: 'Antrean', short: '2' },
    { label: 'Diproses', short: '3' },
    { label: finalLabel, short: '4' },
  ];

  const items = steps.map((step, idx) => {
    const li = document.createElement('li');
    li.className = 'stepper-item flex flex-col items-center text-center';

    let circleClass = 'bg-slate-100 text-slate-400 ring-1 ring-slate-200';
    let labelClass = 'text-slate-400';
    let iconText = step.short;

    if (idx < currentIdx || (idx === 3 && isSuccess)) {
      li.classList.add('step-completed');
      circleClass = 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/30';
      labelClass = 'text-slate-800 font-semibold';
      iconText = '✓';
    } else if (idx === currentIdx) {
      li.setAttribute('aria-current', 'step');
      if (isFailed) {
        li.classList.add('step-failed');
        circleClass = 'bg-rose-600 text-white shadow-sm shadow-rose-600/30';
        labelClass = 'text-rose-700 font-bold';
        iconText = '✕';
      } else if (isCancelled) {
        circleClass = 'bg-slate-600 text-white';
        labelClass = 'text-slate-700 font-bold';
        iconText = '—';
      } else {
        li.classList.add('step-active');
        circleClass = 'bg-brand-600 text-white dot-pulse-brand';
        labelClass = 'text-brand-700 font-bold';
      }
    }

    const circle = document.createElement('div');
    circle.className = `relative z-10 flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition ${circleClass}`;
    circle.textContent = iconText;

    const label = document.createElement('span');
    label.className = `mt-2 text-[11px] leading-tight sm:text-xs ${labelClass}`;
    label.textContent = step.label;

    li.append(circle, label);
    return li;
  });

  el.stepperList.replaceChildren(...items);
}

function buildTimelineEvents(task) {
  const status = task.status;
  const rawMessage = task.message || task.status_text || '';
  const queuePos = getQueuePosition(task);
  const queueTotal = task.queue_total ? NUMBER_FORMAT.format(Number(task.queue_total)) : '-';
  const queueDetail = queuePos !== null
    ? `Posisi antrean ke-${NUMBER_FORMAT.format(queuePos)} dari ${queueTotal} antrean menunggu.`
    : task.queue_total
      ? `Total antrean server saat ini: ${queueTotal} tugas (nomor urut spesifik belum dikirim oleh server untuk antrean jauh).`
      : 'Menunggu giliran perangkat yang tersedia.';

  // Urutan dari terbaru ke terlama (gaya tracking paket J&T)
  const events = [];

  if (status === 'success') {
    events.push({
      title: 'Aktivasi Selesai & Berhasil',
      desc: rawMessage || 'Langganan Gemini 3 Bulan telah berhasil diaktifkan pada akun tujuan.',
      state: 'done',
    });
    events.push({
      title: 'Proses Aktivasi Dijalankan',
      desc: 'Sistem telah menyelesaikan proses aktivasi pada perangkat.',
      state: 'past',
    });
  } else if (status === 'failed') {
    const friendlyErr = getFriendlyErrorMessage(task.error_code, rawMessage);
    const refundNote = isTaskRefunded(task) ? ' Kuota CDK (1x pakai) telah otomatis dikembalikan.' : '';
    events.push({
      title: 'Aktivasi Tidak Dapat Diselesaikan',
      desc: `${friendlyErr}${refundNote}`,
      code: task.error_code || '',
      state: 'failed',
    });
    events.push({
      title: 'Proses Aktivasi Dicoba',
      desc: 'Sistem telah memproses akun namun menemukan kendala di atas.',
      state: 'past',
    });
  } else if (status === 'cancelled') {
    const refundNote = isTaskRefunded(task) ? ' Kuota CDK (1x pakai) telah dikembalikan.' : '';
    events.push({
      title: 'Task Dibatalkan',
      desc: `Pengerjaan dibatalkan sebelum selesai.${refundNote}`,
      state: 'cancelled',
    });
  } else if (status === 'running') {
    events.push({
      title: 'Sedang Diproses Aktivasi',
      desc: rawMessage || 'Perangkat sedang login dan memproses aktivasi Gemini 3 Bulan. Mohon tunggu hingga selesai.',
      state: 'active',
    });
  } else {
    events.push({
      title: 'Menunggu dalam Antrean',
      desc: rawMessage ? `${rawMessage}. ${queueDetail}` : queueDetail,
      state: 'active',
    });
  }

  if (status !== 'pending') {
    events.push({
      title: 'Masuk Antrean Sistem',
      desc: 'Task berhasil masuk ke antrean server pengerjaan.',
      state: 'past',
    });
  }

  events.push({
    title: 'Permintaan Diterima',
    desc: `Task #${task.task_id} untuk akun ${task.email || '-'} tercatat di sistem.`,
    state: 'past',
  });

  return events;
}

function renderTimeline(task) {
  const events = buildTimelineEvents(task);

  const nodes = events.map((ev, index) => {
    const li = document.createElement('li');
    li.className = 'timeline-item';

    let dotClass = 'bg-slate-200 ring-4 ring-white';
    let innerDotClass = 'bg-slate-400';
    let titleClass = 'text-slate-600 font-medium';

    if (index === 0) {
      if (ev.state === 'done') {
        li.classList.add('is-done');
        dotClass = 'bg-emerald-100 ring-4 ring-white';
        innerDotClass = 'bg-emerald-500';
        titleClass = 'text-emerald-800 font-bold';
      } else if (ev.state === 'failed') {
        dotClass = 'bg-rose-100 ring-4 ring-white';
        innerDotClass = 'bg-rose-600';
        titleClass = 'text-rose-800 font-bold';
      } else if (ev.state === 'active') {
        li.classList.add('is-active');
        dotClass = 'bg-brand-100 ring-4 ring-white dot-pulse-brand';
        innerDotClass = 'bg-brand-600';
        titleClass = 'text-slate-900 font-bold';
      } else {
        dotClass = 'bg-slate-200 ring-4 ring-white';
        innerDotClass = 'bg-slate-600';
        titleClass = 'text-slate-800 font-bold';
      }
    }

    const dot = document.createElement('span');
    dot.className = `timeline-dot ${dotClass}`;
    dot.setAttribute('aria-hidden', 'true');

    const inner = document.createElement('span');
    inner.className = `h-2 w-2 rounded-full ${innerDotClass}`;
    dot.append(inner);

    const content = document.createElement('div');
    const title = document.createElement('p');
    title.className = `text-sm ${titleClass}`;
    title.textContent = ev.title;

    const desc = document.createElement('p');
    desc.className = 'mt-0.5 text-xs leading-relaxed text-slate-600 sm:text-sm';
    desc.textContent = ev.desc;

    content.append(title, desc);

    if (ev.code) {
      const codePill = document.createElement('span');
      codePill.className = 'mt-1.5 inline-block rounded bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-medium text-rose-700 ring-1 ring-rose-200';
      codePill.textContent = `Kode: ${ev.code}`;
      content.append(codePill);
    }

    li.append(dot, content);
    return li;
  });

  el.timelineList.replaceChildren(...nodes);
}

function renderTrackingCard() {
  const task = getSelectedTask();
  if (!task) {
    el.trackingCard.hidden = true;
    el.emptyTaskCard.hidden = false;
    stopPolling();
    return;
  }

  el.emptyTaskCard.hidden = true;
  el.trackingCard.hidden = false;

  el.detailTaskId.textContent = `#${task.task_id}`;
  el.detailEmail.textContent = task.email || '-';
  el.detailRefundBadge.hidden = !isTaskRefunded(task);

  const meta = STATUS_META[task.status] || {
    label: task.status || 'Tidak Diketahui',
    badgeClass: 'bg-slate-100 text-slate-700',
    dotClass: 'bg-slate-400',
  };
  el.detailStatusBadge.className = `inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold ${meta.badgeClass}`;
  const statusDot = document.createElement('span');
  statusDot.className = `h-2 w-2 rounded-full ${meta.dotClass}`;
  statusDot.setAttribute('aria-hidden', 'true');
  el.detailStatusBadge.replaceChildren(statusDot, document.createTextNode(meta.label));

  renderStepper(task);
  renderTimeline(task);

  if (isTaskActive(task)) {
    el.queueBanner.hidden = false;
    const queuePos = getQueuePosition(task);
    const queueTotal = task.queue_total ? NUMBER_FORMAT.format(Number(task.queue_total)) : '-';
    if (task.status === 'running') {
      el.queueBannerText.textContent = 'Sedang diproses oleh perangkat aktivasi...';
    } else if (queuePos !== null) {
      el.queueBannerText.textContent = `Posisi antrean #${NUMBER_FORMAT.format(queuePos)} / ${queueTotal}`;
    } else if (task.queue_total) {
      el.queueBannerText.textContent = `Dalam antrean (total ${queueTotal} antrean • nomor urut belum tersedia dari server)`;
    } else {
      el.queueBannerText.textContent = 'Dalam antrean, menunggu giliran perangkat...';
    }

    const etaStr = formatEtaRange(task);
    if (etaStr) {
      el.queueEtaText.textContent = `⏱ Perkiraan ${etaStr}`;
      el.queueEtaText.hidden = false;
    } else {
      el.queueEtaText.textContent = '';
      el.queueEtaText.hidden = true;
    }
  } else {
    el.queueBanner.hidden = true;
    el.queueEtaText.hidden = true;
  }

  // Result URL (validasi hanya http/https agar aman dari javascript: URI)
  if (task.result_url && /^https?:\/\//i.test(task.result_url)) {
    el.resultUrlBox.hidden = false;
    el.resultUrlLink.href = task.result_url;
    el.resultUrlText.textContent = task.result_url;
  } else {
    el.resultUrlBox.hidden = true;
    el.resultUrlLink.removeAttribute('href');
    el.resultUrlText.textContent = '';
  }

  el.lastUpdatedText.textContent = state.lastUpdatedAt
    ? `Diperbarui ${formatTime(state.lastUpdatedAt)}`
    : '';
}

async function refreshSelectedTaskLive({ silent = false } = {}) {
  const task = getSelectedTask();
  if (!task || !state.cdk) return;

  if (Date.now() < state.rateLimitUntil) {
    const waitSec = Math.ceil((state.rateLimitUntil - Date.now()) / 1000);
    showAlert(`Batas permintaan tercapai. Silakan coba lagi dalam ${waitSec} detik.`, 'warning');
    scheduleNextPoll(waitSec);
    return;
  }

  el.refreshLiveBtn.disabled = true;
  el.refreshLiveIcon.classList.add('animate-spin');

  try {
    const liveData = await apiGet(`/tasks/${encodeURIComponent(task.task_id)}`, state.cdk);
    if (liveData?.task) {
      const updated = liveData.task;
      state.tasks = state.tasks.map((item) =>
        item.task_id === updated.task_id ? mergeTaskPreserveQueue(item, updated) : item,
      );
      if (state.balance && updated.remaining_uses !== undefined) {
        state.balance = { ...state.balance, remaining_uses: updated.remaining_uses };
      }
      state.lastUpdatedAt = new Date();
      hideAlert();
      renderSummary();
      renderTaskPicker();
      renderTrackingCard();

      if (isTaskActive(updated)) {
        const nextDelay = Number(liveData.retry_after) > 0 ? Number(liveData.retry_after) : AUTO_POLL_SECONDS;
        scheduleNextPoll(nextDelay);
      } else {
        stopPolling();
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return;

    if (err instanceof ApiError && err.status === 429) {
      const waitSec = err.retryAfter > 0 ? err.retryAfter : 30;
      state.rateLimitUntil = Date.now() + waitSec * 1000;
      showAlert(`Terlalu banyak permintaan. Menunggu ${waitSec} detik sebelum pembaruan berikutnya.`, 'warning');
      scheduleNextPoll(waitSec);
    } else if (!silent) {
      showAlert(err.message || 'Gagal memperbarui status terbaru. Menampilkan data terakhir.', 'warning');
      scheduleNextPoll(AUTO_POLL_SECONDS);
    } else {
      // Pada polling otomatis, pertahankan tampilan terakhir dan coba lagi nanti
      scheduleNextPoll(AUTO_POLL_SECONDS);
    }
  } finally {
    el.refreshLiveBtn.disabled = false;
    el.refreshLiveIcon.classList.remove('animate-spin');
  }
}

async function trackByCdk(rawCdk) {
  const cdk = rawCdk.trim();
  if (!cdk) {
    setFieldError('Mohon masukkan nomor CDK terlebih dahulu.');
    el.cdkInput.focus();
    return;
  }

  setFieldError('');
  hideAlert();
  stopPolling();

  if (state.activeAbort) {
    state.activeAbort.abort();
  }
  const controller = new AbortController();
  state.activeAbort = controller;

  setLoading(true);

  try {
    const [balanceData, tasksData] = await Promise.all([
      apiGet('/balance', cdk, controller.signal),
      apiGet('/tasks?limit=50', cdk, controller.signal),
    ]);

    state.cdk = cdk;
    state.balance = balanceData;
    state.tasks = Array.isArray(tasksData?.tasks) ? tasksData.tasks : [];
    state.selectedTaskId = state.tasks[0]?.task_id ?? null;
    state.lastUpdatedAt = new Date();

    setLoading(false);
    el.resultSection.hidden = false;

    renderSummary();
    renderTaskPicker();
    renderTrackingCard();
    scheduleQueuePoll(QUEUE_POLL_SECONDS);

    // Jika task terbaru masih aktif, lakukan live refresh agar posisi & status paling akurat
    const currentTask = getSelectedTask();
    if (isTaskActive(currentTask)) {
      await refreshSelectedTaskLive({ silent: true });
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return;

    setLoading(false);
    el.resultSection.hidden = true;

    if (err instanceof ApiError && err.status === 429 && err.retryAfter > 0) {
      state.rateLimitUntil = Date.now() + err.retryAfter * 1000;
      showAlert(`${err.message} Coba lagi dalam ${err.retryAfter} detik.`, 'warning');
    } else {
      showAlert(err.message || 'Terjadi kesalahan saat melacak CDK.', 'error');
    }
  }
}

async function copyStatusSummary() {
  const task = getSelectedTask();
  if (!task) return;

  const meta = STATUS_META[task.status];
  const lines = [
    `Status Aktivasi Gemini 3 Bulan`,
    `Task: #${task.task_id}`,
    `Akun: ${task.email || '-'}`,
    `Status: ${meta?.label || task.status}`,
  ];

  const queuePos = getQueuePosition(task);
  if (task.status === 'pending' && queuePos !== null) {
    lines.push(`Antrean: #${NUMBER_FORMAT.format(queuePos)} / ${task.queue_total ?? '-'}`);
  }
  const etaStr = formatEtaRange(task);
  if (isTaskActive(task) && etaStr) {
    lines.push(`Perkiraan selesai: ${etaStr}`);
  }
  if (task.status === 'failed') {
    lines.push(`Keterangan: ${getFriendlyErrorMessage(task.error_code, task.message || task.status_text)}`);
  }
  if (isTaskRefunded(task)) {
    lines.push('Refund: Kuota dikembalikan');
  }

  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    el.copySummaryLabel.textContent = 'Tersalin!';
    setTimeout(() => {
      el.copySummaryLabel.textContent = 'Salin Status';
    }, 2000);
  } catch {
    showAlert('Browser tidak mengizinkan akses clipboard secara otomatis.', 'info');
  }
}

// Event Listeners
el.form.addEventListener('submit', (e) => {
  e.preventDefault();
  trackByCdk(el.cdkInput.value);
});

el.cdkInput.addEventListener('input', () => {
  const hasValue = el.cdkInput.value.trim().length > 0;
  el.clearBtn.hidden = !hasValue;
  if (hasValue) setFieldError('');
});

el.clearBtn.addEventListener('click', () => {
  el.cdkInput.value = '';
  el.clearBtn.hidden = true;
  setFieldError('');
  el.cdkInput.focus();
});

el.refreshLiveBtn.addEventListener('click', () => {
  refreshSelectedTaskLive({ silent: false });
});

el.copySummaryBtn.addEventListener('click', () => {
  copyStatusSummary();
});

el.autoRefreshToggle.addEventListener('change', () => {
  if (el.autoRefreshToggle.checked) {
    scheduleNextPoll(AUTO_POLL_SECONDS);
  } else {
    stopPolling();
  }
});

// Dukung parameter URL ?cdk=... agar mudah dibuka dari link
const initialParams = new URLSearchParams(window.location.search);
const initialCdk = initialParams.get('cdk')?.trim();
if (initialCdk) {
  el.cdkInput.value = initialCdk;
  el.clearBtn.hidden = false;
  trackByCdk(initialCdk);
} else if (PUBLIC_QUEUE_PROXY_URL) {
  fetchLiveQueue();
}

