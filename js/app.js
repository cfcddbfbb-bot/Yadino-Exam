
    const SUPABASE_URL = 'https://kolrikwujrytifwyfbje.supabase.co';
    // Public legacy anon key for Supabase JS gateway compatibility. Never place service-role keys here.
    const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtvbHJpa3d1anJ5dGlmd3lmYmplIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc1MDMzMzUsImV4cCI6MjExMzA3OTMzNX0.FgJZ4bxcADvKB49Lu40OljNiNIj7pj6j3MU71H1Cyx4';
    const TURNSTILE_SITE_KEY = '0x4AAAAAAG72Oc55nfapbEMu';

    function getVerifyUrl(token) {
      const base = `${window.location.origin}${window.location.pathname}`;
      return `${base}?token=${encodeURIComponent(token)}`;
    }

    let supabaseClient = null;
    function initializeSupabaseClient() {
      if (supabaseClient) return supabaseClient;
      try {
        if (window.supabase && typeof window.supabase.createClient === 'function') {
          supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        }
      } catch (err) {
        console.warn('Supabase init warning:', err);
      }
      return supabaseClient;
    }
    initializeSupabaseClient();

    let studentTurnstileWidgetId = null;
    let studentTurnstileToken = null;
    let adminTurnstileWidgetId = null;
    let adminTurnstileToken = null;

    async function waitForTurnstile() {
      for (let i = 0; i < 100; i++) {
        if (window.turnstile && typeof window.turnstile.render === 'function') return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error('TURNSTILE_SCRIPT_UNAVAILABLE');
    }

    const STORAGE_KEY = 'yadino_state_v6'; // Fresh local namespace; prior demo/student state is not imported.

    const CERT_BG_DB = 'yadino_cert_assets_v1';
    const CERT_BG_STORE = 'assets';
    const CERT_BG_KEY = 'certificate-background';
    const CERT_BG_MARKER = '__YADINO_CERT_BG_INDEXEDDB__';

    function openCertAssetDb() {
      return new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) return reject(new Error('INDEXEDDB_UNAVAILABLE'));
        const request = indexedDB.open(CERT_BG_DB, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(CERT_BG_STORE)) db.createObjectStore(CERT_BG_STORE);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('INDEXEDDB_OPEN_FAILED'));
      });
    }

    async function putCertBackground(dataUrl) {
      const db = await openCertAssetDb();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(CERT_BG_STORE, 'readwrite');
          tx.objectStore(CERT_BG_STORE).put(dataUrl, CERT_BG_KEY);
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error || new Error('INDEXEDDB_WRITE_FAILED'));
          tx.onabort = () => reject(tx.error || new Error('INDEXEDDB_WRITE_ABORTED'));
        });
      } finally { db.close(); }
    }

    async function getCertBackground() {
      const db = await openCertAssetDb();
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(CERT_BG_STORE, 'readonly');
          const request = tx.objectStore(CERT_BG_STORE).get(CERT_BG_KEY);
          request.onsuccess = () => resolve(typeof request.result === 'string' ? request.result : '');
          request.onerror = () => reject(request.error || new Error('INDEXEDDB_READ_FAILED'));
        });
      } finally { db.close(); }
    }

    async function deleteCertBackground() {
      const db = await openCertAssetDb();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(CERT_BG_STORE, 'readwrite');
          tx.objectStore(CERT_BG_STORE).delete(CERT_BG_KEY);
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error || new Error('INDEXEDDB_DELETE_FAILED'));
          tx.onabort = () => reject(tx.error || new Error('INDEXEDDB_DELETE_ABORTED'));
        });
      } finally { db.close(); }
    }

    async function restoreCertBackground() {
      try {
        if (state.certTemplate.bgImage === CERT_BG_MARKER) {
          state.certTemplate.bgImage = await getCertBackground();
        } else if (typeof state.certTemplate.bgImage === 'string' && state.certTemplate.bgImage.startsWith('data:image/')) {
          // Migrate images saved by older versions out of localStorage.
          const legacyImage = state.certTemplate.bgImage;
          await putCertBackground(legacyImage);
          state.certTemplate.bgImage = legacyImage;
          saveState();
        }
        if (state.currentView === 'admin' && state.adminTab === 'designer') render();
      } catch (error) {
        console.warn('Certificate background restore failed:', error);
        showToast('بازیابی عکس قالب از حافظه مرورگر ناموفق بود. دوباره عکس را انتخاب کنید.', 'error');
      }
    }

    async function sha256Hex(str) {
      const encoder = new TextEncoder();
      const data = encoder.encode(str.trim());
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    function generateSecureCode(prefix = 'YDN') {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const arr = new Uint8Array(8);
      crypto.getRandomValues(arr);
      const token = Array.from(arr, n => chars[n % chars.length]).join('');
      return `${prefix}-${token.slice(0,4)}-${token.slice(4,8)}`;
    }

    function showToast(message, type = 'success') {
      const container = document.getElementById('toast-container');
      const colors = {
        success: 'bg-emerald-600 text-white border-emerald-500',
        error: 'bg-rose-600 text-white border-rose-500',
        warning: 'bg-amber-500 text-white border-amber-400',
        info: 'bg-brand-700 text-white border-brand-600'
      };
      const icons = {
        success: 'fa-circle-check', error: 'fa-circle-xmark',
        warning: 'fa-triangle-exclamation', info: 'fa-circle-info'
      };
      const el = document.createElement('div');
      el.className = `pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl border text-sm font-semibold transition-all duration-300 ${colors[type] || colors.info}`;
      const icon = document.createElement('i');
      icon.className = `fa-solid ${icons[type] || icons.info} text-base`;
      const text = document.createElement('span');
      text.className = 'flex-1';
      text.textContent = String(message ?? '');
      el.append(icon, text);
      container.appendChild(el);
      setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(10px)'; setTimeout(() => el.remove(), 300); }, 3800);
    }

    function showConfirm(title, message) {
      return new Promise(resolve => {
        const modal = document.getElementById('confirm-modal');
        document.getElementById('confirm-title').textContent = title;
        document.getElementById('confirm-message').textContent = message;
        modal.classList.remove('hidden');
        const okBtn = document.getElementById('confirm-ok-btn');
        const cancelBtn = document.getElementById('confirm-cancel-btn');
        const cleanup = (val) => {
          modal.classList.add('hidden');
          okBtn.onclick = null; cancelBtn.onclick = null;
          resolve(val);
        };
        okBtn.onclick = () => cleanup(true);
        cancelBtn.onclick = () => cleanup(false);
      });
    }

    function formatFaDate(iso) {
      if (!iso) return '—';
      try {
        return new Date(iso).toLocaleString('fa-IR', {
          year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
        });
      } catch { return iso; }
    }

    function formatSeconds(sec) {
      const s = Math.max(0, Math.floor(sec));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    }

    function fromLocalInput(val) {
      if (!val) return null;
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }

    function toLocalInput(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    function downloadCSV(filename, headers, rows) {
      const bom = '\uFEFF';
      const csv = [headers.join(','), ...rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
      const blob = new Blob([bom + csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
    }

    const now = Date.now();
    const defaultState = {
      dbConnected: false,
      adminResults: [],
      adminStudents: [],
      currentView: 'home',
      activeHomeTab: 'active',
      studentSession: null,
      studentAccount: null,
      studentDashboardData: { attempts: [], certificates: [] },
      adminSession: null,
      adminTab: 'dashboard',
      selectedExamId: null,
      activeAttempt: null,
      pendingVerifyToken: '',
      // Keep QR verification output when the verify view is rendered again.
      verifyResultHtml: '',
      certTemplate: {
        title: 'گواهی‌نامه پایان دوره',
        borderColor: '#6D28D9',
        bgImage: '',
        elements: {
          title: { label: 'عنوان گواهی', x: 50, y: 18, w: 70, fontSize: 28, color: '#6D28D9', text: 'گواهی‌نامه پایان دوره' },
          studentName: { label: 'نام دانش‌آموز', x: 50, y: 40, w: 70, fontSize: 26, color: '#0F172A' },
          courseName: { label: 'نام دوره', x: 50, y: 55, w: 75, fontSize: 18, color: '#059669' },
          certNumber: { label: 'شماره گواهی', x: 50, y: 69, w: 50, fontSize: 14, color: '#475569' },
          issueDate: { label: 'تاریخ صدور', x: 24, y: 83, w: 34, fontSize: 13, color: '#475569' },
          qr: { label: 'کد QR استعلام', x: 82, y: 78, w: 15, fontSize: 12, color: '#000000' }
        }
      },
      exams: [],
      questions: [],
      accessCodes: [],
      attempts: [],
      violations: [],
      certificates: []
    };

    function loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('INVALID_STORED_STATE');
          const storedTemplate = parsed.certTemplate && typeof parsed.certTemplate === 'object' && !Array.isArray(parsed.certTemplate)
            ? parsed.certTemplate : {};
          const storedElements = storedTemplate.elements && typeof storedTemplate.elements === 'object' && !Array.isArray(storedTemplate.elements)
            ? storedTemplate.elements : {};
          const mergedTemplate = {
            ...defaultState.certTemplate,
            ...storedTemplate,
            elements: {
              ...defaultState.certTemplate.elements,
              ...storedElements
            }
          };
          // Restore only fields intentionally persisted by saveState(). Never hydrate
          // transient UI, session, authorization, or routing state from localStorage.
          const restored = {
            ...defaultState,
            exams: Array.isArray(parsed.exams) ? parsed.exams : [],
            questions: Array.isArray(parsed.questions) ? parsed.questions : [],
            accessCodes: Array.isArray(parsed.accessCodes) ? parsed.accessCodes : [],
            attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
            violations: Array.isArray(parsed.violations) ? parsed.violations : [],
            certificates: Array.isArray(parsed.certificates) ? parsed.certificates : [],
            certTemplate: mergedTemplate
          };
          // Verification markup is transient UI, never trusted from browser storage.
          restored.verifyResultHtml = ''; 
          // Repair stale or malformed local browser data so the home screen can always render.
          for (const key of ['exams','questions','accessCodes','attempts','violations','certificates','adminResults']) {
            if (!Array.isArray(restored[key])) restored[key] = [];
          }
          if (!restored.studentDashboardData || typeof restored.studentDashboardData !== 'object') {
            restored.studentDashboardData = { attempts: [], certificates: [] };
          }
          if (!Array.isArray(restored.studentDashboardData.attempts)) restored.studentDashboardData.attempts = [];
          if (!Array.isArray(restored.studentDashboardData.certificates)) restored.studentDashboardData.certificates = [];
          if (!['home','student-login','student-dashboard','exam-details','exam-live','verify','admin-login','admin'].includes(restored.currentView)) {
            restored.currentView = 'home';
          }
          return restored;
        }
      } catch (e) { console.warn('Yadino local state recovery:', e); }
      return JSON.parse(JSON.stringify(defaultState));
    }

    let state = loadState();
    const ADMIN_SESSION_STORAGE_KEY = 'yadino_admin_session';
    let studentAuthMode = 'login';
    let lastEnrollmentRawCode = '';
    let adminEnrollmentCodes = [];
    try {
      const sessionRaw = sessionStorage.getItem('yadino_student_session');
      if (sessionRaw) state.studentSession = JSON.parse(sessionRaw);
      const recoveryRaw = sessionStorage.getItem('yadino_exam_recovery');
      if (recoveryRaw) {
        const recovery = JSON.parse(recoveryRaw);
        if (recovery && recovery.attempt?.status === 'in_progress'
          && recovery.sessionToken && recovery.sessionToken === state.studentSession?.token
          && recovery.attempt.id === state.studentSession?.attemptId) {
          state.activeAttempt = recovery.attempt;
          state.questions = Array.isArray(recovery.questions) ? recovery.questions : [];
        } else {
          sessionStorage.removeItem('yadino_exam_recovery');
        }
      }
    } catch {
      state.studentSession = null;
      state.activeAttempt = null;
      state.questions = [];
      try { sessionStorage.removeItem('yadino_exam_recovery'); } catch {}
    }

    function restoreStoredAdminSession() {
      // Admin credentials are intentionally never restored from browser storage.
      // Keep the signed token in memory only; a page reload requires a fresh login.
      try { localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY); } catch (_) {}
      state.adminSession = null;
      return false;
    }

    async function restoreAdminSession() {
      if (!restoreStoredAdminSession()) return false;
      const check = await callAdminApi('overview');
      if (check.error || !check.data?.success) {
        // Keep a possibly valid session if the network is temporarily unavailable.
        if (check.error?.context?.status === 401 || check.data?.error === 'UNAUTHORIZED') {
          state.adminSession = null;
          localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
        }
        return false;
      }
      state.adminOverview = check.data.counts || null;
      state.currentView = 'admin';
      return true;
    }

    function saveState() {
      try {
        const savedCertTemplate = { ...state.certTemplate };
        if (typeof savedCertTemplate.bgImage === 'string' && savedCertTemplate.bgImage.startsWith('data:image/')) {
          savedCertTemplate.bgImage = CERT_BG_MARKER;
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          exams: state.exams,
          questions: state.questions,
          accessCodes: state.accessCodes,
          attempts: state.attempts,
          violations: state.violations,
          certificates: state.certificates,
          certTemplate: savedCertTemplate
        }));
        if (state.studentSession?.token) sessionStorage.setItem('yadino_student_session', JSON.stringify(state.studentSession));
        else sessionStorage.removeItem('yadino_student_session');
        if (state.activeAttempt?.status === 'in_progress' && state.studentSession?.token) {
          sessionStorage.setItem('yadino_exam_recovery', JSON.stringify({
            attempt: state.activeAttempt,
            questions: state.questions,
            sessionToken: state.studentSession.token
          }));
        } else {
          sessionStorage.removeItem('yadino_exam_recovery');
        }
      } catch (e) { console.warn(e); }
    }

    async function studentApi(action, payload = {}) {
      const response = await fetch(`${SUPABASE_URL}/functions/v1/student-api`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
        body: JSON.stringify({ action, ...payload })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || 'SERVER_REQUEST_FAILED');
      return data;
    }

    async function checkSupabaseConnection() {
      const badge = document.getElementById('db-status-badge');
      if (!badge) return;
      let timer;
      try {
        const controller = new AbortController();
        timer = setTimeout(() => controller.abort(), 12000);
        const response = await fetch(`${SUPABASE_URL}/functions/v1/student-api`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`
          },
          body: JSON.stringify({ action: 'list_exams' }),
          signal: controller.signal,
          cache: 'no-store'
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.error || data.success !== true) {
          throw new Error(data.error || `HTTP_${response.status}`);
        }
        state.dbConnected = true;
        state.exams = (data.exams || []).map(x => ({
          id:x.id,title:x.title,courseName:x.course_name||x.title,description:x.description||'',
          durationMinutes:x.duration_minutes||30,passingScore:x.pass_score||70,maxAttempts:x.max_attempts||1,
          startsAt:x.starts_at,endsAt:x.ends_at,isActive:true,isPublished:true,
          rules:'پاسخ‌ها در سرور ثبت و به‌صورت خودکار تصحیح می‌شوند.'
        }));
        badge.className = 'inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200';
        badge.innerHTML = `<i class="fa-solid fa-circle-check text-emerald-600"></i><span>اتصال به سرور یادینو برقرار است</span>`;
      } catch (e) {
        state.dbConnected = false;
        state.exams = [];
        badge.className = 'inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200';
        badge.innerHTML = `<i class="fa-solid fa-circle-xmark"></i><span>ارتباط با سرور برقرار نشد</span>`;
        console.warn('Yadino Supabase connection check failed:', e);
      } finally {
        clearTimeout(timer);
      }
    }

    let examTimerInterval = null;
    let lastViolationTs = 0;

    function getExamStatus(exam) {
      const nowMs = Date.now();
      const s = exam.startsAt ? new Date(exam.startsAt).getTime() : 0;
      const e = exam.endsAt ? new Date(exam.endsAt).getTime() : Infinity;
      if (!exam.isActive || nowMs >= e) return 'finished';
      if (nowMs < s) return 'upcoming';
      return 'active';
    }

    function isExamAccessible(exam) {
      if (!exam || !exam.isPublished || !exam.isActive) return false;
      const nowMs = Date.now();
      const s = exam.startsAt ? new Date(exam.startsAt).getTime() : 0;
      const e = exam.endsAt ? new Date(exam.endsAt).getTime() : Infinity;
      return nowMs >= s && nowMs < e;
    }

    function detachAntiCheatListeners() {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('pagehide', handlePageHide);
    }

    function attachAntiCheatListeners() {
      detachAntiCheatListeners();
      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('blur', handleWindowBlur);
      window.addEventListener('pagehide', handlePageHide);
    }

    function handleVisibilityChange() { if (document.hidden) recordViolation('visibilitychange'); }
    function handleWindowBlur() { recordViolation('blur'); }
    function handlePageHide() { recordViolation('pagehide'); }

    async function recordViolation(eventType) {
      if (state.currentView !== 'exam-live' || !state.activeAttempt || state.activeAttempt.status !== 'in_progress') return;
      const nowMs = Date.now();
      if (nowMs - lastViolationTs < 1500) return;
      lastViolationTs = nowMs;
      const eventId = `${state.activeAttempt.id}-${eventType}-${Math.floor(nowMs / 1500)}`;
      try {
        const data = await studentApi('record_violation', {
          attempt_id: state.activeAttempt.id,
          token: state.studentSession?.token,
          event_type: eventType,
          client_event_id: eventId
        });
        if (!data.success) throw new Error('VIOLATION_RECORD_FAILED');
        state.activeAttempt.violationsCount = data.violation_count ?? state.activeAttempt.violationsCount;
        state.activeAttempt.penaltySeconds = data.penalty_seconds ?? state.activeAttempt.penaltySeconds;
        if (data.recorded) {
          state.activeAttempt.effectiveEndAt = new Date(new Date(state.activeAttempt.effectiveEndAt).getTime() - 5000).toISOString();
          state.violations.unshift({
            id: eventId, attemptId: state.activeAttempt.id, studentName: state.activeAttempt.studentName,
            eventType, penaltySeconds: 5, createdAt: new Date().toISOString()
          });
          saveState();
          showToast(`خروج از صفحه ثبت شد (${eventType})؛ ۵ ثانیه از زمان باقی‌مانده کسر شد.`, 'warning');
        }
        const vBadge = document.getElementById('live-violation-count');
        const pBadge = document.getElementById('live-penalty-sec');
        if (vBadge) vBadge.textContent = state.activeAttempt.violationsCount;
        if (pBadge) pBadge.textContent = state.activeAttempt.penaltySeconds;
        updateExamTimerUI();
      } catch (err) {
        console.warn('Server violation logging failed:', err);
        showToast('ثبت تخلف در سرور انجام نشد؛ اتصال اینترنت را بررسی کنید.', 'error');
      }
    }

    function updateExamTimerUI() {
      const el = document.getElementById('live-timer-display');
      if (!el || !state.activeAttempt) return;
      const remSec = Math.max(0, Math.floor((new Date(state.activeAttempt.effectiveEndAt).getTime() - Date.now()) / 1000));
      el.textContent = formatSeconds(remSec);
      if (remSec === 0 && state.activeAttempt.status === 'in_progress') {
        finalizeExamSubmission(true);
      }
    }

    async function openStudentArea(examId = null) {
      if (examId) state.selectedExamId = examId;
      if (!state.studentAccount) {
        try {
          const saved = localStorage.getItem('yadino_student_account');
          const accountToken = sessionStorage.getItem('yadino_student_account_token');
          if (saved && accountToken) state.studentAccount = { ...JSON.parse(saved), account_token: accountToken };
        } catch { state.studentAccount = null; }
      }
      const accountToken = state.studentAccount?.account_token;
      if (!accountToken) {
        navigate('student-login');
        return;
      }
      // Render the saved account immediately. A temporary API/rate-limit failure
      // must never turn a valid local session into a fresh login request.
      navigate('student-dashboard');
      try {
        const dashboard = await studentApi('dashboard', { account_token: accountToken });
        state.studentDashboardData = mapStudentDashboard(dashboard);
        if (examId && state.exams.some(x => x.id === examId && isExamAccessible(x))) {
          await startExamAttempt(examId);
        } else if (state.currentView === 'student-dashboard') {
          render();
        }
      } catch (err) {
        if (['INVALID_ACCOUNT_TOKEN','ACCOUNT_SESSION_EXPIRED','UNAUTHORIZED','ACCOUNT_LOGIN_REQUIRED'].includes(err.message)) {
          state.studentAccount = null;
          localStorage.removeItem('yadino_student_account');
          sessionStorage.removeItem('yadino_student_account_token');
          navigate('student-login');
        } else {
          showToast('اتصال موقتاً برقرار نشد؛ ورود شما حفظ شده است. برای تازه‌سازی اطلاعات دوباره تلاش کنید.', 'warning');
        }
      }
    }

    function navigate(view, params = {}) {
      if (state.currentView === 'exam-live' && view !== 'exam-live') {
        detachAntiCheatListeners();
        if (examTimerInterval) { clearInterval(examTimerInterval); examTimerInterval = null; }
      }
      if (params.examId) state.selectedExamId = params.examId;
      state.currentView = view;

      const header = document.getElementById('main-header');
      const footer = document.getElementById('main-footer');
      if (view === 'exam-live') {
        header.classList.add('hidden');
        footer.classList.add('hidden');
      } else {
        header.classList.remove('hidden');
        footer.classList.remove('hidden');
      }

      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // Static site navigation uses delegated listeners instead of inline HTML handlers.
    document.addEventListener('click', event => {
      const control = event.target instanceof Element ? event.target.closest('[data-yadino-action]') : null;
      if (!control) return;
      switch (control.dataset.yadinoAction) {
        case 'home': navigate('home'); break;
        case 'verify': navigate('verify'); break;
        case 'student-area': openStudentArea(control.dataset.examId || null); break;
        case 'certificate-download': downloadCertificateImage(control.dataset.certificateId); break;
        case 'start-exam': startExamAttempt(control.dataset.examId); break;
        case 'student-logout': handleStudentLogout(); break;
        case 'final-submit': confirmFinalSubmit(); break;
        case 'admin-delete-question': adminDeleteQuestion(control.dataset.questionId); break;
        case 'admin-login': navigate('admin-login'); break;
        case 'admin-puzzle-reload': loadAdminPuzzle(); break;
        case 'admin-logout': logoutAdmin(); break;
        case 'admin-students-refresh': loadAdminStudents(); break;
        case 'admin-results-refresh': loadAdminResults(); break;
        case 'admin-exams-refresh': loadAdminExams(); break;
        case 'admin-questions-refresh': loadAdminQuestions(); break;
        case 'home-tab':
          if (['active', 'upcoming'].includes(control.dataset.tab)) { state.activeHomeTab = control.dataset.tab; render(); }
          break;
        case 'student-auth-mode':
          if (['login', 'register'].includes(control.dataset.mode)) { studentAuthMode = control.dataset.mode; render(); }
          break;
        case 'student-puzzle-reload': loadStudentPuzzle(); break;
        case 'student-issue-enrollment-code': issueStudentEnrollmentCode(control); break;
        case 'exam-access':
          if (control.dataset.examId) {
            if (state.studentAccount) startExamAttempt(control.dataset.examId);
            else navigate('student-login', { examId: control.dataset.examId });
          }
          break;
        case 'exam-answer': {
          const attempt = state.activeAttempt;
          const questionId = control.dataset.questionId;
          const answerIndex = Number(control.dataset.answerIndex);
          const question = state.questions.find(item => item.id === questionId && item.examId === attempt?.examId);
          if (!attempt || attempt.status !== 'in_progress' || !question || !Number.isInteger(answerIndex) ||
              answerIndex < 0 || answerIndex >= question.options.length) break;
          attempt.answers = attempt.answers || {};
          attempt.answers[questionId] = answerIndex;
          saveState(); render();
          break;
        }
        case 'exam-previous':
        case 'exam-next': {
          const attempt = state.activeAttempt;
          const questions = state.questions.filter(item => item.examId === attempt?.examId);
          if (!attempt || attempt.status !== 'in_progress' || !questions.length) break;
          const delta = control.dataset.yadinoAction === 'exam-next' ? 1 : -1;
          attempt.currentIndex = Math.max(0, Math.min(questions.length - 1, attempt.currentIndex + delta));
          render();
          break;
        }
        case 'admin-tab': {
          const allowed = ['dashboard', 'students', 'exams', 'questions', 'codes', 'enrollment', 'results', 'designer'];
          const tab = control.dataset.adminTab;
          if (!allowed.includes(tab)) break;
          state.adminTab = tab; render();
          if (tab === 'results') loadAdminResults();
          if (tab === 'students') loadAdminStudents();
          if (tab === 'enrollment') loadAdminEnrollmentCodes();
          break;
        }
        case 'admin-overview-refresh': refreshAdminOverview(); break;
        case 'admin-students-tab': state.adminTab = 'students'; render(); loadAdminStudents(); break;
        case 'download-codes-csv':
          downloadCSV('yadino-codes.csv', ['code', 'exam_id'], lastGeneratedRawCodes.map(code => [code.raw, code.examId]));
          break;
        case 'admin-delete-student': adminDeleteStudent(control.dataset.studentId); break;
        case 'admin-enrollment-codes-refresh': loadAdminEnrollmentCodes(); break;
        case 'admin-revoke-enrollment-code': adminRevokeEnrollmentCode(control.dataset.codeId); break;
        case 'copy-enrollment-code':
          if (lastEnrollmentRawCode && navigator.clipboard?.writeText) navigator.clipboard.writeText(lastEnrollmentRawCode).then(() => showToast('کد ثبت‌نام کپی شد.', 'success')).catch(() => showToast('کپی خودکار ممکن نیست؛ کد را دستی کپی کنید.', 'warning'));
          else showToast('کد ثبت‌نام برای کپی موجود نیست.', 'warning');
          break;
        case 'admin-revoke-certificate': adminRevokeCertificate(control.dataset.certificateId); break;
        case 'certificate-background-delete':
          state.certTemplate.bgImage = '';
          deleteCertBackground().catch(error => console.warn(error));
          saveState(); render();
          break;
      }
    });
    document.addEventListener('change', event => {
      const control = event.target;
      if (control instanceof HTMLSelectElement && control.dataset.yadinoChange === 'admin-questions') loadAdminQuestions();
    });

    document.addEventListener('change', event => {
      const control = event.target;
      if (!(control instanceof HTMLElement)) return;
      const action = control.dataset.yadinoCertChange;
      if (!action) return;
      const elements = state.certTemplate.elements;
      const numberValue = Number(control.value);
      switch (action) {
        case 'background-file': handleCertBgFile(control); return;
        case 'background-url': state.certTemplate.bgImage = control.value.trim(); break;
        case 'border-color': state.certTemplate.borderColor = safeCertColor(control.value, '#6D28D9'); break;
        case 'selected-element': {
          const allowed = ['title', 'studentName', 'courseName', 'certNumber', 'issueDate', 'qr'];
          if (allowed.includes(control.value)) selectedDesignerEl = control.value;
          render(); return;
        }
        case 'title-text': elements.title.text = control.value; state.certTemplate.title = control.value; break;
        case 'element-x': elements[selectedDesignerEl].x = safeCertNumber(numberValue, 50, 0, 100); break;
        case 'element-y': elements[selectedDesignerEl].y = safeCertNumber(numberValue, 50, 0, 100); break;
        case 'element-size':
          if (selectedDesignerEl === 'qr') elements.qr.w = safeCertNumber(numberValue, 16, 8, 90);
          else elements[selectedDesignerEl].fontSize = safeCertNumber(numberValue, 16, 8, 90);
          break;
        case 'element-color': elements[selectedDesignerEl].color = safeCertColor(control.value, '#0F172A'); break;
        default: return;
      }
      saveState(); render();
    });

    document.addEventListener('submit', event => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || !form.dataset.yadinoSubmit) return;
      event.preventDefault();
      switch (form.dataset.yadinoSubmit) {
        case 'student-auth': handleStudentAccountAuth(event); break;
        case 'student-password': handleStudentPasswordChange(event); break;
        case 'certificate-verify': handleVerifyCert(event); break;
        case 'admin-login': handleAdminLogin(event); break;
        case 'admin-create-exam': adminCreateExam(event); break;
        case 'admin-create-question': adminCreateQuestion(event); break;
        case 'admin-generate-codes': adminGenerateCodes(event); break;
        case 'admin-create-enrollment-code': adminCreateEnrollmentCode(event); break;
      }
    });

    function render() {
      const root = document.getElementById('app-root');
      if (!root) return;
      try {
        switch (state.currentView) {
          case 'home': root.innerHTML = renderHome(); break;
          case 'student-login': root.innerHTML = renderStudentLogin(); loadStudentPuzzle(); break;
          case 'student-dashboard': root.innerHTML = renderStudentDashboard(); mountStudentQRs(); break;
          case 'exam-details': root.innerHTML = renderExamDetails(); break;
          case 'exam-live': root.innerHTML = renderLiveExam(); attachAntiCheatListeners(); startTimerLoop(); break;
          case 'verify': root.innerHTML = renderVerifyPage(); mountVerifyFromToken(); break;
          case 'admin-login': root.innerHTML = renderAdminLogin(); break;
          case 'admin': root.innerHTML = renderAdminPanel(); if (state.adminTab === 'designer') mountDesignerCanvas(); if (state.adminTab === 'questions') setTimeout(loadAdminQuestions, 0); break;
          default: root.innerHTML = renderHome();
        }
      } catch (error) {
        console.error('YADINO_RENDER_ERROR', error);
        state.currentView = 'home';
        root.innerHTML = '<section style="max-width:720px;margin:32px auto;padding:24px;background:#fff;border:1px solid #fecaca;border-radius:16px;text-align:center;direction:rtl;font-family:Tahoma,sans-serif"><h2 style="font-size:20px;font-weight:bold;color:#991b1b;margin-bottom:12px">خطا در نمایش یادینو</h2><p style="color:#475569;margin-bottom:16px">صفحه نتوانست بارگذاری شود. لطفاً پیام خطای زیر را برای پشتیبانی بفرست.</p><pre id="yadino-render-error" style="white-space:pre-wrap;overflow-wrap:anywhere;text-align:left;direction:ltr;background:#f8fafc;padding:12px;border-radius:8px;color:#991b1b"></pre><button id="yadino-retry-render" type="button" style="margin-top:16px;padding:10px 18px;background:#6d28d9;color:white;border-radius:10px">تلاش دوباره</button></section>';
        const retryButton = document.getElementById('yadino-retry-render');
        if (retryButton) retryButton.addEventListener('click', () => window.location.reload(), { once: true });
        const errorBox = document.getElementById('yadino-render-error');
        if (errorBox) errorBox.textContent = String(error && (error.stack || error.message) || error);
      }
    }

    function startTimerLoop() {
      if (examTimerInterval) clearInterval(examTimerInterval);
      updateExamTimerUI();
      examTimerInterval = setInterval(updateExamTimerUI, 1000);
    }

    function renderHome() {
      const tab = state.activeHomeTab;
      const filteredExams = state.exams.filter(e => e.isPublished && getExamStatus(e) === tab);
      return `
        <section class="site-section relative overflow-hidden bg-gradient-to-bl from-brand-900 via-brand-700 to-emerald-600 text-white py-14 px-4">
          <span aria-hidden="true" class="hero-orb w-56 h-56 -top-20 -left-10 bg-white/10"></span>
          <span aria-hidden="true" class="hero-orb w-40 h-40 bottom-0 right-1/4 bg-emerald-300/10"></span>
          <div class="relative z-10 max-w-7xl mx-auto text-center lg:text-right">
            <h1 class="text-3xl sm:text-5xl font-black leading-tight mb-4 text-transparent bg-clip-text bg-gradient-to-l from-violet-300 via-fuchsia-400 to-indigo-300 drop-shadow-[0_3px_16px_rgba(192,132,252,0.55)]">برگزاری امن آزمون و صدور آنی گواهی با یادینو</h1>
            <div class="flex flex-wrap gap-3">
              <button data-yadino-action="student-area" class="px-7 py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold">ورود دانش‌آموز به آزمون</button>
            </div>
          </div>
        </section>

        <section class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 -mt-6 relative z-10">
          <div class="glass-card rounded-3xl p-6 sm:p-8">
            <div class="flex flex-wrap items-center justify-between gap-4 mb-6">
              <h2 class="text-2xl font-black text-slate-900">فهرست آزمون‌های یادینو</h2>
              <div class="inline-flex bg-slate-100 p-1.5 rounded-2xl gap-1">
                ${[
                  { id: 'active', label: 'فعال' },
                  { id: 'upcoming', label: 'آینده' }
                ].map(t => `<button data-yadino-action="home-tab" data-tab="${escapeHtml(t.id)}" class="px-4 py-2 rounded-xl text-sm font-bold ${tab === t.id ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600'}">${t.label}</button>`).join('')}
              </div>
            </div>
            <div class="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
              ${filteredExams.length === 0 ? '<div class="col-span-full text-center py-10 text-slate-400 font-bold">آزمونی در این بازه زمانی فعال نیست.</div>' : filteredExams.map(exam => `
                <div class="exam-card bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between">
                  <div>
                    <div class="text-xs font-bold text-brand-700 mb-2">${escapeHtml(exam.courseName)}</div>
                    <h3 class="text-lg font-extrabold text-slate-900 mb-2">${escapeHtml(exam.title)}</h3>
                    <p class="text-sm text-slate-500 mb-3">${escapeHtml(exam.description)}</p>
                    <div class="text-[11px] text-slate-500 mb-4 space-y-1">
                      <div>شروع: ${escapeHtml(formatFaDate(exam.startsAt))}</div>
                      <div>پایان: ${escapeHtml(formatFaDate(exam.endsAt))}</div>
                    </div>
                  </div>
                  <button data-yadino-action="student-area" data-exam-id="${escapeHtml(exam.id)}" class="w-full py-2.5 rounded-xl btn-primary font-bold text-sm">ورود دانش‌آموز به آزمون</button>
                </div>
              `).join('')}
            </div>
          </div>
        </section>
      `;
    }

    function renderStudentLogin() {
      const isRegister = studentAuthMode === 'register';
      return '<section class="max-w-lg mx-auto px-4 py-10"><div class="glass-card rounded-3xl p-7 space-y-5">' +
        '<div class="text-center"><div class="w-14 h-14 mx-auto rounded-2xl bg-brand-100 text-brand-700 flex items-center justify-center text-2xl"><i class="fa-solid fa-user-graduate"></i></div>' +
        '<h2 class="text-2xl font-black mt-3">' + (isRegister ? 'ساخت حساب دانش‌آموزی' : 'ورود به حساب دانش‌آموزی') + '</h2>' +
        '<p class="text-sm text-slate-500 mt-2">سوابق آزمون و گواهی‌ها در حساب شخصی شما نگهداری می‌شود.</p></div>' +
        '<div class="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100">' +
        '<button type="button" data-yadino-action="student-auth-mode" data-mode="login" class="py-2.5 rounded-lg text-sm font-bold ' + (!isRegister ? 'bg-white text-brand-700 shadow' : 'text-slate-500') + '">ورود</button>' +
        '<button type="button" data-yadino-action="student-auth-mode" data-mode="register" class="py-2.5 rounded-lg text-sm font-bold ' + (isRegister ? 'bg-white text-brand-700 shadow' : 'text-slate-500') + '">ثبت‌نام</button></div>' +
        '<form data-yadino-submit="student-auth" class="space-y-4">' +
        (isRegister
          ? '<label class="block text-sm font-bold text-slate-700">نام و نام خانوادگی<input id="stu-fullname" type="text" required minlength="2" maxlength="180" autocomplete="name" placeholder="نام کامل شما" class="mt-1 w-full px-4 py-3 rounded-xl border border-slate-300 text-sm" /></label>' +
            '<div class="rounded-xl border border-indigo-200 bg-indigo-50 p-3 space-y-2"><p class="text-xs leading-6 text-slate-600">ابتدا نام خود را وارد کن و دکمه دریافت کد را بزن. کد فقط برای همین نام صادر می‌شود و ۷ روز اعتبار دارد.</p><button type="button" data-yadino-action="student-issue-enrollment-code" id="student-enrollment-issue" class="w-full rounded-lg bg-indigo-600 text-white py-2.5 text-sm font-bold">دریافت کد ثبت‌نام</button><label class="block text-sm font-bold text-slate-700">کد یک‌بارمصرف ثبت‌نام<input id="stu-enrollment-code" type="text" required minlength="8" maxlength="32" dir="ltr" autocapitalize="characters" autocomplete="one-time-code" placeholder="YDE-XXXX-XXXX-XXXX" class="mt-1 w-full px-4 py-3 rounded-xl border border-slate-300 text-sm font-mono tracking-wider uppercase" /></label></div>'
          : '<label class="block text-sm font-bold text-slate-700">شناسه دانش‌آموزی<input id="stu-student-code" type="text" required minlength="9" maxlength="32" dir="ltr" autocapitalize="characters" autocomplete="username" placeholder="YD-000001" class="mt-1 w-full px-4 py-3 rounded-xl border border-slate-300 text-sm font-mono tracking-wider" /></label>') +
        '<label class="block text-sm font-bold text-slate-700">رمز عبور<input id="stu-password" type="password" required minlength="' + (isRegister ? '12' : '8') + '" maxlength="128" autocomplete="' + (isRegister ? 'new-password' : 'current-password') + '" placeholder="' + (isRegister ? 'حداقل ۱۲ نویسه؛ رمز تکراری یا افشاشده پذیرفته نمی‌شود' : 'رمز عبور حساب شما') + '" class="mt-1 w-full px-4 py-3 rounded-xl border border-slate-300 text-sm" /></label>' +
        '<div class="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-3"><div class="text-sm font-extrabold text-slate-800">تأیید امنیتی Cloudflare</div><div id="student-turnstile-widget" class="flex justify-center"></div><div id="student-puzzle-area" class="text-center text-xs text-slate-600" aria-live="polite">در حال آماده‌سازی CAPTCHA...</div><button type="button" data-yadino-action="student-puzzle-reload" class="text-xs font-bold text-emerald-700 underline">بارگذاری دوباره CAPTCHA</button></div>' +
        '<p class="text-xs text-slate-500 leading-6">شناسه دانش‌آموزی پس از ثبت‌نام خودکار ساخته می‌شود. رمز را در جای امن نگه دارید؛ بازیابی رمز در این نسخه فعال نیست.</p>' +
        '<button id="student-auth-submit" type="submit" class="w-full py-3.5 rounded-xl btn-emerald font-extrabold">' + (isRegister ? 'ساخت حساب' : 'ورود به حساب') + '</button></form></div></section>';
    }

    async function solvePuzzleProof(challengeId) {
      if (!challengeId || !crypto?.subtle) throw new Error('PUZZLE_CHECK_UNAVAILABLE');
      const encoder = new TextEncoder();
      for (let counter = 0; counter < 1000000; counter++) {
        const nonce = counter.toString(16);
        const digest = await crypto.subtle.digest('SHA-256', encoder.encode(challengeId + ':' + nonce));
        const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
        if (hex.startsWith('000')) return nonce;
        if (counter % 128 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      throw new Error('PUZZLE_CHECK_UNAVAILABLE');
    }

    async function loadStudentPuzzle() {
      const area = document.getElementById('student-puzzle-area');
      const container = document.getElementById('student-turnstile-widget');
      if (!area || !container) return;
      studentTurnstileToken = null;
      try {
        if (studentTurnstileWidgetId && window.turnstile) window.turnstile.remove(studentTurnstileWidgetId);
        studentTurnstileWidgetId = null;
        container.replaceChildren();
        area.textContent = 'در حال آماده‌سازی CAPTCHA...';
        await waitForTurnstile();
        studentTurnstileWidgetId = window.turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          action: 'student_auth',
          theme: 'auto',
          callback: token => {
            studentTurnstileToken = token;
            const status = document.getElementById('student-puzzle-area');
            if (status) status.textContent = 'تأیید امنیتی انجام شد.';
          },
          'expired-callback': () => {
            studentTurnstileToken = null;
            const status = document.getElementById('student-puzzle-area');
            if (status) status.textContent = 'اعتبار تأیید امنیتی تمام شد؛ دوباره بررسی را انجام بده.';
          },
          'error-callback': () => {
            studentTurnstileToken = null;
            const status = document.getElementById('student-puzzle-area');
            if (status) status.textContent = 'بارگذاری CAPTCHA ناموفق بود؛ دوباره تلاش کن.';
          }
        });
      } catch (err) {
        area.textContent = 'CAPTCHA بارگذاری نشد. اتصال اینترنت و مسدود نبودن Cloudflare را بررسی کن.';
      }
    }

    async function issueStudentEnrollmentCode(control) {
      if (studentAuthMode !== 'register') return;
      const fullName = (document.getElementById('stu-fullname')?.value || '').trim().replace(/\\s+/g, ' ');
      const button = control || document.getElementById('student-enrollment-issue');
      if (fullName.length < 2 || fullName.length > 180) return showToast('ابتدا نام و نام خانوادگی معتبر را وارد کنید.', 'error');
      if (!studentTurnstileToken) return showToast('ابتدا تأیید امنیتی Cloudflare را انجام بده.', 'error');
      if (button) { button.disabled = true; button.textContent = 'در حال صدور کد...'; }
      try {
        const result = await studentApi('issue_enrollment_code', { full_name: fullName, turnstile_token: studentTurnstileToken });
        studentTurnstileToken = null;
        if (!result.success || !result.code) throw new Error('ENROLLMENT_CODE_ISSUE_FAILED');
        const field = document.getElementById('stu-enrollment-code');
        if (field) field.value = result.code;
        showToast('کد ثبت‌نام صادر شد و در کادر قرار گرفت. آن را برای خودت نگه دار.', 'success');
      } catch (err) {
        const messages = {
          CAPTCHA_REQUIRED: 'ابتدا تأیید امنیتی Cloudflare را انجام بده.',
          CAPTCHA_INVALID: 'تأیید امنیتی معتبر نیست؛ دوباره تلاش کن.',
          CAPTCHA_NOT_CONFIGURED: 'تنظیم امنیتی سرور هنوز کامل نشده است.',
          API_RATE_LIMITED: 'درخواست دریافت کد بیش از حد تکرار شده؛ یک ساعت بعد دوباره تلاش کن.',
          ENROLLMENT_CODE_ISSUE_FAILED: 'صدور کد انجام نشد؛ کمی بعد دوباره تلاش کن.',
          INVALID_INPUT: 'نام و نام خانوادگی معتبر وارد کن.'
        };
        showToast(messages[err.message] || 'دریافت کد ثبت‌نام ناموفق بود.', 'error');
      } finally {
        await loadStudentPuzzle();
        if (button?.isConnected) { button.disabled = false; button.textContent = 'دریافت کد ثبت‌نام'; }
      }
    }

    async function handleStudentAccountAuth(e) {
      e.preventDefault();
      const fullName = studentAuthMode === 'register' ? document.getElementById('stu-fullname').value.trim().replace(/\s+/g, ' ') : '';
      const studentCode = studentAuthMode === 'login' ? (document.getElementById('stu-student-code')?.value || '').trim().toUpperCase() : '';
      const enrollmentCode = studentAuthMode === 'register' ? (document.getElementById('stu-enrollment-code')?.value || '').trim().toUpperCase() : '';
      const password = document.getElementById('stu-password').value;
      const button = document.getElementById('student-auth-submit');
      if ((studentAuthMode === 'register' && (fullName.length < 2 || !/^YDE-[A-Z2-9]{4}(?:-[A-Z2-9]{4}-[A-Z2-9]{4})?$/.test(enrollmentCode))) || (studentAuthMode === 'login' && !/^YD-[0-9]{6,}$/.test(studentCode)) || password.length < (studentAuthMode === 'register' ? 12 : 8)) return showToast(studentAuthMode === 'register' ? 'نام کامل، کد یک‌بارمصرف معتبر و رمز عبور حداقل ۱۲ نویسه‌ای را وارد کنید.' : 'شناسه دانش‌آموزی معتبر و رمز عبور را وارد کنید.', 'error');
      button.disabled = true; button.textContent = 'در حال بررسی...';
      try {
        const action = studentAuthMode === 'register' ? 'register' : 'login';
        if (!studentTurnstileToken) throw new Error('CAPTCHA_REQUIRED');
        const result = await studentApi(action, { full_name: fullName, student_code: studentCode, enrollment_code: enrollmentCode, password, turnstile_token: studentTurnstileToken });
        studentTurnstileToken = null;
        if (!result.success || !result.account_token || !result.account) throw new Error('ACCOUNT_AUTH_FAILED');
        state.studentAccount = { ...result.account, account_token: result.account_token, expires_at: result.expires_at };
        sessionStorage.setItem('yadino_student_account_token', result.account_token);
        localStorage.setItem('yadino_student_account', JSON.stringify({ ...state.studentAccount, account_token: undefined }));
        const dashboard = await studentApi('dashboard', { account_token: state.studentAccount.account_token });
        state.studentDashboardData = mapStudentDashboard(dashboard);
        showToast(action === 'register' ? 'حساب ساخته شد. شناسه دانش‌آموزی شما: ' + result.account.student_code : 'با موفقیت وارد حساب شدید.', 'success');
        if (state.selectedExamId && state.exams.some(x => x.id === state.selectedExamId && isExamAccessible(x))) {
          await startExamAttempt(state.selectedExamId);
        } else navigate('student-dashboard');
      } catch (err) {
        const messages = {
          PASSWORD_PWNED: 'این رمز عبور در نشت‌های اطلاعاتی دیده شده است؛ رمز دیگری انتخاب کنید.',
          PASSWORD_CHECK_UNAVAILABLE: 'بررسی امنیت رمز موقتاً در دسترس نیست؛ چند لحظه بعد دوباره تلاش کنید.',
          PASSWORD_TOO_COMMON: 'این رمز عبور بسیار رایج یا ضعیف است؛ رمز طولانی‌تر و متفاوتی انتخاب کنید.',
          INVALID_INPUT: 'نام و نام خانوادگی معتبر وارد کنید.',
          ENROLLMENT_CODE_REQUIRED: 'ابتدا کد یک‌بارمصرف ثبت‌نام را دریافت و وارد کنید.',
          INVALID_ENROLLMENT_CODE: 'کد ثبت‌نام اشتباه، منقضی یا قبلاً استفاده شده است.',
          ACCOUNT_ALREADY_EXISTS: 'برای این نام قبلاً حساب دانش‌آموزی ساخته شده است؛ از بخش ورود استفاده کنید.',
          NAME_ALREADY_LINKED: 'این نام قبلاً به یک حساب متصل شده است؛ با پشتیبانی سامانه تماس بگیرید.',
          INVALID_LOGIN: 'شناسه دانش‌آموزی یا رمز عبور اشتباه است.',
          CAPTCHA_REQUIRED: 'ابتدا تأیید امنیتی Cloudflare را انجام بده.',
          CAPTCHA_INVALID: 'تأیید امنیتی معتبر نیست یا منقضی شده است؛ دوباره تلاش کن.',
          CAPTCHA_NOT_CONFIGURED: 'تنظیم امنیتی سرور هنوز کامل نشده است.',
          TOO_MANY_LOGIN_ATTEMPTS: 'تعداد تلاش‌های ناموفق زیاد است. برای امنیت، ۱۵ دقیقه دیگر دوباره تلاش کنید.',
          API_RATE_LIMITED: 'تعداد درخواست‌ها زیاد است. کمی صبر کنید و دوباره تلاش کنید.',
          INVALID_CREDENTIALS: 'نام را کامل و رمز عبور را حداقل ۸ نویسه وارد کنید.',
          ACCOUNT_CREATE_FAILED: 'ساخت حساب در سرور انجام نشد.',
          ACCOUNT_LINK_FAILED: 'اتصال حساب به سوابق قبلی انجام نشد.'
        };
        showToast(messages[err.message] || ('عملیات حساب انجام نشد: ' + err.message), 'error');
        await loadStudentPuzzle();
      } finally {
        if (button.isConnected) { button.disabled = false; button.textContent = studentAuthMode === 'register' ? 'ساخت حساب' : 'ورود به حساب'; }
      }
    }

    function mapStudentDashboard(data) {
      const exams = data.exams || [];
      const examById = new Map(exams.map(x => [x.id, x]));
      const attempts = (data.attempts || []).map(a => ({
        id: a.id, examId: a.exam_id, studentName: state.studentAccount.full_name,
        score: a.score, passed: a.passed, violationsCount: a.violation_count || 0,
        status: a.status, startedAt: a.started_at, submittedAt: a.submitted_at
      }));
      const certificates = (data.certificates || []).map(c => {
        const attempt = attempts.find(a => a.id === c.attempt_id);
        const exam = attempt ? examById.get(attempt.examId) : null;
        return {
          id: c.id, publicToken: c.public_token, verificationCode: c.public_token,
          certificateNumber: c.certificate_number, studentName: state.studentAccount.full_name,
          examId: attempt && attempt.examId, courseName: (exam && (exam.course_name || exam.title)) || 'گواهی پایان دوره',
          score: attempt && attempt.score, status: c.status, issuedAt: c.issued_at
        };
      });
      state.attempts = attempts; state.certificates = certificates;
      return { attempts, certificates };
    }

    async function handleStudentPasswordChange(e) {
      e.preventDefault();
      if (!state.studentAccount || !state.studentAccount.account_token) {
        showToast('ابتدا وارد حساب دانش‌آموزی شوید.', 'error');
        return navigate('student-login');
      }
      const currentInput = document.getElementById('stu-current-password');
      const newInput = document.getElementById('stu-new-password');
      const confirmInput = document.getElementById('stu-confirm-password');
      const button = document.getElementById('student-password-change-submit');
      const currentPassword = currentInput?.value || '';
      const newPassword = newInput?.value || '';
      const confirmPassword = confirmInput?.value || '';
      if (newPassword !== confirmPassword) {
        showToast('رمز جدید و تکرار آن یکسان نیستند.', 'error');
        return;
      }
      if (newPassword.length < 12 || newPassword.length > 128) {
        showToast('رمز جدید باید حداقل ۱۲ و حداکثر ۱۲۸ نویسه باشد.', 'error');
        return;
      }
      if (button) { button.disabled = true; button.textContent = 'در حال تغییر رمز...'; }
      try {
        const result = await studentApi('change_password', {
          account_token: state.studentAccount.account_token,
          current_password: currentPassword,
          new_password: newPassword
        });
        if (!result.success || !result.account_token || !result.expires_at) throw new Error('PASSWORD_CHANGE_FAILED');
        state.studentAccount.account_token = result.account_token;
        state.studentAccount.expires_at = result.expires_at;
        sessionStorage.setItem('yadino_student_account_token', result.account_token);
        localStorage.setItem('yadino_student_account', JSON.stringify({ ...state.studentAccount, account_token: undefined }));
        if (currentInput) currentInput.value = '';
        if (newInput) newInput.value = '';
        if (confirmInput) confirmInput.value = '';
        showToast('رمز عبور با موفقیت تغییر کرد؛ نشست‌های قبلی باطل شدند.', 'success');
      } catch (err) {
        const messages = {
          INVALID_CURRENT_PASSWORD: 'رمز فعلی درست نیست.',
          INVALID_NEW_PASSWORD: 'رمز جدید باید حداقل ۱۲ نویسه باشد.',
          PASSWORD_UNCHANGED: 'رمز جدید باید با رمز فعلی متفاوت باشد.',
          PASSWORD_PWNED: 'این رمز در نشت‌های اطلاعاتی دیده شده است؛ رمز دیگری انتخاب کنید.',
          PASSWORD_CHECK_UNAVAILABLE: 'بررسی امنیت رمز موقتاً در دسترس نیست؛ بعداً دوباره تلاش کنید.',
          PASSWORD_CHANGE_UNAVAILABLE: 'اطلاعات حساب فعلاً در دسترس نیست.',
          PASSWORD_CHANGE_FAILED: 'تغییر رمز انجام نشد؛ رمز فعلی شما بدون تغییر باقی مانده است.',
          API_RATE_LIMITED: 'تعداد درخواست‌ها زیاد است؛ یک ساعت بعد دوباره تلاش کنید.',
          ACCOUNT_SESSION_EXPIRED: 'نشست شما منقضی شده است؛ دوباره وارد شوید.'
        };
        showToast(messages[err.message] || 'تغییر رمز انجام نشد؛ دوباره تلاش کنید.', 'error');
        if (err.message === 'ACCOUNT_SESSION_EXPIRED') {
          state.studentAccount = null;
          localStorage.removeItem('yadino_student_account');
          navigate('student-login');
        }
      } finally {
        if (button?.isConnected) { button.disabled = false; button.textContent = 'تغییر رمز عبور'; }
      }
    }

    async function handleStudentLogout() {
      const token = state.studentAccount && state.studentAccount.account_token;
      try { if (token) await studentApi('logout', { account_token: token }); } catch {}
      state.studentAccount = null; state.studentSession = null;
      state.studentDashboardData = { attempts: [], certificates: [] };
      localStorage.removeItem('yadino_student_account');
      sessionStorage.removeItem('yadino_student_account_token');
      sessionStorage.removeItem('yadino_student_session');
      sessionStorage.removeItem('yadino_exam_recovery');
      navigate('home');
    }



    function renderStudentDashboard() {
      if (!state.studentAccount) return renderStudentLogin();
      const fullName = state.studentAccount.full_name;
      const myAttempts = state.studentDashboardData.attempts || [];
      const myCerts = state.studentDashboardData.certificates || [];
      const attemptHtml = myAttempts.length ? myAttempts.map(att => {
        const exam = state.exams.find(x => x.id === att.examId);
        return '<div class="border-t py-3"><div class="font-bold text-sm">' + escapeHtml(exam ? exam.title : 'آزمون') + '</div>' +
          '<div class="text-xs mt-1 ' + (att.passed ? 'text-emerald-700' : 'text-slate-500') + '">' +
          (att.status === 'submitted' ? 'نمره: ' + escapeHtml(String(att.score ?? '—')) + '٪ — ' + (att.passed ? 'قبول شده' : 'قبول نشده') : 'وضعیت: ' + escapeHtml(att.status || 'در حال انجام')) + '</div></div>';
      }).join('') : '<p class="text-sm text-slate-400 py-3">هنوز آزمونی ثبت نشده است.</p>';
      const certHtml = myCerts.length ? myCerts.map(cert =>
        '<div class="border-t py-3 flex items-center gap-3"><div id="stu-qr-' + escapeHtml(cert.id) + '" class="p-2 bg-white border rounded-xl shrink-0"></div>' +
        '<div class="min-w-0"><div class="font-extrabold text-sm">' + escapeHtml(cert.courseName) + '</div>' +
        '<div class="text-xs font-mono text-slate-500">' + escapeHtml(cert.certificateNumber) + '</div>' +
        '<div class="text-xs text-slate-500 mt-1">تاریخ صدور: ' + escapeHtml(formatFaDate(cert.issuedAt)) + '</div>' +
        '<button data-yadino-action="certificate-download" data-certificate-id="' + escapeHtml(cert.id) + '" class="px-4 py-1.5 rounded-xl btn-emerald text-xs font-bold"><i class="fa-solid fa-download ml-1"></i>دانلود تصویر گواهی</button></div></div></div>'
      ).join('') : '<p class="text-sm text-slate-400 py-3">هنوز گواهی‌ای دریافت نکرده‌اید.</p>';
      const examHtml = state.exams.filter(e => isExamAccessible(e)).map(exam => {
        const att = myAttempts.find(a => a.examId === exam.id);
        return '<div class="border rounded-xl p-4"><div class="font-extrabold mb-2">' + escapeHtml(exam.title) + '</div>' +
          (att ? '<div class="text-xs text-emerald-700 mb-2">سابقه شرکت در این آزمون ثبت شده است.</div>' : '') +
          '<button data-yadino-action="start-exam" data-exam-id="' + escapeHtml(exam.id) + '" ' + (att ? 'disabled' : '') +
          ' class="w-full py-2.5 rounded-xl btn-primary font-bold text-sm disabled:opacity-40">' + (att ? 'قبلاً شرکت کرده‌اید' : 'ورود به آزمون') + '</button></div>';
      }).join('') || '<p class="text-sm text-slate-400">آزمون فعالی در دسترس نیست.</p>';
      return '<section class="max-w-7xl mx-auto px-4 py-8 space-y-7">' +
        '<div class="glass-card rounded-3xl p-6 flex flex-wrap items-center justify-between gap-4"><div>' +
        '<div class="text-xs font-bold text-emerald-600">حساب دانش‌آموزی من</div><h2 class="text-2xl font-black">' + escapeHtml(fullName) + '</h2>' +
        '<div class="text-sm text-slate-500 mt-1">شناسه دانش‌آموزی: <b dir="ltr" class="text-brand-700">' + escapeHtml(state.studentAccount.student_code || '') + '</b></div></div>' +
        '<button data-yadino-action="student-logout" class="px-4 py-2 rounded-xl bg-rose-50 text-rose-600 font-bold text-sm">خروج از حساب</button></div>' +
        '<div class="grid md:grid-cols-2 gap-5"><div class="glass-card rounded-2xl p-5"><div class="font-black text-lg mb-1">سوابق آزمون‌ها</div>' +
        '<div class="text-xs text-slate-500 mb-3">تعداد آزمون‌های ثبت‌شده: ' + myAttempts.length + '</div>' + attemptHtml + '</div>' +
        '<div class="glass-card rounded-2xl p-5"><div class="font-black text-lg mb-1">گواهی‌های من</div>' +
        '<div class="text-xs text-slate-500 mb-3">تعداد گواهی‌ها: ' + myCerts.length + '</div>' + certHtml + '</div></div>' +
        '<div class="glass-card rounded-2xl p-5 space-y-3"><h3 class="font-black text-lg">امنیت حساب</h3>' +
        '<p class="text-xs text-slate-500">برای تغییر رمز، رمز فعلی را تأیید کنید. رمز جدید باید حداقل ۱۲ نویسه داشته باشد و در فهرست رمزهای افشاشده نباشد.</p>' +
        '<form data-yadino-submit="student-password" class="grid md:grid-cols-3 gap-3">' +
        '<label class="block text-sm font-bold text-slate-700">رمز فعلی<input id="stu-current-password" type="password" required minlength="8" maxlength="128" autocomplete="current-password" class="mt-1 w-full px-4 py-3 rounded-xl border border-slate-300 text-sm" /></label>' +
        '<label class="block text-sm font-bold text-slate-700">رمز جدید<input id="stu-new-password" type="password" required minlength="12" maxlength="128" autocomplete="new-password" class="mt-1 w-full px-4 py-3 rounded-xl border border-slate-300 text-sm" /></label>' +
        '<label class="block text-sm font-bold text-slate-700">تکرار رمز جدید<input id="stu-confirm-password" type="password" required minlength="12" maxlength="128" autocomplete="new-password" class="mt-1 w-full px-4 py-3 rounded-xl border border-slate-300 text-sm" /></label>' +
        '<button id="student-password-change-submit" type="submit" class="md:col-span-3 px-5 py-3 rounded-xl btn-primary font-bold text-sm">تغییر رمز عبور</button></form></div>' +
        '<div class="glass-card rounded-2xl p-5"><h3 class="font-black text-lg mb-3">آزمون‌های قابل شرکت</h3>' +
        '<div class="grid md:grid-cols-2 lg:grid-cols-3 gap-4">' + examHtml + '</div></div></section>';
    }



    function mountStudentQRs() {
      if (!state.studentAccount) return;
      state.certificates.filter(c => c.studentName === state.studentAccount.full_name).forEach(cert => {
        const box = document.getElementById(`stu-qr-${cert.id}`);
        if (box && window.QRCode) {
          box.innerHTML = '';
          new QRCode(box, { text: getVerifyUrl(cert.verificationCode), width: 80, height: 80 });
        }
      });
    }

    function renderExamDetails() {
      const exam = state.exams.find(e => e.id === state.selectedExamId) || state.exams[0];
      const accessible = isExamAccessible(exam);
      return `
        <section class="max-w-3xl mx-auto px-4 py-10">
          <div class="glass-card rounded-3xl p-8 space-y-5">
            <h1 class="text-2xl font-black">${escapeHtml(exam.title)}</h1>
            <p class="text-slate-600 text-sm">${escapeHtml(exam.description)}</p>
            <div class="text-xs text-slate-600 bg-slate-50 rounded-2xl p-4 space-y-1">
              <div>شروع: <strong>${escapeHtml(formatFaDate(exam.startsAt))}</strong></div>
              <div>پایان: <strong>${escapeHtml(formatFaDate(exam.endsAt))}</strong></div>
            </div>
            <div class="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-sm text-amber-900">${escapeHtml(exam.rules)}</div>
            ${accessible
              ? `<button data-yadino-action="exam-access" data-exam-id="${escapeHtml(exam.id)}" class="w-full py-4 rounded-2xl btn-emerald font-black">${state.studentAccount ? 'شروع آزمون' : 'ورود دانش‌آموز به آزمون'}</button>`
              : `<div class="w-full py-4 rounded-2xl bg-rose-50 text-rose-700 font-bold text-center">این آزمون خارج از بازه زمانی مجاز است و امکان شروع ندارد.</div>`}
          </div>
        </section>
      `;
    }

    async function startExamAttempt(examId) {
      if (!state.studentAccount || !state.studentAccount.account_token) return navigate('student-login', { examId });
      state.studentSession = { fullName: state.studentAccount.full_name, examId, pendingCode: null, attemptId: null, token: null };
      const exam = state.exams.find(e => e.id === examId);
      if (!exam || !isExamAccessible(exam)) return showToast('مهلت این آزمون شروع نشده یا پایان یافته است.', 'error');
      try {
        const issued = await studentApi('issue_code', { exam_id: examId, full_name: state.studentSession.fullName, account_token: state.studentAccount.account_token });
        if (!issued || !issued.success || !issued.code) throw new Error('CODE_ISSUE_FAILED');
        const result = await studentApi('start', {
          exam_id: examId, full_name: state.studentSession.fullName, code: issued.code, account_token: state.studentAccount.account_token
        });
        state.studentSession.pendingCode = null;
        state.studentSession.attemptId = result.attempt_id;
        state.studentSession.token = result.token;
        state.questions = (result.questions || []).map((q,i) => ({
          id:q.id,examId,text:q.question_text,options:q.options,points:1,sortOrder:q.sort_order??i
        }));
        if (!state.questions.length) throw new Error('NO_QUESTIONS');
        const startedAt = Date.now();
        const effectiveEnd = Math.min(startedAt + Number(result.exam.duration_minutes)*60000, Date.parse(result.exam.ends_at));
        state.activeAttempt = {
          id:result.attempt_id,examId,studentName:state.studentSession.fullName,currentIndex:0,
          answers:{},startedAt:new Date(startedAt).toISOString(),effectiveEndAt:new Date(effectiveEnd).toISOString(),
          violationsCount:0,penaltySeconds:0,status:'in_progress'
        };
        saveState();
        navigate('exam-live');
      } catch (err) {
        state.studentSession = null;
        showToast(err.message === 'ALREADY_ATTEMPTED' ? 'شما قبلاً در این آزمون شرکت کرده‌اید و امکان شرکت دوباره وجود ندارد.' :
          err.message === 'ATTEMPT_LIMIT_REACHED' ? 'تعداد دفعات مجاز شما تمام شده است.' :
          err.message === 'INVALID_OR_USED_CODE' ? 'کد ورود معتبر نبود؛ دوباره تلاش کنید.' :
          err.message === 'EXAM_CLOSED' ? 'مهلت آزمون پایان یافته است.' :
          err.message === 'NO_QUESTIONS' ? 'برای این آزمون هنوز سؤالی ثبت نشده است.' :
          'شروع آزمون از سرور انجام نشد: ' + err.message, 'error');
        navigate('student-login', { examId });
      }
    }
    function renderLiveExam() {
      const att = state.activeAttempt;
      const exam = state.exams.find(e => e.id === att.examId);
      const questions = state.questions.filter(q => q.examId === att.examId);
      const q = questions[att.currentIndex];
      return `
        <div class="min-h-screen bg-slate-50">
          <div class="bg-white border-b sticky top-0 z-30 px-4 py-3 flex items-center justify-between">
            <div class="font-bold text-sm">${escapeHtml(exam.title)} — ${escapeHtml(att.studentName)}</div>
            <div class="flex items-center gap-3">
              <span class="px-3 py-1 rounded-xl bg-amber-50 text-amber-800 text-xs font-bold">تخلف: <span id="live-violation-count">${att.violationsCount}</span> | جریمه: <span id="live-penalty-sec">${att.penaltySeconds}</span>ث</span>
              <span id="live-timer-display" class="px-4 py-1.5 rounded-xl bg-slate-900 text-white font-mono font-black">--:--</span>
            </div>
          </div>
          <div class="max-w-3xl mx-auto px-4 py-8">
            <div class="glass-card rounded-3xl p-7 space-y-5">
              <div class="text-xs font-bold text-brand-700">سؤال ${att.currentIndex + 1} از ${questions.length}</div>
              <h2 class="text-xl font-extrabold">${escapeHtml(q.text)}</h2>
              <div class="space-y-2.5">
                ${q.options.map((opt, idx) => `
                  <button data-yadino-action="exam-answer" data-question-id="${escapeHtml(q.id)}" data-answer-index="${idx}" class="w-full text-right p-4 rounded-2xl border-2 ${att.answers[q.id] === idx ? 'border-brand-600 bg-brand-50 font-bold' : 'border-slate-200 bg-white'}">${escapeHtml(opt)}</button>
                `).join('')}
              </div>
              <div class="flex justify-between pt-4">
                <button data-yadino-action="exam-previous" class="px-5 py-2.5 rounded-xl border font-bold text-sm">قبلی</button>
                ${att.currentIndex === questions.length - 1
                  ? `<button data-yadino-action="final-submit" class="px-6 py-2.5 rounded-xl btn-emerald font-bold text-sm">ارسال نهایی</button>`
                  : `<button data-yadino-action="exam-next" class="px-5 py-2.5 rounded-xl btn-primary font-bold text-sm">بعدی</button>`}
              </div>
            </div>
          </div>
        </div>
      `;
    }

    async function confirmFinalSubmit() {
      if (await showConfirm('تأیید ارسال نهایی', 'پس از ارسال نهایی امکان تغییر پاسخ وجود ندارد.')) finalizeExamSubmission(false);
    }

    async function finalizeExamSubmission(autoExpired = false) {
      const att = state.activeAttempt;
      if (!att || att.status !== 'in_progress' || att.submitting) return;
      att.submitting = true;
      detachAntiCheatListeners();
      if (examTimerInterval) clearInterval(examTimerInterval);
      try {
        const answers = Object.entries(att.answers).map(([question_id, selected_option]) => ({question_id,selected_option}));
        const result = await studentApi('submit', {
          attempt_id: att.id, token: state.studentSession?.token, answers
        });
        att.status='completed'; att.score=result.score; att.passed=result.passed;
        state.attempts.unshift({id:att.id,examId:att.examId,studentName:att.studentName,score:result.score,passed:result.passed,violationsCount:att.violationsCount||0});
        if (result.certificate) {
          const exam=state.exams.find(x=>x.id===att.examId);
          state.certificates.unshift({
            id:result.certificate.public_token,publicToken:result.certificate.public_token,
            certificateNumber:result.certificate.certificate_number,verificationCode:result.certificate.public_token,
            studentName:att.studentName,examId:att.examId,courseName:exam?.courseName||'',
            score:result.score,status:'valid',issuedAt:result.certificate.issued_at
          });
        }
        state.activeAttempt=null;
        state.studentDashboardData={attempts:state.attempts,certificates:state.certificates};
        if(state.studentSession) state.studentSession.token=null;
        try { sessionStorage.removeItem('yadino_exam_recovery'); } catch {}
        saveState();
        showToast(autoExpired?'زمان آزمون به پایان رسید و پاسخ‌ها ثبت شد.':`نمره شما: ${result.score}%`,result.passed?'success':'warning');
        navigate('student-dashboard');
      } catch(err) {
        att.submitting=false;
        showToast('ثبت پاسخ‌ها در سرور ناموفق بود. اتصال را بررسی کنید و دوباره ارسال کنید. '+err.message,'error');
      }
    }

    function renderVerifyPage() {
      return `
        <section class="max-w-xl mx-auto px-4 py-12">
          <div class="glass-card rounded-3xl p-8 text-center">
            <h2 class="text-2xl font-black mb-4">استعلام گواهی‌نامه</h2>
            <form data-yadino-submit="certificate-verify" class="flex gap-2 mb-5">
              <input id="verify-input" type="text" dir="ltr" required placeholder="شناسه عمومی یا شماره گواهی" class="flex-1 px-4 py-3 rounded-xl border font-mono text-center uppercase" />
              <button class="px-6 py-3 rounded-xl btn-emerald font-bold text-sm">استعلام</button>
            </form>
            <div id="verify-result-box">${state.verifyResultHtml || ''}</div>
          </div>
        </section>
      `;
    }

    function mountVerifyFromToken() {
      if (!state.pendingVerifyToken) return;
      const inp = document.getElementById('verify-input');
      if (inp) {
        inp.value = state.pendingVerifyToken;
        state.pendingVerifyToken = '';
        handleVerifyCert({ preventDefault: () => {} });
      }
    }

    function setVerifyResult(html) {
      state.verifyResultHtml = html;
      // Always update the currently mounted result box. A render may replace the
      // original node while the network request is still in flight.
      const currentBox = document.getElementById('verify-result-box');
      if (currentBox) currentBox.innerHTML = html;
    }

    async function handleVerifyCert(e) {
      if (e && e.preventDefault) e.preventDefault();
      const input = document.getElementById('verify-input');
      const q = input ? input.value.trim() : '';
      if (!q) return;
      setVerifyResult('<div class="p-4 rounded-xl bg-slate-100 font-bold">در حال بررسی اعتبار گواهی...</div>');
      try {
        const data = await studentApi('verify_certificate', { public_token: q });
        if (!data.found) {
          setVerifyResult('<div class="p-4 rounded-xl bg-slate-100 font-bold">گواهی پیدا نشد</div>');
          return;
        }
        const dateStr = data.issued_at ? ` — تاریخ صدور: ${escapeHtml(formatFaDate(data.issued_at))}` : '';
        const content = `${escapeHtml(data.student_name || '')} (${escapeHtml(data.course_name || '')})${dateStr}`;
        const resultHtml = data.valid
          ? `<div class="p-4 rounded-xl bg-emerald-50 text-emerald-800 font-bold space-y-3"><div>گواهی معتبر است — ${content}</div><div class="border-t border-emerald-200 pt-3 text-sm font-semibold">هرگونه کپی‌برداری، جعل یا تغییر در این گواهی فاقد اعتبار است.</div></div>`
          : `<div class="p-4 rounded-xl bg-rose-50 text-rose-700 font-bold">این گواهی باطل شده است — ${content}</div>`;
        setVerifyResult(resultHtml);
      } catch (err) {
        setVerifyResult('<div class="p-4 rounded-xl bg-slate-100 font-bold">استعلام از سرور انجام نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.</div>');
      }
    }

    function renderAdminLogin() {
      setTimeout(() => loadAdminPuzzle(), 0);
      return `
        <section class="max-w-md mx-auto px-4 py-12">
          <div class="glass-card rounded-3xl p-8">
            <h2 class="text-2xl font-black text-center mb-2">ورود مدیر</h2>
            <p class="text-xs text-slate-500 text-center mb-5">ورود امن با شناسه مدیر، کد اختصاصی و پازل تصویری</p>
            <form data-yadino-submit="admin-login" class="space-y-4">
              <input id="adm-id" type="text" dir="ltr" required autocomplete="username" placeholder="شناسه مدیر" class="w-full px-4 py-3 rounded-xl border text-sm" />
              <input id="adm-code" type="password" dir="ltr" required autocomplete="current-password" placeholder="کد ورود مدیر" class="w-full px-4 py-3 rounded-xl border text-sm" />
              <div class="rounded-2xl border border-violet-200 bg-violet-50 p-4 space-y-3">
                <div class="text-sm font-extrabold text-slate-800">تأیید امنیتی Cloudflare</div>
                <div id="admin-turnstile-widget" class="flex justify-center"></div>
                <div id="admin-puzzle-area" class="text-center text-xs text-slate-600" aria-live="polite">در حال آماده‌سازی CAPTCHA...</div>
                <button type="button" data-yadino-action="admin-puzzle-reload" class="text-xs font-bold text-violet-700 underline">بارگذاری دوباره CAPTCHA</button>
              </div>
              <button id="admin-login-submit" type="submit" class="w-full py-3.5 rounded-xl btn-primary font-extrabold text-sm">ورود</button>
            </form>
          </div>
        </section>
      `;
    }

    async function loadAdminPuzzle() {
      const area = document.getElementById('admin-puzzle-area');
      const container = document.getElementById('admin-turnstile-widget');
      if (!area || !container) return;
      adminTurnstileToken = null;
      try {
        if (adminTurnstileWidgetId && window.turnstile) window.turnstile.remove(adminTurnstileWidgetId);
        adminTurnstileWidgetId = null;
        container.replaceChildren();
        area.textContent = 'در حال آماده‌سازی CAPTCHA...';
        await waitForTurnstile();
        adminTurnstileWidgetId = window.turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          action: 'admin_login',
          theme: 'auto',
          callback: token => {
            adminTurnstileToken = token;
            const status = document.getElementById('admin-puzzle-area');
            if (status) status.textContent = 'تأیید امنیتی انجام شد.';
          },
          'expired-callback': () => {
            adminTurnstileToken = null;
            const status = document.getElementById('admin-puzzle-area');
            if (status) status.textContent = 'اعتبار تأیید امنیتی تمام شد؛ دوباره بررسی را انجام بده.';
          },
          'error-callback': () => {
            adminTurnstileToken = null;
            const status = document.getElementById('admin-puzzle-area');
            if (status) status.textContent = 'بارگذاری CAPTCHA ناموفق بود؛ دوباره تلاش کن.';
          }
        });
      } catch (err) {
        area.textContent = 'CAPTCHA بارگذاری نشد. اتصال اینترنت و مسدود نبودن Cloudflare را بررسی کن.';
      }
    }

    async function handleAdminLogin(e) {
      e.preventDefault();
      const id = document.getElementById('adm-id').value.trim();
      const code = document.getElementById('adm-code').value;
      const button = document.getElementById('admin-login-submit');
      if (!supabaseClient) return showToast('اتصال Supabase در دسترس نیست.', 'error');
      if (!adminTurnstileToken) {
        showToast('ابتدا تأیید امنیتی Cloudflare را انجام بده.', 'error');
        return;
      }
      button.disabled = true;
      button.textContent = 'در حال بررسی...';
      try {
        const { data, error } = await supabaseClient.functions.invoke('admin-login-v2', {
          body: { action: 'login', id, code, turnstileToken: adminTurnstileToken },
          headers: { Authorization: `Bearer ${SUPABASE_ANON_KEY}` }
        });
        adminTurnstileToken = null;
        if (error || !data || data.success !== true || typeof data.token !== 'string') {
          // Supabase FunctionsHttpError keeps the Edge Function response in error.context.
          // Read a clone so the original response remains untouched.
          let reason = data?.error || null;
          if (!reason && error?.context) {
            try {
              const response = typeof error.context.clone === 'function' ? error.context.clone() : error.context;
              const payload = await response.json();
              reason = payload?.error || null;
            } catch (_) { /* Keep the safe generic message when no JSON body is available. */ }
          }
          if (reason === 'CAPTCHA_INVALID' || reason === 'CAPTCHA_REQUIRED') throw new Error('تأیید امنیتی توسط سرور پذیرفته نشد. CAPTCHA را دوباره انجام بده.');
          if (reason === 'CAPTCHA_NOT_CONFIGURED') throw new Error('کلید محرمانه CAPTCHA در تنظیمات سرور موجود نیست.');
          if (reason === 'TOO_MANY_LOGIN_ATTEMPTS') throw new Error('تلاش‌های ورود بیش از حد مجاز است. کمی بعد دوباره امتحان کن.');
          if (reason === 'INVALID_CREDENTIALS') throw new Error('شناسه مدیر یا کد ورود نادرست است.');
          if (reason === 'ADMIN_PASSWORD_PWNED') throw new Error('رمز مدیر در فهرست رمزهای افشاشده پیدا شد؛ رمز ورود مدیر باید از تنظیمات محرمانه سرور تغییر کند.');
          if (reason === 'PASSWORD_CHECK_UNAVAILABLE') throw new Error('سرویس بررسی رمز افشاشده موقتاً در دسترس نیست؛ برای امنیت ورود متوقف شد.');
          if (reason === 'ORIGIN_NOT_ALLOWED') throw new Error('آدرس سایت در تنظیمات امنیتی ورود مجاز نیست.');
          if (reason === 'SERVER_CONFIGURATION_ERROR') throw new Error('تنظیمات محرمانه سرور کامل نیست؛ مدیر سرور باید آن را بررسی کند.');
          if (reason === 'LOGIN_RATE_LIMIT_UNAVAILABLE') throw new Error('سرویس محدودسازی تلاش‌های ورود موقتاً در دسترس نیست.');
          if (reason === 'INTERNAL_SERVER_ERROR') throw new Error('سرور هنگام ورود با خطای داخلی روبه‌رو شد.');
          throw new Error('ارتباط با سرویس ورود ناموفق بود. لطفاً اتصال را بررسی و دوباره تلاش کن.');
        }
        state.adminSession = { token: data.token, expiresAt: Date.now() + Number(data.expiresIn || 86400) * 1000, role: 'admin' };
        // Do not persist the admin bearer token in localStorage/sessionStorage.
        const check = await callAdminApi('overview');
        if (check.error) {
          showToast('ورود تأیید شد؛ اما API مدیریت هنوز نیاز به تنظیم یا انتشار دارد.', 'warning');
        } else {
          state.adminOverview = check.data?.counts || null;
          showToast('ورود مدیر و ارتباط API با موفقیت تأیید شد.', 'success');
        }
        navigate('admin');
        await loadAdminExams();
      } catch (err) {
        state.adminSession = null;
        localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
        showToast(err.message || 'ورود مدیر انجام نشد.', 'error');
        await loadAdminPuzzle();
      } finally {
        button.disabled = false;
        button.textContent = 'ورود';
      }
    }

    function escapeHtml(value) {
      return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[ch]));
    }

    // Encode untrusted values as a quoted JavaScript string inside HTML event attributes.
    function escapeJsArg(value) {
      return escapeHtml(JSON.stringify(String(value ?? '')));
    }

    async function refreshAdminOverview() {
      const result = await callAdminApi('overview');
      if (result.error || !result.data?.success) {
        showToast('دریافت آمار سرور انجام نشد؛ نشست یا API را بررسی کنید.', 'error');
        return;
      }
      state.adminOverview = result.data.counts || {};
      render();
    }

    async function callAdminApi(action, payload = {}) {
      if (!state.adminSession?.token || Date.now() >= state.adminSession.expiresAt) {
        state.adminSession = null;
        localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
        return { error: new Error('نشست مدیر منقضی شده است.') };
      }
      const { data, error } = await supabaseClient.functions.invoke('admin-api', {
        body: { action, ...payload },
        headers: { Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'x-yadino-admin-session': state.adminSession.token }
      });
      return { data, error };
    }

    async function logoutAdmin() {
      let serverRevoked = false;
      try {
        const result = await callAdminApi('logout');
        serverRevoked = !result.error && result.data?.success === true;
      } catch (_) { /* Always clear this browser even if the network is unavailable. */ }
      state.adminSession = null;
      localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
      state.adminOverview = null;
      navigate('home');
      if (serverRevoked) {
        showToast('نشست مدیر در سرور باطل شد و از این مرورگر خارج شدید.', 'success');
      } else {
        showToast('از این مرورگر خارج شدید؛ اما لغو نشست در سرور تأیید نشد و ممکن است تا پایان اعتبار باقی بماند.', 'warning');
      }
    }

    function renderAdminPanel() {
      if (!state.adminSession) return renderAdminLogin();
      const tabs = ['dashboard','students','exams','questions','codes','enrollment','results','designer'];
      return `
        <section class="max-w-7xl mx-auto px-4 py-6">
          <div class="flex justify-between items-center mb-5">
            <h1 class="text-2xl font-black">پنل مدیریت یادینو</h1>
            <button data-yadino-action="admin-logout" class="px-4 py-2 rounded-xl bg-rose-50 text-rose-600 font-bold text-xs">خروج</button>
          </div>
          <div class="flex flex-wrap gap-2 mb-6">
            ${tabs.map(t => `<button data-yadino-action="admin-tab" data-admin-tab="${escapeHtml(t)}" class="px-4 py-2 rounded-xl text-xs font-bold ${state.adminTab===t?'btn-primary':'bg-white border'}">${({dashboard:'داشبورد',students:'دانش‌آموزان',exams:'آزمون‌ها',questions:'سؤال‌ها',codes:'کدهای آزمون',enrollment:'کد ثبت‌نام',results:'نتایج و گواهی‌ها',designer:'طراحی گواهی'})[t]}</button>`).join('')}
          </div>
          ${state.adminTab === 'students' ? renderAdminStudents() : state.adminTab === 'exams' ? renderAdminExams() : state.adminTab === 'questions' ? renderAdminQuestions() : state.adminTab === 'codes' ? renderAdminCodes() : state.adminTab === 'enrollment' ? renderAdminEnrollment() : state.adminTab === 'results' ? renderAdminResults() : state.adminTab === 'designer' ? renderCertDesigner() : `<div class="glass-card rounded-2xl p-6 text-sm space-y-4"><h3 class="font-black text-lg">نمای کلی سامانه</h3><div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3"><div class="rounded-2xl bg-brand-50 p-4"><div class="text-xs text-brand-700">دانش‌آموزان ثبت‌نام‌شده</div><div class="text-3xl font-black mt-2">${escapeHtml(String(state.adminOverview?.yadino_student_accounts ?? '—'))}</div></div><div class="rounded-2xl bg-emerald-50 p-4"><div class="text-xs text-emerald-700">آزمون‌ها</div><div class="text-3xl font-black mt-2">${escapeHtml(String(state.adminOverview?.exams ?? '—'))}</div></div><div class="rounded-2xl bg-slate-50 p-4"><div class="text-xs text-slate-600">تلاش‌های آزمون</div><div class="text-3xl font-black mt-2">${escapeHtml(String(state.adminOverview?.yadino_student_attempts ?? '—'))}</div></div><div class="rounded-2xl bg-amber-50 p-4"><div class="text-xs text-amber-700">گواهی‌ها</div><div class="text-3xl font-black mt-2">${escapeHtml(String(state.adminOverview?.yadino_issued_certificates ?? '—'))}</div></div></div><div class="flex flex-wrap gap-3"><button data-yadino-action="admin-overview-refresh" class="px-4 py-2 rounded-xl border font-bold text-brand-700">به‌روزرسانی آمار</button><button data-yadino-action="admin-students-tab" class="px-4 py-2 rounded-xl btn-primary font-bold">مدیریت دانش‌آموزان</button></div></div>`}
        </section>
      `;
    }

    function renderAdminStudents() {
      const students = Array.isArray(state.adminStudents) ? state.adminStudents : [];
      return `<div class="glass-card rounded-2xl p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3"><div><h3 class="font-black text-lg">مدیریت دانش‌آموزان</h3><p class="text-xs text-slate-500 mt-1">تعداد حساب‌های ثبت‌شده: <b class="text-brand-700">${escapeHtml(String(state.adminOverview?.yadino_student_accounts ?? students.length))}</b></p></div><button data-yadino-action="admin-students-refresh" class="px-4 py-2 rounded-xl btn-primary text-xs font-bold">به‌روزرسانی فهرست</button></div>
        <div id="admin-students-list" class="space-y-3">${students.length ? students.map(student => `<article class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4"><div><div class="font-extrabold">${escapeHtml(student.full_name)}</div><div class="text-xs text-slate-500 mt-1">شناسه: ${escapeHtml(student.student_code)} · عضویت: ${escapeHtml(formatFaDate(student.created_at))}</div></div><button data-yadino-action="admin-delete-student" data-student-id="${escapeHtml(student.id)}" class="px-3 py-2 rounded-xl bg-rose-50 text-rose-700 text-xs font-bold">حذف حساب</button></article>`).join('') : '<p class="text-sm text-slate-500 py-5 text-center">برای دریافت فهرست، روی به‌روزرسانی بزنید.</p>'}</div>
        <p class="text-xs text-slate-500 leading-6">حذف حساب، دسترسی ورود دانش‌آموز را لغو می‌کند؛ سوابق آزمون‌ها و گواهی‌های قبلی برای حفظ گزارش‌ها باقی می‌مانند.</p>
      </div>`;
    }

    async function loadAdminStudents() {
      const box = document.getElementById('admin-students-list');
      if (box) box.textContent = 'در حال دریافت فهرست دانش‌آموزان...';
      const result = await callAdminApi('list_students');
      if (result.error || !result.data?.success) {
        if (box) box.textContent = 'دریافت فهرست دانش‌آموزان ناموفق بود.';
        return showToast('فهرست دانش‌آموزان دریافت نشد.', 'error');
      }
      state.adminStudents = result.data.students || [];
      state.adminOverview = { ...(state.adminOverview || {}), yadino_student_accounts: result.data.count ?? state.adminStudents.length };
      if (state.currentView === 'admin' && state.adminTab === 'students') render();
    }

    async function adminDeleteStudent(studentId) {
      const student = state.adminStudents.find(x => x.id === studentId);
      if (!student) return showToast('دانش‌آموز موردنظر پیدا نشد.', 'error');
      const ok = await showConfirm('حذف حساب دانش‌آموز', `حساب «${student.full_name}» حذف شود؟ دسترسی ورود لغو می‌شود، اما سوابق آزمون و گواهی‌ها حفظ خواهند شد.`);
      if (!ok) return;
      const result = await callAdminApi('delete_student', { student_id: studentId });
      if (result.error || !result.data?.success) return showToast('حذف حساب انجام نشد.', 'error');
      showToast('حساب دانش‌آموز حذف شد و سوابق قبلی حفظ شدند.', 'success');
      await refreshAdminOverview();
      await loadAdminStudents();
    }

    function renderAdminResults() {
      return `<div class="glass-card rounded-2xl p-5 space-y-4">
        <div class="flex items-center justify-between gap-2"><h3 class="font-black">نتایج آزمون‌ها و وضعیت گواهی‌ها</h3><button data-yadino-action="admin-results-refresh" class="px-3 py-2 rounded-lg btn-primary text-xs">به‌روزرسانی</button></div>
        <div id="admin-results-list" class="space-y-3 text-sm">${state.adminResults?.length ? state.adminResults.map(renderAdminResultRow).join('') : 'برای دریافت نتایج، روی به‌روزرسانی بزنید.'}</div>
      </div>`;
    }

    function renderAdminResultRow(row) {
      const cert = row.certificate;
      return `<article class="border rounded-xl p-4 space-y-1">
        <div class="font-extrabold">${escapeHtml(row.student_name)} — ${escapeHtml(row.exam_title)}</div>
        <div class="text-xs text-slate-600">وضعیت: ${row.status==='submitted'?'ارسال‌شده':row.status==='in_progress'?'در حال آزمون':escapeHtml(row.status)} | نمره: ${row.score==null?'—':escapeHtml(String(row.score))+'%'} | ${row.passed?'قبول':'قبول نشده'}</div>
        <div class="text-xs text-slate-500">تاریخ شروع: ${escapeHtml(formatFaDate(row.started_at))} | تخلفات ثبت‌شده: ${escapeHtml(String(row.violation_count||0))}</div>
        ${row.violations?.length ? `<div class="mt-2 text-xs text-amber-800">جزئیات: ${row.violations.map(v => escapeHtml(v.violation_type)).join('، ')}</div>` : ''}
        ${cert ? `<div class="text-xs font-mono">گواهی: ${escapeHtml(cert.certificate_number)} — ${cert.status==='valid'?'معتبر':'باطل‌شده'}</div>${cert.status==='valid'? `<button data-yadino-action="admin-revoke-certificate" data-certificate-id="${escapeHtml(cert.id)}" class="mt-2 px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-bold">ابطال گواهی</button>`:''}` : '<div class="text-xs text-slate-500">گواهی صادر نشده است.</div>'}
      </article>`;
    }

    async function adminRevokeCertificate(certificateId) {
      const ok=await showConfirm('ابطال گواهی‌نامه','پس از ابطال، استعلام عمومی آن نامعتبر نمایش داده می‌شود. ادامه می‌دهید؟');
      if(!ok)return;
      const result=await callAdminApi('revoke_certificate',{certificate_id:certificateId});
      if(result.error||!result.data?.success)return showToast('ابطال گواهی انجام نشد.','error');
      showToast('گواهی با موفقیت باطل شد.','success');
      await loadAdminResults();
    }

    async function loadAdminResults() {
      const box=document.getElementById('admin-results-list');
      if(box) box.textContent='در حال دریافت نتایج از سرور...';
      const result=await callAdminApi('list_results');
      if(result.error||!result.data?.success) {
        if(box) box.textContent='دریافت نتایج ناموفق بود.';
        return showToast('دریافت نتایج از سرور ناموفق بود.','error');
      }
      state.adminResults=result.data.results||[];
      const target=document.getElementById('admin-results-list');
      if(target) target.innerHTML=state.adminResults.length?state.adminResults.map(renderAdminResultRow).join(''):'هنوز نتیجه‌ای ثبت نشده است.';
    }

    function renderAdminExams() {
      const defaultStart = toLocalInput(new Date(Date.now() + 3600 * 1000));
      const defaultEnd = toLocalInput(new Date(Date.now() + 13 * 3600 * 1000));
      const adminTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'منطقه زمانی دستگاه';
      setTimeout(() => {
        const label = document.getElementById('exam-timezone-label');
        if (label) label.textContent = adminTimeZone;
      }, 0);
      return `
        <div class="space-y-6">
          <form data-yadino-submit="admin-create-exam" class="glass-card rounded-2xl p-6 grid md:grid-cols-2 gap-4">
            <div class="md:col-span-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-6 text-sky-900">
              <strong>زمان‌بندی آزمون:</strong> تاریخ و ساعت شروع و پایان بر اساس منطقه زمانی همین دستگاه مدیر ثبت می‌شود
              (<span id="exam-timezone-label"></span>). زمان پایان دقیقاً مرز بسته‌شدن آزمون است؛ در همان لحظه شروع آزمون جدید مجاز نیست.
            </div>
            <input id="ex-title" type="text" maxlength="180" required placeholder="عنوان آزمون" class="px-3 py-2.5 rounded-xl border text-sm" />
            <input id="ex-course" type="text" maxlength="180" required placeholder="نام دوره" class="px-3 py-2.5 rounded-xl border text-sm" />
            <label class="text-xs font-bold text-slate-600">شروع دسترسی
              <input id="ex-start" type="datetime-local" value="${defaultStart}" required class="mt-1 w-full px-3 py-2.5 rounded-xl border text-sm" />
            </label>
            <label class="text-xs font-bold text-slate-600">پایان دسترسی
              <input id="ex-end" type="datetime-local" value="${defaultEnd}" required class="mt-1 w-full px-3 py-2.5 rounded-xl border text-sm" />
            </label>
            <label class="text-xs font-bold text-slate-600">مدت آزمون (دقیقه)
              <input id="ex-duration" type="number" min="1" max="600" value="30" required class="mt-1 w-full px-3 py-2.5 rounded-xl border text-sm" />
            </label>
            <label class="text-xs font-bold text-slate-600">حدنصاب قبولی (درصد)
              <input id="ex-pass" type="number" min="1" max="100" value="60" required class="mt-1 w-full px-3 py-2.5 rounded-xl border text-sm" />
            </label>
            <label class="text-xs font-bold text-slate-600">دفعات مجاز شرکت
              <input id="ex-attempts" type="number" min="1" max="20" value="1" required class="mt-1 w-full px-3 py-2.5 rounded-xl border text-sm" />
            </label>
            <button type="submit" class="md:col-span-2 py-3 rounded-xl btn-primary font-bold text-sm">ثبت آزمون در پایگاه‌داده</button>
          </form>
          <div class="glass-card rounded-2xl p-6 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h3 class="font-black">آزمون‌های ثبت‌شده در سرور</h3>
              <button type="button" data-yadino-action="admin-exams-refresh" class="px-4 py-2 rounded-xl border text-xs font-bold">به‌روزرسانی فهرست</button>
            </div>
            <div class="space-y-2">
              ${state.exams.map(e => `
                <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border text-xs">
                  <div><strong>${escapeHtml(e.title || '')}</strong> — وضعیت: <span>${escapeHtml(getExamStatus(e))}</span></div>
                  <div class="text-slate-500">${escapeHtml(formatFaDate(e.startsAt))} تا ${escapeHtml(formatFaDate(e.endsAt))}</div>
                  <div class="text-slate-500">مدت: ${Number(e.durationMinutes)||30} دقیقه | تلاش: ${Number(e.maxAttempts)||1}</div>
                </div>
              `).join('') || '<p class="text-slate-500 text-sm">هنوز آزمونی در سرور ثبت نشده است.</p>'}
            </div>
          </div>
        </div>
      `;
    }

    function renderAdminQuestions() {
      const activeExams = state.exams.filter(exam => exam.isActive && !exam.archivedAt);
      return `
        <div class="space-y-5">
          <div class="glass-card rounded-2xl p-5 space-y-3">
            <h3 class="font-black">مدیریت سؤال‌های آزمون</h3>
            <label class="block text-xs font-bold text-slate-600">انتخاب آزمون
              <select id="question-exam-select" data-yadino-change="admin-questions" class="mt-1 w-full px-3 py-3 rounded-xl border text-sm">
                ${activeExams.map(exam => `<option value="${escapeHtml(exam.id)}">${escapeHtml(exam.title)}</option>`).join('')}
              </select>
            </label>
            ${activeExams.length ? '' : '<p class="text-sm text-amber-700">ابتدا یک آزمون فعال بسازید.</p>'}
          </div>
          <form data-yadino-submit="admin-create-question" class="glass-card rounded-2xl p-5 space-y-3">
            <h4 class="font-extrabold">افزودن سؤال چهارگزینه‌ای یا چندگزینه‌ای</h4>
            <textarea id="question-text" required maxlength="5000" rows="3" placeholder="متن سؤال را بنویسید" class="w-full px-3 py-3 rounded-xl border text-sm"></textarea>
            <div class="grid sm:grid-cols-2 gap-3">
              ${[0,1,2,3].map(i => `<label class="text-xs font-bold text-slate-600">گزینه ${i+1}<input id="question-option-${i}" required maxlength="500" class="mt-1 w-full px-3 py-2.5 rounded-xl border text-sm" placeholder="متن گزینه ${i+1}"></label>`).join('')}
            </div>
            <div class="grid sm:grid-cols-2 gap-3">
              <label class="text-xs font-bold text-slate-600">گزینه صحیح
                <select id="question-correct" class="mt-1 w-full px-3 py-2.5 rounded-xl border text-sm">
                  <option value="0">گزینه ۱</option><option value="1">گزینه ۲</option><option value="2">گزینه ۳</option><option value="3">گزینه ۴</option>
                </select>
              </label>
              <label class="text-xs font-bold text-slate-600">ترتیب نمایش
                <input id="question-order" type="number" min="0" max="10000" value="0" class="mt-1 w-full px-3 py-2.5 rounded-xl border text-sm">
              </label>
            </div>
            <button ${activeExams.length ? '' : 'disabled'} class="w-full py-3 rounded-xl btn-primary font-bold disabled:opacity-50">ذخیره سؤال در سرور</button>
          </form>
          <div class="glass-card rounded-2xl p-5 space-y-3">
            <div class="flex justify-between items-center gap-2">
              <h4 class="font-extrabold">فهرست سؤال‌ها</h4>
              <button type="button" data-yadino-action="admin-questions-refresh" class="px-3 py-2 rounded-xl border text-xs font-bold">به‌روزرسانی</button>
            </div>
            <div id="admin-question-list" class="space-y-2 text-sm text-slate-500">برای دیدن سؤال‌ها، آزمون را انتخاب کنید.</div>
          </div>
        </div>
      `;
    }

    async function loadAdminQuestions() {
      const examId = document.getElementById('question-exam-select')?.value;
      const box = document.getElementById('admin-question-list');
      if (!examId || !box) return;
      box.textContent = 'در حال دریافت سؤال‌ها...';
      const result = await callAdminApi('list_questions', { exam_id: examId });
      if (result.error || !result.data?.success) {
        box.textContent = 'دریافت سؤال‌ها ناموفق بود.';
        return showToast('دریافت سؤال‌ها از سرور ناموفق بود.', 'error');
      }
      const questions = result.data.questions || [];
      if (!questions.length) {
        box.textContent = 'هنوز سؤالی برای این آزمون ثبت نشده است.';
        return;
      }
      box.innerHTML = questions.map((question, index) => {
        const options = Array.isArray(question.options) ? question.options : [];
        return `<article class="p-3 rounded-xl border">
          <div class="font-bold text-slate-800">${index+1}. ${escapeHtml(question.question_text)}</div>
          <ol class="mt-2 grid sm:grid-cols-2 gap-1 text-xs text-slate-600 list-decimal pr-5">
            ${options.map((option, i) => `<li class="${i === question.correct_option ? 'text-emerald-700 font-bold' : ''}">${escapeHtml(option)} ${i === question.correct_option ? '✓ پاسخ صحیح' : ''}</li>`).join('')}
          </ol>
          <button data-yadino-action="admin-delete-question" data-question-id="${escapeHtml(question.id)}" class="mt-2 px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-bold">حذف سؤال</button>
        </article>`;
      }).join('');
    }

    async function adminDeleteQuestion(questionId) {
      const ok = await showConfirm('حذف سؤال', 'اگر آزمونی برای این سؤال تلاش ثبت کرده باشد، حذف مجاز نیست. ادامه می‌دهید؟');
      if (!ok) return;
      const result = await callAdminApi('delete_question', { question_id: questionId });
      if (result.error || !result.data?.success) {
        const msg = result.data?.error === 'QUESTION_LOCKED_BY_ATTEMPTS' ? 'به دلیل وجود سابقه آزمون، حذف این سؤال مجاز نیست.' : 'حذف سؤال انجام نشد.';
        return showToast(msg, 'error');
      }
      showToast('سؤال حذف شد.', 'success');
      await loadAdminQuestions();
    }

    async function adminCreateQuestion(e) {
      e.preventDefault();
      const examId = document.getElementById('question-exam-select')?.value;
      const questionText = document.getElementById('question-text').value.trim();
      const options = [0,1,2,3].map(i => document.getElementById(`question-option-${i}`).value.trim());
      const correctOption = Number(document.getElementById('question-correct').value);
      const sortOrder = Number(document.getElementById('question-order').value);
      if (!examId || !questionText || options.some(option => !option)
        || !Number.isInteger(correctOption) || correctOption < 0 || correctOption > 3
        || !Number.isInteger(sortOrder) || sortOrder < 0)
        return showToast('اطلاعات سؤال کامل و معتبر نیست.', 'error');
      const button = e.submitter;
      if (button) { button.disabled = true; button.textContent = 'در حال ذخیره...'; }
      const result = await callAdminApi('create_question', {
        exam_id: examId, question_text: questionText, options,
        correct_option: correctOption, sort_order: sortOrder
      });
      if (button) { button.disabled = false; button.textContent = 'ذخیره سؤال در سرور'; }
      if (result.error || !result.data?.success) {
        showToast('ذخیره سؤال انجام نشد؛ اتصال و مجوزها را بررسی کنید.', 'error');
        return;
      }
      document.getElementById('question-text').value = '';
      [0,1,2,3].forEach(i => document.getElementById(`question-option-${i}`).value = '');
      showToast('سؤال در پایگاه‌داده ذخیره شد.', 'success');
      await loadAdminQuestions();
    }

    async function loadAdminExams() {
      const result = await callAdminApi('list_exams');
      if (result.error || !result.data?.success) {
        showToast('دریافت فهرست آزمون‌ها از سرور ناموفق بود.', 'error');
        return;
      }
      state.exams = (result.data.exams || []).map(x => ({
        id: x.id, title: x.title, courseName: x.course_name || '',
        description: x.description || '', durationMinutes: x.duration_minutes || 30,
        passingScore: x.pass_score || 60, maxAttempts: x.max_attempts || 1,
        startsAt: x.starts_at, endsAt: x.ends_at, isActive: x.is_active,
        archivedAt: x.archived_at
      }));
      render();
    }

    async function adminCreateExam(e) {
      e.preventDefault();
      const startsAt = fromLocalInput(document.getElementById('ex-start').value);
      const endsAt = fromLocalInput(document.getElementById('ex-end').value);
      const title = document.getElementById('ex-title').value.trim();
      const courseName = document.getElementById('ex-course').value.trim();
      const duration = Number(document.getElementById('ex-duration').value);
      const passScore = Number(document.getElementById('ex-pass').value);
      const maxAttempts = Number(document.getElementById('ex-attempts').value);
      if (!startsAt || !endsAt || new Date(endsAt) <= new Date(startsAt))
        return showToast('بازه زمانی شروع و پایان معتبر نیست.', 'error');
      if (!title || !courseName || !Number.isInteger(duration) || duration < 1 || duration > 600
        || !Number.isInteger(passScore) || passScore < 1 || passScore > 100
        || !Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20)
        return showToast('اطلاعات آزمون معتبر نیست.', 'error');
      const button = e.submitter;
      if (button) { button.disabled = true; button.textContent = 'در حال ثبت...'; }
      const result = await callAdminApi('create_exam', {
        title, course_name: courseName, description: 'آزمون زمان‌بندی‌شده یادینو',
        duration_minutes: duration, pass_score: passScore, max_attempts: maxAttempts,
        starts_at: startsAt, ends_at: endsAt
      });
      if (button) { button.disabled = false; button.textContent = 'ثبت آزمون در پایگاه‌داده'; }
      if (result.error || !result.data?.success || !result.data.exam) {
        showToast('ثبت آزمون در سرور انجام نشد؛ اتصال و مجوزها را بررسی کنید.', 'error');
        return;
      }
      showToast('آزمون در پایگاه‌داده ثبت شد.', 'success');
      await loadAdminExams();
    }

    async function purgeExpiredExams() {
      const expired = state.exams.filter(e => e.endsAt && new Date(e.endsAt).getTime() < Date.now() && !e.archivedAt);
      if (!expired.length) return showToast('آزمون منقضی‌نشده‌ای برای بایگانی وجود ندارد.', 'info');
      const ok = await showConfirm('بایگانی آزمون‌های منقضی‌شده', `${expired.length} آزمون منقضی‌شده بایگانی شوند؟ سوابق و گواهی‌ها حفظ می‌شوند.`);
      if (!ok) return;
      for (const exam of expired) {
        const result = await callAdminApi('archive_exam', { exam_id: exam.id });
        if (result.error || !result.data?.success) {
          showToast('بایگانی یک آزمون ناموفق بود؛ فهرست را دوباره بررسی کنید.', 'error');
          await loadAdminExams();
          return;
        }
      }
      showToast('آزمون‌های منقضی‌شده بایگانی شدند؛ سوابق حفظ شده‌اند.', 'success');
      await loadAdminExams();
    }

    let lastGeneratedRawCodes = [];
    function renderAdminCodes() {
      return `
        <div class="glass-card rounded-2xl p-6 space-y-4">
          <form data-yadino-submit="admin-generate-codes" class="flex flex-wrap gap-3 items-end">
            <select id="gen-exam" class="px-3 py-2.5 rounded-xl border text-sm">${state.exams.map(e => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.title)}</option>`).join('')}</select>
            <input id="gen-count" type="number" min="1" max="100" value="5" class="w-28 px-3 py-2.5 rounded-xl border text-sm" />
            <button class="px-6 py-2.5 rounded-xl btn-primary font-bold text-sm">تولید کد</button>
            ${lastGeneratedRawCodes.length ? `<button type="button" data-yadino-action="download-codes-csv" class="px-5 py-2.5 rounded-xl btn-emerald font-bold text-sm">دانلود CSV</button>` : ''}
          </form>
          ${lastGeneratedRawCodes.length ? `<div class="flex flex-wrap gap-2 font-mono text-xs">${lastGeneratedRawCodes.map(c => `<span class="px-2.5 py-1 bg-amber-50 border border-amber-200 rounded-lg">${escapeHtml(c.raw)}</span>`).join('')}</div>` : ''}
        </div>
      `;
    }

    async function adminGenerateCodes(e) {
      e.preventDefault();
      const examId = document.getElementById('gen-exam').value;
      const count = Number(document.getElementById('gen-count').value);
      if (!examId || !Number.isInteger(count) || count < 1 || count > 100)
        return showToast('تعداد یا آزمون انتخاب‌شده معتبر نیست.', 'error');
      const codes = [];
      lastGeneratedRawCodes = [];
      for (let i = 0; i < count; i++) {
        const raw = generateSecureCode('YDN');
        const hash = await sha256Hex(raw);
        codes.push({ hash, prefix: raw.slice(0, 8) });
        lastGeneratedRawCodes.push({ raw, examId });
      }
      const result = await callAdminApi('create_access_codes', { exam_id: examId, codes });
      if (result.error || !result.data?.success || result.data.created !== count) {
        lastGeneratedRawCodes = [];
        showToast('ذخیره کدها در سرور انجام نشد.', 'error');
        return;
      }
      showToast(`${count} کد در سرور ساخته شد. کدها را اکنون ذخیره یا دانلود کن؛ بعداً قابل بازیابی نیستند.`, 'success');
      render();
    }

    function renderAdminEnrollment() {
      return `
        <div class="space-y-5">
          <div class="glass-card rounded-2xl p-5 space-y-3">
            <h3 class="font-black text-lg">صدور کد ثبت‌نام دانش‌آموز</h3>
            <p class="text-sm text-slate-600 leading-6">برای هر دانش‌آموز یک کد اختصاصی بسازید. کد فقط برای نام واردشده معتبر است، پس از یک بار ثبت‌نام مصرف می‌شود و متن کامل آن فقط همین یک بار نمایش داده می‌شود.</p>
            <form data-yadino-submit="admin-create-enrollment-code" class="space-y-3">
              <label class="block text-sm font-bold text-slate-700">نام و نام خانوادگی دقیق دانش‌آموز
                <input id="enrollment-full-name" required minlength="2" maxlength="180" autocomplete="off" class="mt-1 w-full px-3 py-3 rounded-xl border text-sm" placeholder="نام کامل دانش‌آموز" />
              </label>
              <button class="w-full py-3 rounded-xl btn-primary font-bold">صدور کد یک‌بارمصرف (اعتبار ۷ روز)</button>
            </form>
            ${lastEnrollmentRawCode ? `<div class="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2"><div class="text-sm font-bold text-emerald-800">کد صادرشده — فقط همین بار قابل مشاهده است</div><div class="font-mono text-lg font-black tracking-wider text-center" dir="ltr">${escapeHtml(lastEnrollmentRawCode)}</div><button type="button" data-yadino-action="copy-enrollment-code" class="w-full py-2 rounded-lg btn-emerald font-bold text-sm">کپی کد</button></div>` : ''}
          </div>
          <div class="glass-card rounded-2xl p-5 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2"><h4 class="font-black">کدهای صادرشده و استفاده‌نشده</h4><button type="button" data-yadino-action="admin-enrollment-codes-refresh" class="px-3 py-2 rounded-xl border text-xs font-bold">به‌روزرسانی</button></div>
            <div class="space-y-2">${adminEnrollmentCodes.length ? adminEnrollmentCodes.map(item => `<div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm"><div><div class="font-bold">${escapeHtml(item.intended_name)}</div><div class="font-mono text-xs text-slate-500" dir="ltr">${escapeHtml(item.code_prefix)}… · انقضا: ${escapeHtml(formatFaDate(item.expires_at))}</div></div><button type="button" data-yadino-action="admin-revoke-enrollment-code" data-code-id="${escapeHtml(item.id)}" class="px-3 py-2 rounded-lg bg-rose-50 text-rose-700 text-xs font-bold">لغو کد</button></div>`).join('') : '<p class="text-sm text-slate-500">کد فعال و استفاده‌نشده‌ای وجود ندارد.</p>'}</div>
          </div>
        </div>
      `;
    }

    async function loadAdminEnrollmentCodes() {
      const result = await callAdminApi('list_enrollment_codes');
      if (result.error || !result.data?.success) return showToast('دریافت کدهای ثبت‌نام ناموفق بود.', 'error');
      adminEnrollmentCodes = Array.isArray(result.data.codes) ? result.data.codes : [];
      if (state.currentView === 'admin' && state.adminTab === 'enrollment') render();
    }

    async function adminCreateEnrollmentCode(e) {
      e.preventDefault();
      const fullName = document.getElementById('enrollment-full-name')?.value.trim().replace(/\s+/g, ' ');
      if (!fullName || fullName.length < 2 || fullName.length > 180) return showToast('نام دانش‌آموز معتبر نیست.', 'error');
      const raw = generateSecureCode('YDE');
      const codeHash = await sha256Hex(raw);
      const button = e.submitter;
      if (button) { button.disabled = true; button.textContent = 'در حال صدور کد...'; }
      const result = await callAdminApi('create_enrollment_code', { full_name: fullName, code_hash: codeHash, code_prefix: raw.slice(0, 8) });
      if (button) { button.disabled = false; button.textContent = 'صدور کد یک‌بارمصرف (اعتبار ۷ روز)'; }
      if (result.error || !result.data?.success) return showToast('صدور کد انجام نشد؛ نشست مدیر و اتصال سرور را بررسی کنید.', 'error');
      lastEnrollmentRawCode = raw;
      showToast('کد ثبت‌نام صادر شد. آن را فقط به همان دانش‌آموز بدهید.', 'success');
      await loadAdminEnrollmentCodes();
    }

    async function adminRevokeEnrollmentCode(codeId) {
      const item = adminEnrollmentCodes.find(x => x.id === codeId);
      if (!item) return showToast('کد موردنظر پیدا نشد.', 'error');
      const ok = await showConfirm('لغو کد ثبت‌نام', `کد مربوط به «${item.intended_name}» لغو شود؟`);
      if (!ok) return;
      const result = await callAdminApi('revoke_enrollment_code', { code_id: codeId });
      if (result.error || !result.data?.success) return showToast('لغو کد ثبت‌نام انجام نشد.', 'error');
      showToast('کد ثبت‌نام لغو شد.', 'success');
      await loadAdminEnrollmentCodes();
    }

    let selectedDesignerEl = 'studentName';

    function handleCertBgFile(input) {
      const file = input.files && input.files[0];
      if (!file) return;
      if (!file.type || !file.type.startsWith('image/')) {
        showToast('این فایل تصویر معتبر نیست؛ یک عکس JPG یا PNG انتخاب کنید.', 'error');
        input.value = '';
        return;
      }
      if (file.size > 20 * 1024 * 1024) {
        showToast('حجم عکس باید کمتر از ۲۰ مگابایت باشد.', 'error');
        input.value = '';
        return;
      }

      const reader = new FileReader();
      reader.onerror = () => {
        showToast('خواندن عکس ناموفق بود. دوباره انتخاب کنید.', 'error');
        input.value = '';
      };
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => {
          showToast('گوشی نتوانست این فرمت عکس را باز کند؛ لطفاً آن را به JPG یا PNG تبدیل کنید.', 'error');
          input.value = '';
        };
        image.onload = () => {
          try {
            // Keep the stored image small enough for mobile localStorage.
            const maxWidth = 1200;
            const maxHeight = 850;
            const scale = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
            const context = canvas.getContext('2d');
            if (!context) throw new Error('CANVAS_UNAVAILABLE');
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            const compressed = canvas.toDataURL('image/jpeg', 0.62);
            if (!compressed.startsWith('data:image/jpeg;base64,') || compressed.length > 900000) {
              throw new Error('IMAGE_TOO_LARGE');
            }

            // Apply the image to the live preview immediately. Persistence must not block rendering.
            state.certTemplate.bgImage = compressed;
            input.value = '';
            render();

            // Persist the full image in IndexedDB, then store only its marker in localStorage.
            putCertBackground(compressed).then(() => {
              saveState();
              let saved = null;
              try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch {}
              if (saved?.certTemplate?.bgImage !== CERT_BG_MARKER) {
                throw new Error('STORAGE_FAILED');
              }
              showToast('عکس قالب روی پیش‌نمایش اعمال و ذخیره شد.', 'success');
            }).catch(error => {
              console.warn('Certificate template IndexedDB persistence failed:', error);
              showToast('عکس در پیش‌نمایش اعمال شد، اما ذخیره دائمی آن ناموفق بود. دسترسی حافظه مرورگر را بررسی کنید.', 'warning');
            });
          } catch (error) {
            console.warn('Certificate template image error:', error);
            if (error.message === 'IMAGE_TOO_LARGE') {
              showToast('حجم عکس برای ذخیره در گوشی زیاد است؛ عکس دیگری انتخاب کنید.', 'error');
            } else if (error.message === 'STORAGE_FAILED') {
              showToast('فضای ذخیره‌سازی سایت در مرورگر پر است؛ فضای مرورگر را آزاد و دوباره تلاش کنید.', 'error');
            } else {
              showToast('اعمال عکس ناموفق بود؛ لطفاً یک عکس JPG یا PNG دیگر امتحان کنید.', 'error');
            }
            input.value = '';
          }
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    }

    function renderCertDesigner() {
      const el = state.certTemplate.elements[selectedDesignerEl];
      const sampleCert = state.certificates[0] || {
        studentName: 'سارا محمدی',
        courseName: 'دوره یادینو',
        certificateNumber: 'YDN-2026-0001',
        issuedAt: new Date().toISOString(),
        verificationCode: 'YDNV-8899-VALID'
      };
      return `
        <div class="grid lg:grid-cols-12 gap-6">
          <div class="lg:col-span-4 glass-card rounded-2xl p-5 space-y-4">
            <div class="space-y-2 border-b pb-4">
              <div class="text-xs font-extrabold text-brand-700">قالب گواهی‌نامه</div>
              <label class="block text-xs font-bold text-slate-600">آپلود عکس قالب آماده</label>
              <input type="file" accept="image/png,image/jpeg,image/webp" data-yadino-cert-change="background-file" class="w-full text-xs" />
              <input type="text" dir="ltr" value="${escapeHtml(state.certTemplate.bgImage && !state.certTemplate.bgImage.startsWith('data:') ? state.certTemplate.bgImage : '')}" placeholder="یا لینک عکس (مثلاً cert-bg.png)" data-yadino-cert-change="background-url" class="w-full px-3 py-2 rounded-xl border text-xs" />
              <div class="flex items-center justify-between gap-2">
                <label class="text-xs font-bold text-slate-600">رنگ حاشیه</label>
                <input type="color" value="${safeCertColor(state.certTemplate.borderColor, '#6D28D9')}" data-yadino-cert-change="border-color" class="w-12 h-8 rounded border" />
                <button type="button" data-yadino-action="certificate-background-delete" class="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-600 text-xs font-bold">حذف عکس</button>
              </div>
            </div>

            <div class="space-y-2.5">
              <div class="text-xs font-extrabold text-emerald-700">تنظیم جایگاه و ظاهر هر بخش</div>
              <select data-yadino-cert-change="selected-element" class="w-full px-3 py-2 rounded-xl border text-sm font-bold">
                ${Object.entries(state.certTemplate.elements).filter(([k]) => ['title','studentName','courseName','certNumber','issueDate','qr'].includes(k)).map(([k, v]) => `<option value="${escapeHtml(k)}" ${selectedDesignerEl===k?'selected':''}>${escapeHtml(v.label)}</option>`).join('')}
              </select>
              ${selectedDesignerEl === 'title' ? `
                <input type="text" value="${escapeHtml(el.text || '')}" data-yadino-cert-change="title-text" class="w-full px-3 py-2 rounded-xl border text-sm" placeholder="متن عنوان گواهی" />
              ` : ''}
              <div class="grid grid-cols-2 gap-2">
                <label class="text-xs text-slate-500">افقی X (%)
                  <input type="number" step="0.5" min="0" max="100" value="${safeCertNumber(el.x, 50, 0, 100)}" data-yadino-cert-change="element-x" class="mt-1 w-full px-3 py-2 rounded-xl border text-sm" />
                </label>
                <label class="text-xs text-slate-500">عمودی Y (%)
                  <input type="number" step="0.5" min="0" max="100" value="${safeCertNumber(el.y, 50, 0, 100)}" data-yadino-cert-change="element-y" class="mt-1 w-full px-3 py-2 rounded-xl border text-sm" />
                </label>
                <label class="text-xs text-slate-500">اندازه / عرض
                  <input type="number" min="8" max="90" value="${safeCertNumber(selectedDesignerEl === 'qr' ? el.w : el.fontSize, 16, 8, 90)}" data-yadino-cert-change="element-size" class="mt-1 w-full px-3 py-2 rounded-xl border text-sm" />
                </label>
                <label class="text-xs text-slate-500">رنگ متن
                  <input type="color" value="${safeCertColor(el.color, '#0F172A')}" data-yadino-cert-change="element-color" class="mt-1 w-full h-10 rounded-xl border" />
                </label>
              </div>
            </div>
          </div>

          <div class="lg:col-span-8 glass-card rounded-2xl p-5 space-y-3">
            <div class="text-xs text-slate-500">هر بخش را با انگشت یا ماوس بکشید تا جابه‌جا شود.</div>
            <div id="designer-canvas" class="cert-canvas rounded-xl" style="${getCertCanvasStyle()}">${getCertBackgroundMarkup()}${buildCertInnerHTML(sampleCert, true)}</div>
          </div>
        </div>
      `;
    }

    function safeCertNumber(value, fallback, min, max) {
      const number = Number(value);
      return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
    }

    function safeCertColor(value, fallback) {
      return typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
    }

    function getCertCanvasStyle() {
      const borderColor = safeCertColor(state.certTemplate.borderColor, '#6D28D9');
      const rawBg = typeof state.certTemplate.bgImage === 'string' ? state.certTemplate.bgImage : '';
      let safeBg = '';
      if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(rawBg)) {
        safeBg = rawBg;
      } else {
        try {
          const parsed = new URL(rawBg);
          if (parsed.protocol === 'https:') safeBg = parsed.href;
        } catch { /* Ignore invalid background URLs. */ }
      }
      return `border-color:${borderColor};`;
    }

    function getCertBackgroundMarkup() {
      const rawBg = typeof state.certTemplate.bgImage === 'string' ? state.certTemplate.bgImage : '';
      let safeBg = '';
      if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(rawBg)) {
        safeBg = rawBg;
      } else {
        try {
          const parsed = new URL(rawBg);
          if (parsed.protocol === 'https:') safeBg = parsed.href;
        } catch { /* Ignore invalid background URLs. */ }
      }
      return safeBg
        ? `<img class="cert-bg-image" alt="" aria-hidden="true" src="${escapeHtml(safeBg)}">`
        : '';
    }

    function buildCertInnerHTML(cert, isEditor = false) {
      const els = state.certTemplate.elements;
      const cls = (k) => `cert-element ${isEditor && selectedDesignerEl === k ? 'selected' : ''}`;
      const styleFor = (key, fallbackColor) => {
        const item = els[key];
        return `left:${safeCertNumber(item.x, 50, 0, 100)}%;top:${safeCertNumber(item.y, 50, 0, 100)}%;width:${safeCertNumber(item.w, 50, 1, 100)}%;font-size:${safeCertNumber(item.fontSize, 16, 8, 72)}px;color:${safeCertColor(item.color, fallbackColor)};`;
      };
      const dateText = `تاریخ صدور: ${escapeHtml(formatFaDate(cert.issuedAt))}`;
      const titleText = els.title.text || state.certTemplate.title;
      return `
        <div data-key="title" class="${cls('title')} font-black text-center" style="${styleFor('title', '#6D28D9')}">${escapeHtml(titleText)}</div>
        <div data-key="studentName" class="${cls('studentName')} font-extrabold text-center" style="${styleFor('studentName', '#0F172A')}">${escapeHtml(cert.studentName)}</div>
        <div data-key="courseName" class="${cls('courseName')} font-bold text-center" style="${styleFor('courseName', '#059669')}">${escapeHtml(cert.courseName)}</div>
        <div data-key="certNumber" class="${cls('certNumber')} font-mono text-center" style="${styleFor('certNumber', '#475569')}">${escapeHtml(cert.certificateNumber)}</div>
        <div data-key="issueDate" class="${cls('issueDate')} font-bold text-center" style="${styleFor('issueDate', '#475569')}">${escapeHtml(dateText)}</div>
        <div data-key="qr" class="${cls('qr')} bg-white p-1 border rounded-lg" style="left:${safeCertNumber(els.qr.x, 82, 0, 100)}%;top:${safeCertNumber(els.qr.y, 78, 0, 100)}%;width:${safeCertNumber(els.qr.w, 15, 1, 100)}%;aspect-ratio:1/1;" id="cert-qr-slot"></div>
      `;
    }

    function mountDesignerCanvas() {
      const canvas = document.getElementById('designer-canvas');
      if (!canvas) return;
      const cert = state.certificates[0] || { verificationCode: 'YDNV-8899-VALID' };
      const qrSlot = document.getElementById('cert-qr-slot');
      if (qrSlot && window.QRCode) new QRCode(qrSlot, { text: getVerifyUrl(cert.verificationCode), width: 70, height: 70 });
      canvas.querySelectorAll('.cert-element').forEach(node => {
        node.onpointerdown = () => {
          const key = node.dataset.key;
          selectedDesignerEl = key;
          const rect = canvas.getBoundingClientRect();
          const onMove = (mEv) => {
            const x = Math.max(0, Math.min(100, ((mEv.clientX - rect.left) / rect.width) * 100));
            const y = Math.max(0, Math.min(100, ((mEv.clientY - rect.top) / rect.height) * 100));
            state.certTemplate.elements[key].x = Number(x.toFixed(1));
            state.certTemplate.elements[key].y = Number(y.toFixed(1));
            node.style.left = `${x}%`; node.style.top = `${y}%`;
          };
          const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); saveState(); render(); };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
      });
    }

    async function downloadCertificateImage(certId) {
      const cert = state.certificates.find(c => c.id === certId);
      if (!cert) return showToast('گواهی موردنظر پیدا نشد.', 'error');
      if (typeof window.html2canvas !== 'function') return showToast('ابزار ساخت تصویر هنوز بارگذاری نشده است؛ صفحه را تازه‌سازی و دوباره تلاش کنید.', 'error');
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:848px;overflow:hidden;background:#fff;pointer-events:none;z-index:-1;';
      const certificateCanvas = document.createElement('div');
      certificateCanvas.className = 'cert-canvas';
      certificateCanvas.style.width = '1200px';
      certificateCanvas.style.height = '848px';
      certificateCanvas.style.aspectRatio = 'auto';
      certificateCanvas.style.borderRadius = '0';
      certificateCanvas.style.boxSizing = 'border-box';
      certificateCanvas.innerHTML = getCertBackgroundMarkup() + buildCertInnerHTML(cert, false);
      host.appendChild(certificateCanvas);
      document.body.appendChild(host);
      try {
        const qrSlot = certificateCanvas.querySelector('#cert-qr-slot');
        if (qrSlot && window.QRCode) { qrSlot.innerHTML = ''; new QRCode(qrSlot, { text: getVerifyUrl(cert.verificationCode), width: 120, height: 120 }); }
        await new Promise(resolve => setTimeout(resolve, 180));
        const rendered = await window.html2canvas(certificateCanvas, { scale: 2, useCORS: true, backgroundColor: '#ffffff', width: 1200, height: 848, logging: false });
        const blob = await new Promise((resolve, reject) => rendered.toBlob(value => value ? resolve(value) : reject(new Error('IMAGE_EXPORT_FAILED')), 'image/png'));
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        const safeNumber = String(cert.certificateNumber || 'yadino-certificate').replace(/[^a-z0-9_-]/gi, '-');
        link.href = url; link.download = 'yadino-' + safeNumber + '.png';
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        showToast('تصویر گواهی دانلود شد؛ آن را در دانلودها یا گالری گوشی پیدا می‌کنید.', 'success');
      } catch (error) {
        console.warn('Certificate image export failed:', error);
        showToast('ساخت تصویر گواهی انجام نشد. اگر قالب از لینک خارجی است، از عکس آپلودشده استفاده کنید.', 'error');
      } finally { host.remove(); }
    }

    function printCertificateById(certId) {
      const cert = state.certificates.find(c => c.id === certId) || state.certificates[0];
      if (!cert) return;
      const area = document.getElementById('print-cert-area');
      area.classList.remove('hidden');
      area.innerHTML = `<div class="cert-canvas max-w-[1000px]" style="${getCertCanvasStyle()}">${getCertBackgroundMarkup()}${buildCertInnerHTML(cert, false)}</div>`;
      const qrSlot = area.querySelector('#cert-qr-slot');
      if (qrSlot && window.QRCode) { qrSlot.innerHTML = ''; new QRCode(qrSlot, { text: getVerifyUrl(cert.verificationCode), width: 90, height: 90 }); }
      setTimeout(() => { window.print(); area.classList.add('hidden'); }, 300);
    }

    window.addEventListener('online', () => document.getElementById('offline-banner').classList.add('hidden'));
    window.addEventListener('offline', () => document.getElementById('offline-banner').classList.remove('hidden'));

    async function startYadinoApp() {
      restoreCertBackground();
      initializeSupabaseClient();
      const token = new URLSearchParams(window.location.search).get('token');
      if (token) {
        // Certificate verification is a standalone public route. Do not run the
        // home-page connection refresh here: it used to rebuild the page while
        // the QR lookup was in flight and could discard the visible result.
        state.pendingVerifyToken = token;
        navigate('verify');
        return;
      }

      // Restore a valid admin session for up to 24 hours; the server verifies its signed token.
      // The home screen remains available while the session check runs.
      render();
      const adminRestore = restoreAdminSession().then(async restored => {
        if (restored && state.currentView === 'home') {
          navigate('admin');
          await loadAdminExams();
        }
        return restored;
      }).catch(() => false);
      checkSupabaseConnection().then(() => {
        if (state.currentView === 'home') render();
      });
      try {
        if (await adminRestore) return;
        const saved = localStorage.getItem('yadino_student_account');
        const accountToken = sessionStorage.getItem('yadino_student_account_token');
        if (saved && accountToken) {
          state.studentAccount = { ...JSON.parse(saved), account_token: accountToken };
          const dashboard = await studentApi('dashboard', { account_token: state.studentAccount.account_token });
          state.studentDashboardData = mapStudentDashboard(dashboard);
        }
      } catch (err) {
        // Keep the stored login on temporary network, server, or rate-limit errors.
        if (['INVALID_ACCOUNT_TOKEN','ACCOUNT_SESSION_EXPIRED','UNAUTHORIZED','ACCOUNT_LOGIN_REQUIRED'].includes(err?.message)) {
          state.studentAccount = null;
          localStorage.removeItem('yadino_student_account');
        }
      }
      if (state.activeAttempt?.status === 'in_progress' && state.studentSession?.token &&
          state.studentSession.attemptId === state.activeAttempt.id &&
          state.questions.some(q => q.examId === state.activeAttempt.examId) && state.studentAccount) {
        const exam = state.exams.find(x => x.id === state.activeAttempt.examId);
        if (exam) {
          navigate('exam-live');
          showToast('آزمون نیمه‌تمام بازیابی شد؛ مهلت نهایی در سرور کنترل می‌شود.', 'success');
          return;
        }
      }
      if (state.studentAccount) navigate('student-dashboard');
      else render();
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startYadinoApp, { once: true });
    } else {
      startYadinoApp();
    }
  