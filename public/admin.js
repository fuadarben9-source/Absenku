'use strict';

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const state = {
    tab: 'attendance',
    office: null,
    employees: [],
    attendance: null,
    leaves: [],
    overtime: [],
    social: [],
    socialAt: 0,
    socialLoaded: false,
    payslips: [],
    admin: null,
    adminUsers: [],
    mustChangePassword: false,
    busy: false,
  };

  const els = {
    loginView: $('#adminLoginView'),
    adminView: $('#adminView'),
    loginForm: $('#adminLoginForm'),
    loginBtn: $('#adminLoginBtn'),
    loginError: $('#adminLoginError'),
    username: $('#adminUsername'),
    password: $('#adminPassword'),
    adminIdentity: $('#adminIdentity'),
    defaultPasswordBadge: $('#defaultPasswordBadge'),
    passwordWarning: $('#passwordWarning'),
    passwordWarningHint: $('#passwordWarningHint'),
    changePasswordBtn: $('#changePasswordBtn'),
    passwordModal: $('#passwordModal'),
    passwordModalClose: $('#passwordModalClose'),
    passwordForm: $('#passwordForm'),
    passwordTarget: $('#passwordTarget'),
    currentPassword: $('#currentPassword'),
    newPassword: $('#newPassword'),
    confirmPassword: $('#confirmPassword'),
    passwordFormError: $('#passwordFormError'),
    passwordCancel: $('#passwordCancel'),
    passwordSave: $('#passwordSave'),
    tabUsers: $('#tabUsers'),
    toast: $('#toast'),
    logout: $('#adminLogout'),
    fromDate: $('#fromDate'),
    toDate: $('#toDate'),
    loadAttendance: $('#loadAttendance'),
    exportCsv: $('#exportCsv'),
    syncSheets: $('#syncSheets'),
    sheetsStatus: $('#sheetsStatus'),
    statsGrid: $('#statsGrid'),
    attendanceBody: $('#attendanceBody'),
    attendanceCount: $('#attendanceCount'),
    addEmployee: $('#addEmployee'),
    employeeBody: $('#employeeBody'),
    employeeModal: $('#employeeModal'),
    employeeModalEyebrow: $('#employeeModalEyebrow'),
    employeeModalTitle: $('#employeeModalTitle'),
    employeeModalClose: $('#employeeModalClose'),
    employeeForm: $('#employeeForm'),
    employeeId: $('#employeeId'),
    employeeNip: $('#employeeNip'),
    employeeName: $('#employeeName'),
    employeeEmail: $('#employeeEmail'),
    employeePin: $('#employeePin'),
    pinHint: $('#pinHint'),
    activeRow: $('#activeRow'),
    employeeActive: $('#employeeActive'),
    employeeFormError: $('#employeeFormError'),
    employeeCancel: $('#employeeCancel'),
    employeeSave: $('#employeeSave'),
    officeForm: $('#officeForm'),
    officeNameInput: $('#officeNameInput'),
    officeLat: $('#officeLat'),
    officeLng: $('#officeLng'),
    officeRadius: $('#officeRadius'),
    officeTz: $('#officeTz'),
    workStart: $('#workStart'),
    workEnd: $('#workEnd'),
    useMyLocation: $('#useMyLocation'),
    saveOffice: $('#saveOffice'),
    addAdminUser: $('#addAdminUser'),
    adminUserBody: $('#adminUserBody'),
    adminUserCount: $('#adminUserCount'),
    adminUserModal: $('#adminUserModal'),
    adminUserModalEyebrow: $('#adminUserModalEyebrow'),
    adminUserModalTitle: $('#adminUserModalTitle'),
    adminUserModalClose: $('#adminUserModalClose'),
    adminUserForm: $('#adminUserForm'),
    adminUserId: $('#adminUserId'),
    adminUserUsername: $('#adminUserUsername'),
    adminUserName: $('#adminUserName'),
    adminUserRole: $('#adminUserRole'),
    adminUserPassword: $('#adminUserPassword'),
    adminUserPinHint: $('#adminUserPinHint'),
    adminUserActiveRow: $('#adminUserActiveRow'),
    adminUserActive: $('#adminUserActive'),
    adminUserFormError: $('#adminUserFormError'),
    adminUserCancel: $('#adminUserCancel'),
    adminUserSave: $('#adminUserSave'),
    // Cuti
    leaveFilter: $('#leaveFilter'),
    refreshLeaves: $('#refreshLeaves'),
    leaveBody: $('#leaveBody'),
    // Lembur
    overtimeFilter: $('#overtimeFilter'),
    refreshOvertime: $('#refreshOvertime'),
    overtimeBody: $('#overtimeBody'),
    // Sosial media
    socialForm: $('#socialForm'),
    saveSocial: $('#saveSocial'),
    socialInstagram: $('#socialInstagram'),
    socialTiktok: $('#socialTiktok'),
    socialFacebook: $('#socialFacebook'),
    socialThreads: $('#socialThreads'),
    socialX: $('#socialX'),
    socialYoutube: $('#socialYoutube'),
    socialLinkedin: $('#socialLinkedin'),
    socialWhatsapp: $('#socialWhatsapp'),
    socialTelegram: $('#socialTelegram'),
    // Slip gaji
    payslipPeriodFilter: $('#payslipPeriodFilter'),
    refreshPayslips: $('#refreshPayslips'),
    addPayslip: $('#addPayslip'),
    payslipBody: $('#payslipBody'),
  };

  /* ------------------------------ Helper ------------------------------ */

  async function api(path, { method = 'GET', body } = {}) {
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try {
      data = await response.json();
    } catch {
      /* abaikan */
    }
    if (!response.ok) {
      const error = new Error(data.error || `Terjadi kesalahan (${response.status}).`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  let toastTimer = null;
  function toast(message, kind = 'success') {
    if (!message) return;
    els.toast.textContent = message;
    els.toast.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.className = 'toast';
    }, 4000);
  }

  function formatDistance(meters) {
    if (meters === null || meters === undefined) return '—';
    return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`;
  }

  function formatDay(day) {
    return new Intl.DateTimeFormat('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${day}T00:00:00Z`));
  }

  function todayKey() {
    const tz = state.office?.timezone || 'Asia/Jakarta';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  function showLogin() {
    state.admin = null;
    els.adminView.classList.add('hidden');
    els.loginView.classList.remove('hidden');
    els.loginBtn.disabled = false;
    els.loginBtn.textContent = 'Masuk ke panel';
  }

  function showAdmin() {
    els.loginView.classList.add('hidden');
    els.adminView.classList.remove('hidden');
  }

  function fail(error) {
    if (error?.status === 401) {
      showLogin();
      return;
    }
    toast(error?.message || 'Terjadi kesalahan.', 'error');
  }

  /* ------------------------------ Autentikasi ------------------------- */

  els.loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.loginError.classList.add('hidden');
    const username = els.username.value.trim();
    const password = els.password.value;
    if (!username || !password) {
      els.loginError.textContent = 'Nama pengguna dan kata sandi wajib diisi.';
      els.loginError.classList.remove('hidden');
      return;
    }
    els.loginBtn.disabled = true;
    els.loginBtn.textContent = 'Memproses…';
    try {
      const data = await api('/api/admin/login', { method: 'POST', body: { username, password } });
      state.admin = data.admin;
      state.mustChangePassword = Boolean(data.must_change_password);
      els.password.value = '';
      enterAdmin();
    } catch (error) {
      els.loginError.textContent = error.message;
      els.loginError.classList.remove('hidden');
    } finally {
      els.loginBtn.disabled = false;
      els.loginBtn.textContent = 'Masuk ke panel';
    }
  });

  els.logout.addEventListener('click', async () => {
    try {
      await api('/api/logout', { method: 'POST' });
    } catch {
      /* abaikan */
    }
    state.admin = null;
    state.social = [];
    state.socialAt = 0;
    state.socialLoaded = false;
    showLogin();
    els.password.focus();
  });

  function isSuperadmin() {
    return state.admin?.role === 'superadmin';
  }

  function renderPasswordWarning() {
    const show = Boolean(state.mustChangePassword);
    els.passwordWarning.classList.toggle('hidden', !show);
    els.defaultPasswordBadge.classList.toggle('hidden', !show);
    if (!show) return;
    els.passwordWarningHint.textContent = isSuperadmin()
      ? 'Klik “Ganti kata sandi” untuk memperbarui sandi akun Anda sekarang.'
      : 'Minta superadmin mengganti sandi akun ini, atau ganti sendiri lewat tombol di samping.';
  }

  function openPasswordModal() {
    els.passwordFormError.classList.add('hidden');
    els.passwordForm.reset();
    const admin = state.admin || {};
    els.passwordTarget.textContent = `Akun: ${admin.username || '—'} (${admin.role === 'superadmin' ? 'superadmin' : 'admin'})`;
    els.passwordModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    els.currentPassword.focus();
  }

  function closePasswordModal() {
    els.passwordModal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function showPasswordError(message) {
    els.passwordFormError.textContent = message;
    els.passwordFormError.classList.remove('hidden');
  }

  els.changePasswordBtn.addEventListener('click', openPasswordModal);
  els.passwordModalClose.addEventListener('click', closePasswordModal);
  els.passwordCancel.addEventListener('click', closePasswordModal);
  els.passwordModal.addEventListener('click', (event) => {
    if (event.target === els.passwordModal) closePasswordModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.passwordModal.classList.contains('hidden')) {
      closePasswordModal();
    }
  });

  els.passwordForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.passwordFormError.classList.add('hidden');

    const current = els.currentPassword.value;
    const next = els.newPassword.value;
    const confirm = els.confirmPassword.value;

    if (next.length < 8) {
      showPasswordError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (next !== confirm) {
      showPasswordError('Ulangi kata sandi baru dengan tepat sama.');
      return;
    }
    if (next === current) {
      showPasswordError('Kata sandi baru harus berbeda dari kata sandi saat ini.');
      return;
    }

    els.passwordSave.disabled = true;
    els.passwordSave.textContent = 'Menyimpan…';
    try {
      const data = await api('/api/admin/change-password', {
        method: 'POST',
        body: { current_password: current, new_password: next },
      });
      state.mustChangePassword = false;
      renderPasswordWarning();
      closePasswordModal();
      toast(data.message || 'Kata sandi berhasil diganti.', 'success');
    } catch (error) {
      if (error.status === 401) {
        showPasswordError(error.message || 'Kata sandi saat ini salah.');
      } else {
        showPasswordError(error.message);
      }
    } finally {
      els.passwordSave.disabled = false;
      els.passwordSave.textContent = 'Simpan kata sandi';
    }
  });

  function enterAdmin() {
    if (!state.admin) {
      showLogin();
      return;
    }
    showAdmin();

    const superadmin = isSuperadmin();
    els.adminIdentity.textContent = state.admin.name || state.admin.username || 'Admin';
    els.adminIdentity.classList.toggle('badge-warn', superadmin);
    els.adminIdentity.classList.toggle('badge-neutral', !superadmin);
    els.tabUsers.classList.toggle('hidden', !superadmin);
    renderPasswordWarning();
    loadSheetsStatus();

    if (!els.fromDate.value) els.fromDate.value = todayKey();
    if (!els.toDate.value) els.toDate.value = els.fromDate.value;
    if (state.tab === 'users' && !superadmin) state.tab = 'attendance';
    setTab(state.tab || 'attendance');
  }

  /* ------------------------------ Tabs -------------------------------- */

  $$('.admin-tabs button').forEach((button) => {
    button.addEventListener('click', () => setTab(button.dataset.tab));
  });

  function setTab(tab) {
    if (tab === 'users' && !isSuperadmin()) tab = 'attendance';
    state.tab = tab;
    $$('.admin-tabs button').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.tab === tab);
    });
    $$('[data-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.panel !== tab);
    });

    if (tab === 'attendance') loadAttendance();
    if (tab === 'leaves') loadLeaves();
    if (tab === 'overtime') loadOvertime();
    if (tab === 'social') loadSocial();
    if (tab === 'payslips') loadPayslips();
    if (tab === 'employees') loadEmployees();
    if (tab === 'settings') loadOffice();
    if (tab === 'chat') startAdminChat(); else stopAdminChat();
    if (tab === 'users') loadAdminUsers();
    refreshPendingBadges();
  }

  // Auto-refresh badge pending agar pengajuan karyawan cepat terlihat
  setInterval(() => { if (state.admin) refreshPendingBadges(); }, 30000);

  /* ------------------------------ Data absensi ------------------------ */

  function statCard(label, value, className) {
    const card = el('div', `stat-card ${className}`);
    card.append(el('span', 'stat-value', String(value)));
    card.append(el('span', 'stat-label', label));
    return card;
  }

  async function loadAttendance() {
    const from = els.fromDate.value;
    const to = els.toDate.value;
    if (!from || !to) {
      toast('Pilih tanggal awal dan akhir.', 'error');
      return;
    }
    els.loadAttendance.disabled = true;
    els.loadAttendance.textContent = 'Memuat…';
    try {
      const data = await api(`/api/admin/attendance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      state.attendance = data;
      state.office = data.office;
      renderStats(data.stats);
      renderAttendance(data);
    } catch (error) {
      if (error.status !== 401) {
        els.attendanceBody.textContent = '';
        const tr = el('tr');
        const td = el('td', 'empty-state', error.message);
        td.colSpan = 7;
        tr.append(td);
        els.attendanceBody.append(tr);
        els.attendanceCount.textContent = '—';
      }
      fail(error);
    } finally {
      els.loadAttendance.disabled = false;
      els.loadAttendance.textContent = 'Terapkan';
    }
  }

  function renderStats(stats) {
    els.statsGrid.replaceChildren(
      statCard('Total karyawan aktif', stats.total_employees, 'is-primary'),
      statCard('Hadir', stats.present, 'is-success'),
      statCard('Terlambat', stats.late, 'is-warn'),
      statCard('Belum absen', stats.absent, 'is-danger')
    );
  }

  function renderAttendance(data) {
    const tbody = els.attendanceBody;
    tbody.textContent = '';

    if (!data.rows.length) {
      const tr = el('tr');
      const td = el('td', 'empty-state', 'Belum ada absensi pada rentang tanggal ini.');
      td.colSpan = 7;
      tr.append(td);
      tbody.append(tr);
      els.attendanceCount.textContent = `${data.from} sampai ${data.to}`;
      return;
    }

    const workStart = data.office.work_start;

    for (const group of data.rows) {
      const tr = el('tr');

      const empCell = el('td', 'emp-cell');
      empCell.append(el('strong', null, group.employee.name));
      empCell.append(el('span', null, `NIP ${group.employee.nip}`));
      tr.append(empCell);

      tr.append(el('td', null, formatDay(group.day)));

      const inCell = el('td');
      if (group.in) {
        inCell.append(el('span', 'time-main', group.in.time));
        if (group.in.time > workStart) {
          inCell.append(document.createTextNode(' '));
          inCell.append(el('span', 'badge-sm warn', 'Terlambat'));
        }
      } else {
        inCell.append(el('span', 'time-empty', '—'));
      }
      tr.append(inCell);

      const outCell = el('td');
      outCell.append(
        group.out ? el('span', 'time-main', group.out.time) : el('span', 'time-empty', '—')
      );
      tr.append(outCell);

      const distanceCell = el('td');
      distanceCell.append(el('div', 'muted small', `Masuk: ${formatDistance(group.in?.distance_m)}`));
      distanceCell.append(el('div', 'muted small', `Keluar: ${formatDistance(group.out?.distance_m)}`));
      tr.append(distanceCell);

      const photoCell = el('td');
      const thumbs = el('div', 'thumb-pair');
      for (const record of [group.in, group.out]) {
        if (record?.photo) {
          const link = el('a');
          link.href = record.photo;
          link.target = '_blank';
          link.rel = 'noopener';
          const img = el('img', 'photo-thumb');
          img.src = record.photo;
          img.alt = `Foto ${record.type === 'in' ? 'masuk' : 'keluar'}`;
          link.append(img);
          thumbs.append(link);
        }
      }
      if (thumbs.childNodes.length) photoCell.append(thumbs);
      else photoCell.append(el('span', 'time-empty', '—'));
      tr.append(photoCell);

      const statusCell = el('td');
      if (group.in && group.out) {
        statusCell.append(el('span', 'badge-sm success', 'Lengkap'));
      } else {
        statusCell.append(el('span', 'badge-sm neutral', 'Belum keluar'));
      }
      tr.append(statusCell);

      tbody.append(tr);
    }

    els.attendanceCount.textContent = `${data.rows.length} catatan harian · ${data.from} sampai ${data.to}`;
  }

  els.loadAttendance.addEventListener('click', loadAttendance);
  els.fromDate.addEventListener('change', () => {
    if (els.fromDate.value && (!els.toDate.value || els.toDate.value < els.fromDate.value)) {
      els.toDate.value = els.fromDate.value;
    }
  });

  els.exportCsv.addEventListener('click', async () => {
    const from = els.fromDate.value;
    const to = els.toDate.value;
    if (!from || !to) {
      toast('Pilih tanggal terlebih dahulu.', 'error');
      return;
    }
    els.exportCsv.disabled = true;
    try {
      const response = await fetch(
        `/api/admin/export?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        { credentials: 'same-origin' }
      );
      if (!response.ok) {
        let message = 'Gagal mengunduh CSV.';
        try {
          const data = await response.json();
          message = data.error || message;
        } catch {
          /* abaikan */
        }
        if (response.status === 401) {
          showLogin();
          return;
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = el('a');
      link.href = url;
      link.download = `absensi-${from}-${to}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('File CSV berhasil diunduh.', 'success');
    } catch (error) {
      fail(error);
    } finally {
      els.exportCsv.disabled = false;
    }
  });

  /* ------------------------------ Google Sheets ----------------------- */

  async function loadSheetsStatus() {
    try {
      const data = await api('/api/admin/sheets/status');
      if (data.configured) {
        els.sheetsStatus.textContent =
          'Google Sheets: tersambung. Klik “Sinkronkan ke Sheets” untuk mengirim rekap rentang tanggal ini.';
      } else {
        els.sheetsStatus.textContent =
          'Google Sheets: belum diatur. Set secret SHEETS_WEBHOOK_URL (lihat README) lalu deploy ulang.';
      }
      els.syncSheets.disabled = !data.configured;
    } catch {
      els.sheetsStatus.textContent = 'Google Sheets: status tidak tersedia.';
    }
  }

  els.syncSheets.addEventListener('click', async () => {
    const from = els.fromDate.value;
    const to = els.toDate.value;
    if (!from || !to) {
      toast('Pilih tanggal terlebih dahulu.', 'error');
      return;
    }
    if (
      !window.confirm(
        `Kirim rekap ${from} sampai ${to} ke Google Sheets? Baris dengan tanggal yang sama akan diperbarui.`
      )
    ) {
      return;
    }
    els.syncSheets.disabled = true;
    const label = els.syncSheets.textContent;
    els.syncSheets.textContent = 'Mengirim…';
    try {
      const data = await api(
        `/api/admin/sync-sheets?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        { method: 'POST' }
      );
      toast(data.message || `${data.synced || 0} baris disinkronkan.`, 'success');
    } catch (error) {
      fail(error);
    } finally {
      els.syncSheets.disabled = false;
      els.syncSheets.textContent = label;
    }
  });

  /* ------------------------------ Karyawan ---------------------------- */

  async function loadEmployees() {
    try {
      const data = await api('/api/admin/employees');
      state.employees = data.employees;
      renderEmployees();
    } catch (error) {
      fail(error);
    }
  }

  function renderEmployees() {
    const tbody = els.employeeBody;
    tbody.textContent = '';

    if (!state.employees.length) {
      const tr = el('tr');
      const td = el('td', 'empty-state', 'Belum ada karyawan. Tambahkan karyawan pertama.');
      td.colSpan = 6;
      tr.append(td);
      tbody.append(tr);
      return;
    }

    for (const employee of state.employees) {
      const tr = el('tr');

      const nameCell = el('td', 'emp-cell');
      nameCell.append(el('strong', null, employee.name));
      nameCell.append(el('span', null, employee.active ? 'Akun aktif' : 'Akun nonaktif'));
      tr.append(nameCell);

      tr.append(el('td', null, employee.nip));
      if (employee.email) {
        const emailCell = el('td', 'emp-email', employee.email);
        tr.append(emailCell);
      } else {
        tr.append(el('td', 'muted', '—'));
      }

      const statusCell = el('td');
      statusCell.append(
        el(
          'span',
          `badge-sm ${employee.active ? 'success' : 'neutral'}`,
          employee.active ? 'Aktif' : 'Nonaktif'
        )
      );
      tr.append(statusCell);

      tr.append(el('td', null, String(employee.attendance_count)));

      const actionCell = el('td');
      const actions = el('div', 'action-group');
      const edit = el('button', 'btn btn-ghost btn-sm', 'Edit');
      edit.addEventListener('click', () => openEmployeeModal(employee));
      const toggle = el('button', 'btn btn-ghost btn-sm', employee.active ? 'Nonaktifkan' : 'Aktifkan');
      toggle.addEventListener('click', () => toggleEmployee(employee));
      actions.append(edit, toggle);
      actionCell.append(actions);
      tr.append(actionCell);

      tbody.append(tr);
    }
  }

  function openEmployeeModal(employee) {
    const editing = Boolean(employee);
    els.employeeFormError.classList.add('hidden');
    els.employeeForm.reset();
    els.employeeId.value = editing ? employee.id : '';
    els.employeeNip.value = editing ? employee.nip : '';
    els.employeeNip.disabled = editing;
    els.employeeName.value = editing ? employee.name : '';
    els.employeeEmail.value = editing ? employee.email || '' : '';
    els.employeePin.value = '';
    els.employeePin.required = !editing;
    els.employeeActive.checked = editing ? Boolean(employee.active) : true;
    els.activeRow.classList.toggle('hidden', !editing);
    els.pinHint.textContent = editing ? '(kosongkan jika tidak diubah)' : '';
    els.employeeModalEyebrow.textContent = editing ? 'Ubah karyawan' : 'Karyawan baru';
    els.employeeModalTitle.textContent = editing ? 'Edit karyawan' : 'Tambah karyawan';
    els.employeeSave.textContent = editing ? 'Simpan perubahan' : 'Tambah karyawan';

    els.employeeModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    (editing ? els.employeeName : els.employeeNip).focus();
  }

  function closeEmployeeModal() {
    els.employeeModal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  els.addEmployee.addEventListener('click', () => openEmployeeModal(null));
  els.employeeModalClose.addEventListener('click', closeEmployeeModal);
  els.employeeCancel.addEventListener('click', closeEmployeeModal);
  els.employeeModal.addEventListener('click', (event) => {
    if (event.target === els.employeeModal) closeEmployeeModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.employeeModal.classList.contains('hidden')) {
      closeEmployeeModal();
    }
  });

  els.employeeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.employeeFormError.classList.add('hidden');
    const id = els.employeeId.value;
    const name = els.employeeName.value.trim();
    const nip = els.employeeNip.value.trim();
    const email = els.employeeEmail.value.trim();
    const pin = els.employeePin.value.trim();

    if (!name) {
      showEmployeeError('Nama wajib diisi.');
      return;
    }
    if (!id && !nip) {
      showEmployeeError('NIP wajib diisi.');
      return;
    }
    if (!id && !pin) {
      showEmployeeError('PIN wajib diisi untuk karyawan baru.');
      return;
    }

    els.employeeSave.disabled = true;
    els.employeeSave.textContent = 'Menyimpan…';
    try {
      if (id) {
        const body = { name, email, active: els.employeeActive.checked };
        if (pin) body.pin = pin;
        await api(`/api/admin/employees/${id}`, { method: 'PUT', body });
        toast('Data karyawan diperbarui.', 'success');
      } else {
        await api('/api/admin/employees', { method: 'POST', body: { nip, name, email, pin } });
        toast('Karyawan baru berhasil ditambahkan.', 'success');
      }
      closeEmployeeModal();
      await loadEmployees();
    } catch (error) {
      if (error.status === 401) {
        showLogin();
      } else {
        showEmployeeError(error.message);
      }
    } finally {
      els.employeeSave.disabled = false;
      els.employeeSave.textContent = id ? 'Simpan perubahan' : 'Tambah karyawan';
    }
  });

  function showEmployeeError(message) {
    els.employeeFormError.textContent = message;
    els.employeeFormError.classList.remove('hidden');
  }

  async function toggleEmployee(employee) {
    try {
      await api(`/api/admin/employees/${employee.id}`, {
        method: 'PUT',
        body: { active: !employee.active },
      });
      toast(employee.active ? 'Akun dinonaktifkan.' : 'Akun diaktifkan.', 'success');
      await loadEmployees();
    } catch (error) {
      fail(error);
    }
  }

  /* ------------------------------ Akun admin -------------------------- */

  async function loadAdminUsers() {
    try {
      const data = await api('/api/admin/users');
      state.adminUsers = data.users;
      renderAdminUsers(data.currentId);
    } catch (error) {
      fail(error);
    }
  }

  function renderAdminUsers(currentId) {
    const tbody = els.adminUserBody;
    tbody.textContent = '';

    if (!state.adminUsers.length) {
      const tr = el('tr');
      const td = el('td', 'empty-state', 'Belum ada akun admin.');
      td.colSpan = 5;
      tr.append(td);
      tbody.append(tr);
      return;
    }

    for (const user of state.adminUsers) {
      const tr = el('tr');

      const nameCell = el('td', 'emp-cell');
      nameCell.append(el('strong', null, user.name));
      nameCell.append(el('span', null, user.id === currentId ? 'Akun Anda' : 'Akun admin'));
      tr.append(nameCell);

      tr.append(el('td', null, user.username));

      const roleCell = el('td');
      roleCell.append(
        el(
          'span',
          `badge-sm ${user.role === 'superadmin' ? 'warn' : 'neutral'}`,
          user.role === 'superadmin' ? 'Superadmin' : 'Admin'
        )
      );
      tr.append(roleCell);

      const statusCell = el('td');
      statusCell.append(
        el('span', `badge-sm ${user.active ? 'success' : 'neutral'}`, user.active ? 'Aktif' : 'Nonaktif')
      );
      tr.append(statusCell);

      const actionCell = el('td');
      const actions = el('div', 'action-group');
      const edit = el('button', 'btn btn-ghost btn-sm', 'Edit');
      edit.addEventListener('click', () => openAdminUserModal(user));
      actions.append(edit);

      if (user.id !== currentId) {
        const toggle = el('button', 'btn btn-ghost btn-sm', user.active ? 'Nonaktifkan' : 'Aktifkan');
        toggle.addEventListener('click', () => toggleAdminUser(user));
        const remove = el('button', 'btn btn-ghost btn-sm', 'Hapus');
        remove.addEventListener('click', () => deleteAdminUser(user));
        actions.append(toggle, remove);
      }
      actionCell.append(actions);
      tr.append(actionCell);

      tbody.append(tr);
    }

    els.adminUserCount.textContent = `${state.adminUsers.length} akun admin`;
  }

  function openAdminUserModal(user) {
    const editing = Boolean(user);
    const isSelf = editing && user.id === state.admin.id;

    els.adminUserForm.reset();
    els.adminUserFormError.classList.add('hidden');
    els.adminUserId.value = editing ? user.id : '';
    els.adminUserUsername.value = editing ? user.username : '';
    els.adminUserUsername.disabled = editing;
    els.adminUserName.value = editing ? user.name : '';
    els.adminUserRole.value = editing ? user.role : 'admin';
    els.adminUserRole.disabled = isSelf;
    els.adminUserPassword.value = '';
    els.adminUserPassword.required = !editing;
    els.adminUserActive.checked = editing ? Boolean(user.active) : true;
    els.adminUserActiveRow.classList.toggle('hidden', !editing || isSelf);
    els.adminUserPinHint.textContent = editing ? '(kosongkan jika tidak diubah)' : '';
    els.adminUserModalEyebrow.textContent = editing ? 'Ubah akun' : 'Akun baru';
    els.adminUserModalTitle.textContent = editing ? 'Edit akun admin' : 'Tambah admin';
    els.adminUserSave.textContent = editing ? 'Simpan perubahan' : 'Tambah admin';

    els.adminUserModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    (editing ? els.adminUserName : els.adminUserUsername).focus();
  }

  function closeAdminUserModal() {
    els.adminUserModal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  els.addAdminUser.addEventListener('click', () => openAdminUserModal(null));
  els.adminUserModalClose.addEventListener('click', closeAdminUserModal);
  els.adminUserCancel.addEventListener('click', closeAdminUserModal);
  els.adminUserModal.addEventListener('click', (event) => {
    if (event.target === els.adminUserModal) closeAdminUserModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.adminUserModal.classList.contains('hidden')) {
      closeAdminUserModal();
    }
  });

  els.adminUserForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.adminUserFormError.classList.add('hidden');

    const id = els.adminUserId.value;
    const username = els.adminUserUsername.value.trim().toLowerCase();
    const name = els.adminUserName.value.trim();
    const role = els.adminUserRole.value;
    const password = els.adminUserPassword.value;

    if (!id && !/^[a-z0-9._-]{3,24}$/.test(username)) {
      showAdminUserError('Nama pengguna harus 3-24 karakter (huruf kecil, angka, titik, garis bawah, strip).');
      return;
    }
    if (name.length < 2) {
      showAdminUserError('Nama wajib diisi.');
      return;
    }
    if (!id && password.length < 8) {
      showAdminUserError('Kata sandi minimal 8 karakter.');
      return;
    }
    if (id && password && password.length < 8) {
      showAdminUserError('Kata sandi baru minimal 8 karakter.');
      return;
    }

    els.adminUserSave.disabled = true;
    els.adminUserSave.textContent = 'Menyimpan…';
    try {
      if (id) {
        const body = { name, role, active: els.adminUserActive.checked };
        if (password) body.password = password;
        const data = await api(`/api/admin/users/${id}`, { method: 'PUT', body });
        if (data.user.id === state.admin.id) {
          state.admin = data.user;
          els.adminIdentity.textContent = state.admin.name;
        }
        toast('Akun admin diperbarui.', 'success');
      } else {
        await api('/api/admin/users', { method: 'POST', body: { username, name, role, password } });
        toast('Akun admin baru berhasil ditambahkan.', 'success');
      }
      closeAdminUserModal();
      await loadAdminUsers();
    } catch (error) {
      if (error.status === 401) {
        showLogin();
      } else {
        showAdminUserError(error.message);
      }
    } finally {
      els.adminUserSave.disabled = false;
      els.adminUserSave.textContent = id ? 'Simpan perubahan' : 'Tambah admin';
    }
  });

  function showAdminUserError(message) {
    els.adminUserFormError.textContent = message;
    els.adminUserFormError.classList.remove('hidden');
  }

  async function toggleAdminUser(user) {
    try {
      await api(`/api/admin/users/${user.id}`, {
        method: 'PUT',
        body: { active: !user.active },
      });
      toast(user.active ? 'Akun admin dinonaktifkan.' : 'Akun admin diaktifkan.', 'success');
      await loadAdminUsers();
    } catch (error) {
      fail(error);
    }
  }

  async function deleteAdminUser(user) {
    if (!window.confirm(`Hapus akun admin "${user.username}"? Tindakan ini tidak dapat dibatalkan.`)) {
      return;
    }
    try {
      const data = await api(`/api/admin/users/${user.id}`, { method: 'DELETE' });
      toast(data.message || 'Akun admin dihapus.', 'success');
      await loadAdminUsers();
    } catch (error) {
      fail(error);
    }
  }

  /* ------------------------------ Chat internal -------------------------- */
  let adminChatLastId = 0;
  let adminChatTimer = null;
  let adminPendingImage = '';
  let aPc=null, aLocal=null, aRemote=null, aCall=null, aPendingIce=[];
  const aSeenSignals = new Set();

  function aEsc(s){return String(s||'');}
  function aIsSignal(k){return typeof k==='string' && k.startsWith('call_');}
  function aJson(v){try{return JSON.parse(v||'');}catch{return null;}}
  function aScroll(){const w=document.getElementById('adminChatMessages'); if(w) w.scrollTop=w.scrollHeight;}

  function aRenderMessage(m){
    const wrap = document.getElementById('adminChatMessages'); if(!wrap) return;
    if (m.kind === 'call_ice') return;
    const es = wrap.querySelector('.empty-state'); if(es) es.remove();
    if (wrap.querySelector('[data-mid="'+m.id+'"]')) return;
    const mine = m.sender_role === 'admin';
    const row = el('div','chat-msg ' + (mine ? 'is-admin is-mine' : 'is-employee'));
    row.dataset.mid = String(m.id);
    const meta = el('div','chat-meta');
    meta.append(el('strong', null, m.sender_name || (mine ? 'Admin' : 'Karyawan')));
    meta.append(el('span', null, (m.created_at||'').replace('T',' ').slice(0,16)));
    const bubble = el('div','chat-bubble');
    if (m.kind === 'image' && m.attachment){
      if (m.body && m.body !== '[Gambar]') bubble.append(el('div','chat-text', m.body));
      const img = document.createElement('img'); img.src=m.attachment; img.alt='Gambar'; img.className='chat-image'; img.loading='lazy';
      img.addEventListener('click', ()=>window.open(m.attachment,'_blank'));
      bubble.append(img);
    } else if (aIsSignal(m.kind)) {
      bubble.append(el('span','chat-call-log', aCallLog(m)));
    } else {
      bubble.append(el('span', null, m.body||''));
    }
    row.append(meta,bubble); wrap.append(row);
  }

  function aCallLog(m){
    const mine = m.sender_role==='admin';
    const mode = (aJson(m.attachment)?.mode==='video') ? 'Video call' : 'Panggilan suara';
    if (m.kind==='call_offer') return mine?`📹 ${mode} dimulai`:`📞 ${mode} masuk`;
    if (m.kind==='call_answer') return '✅ Panggilan tersambung';
    if (m.kind==='call_reject') return '❌ Panggilan ditolak';
    if (m.kind==='call_end') return '📴 Panggilan berakhir';
    return '📞 Panggilan';
  }

  function aHandleItems(items, {initial=false}={}){
    const wrap=document.getElementById('adminChatMessages'); if(!wrap) return;
    if (!items || !items.length){ if(!initial && wrap.children.length===0) wrap.replaceChildren(el('p','empty-state','Belum ada pesan.')); return; }
    const wasNear = (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight) < 80;
    for(const m of items){ if(m.id>adminChatLastId) adminChatLastId=m.id; if(aIsSignal(m.kind)) aHandleSignal(m); aRenderMessage(m); }
    if (initial || wasNear) aScroll();
    if (state.tab === 'chat') window.__chatSeenId = adminChatLastId;
  }

  async function loadAdminChat({ append = false } = {}) {
    const wrap = document.getElementById('adminChatMessages');
    if (!wrap) return;
    try {
      const qs = append && adminChatLastId ? ('?since_id=' + encodeURIComponent(adminChatLastId)) : '';
      const data = await api('/api/admin/chat' + qs);
      const items = Array.isArray(data.items) ? data.items : [];
      if (!append) {
        adminChatLastId = 0; wrap.replaceChildren();
        if (!items.length) { wrap.replaceChildren(el('p','empty-state','Belum ada pesan. Balas pesan karyawan di sini.')); return; }
        aHandleItems(items,{initial:true});
      } else {
        aHandleItems(items,{initial:false});
      }
    } catch (err) {
      if (!append && wrap) wrap.replaceChildren(el('p', 'empty-state', err.message));
    }
  }

  async function aSendPayload(payload){
    const btn=document.getElementById('adminChatSend'); if(btn) btn.disabled=true;
    try{
      await api('/api/admin/chat',{method:'POST', body: payload});
      if(payload.kind==='image') aClearImage();
      const inp=document.getElementById('adminChatInput'); if(inp && (payload.kind==='text'||!payload.kind)) inp.value='';
      await loadAdminChat({append:true});
      window.__chatSeenId = adminChatLastId;
    }catch(err){ fail(err); }
    finally{ if(btn) btn.disabled=false; const inp=document.getElementById('adminChatInput'); if(inp) inp.focus(); }
  }

  async function sendAdminChat() {
    const input = document.getElementById('adminChatInput');
    const text = String((input && input.value) || '').trim();
    if (adminPendingImage){ await aSendPayload({kind:'image', body:text||'[Gambar]', attachment:adminPendingImage}); return; }
    if (!text) return;
    await aSendPayload({kind:'text', body:text});
  }

  function aClearImage(){ adminPendingImage=''; const i=document.getElementById('adminChatImageInput'); if(i) i.value=''; const p=document.getElementById('adminChatImagePreview'); if(p) p.classList.add('hidden'); const im=document.getElementById('adminChatImagePreviewImg'); if(im) im.src=''; }
  function aPickImage(file){
    if(!file) return; if(!file.type.startsWith('image/')){ fail(new Error('File harus berupa gambar.')); return; }
    const r=new FileReader(); r.onload=()=>{ const img=new Image(); img.onload=()=>{ const max=1280; let w=img.width,h=img.height; if(w>max||h>max){const sc=max/Math.max(w,h); w=Math.round(w*sc); h=Math.round(h*sc);} const c=document.createElement('canvas'); c.width=w; c.height=h; c.getContext('2d').drawImage(img,0,0,w,h); adminPendingImage=c.toDataURL('image/jpeg',0.78); const pv=document.getElementById('adminChatImagePreviewImg'); if(pv) pv.src=adminPendingImage; const box=document.getElementById('adminChatImagePreview'); if(box) box.classList.remove('hidden'); }; img.src=String(r.result||''); }; r.readAsDataURL(file);
  }

  // --- Admin WebRTC signaling via chat ---
  let aRtcConfigCache=null;
  async function aGetRtcConfig(){
    if(aRtcConfigCache) return aRtcConfigCache;
    try{ const d = await api('/api/admin/rtc-config'); if(d && Array.isArray(d.iceServers) && d.iceServers.length){ aRtcConfigCache={iceServers:d.iceServers}; return aRtcConfigCache; } }catch{}
    aRtcConfigCache={iceServers:[{urls:['stun:stun.l.google.com:19302','stun:stun1.l.google.com:19302']}]};
    return aRtcConfigCache;
  }
  async function aEnsurePeer(){
    if(aPc) return aPc;
    const cfg = await aGetRtcConfig();
    aPc = new RTCPeerConnection(cfg);
    aRemote = new MediaStream();
    const rv=document.getElementById('adminChatRemoteVideo'); if(rv) rv.srcObject=aRemote;
    aPc.ontrack=(ev)=>{ ev.streams[0]?.getTracks().forEach(t=>aRemote.addTrack(t)); };
    aPc.onicecandidate=(ev)=>{ if(ev.candidate && aCall){ api('/api/admin/chat',{method:'POST', body:{kind:'call_ice', body:'[ice]', attachment: JSON.stringify({callId:aCall.id,candidate:ev.candidate})}}).catch(()=>{}); } };
    aPc.onconnectionstatechange=()=>{ if(!aPc) return; if(aPc.connectionState==='connected') aSetCallStatus('Tersambung'); if(['disconnected','failed','closed'].includes(aPc.connectionState)) aEndCall(false); };
    return aPc;
  }
  async function aStartMedia(mode){
    aLocal = await navigator.mediaDevices.getUserMedia({audio:true, video: mode==='video'});
    const lv=document.getElementById('adminChatLocalVideo'); if(lv){ lv.srcObject=aLocal; lv.muted=true; lv.classList.toggle('hidden', mode!=='video'); }
    const peer = await aEnsurePeer();
    aLocal.getTracks().forEach(t=>peer.addTrack(t,aLocal));
  }
  function aSetCallStatus(t){ const n=document.getElementById('adminChatCallStatus'); if(n) n.textContent=t; }
  function aShowCallUI(show){ const n=document.getElementById('adminChatCallArea'); if(n) n.classList.toggle('hidden', !show); }
  async function aStartCall(mode){
    if(aCall){ alert('Panggilan sedang berlangsung.'); return; }
    try{
      aCall={id:'c'+Date.now()+Math.random().toString(16).slice(2), mode, incoming:false};
      aShowCallUI(true); aSetCallStatus('Memanggil karyawan...'); document.getElementById('adminChatCallAccept')?.classList.add('hidden');
      document.getElementById('adminChatCallName').textContent='Karyawan';
      await aStartMedia(mode);
      const peer = await aEnsurePeer(); const offer = await peer.createOffer(); await peer.setLocalDescription(offer);
      await api('/api/admin/chat',{method:'POST', body:{kind:'call_offer', body: mode==='video'?'[Video call]':'[Panggilan suara]', attachment: JSON.stringify({callId:aCall.id, mode, sdp:offer})}});
      loadAdminChat({append:true});
    }catch(e){ console.error(e); alert('Gagal memulai panggilan. Izinkan mikrofon/kamera.'); aEndCall(false); }
  }
  async function aAcceptCall(){
    if(!aCall || !aCall.incoming) return;
    try{
      document.getElementById('adminChatCallAccept')?.classList.add('hidden');
      aSetCallStatus('Menghubungkan...');
      await aStartMedia(aCall.mode);
      const peer = await aEnsurePeer();
      await peer.setRemoteDescription(new RTCSessionDescription(aCall.offer));
      for(const ice of aPendingIce){ try{ await peer.addIceCandidate(new RTCIceCandidate(ice)); }catch{} } aPendingIce=[];
      const answer = await peer.createAnswer(); await peer.setLocalDescription(answer);
      await api('/api/admin/chat',{method:'POST', body:{kind:'call_answer', body:'[Jawab]', attachment: JSON.stringify({callId:aCall.id, sdp:answer})}});
      loadAdminChat({append:true});
    }catch(e){ console.error(e); alert('Gagal menerima panggilan.'); aEndCall(true); }
  }
  function aEndCall(notify){
    if(notify && aCall){ api('/api/admin/chat',{method:'POST', body:{kind:'call_end', body:'[Akhiri]', attachment: JSON.stringify({callId:aCall.id})}}).catch(()=>{}); }
    if(aLocal){ aLocal.getTracks().forEach(t=>t.stop()); aLocal=null; }
    if(aRemote){ aRemote.getTracks().forEach(t=>t.stop()); aRemote=null; }
    if(aPc){ try{aPc.close();}catch{} aPc=null; }
    const rv=document.getElementById('adminChatRemoteVideo'); if(rv) rv.srcObject=null;
    const lv=document.getElementById('adminChatLocalVideo'); if(lv){ lv.srcObject=null; lv.classList.add('hidden'); }
    aCall=null; aPendingIce=[]; aShowCallUI(false); document.getElementById('adminChatCallAccept')?.classList.add('hidden');
  }
  function aHandleSignal(m){
    if(!aIsSignal(m.kind) || aSeenSignals.has(m.id)) return; aSeenSignals.add(m.id);
    const fromOther = m.sender_role !== 'admin';
    const payload = aJson(m.attachment) || {};
    if(m.kind==='call_offer' && fromOther){
      if(aCall) return;
      aCall={id:payload.callId, mode:payload.mode||'audio', incoming:true, offer:payload.sdp, from:m.sender_name||'Karyawan'};
      aShowCallUI(true); aSetCallStatus((aCall.mode==='video'?'Video call':'Panggilan suara')+' masuk...');
      document.getElementById('adminChatCallName').textContent = m.sender_name || 'Karyawan';
      document.getElementById('adminChatCallAccept')?.classList.remove('hidden');
      return;
    }
    if(!aCall || (payload.callId && aCall.id && payload.callId !== aCall.id)) {
      if((m.kind==='call_end'||m.kind==='call_reject') && aCall && payload.callId===aCall.id){ aSetCallStatus(m.kind==='call_reject'?'Panggilan ditolak':'Panggilan berakhir'); setTimeout(()=>aEndCall(false),800); }
      return;
    }
    if(m.kind==='call_answer' && fromOther && aPc && payload.sdp){
      aPc.setRemoteDescription(new RTCSessionDescription(payload.sdp)).then(async()=>{ for(const ice of aPendingIce){ try{ await aPc.addIceCandidate(new RTCIceCandidate(ice)); }catch{} } aPendingIce=[]; aSetCallStatus('Tersambung'); }).catch(console.error);
      return;
    }
    if(m.kind==='call_ice' && fromOther && payload.candidate){
      if(aPc && aPc.remoteDescription) aPc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(()=>{}); else aPendingIce.push(payload.candidate);
      return;
    }
    if((m.kind==='call_end'||m.kind==='call_reject') && fromOther){ aSetCallStatus(m.kind==='call_reject'?'Panggilan ditolak':'Panggilan berakhir'); setTimeout(()=>aEndCall(false),800); }
  }

  function startAdminChat() {
    stopAdminChat();
    loadAdminChat({ append: false });
    adminChatTimer = setInterval(() => loadAdminChat({ append: true }), 4000);
  }
  function stopAdminChat() { if (adminChatTimer) { clearInterval(adminChatTimer); adminChatTimer = null; } }

  // bind chat controls
  const _f = document.getElementById('adminChatForm');
  if (_f && !_f.__bound) { _f.__bound = true; _f.addEventListener('submit', (e) => { e.preventDefault(); sendAdminChat(); }); }
  const _r = document.getElementById('refreshChat');
  if (_r && !_r.__bound) { _r.__bound = true; _r.addEventListener('click', () => loadAdminChat({ append: false })); }
  const _att = document.getElementById('adminChatAttachBtn');
  if (_att && !_att.__bound) { _att.__bound = true; _att.addEventListener('click', () => document.getElementById('adminChatImageInput')?.click()); }
  const _img = document.getElementById('adminChatImageInput');
  if (_img && !_img.__bound) { _img.__bound = true; _img.addEventListener('change', () => aPickImage(_img.files && _img.files[0])); }
  const _ic = document.getElementById('adminChatImageCancel');
  if (_ic && !_ic.__bound) { _ic.__bound = true; _ic.addEventListener('click', aClearImage); }
  const _ca = document.getElementById('adminChatCallAudio');
  if (_ca && !_ca.__bound) { _ca.__bound = true; _ca.addEventListener('click', () => aStartCall('audio')); }
  const _cv = document.getElementById('adminChatCallVideo');
  if (_cv && !_cv.__bound) { _cv.__bound = true; _cv.addEventListener('click', () => aStartCall('video')); }
  const _acc = document.getElementById('adminChatCallAccept');
  if (_acc && !_acc.__bound) { _acc.__bound = true; _acc.addEventListener('click', aAcceptCall); }
  const _hang = document.getElementById('adminChatCallHangup');
  if (_hang && !_hang.__bound) { _hang.__bound = true; _hang.addEventListener('click', () => { if(aCall && aCall.incoming && !aPc){ api('/api/admin/chat',{method:'POST', body:{kind:'call_reject', body:'[Tolak]', attachment: JSON.stringify({callId:aCall.id})}}).catch(()=>{}); aEndCall(false);} else { aEndCall(true); } }); }

  /* ------------------------------ Badge pending (sinkron karyawan-admin) -------------------------- */

  async function refreshPendingBadges() {
    try {
      const [l, o, c] = await Promise.all([
        api('/api/admin/leaves?status=pending'),
        api('/api/admin/overtime?status=pending'),
        api('/api/admin/chat'),
      ]);
      const set = (id, n) => { const eln = document.getElementById(id); if(!eln) return; eln.textContent = String(n); eln.classList.toggle('hidden', n <= 0); };
      set('badgeLeaves', (l.items||[]).length);
      set('badgeOvertime', (o.items||[]).length);
      // chat badge: new employee messages since seen (ignore signaling)
      const msgs = (c.items||[]);
      const last = msgs.length ? msgs[msgs.length-1].id : 0;
      if (!window.__chatSeenIdInit) { window.__chatSeenId = last; window.__chatSeenIdInit = true; }
      if (state.tab !== 'chat') {
        const n = msgs.filter(m => m.sender_role === 'employee' && m.kind !== 'image' ? true : true).filter(m => m.sender_role === 'employee' && !(String(m.kind||'').startsWith('call_')) && m.id > (window.__chatSeenId||0)).length;
        set('badgeChat', n);
      } else {
        window.__chatSeenId = last;
        set('badgeChat', 0);
      }
    } catch { /* abaikan */ }
  }

  /* ------------------------------ Layanan: Cuti/Lembur -------------------------- */

  function statusBadge(status) {
    const map = { pending:['warn','Menunggu'], approved:['success','Disetujui'], rejected:['danger','Ditolak'] };
    const [kind,text] = map[status] || ['neutral', status || '-'];
    const node = el('span', 'badge-sm ' + kind, text);
    return node;
  }

  function formatDayLong(day) {
    if (!day) return '-';
    return new Intl.DateTimeFormat('id-ID', { weekday:'long', day:'numeric', month:'short', year:'numeric', timeZone:'UTC' }).format(new Date(day + 'T00:00:00Z'));
  }
  function dayRange(a,b){ if(!a) return '-'; if(!b||a===b) return formatDayLong(a); return formatDayLong(a)+' s/d '+formatDayLong(b); }
  function rupiah(n){ return new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(Number(n)||0); }
  function periodLabel(p){ if(!/^\d{4}-\d{2}$/.test(String(p||''))) return p||'-'; return new Intl.DateTimeFormat('id-ID',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(p+'-01T00:00:00Z')); }

  function empCell(name,nip){
    const td = el('td','emp-cell');
    td.append(el('strong',null,name||'-'));
    td.append(el('span',null, nip ? ('NIP '+nip) : ''));
    return td;
  }

  function actionButtons(status, onApprove, onReject){
    const wrap = el('div','action-group');
    const a = el('button','action-btn', status==='approved'?'Disetujui':'Setujui');
    a.type='button'; a.disabled = status==='approved'; a.addEventListener('click', onApprove);
    const r = el('button','action-btn danger', status==='rejected'?'Ditolak':'Tolak');
    r.type='button'; r.disabled = status==='rejected'; r.addEventListener('click', onReject);
    wrap.append(a,r); return wrap;
  }

  async function updateRequest(kind, id, status){
    const note = window.prompt('Catatan admin (opsional):', '') ?? '';
    if (note === null) return;
    try {
      await api('/api/admin/' + kind + '/' + id, { method:'PUT', body:{ status, admin_note: note.trim() } });
      toast('Status diperbarui.', 'success');
      if (kind==='leaves') loadLeaves(); else if (kind==='overtime') loadOvertime();
      refreshPendingBadges();
    } catch (err) { fail(err); }
  }

  const LEAVE_TYPES = { annual:'Cuti tahunan', sick:'Sakit', permission:'Izin', other:'Lainnya' };

  async function loadLeaves(){
    const status = (els.leaveFilter && els.leaveFilter.value) || 'all';
    const qs = status && status !== 'all' ? ('?status=' + encodeURIComponent(status)) : '';
    try {
      const data = await api('/api/admin/leaves' + qs);
      state.leaves = data.items || [];
      renderLeaves();
    } catch (err) { fail(err); }
  }
  function renderLeaves(){
    const tbody = els.leaveBody; tbody.textContent='';
    if(!state.leaves.length){ const tr=el('tr'); const td=el('td','empty-state','Belum ada pengajuan cuti.'); td.colSpan=7; tr.append(td); tbody.append(tr); return; }
    for(const item of state.leaves){
      const tr = el('tr');
      tr.append(empCell(item.employee_name,item.employee_nip));
      tr.append(el('td',null, LEAVE_TYPES[item.type]||item.type||'-'));
      tr.append(el('td',null, dayRange(item.start_day,item.end_day)));
      tr.append(el('td',null, item.reason||'-'));
      const st=el('td'); st.append(statusBadge(item.status)); tr.append(st);
      tr.append(el('td',null, item.admin_note||'-'));
      const act=el('td'); act.append(actionButtons(item.status, ()=>updateRequest('leaves',item.id,'approved'), ()=>updateRequest('leaves',item.id,'rejected'))); tr.append(act);
      tbody.append(tr);
    }
  }
  if (els.refreshLeaves) els.refreshLeaves.addEventListener('click', loadLeaves);
  if (els.leaveFilter) els.leaveFilter.addEventListener('change', loadLeaves);

  async function loadOvertime(){
    const status = (els.overtimeFilter && els.overtimeFilter.value) || 'all';
    const qs = status && status !== 'all' ? ('?status=' + encodeURIComponent(status)) : '';
    try {
      const data = await api('/api/admin/overtime' + qs);
      state.overtime = data.items || [];
      renderOvertime();
    } catch (err) { fail(err); }
  }
  function renderOvertime(){
    const tbody = els.overtimeBody; tbody.textContent='';
    if(!state.overtime.length){ const tr=el('tr'); const td=el('td','empty-state','Belum ada pengajuan lembur.'); td.colSpan=7; tr.append(td); tbody.append(tr); return; }
    for(const item of state.overtime){
      const tr = el('tr');
      tr.append(empCell(item.employee_name,item.employee_nip));
      tr.append(el('td',null, formatDayLong(item.day)));
      tr.append(el('td',null, (item.start_time||'-') + ' - ' + (item.end_time||'-')));
      tr.append(el('td',null, item.reason||'-'));
      const st=el('td'); st.append(statusBadge(item.status)); tr.append(st);
      tr.append(el('td',null, item.admin_note||'-'));
      const act=el('td'); act.append(actionButtons(item.status, ()=>updateRequest('overtime',item.id,'approved'), ()=>updateRequest('overtime',item.id,'rejected'))); tr.append(act);
      tbody.append(tr);
    }
  }
  if (els.refreshOvertime) els.refreshOvertime.addEventListener('click', loadOvertime);
  if (els.overtimeFilter) els.overtimeFilter.addEventListener('change', loadOvertime);

  /* ------------------------------ Sosial media ----------------------- */

  const SOCIAL_FIELDS = {
    instagram: 'socialInstagram',
    tiktok: 'socialTiktok',
    facebook: 'socialFacebook',
    threads: 'socialThreads',
    x: 'socialX',
    youtube: 'socialYoutube',
    linkedin: 'socialLinkedin',
    whatsapp: 'socialWhatsapp',
    telegram: 'socialTelegram',
  };

  async function loadSocial(force = false){
    if (!force && state.socialLoaded && Date.now() - state.socialAt < 60 * 1000) return;
    try {
      const data = await api('/api/admin/social');
      state.social = data.items || [];
      state.socialAt = Date.now();
      state.socialLoaded = true;
      for (const id of Object.values(SOCIAL_FIELDS)) {
        if (els[id]) els[id].value = '';
      }
      for (const item of state.social) {
        const id = SOCIAL_FIELDS[item.key];
        if (id && els[id]) els[id].value = item.url || '';
      }
    } catch (err) { fail(err); }
  }

  if (els.socialForm) {
    els.socialForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const payload = {};
      for (const [key, id] of Object.entries(SOCIAL_FIELDS)) {
        if (els[id]) payload[key] = els[id].value.trim();
      }
      els.saveSocial.disabled = true;
      els.saveSocial.textContent = 'Menyimpan.';
      try {
        const data = await api('/api/admin/social', { method: 'PUT', body: payload });
        state.social = data.items || [];
        state.socialAt = Date.now();
        state.socialLoaded = true;
        toast('Akun sosial media disimpan.', 'success');
      } catch (err) {
        fail(err);
      } finally {
        els.saveSocial.disabled = false;
        els.saveSocial.textContent = 'Simpan akun';
      }
    });
  }

  /* ------------------------------ Slip gaji -------------------------- */

  async function loadPayslips(){
    const period = (els.payslipPeriodFilter && els.payslipPeriodFilter.value) || '';
    const q = period ? ('?period=' + encodeURIComponent(period)) : '';
    try {
      const data = await api('/api/admin/payslips' + q);
      state.payslips = data.items || [];
      renderPayslips();
    } catch (err) { fail(err); }
  }
  function renderPayslips(){
    const tbody = els.payslipBody; tbody.textContent='';
    if(!state.payslips.length){ const tr=el('tr'); const td=el('td','empty-state','Belum ada slip gaji.'); td.colSpan=9; tr.append(td); tbody.append(tr); return; }
    for(const item of state.payslips){
      const tr = el('tr');
      tr.append(empCell(item.employee_name,item.employee_nip));
      tr.append(el('td',null, periodLabel(item.period)));
      tr.append(el('td',null, rupiah(item.base_salary)));
      tr.append(el('td',null, rupiah(item.allowances)));
      tr.append(el('td',null, rupiah(item.overtime_pay)));
      tr.append(el('td',null, rupiah(item.deductions)));
      tr.append(el('td',null, rupiah(item.net_salary)));
      const st=el('td'); st.append(el('span','badge-sm ' + (item.published ? 'success':'neutral'), item.published ? 'Dipublikasikan':'Draft')); tr.append(st);
      const act=el('td'); const wrap=el('div','action-group');
      const edit=el('button','action-btn','Edit'); edit.type='button'; edit.addEventListener('click', ()=>openPayslipModal(item));
      const del=el('button','action-btn danger','Hapus'); del.type='button'; del.addEventListener('click', ()=>deletePayslip(item));
      wrap.append(edit,del); act.append(wrap); tr.append(act);
      tbody.append(tr);
    }
  }

  function ensurePayslipModal(){
    if ($('#payslipModal')) return;
    const modal = el('div','modal hidden'); modal.id='payslipModal'; modal.setAttribute('role','dialog'); modal.setAttribute('aria-modal','true');
    modal.innerHTML = `
      <div class="modal-card" style="width:min(520px,100%)">
        <header class="modal-head">
          <div><p class="eyebrow">Slip gaji</p><h2 id="payslipModalTitle">Tambah slip gaji</h2></div>
          <button id="payslipModalClose" class="icon-btn" aria-label="Tutup" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </header>
        <form id="payslipForm">
          <input type="hidden" id="payslipId">
          <div class="form-grid">
            <label class="field"><span>Karyawan</span><select id="payslipEmployee" required></select></label>
            <label class="field"><span>Periode</span><input id="payslipPeriod" type="month" required></label>
            <label class="field"><span>Gaji pokok</span><input id="payslipBase" type="number" min="0" step="1000" value="0" required></label>
            <label class="field"><span>Tunjangan</span><input id="payslipAllow" type="number" min="0" step="1000" value="0"></label>
            <label class="field"><span>Upah lembur</span><input id="payslipOver" type="number" min="0" step="1000" value="0"></label>
            <label class="field"><span>Potongan</span><input id="payslipDeduct" type="number" min="0" step="1000" value="0"></label>
          </div>
          <label class="field"><span>Catatan</span><textarea id="payslipNote" rows="2" maxlength="500" placeholder="Opsional"></textarea></label>
          <label class="checkbox-row"><input type="checkbox" id="payslipPublished" checked> Publikasikan ke karyawan</label>
          <p id="payslipFormError" class="form-error hidden" role="alert"></p>
          <div class="modal-actions">
            <button type="button" id="payslipCancel" class="btn btn-ghost">Batal</button>
            <button type="submit" id="payslipSave" class="btn btn-primary">Simpan</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(modal);
    $('#payslipModalClose').addEventListener('click', closePayslipModal);
    $('#payslipCancel').addEventListener('click', closePayslipModal);
    modal.addEventListener('click', (e)=>{ if(e.target===modal) closePayslipModal(); });
    $('#payslipForm').addEventListener('submit', savePayslip);
  }

  function closePayslipModal(){ const m=$('#payslipModal'); if(m) m.classList.add('hidden'); document.body.style.overflow=''; }
  function openPayslipModal(item){
    ensurePayslipModal();
    const sel = $('#payslipEmployee'); sel.innerHTML='';
    const list = (state.employees && state.employees.length ? state.employees : []);
    if(!list.length){ const opt=document.createElement('option'); opt.value=''; opt.textContent='Muat data karyawan dulu...'; sel.appendChild(opt); }
    for(const emp of list){ const opt=document.createElement('option'); opt.value=String(emp.id); opt.textContent=emp.name + ' ('+emp.nip+')'; sel.appendChild(opt); }
    $('#payslipId').value = item ? item.id : '';
    $('#payslipModalTitle').textContent = item ? 'Edit slip gaji' : 'Tambah slip gaji';
    $('#payslipEmployee').value = item ? String(item.employee_id) : (list[0] ? String(list[0].id) : '');
    $('#payslipEmployee').disabled = !!item;
    $('#payslipPeriod').value = item ? item.period : (new Date().toISOString().slice(0,7));
    $('#payslipPeriod').disabled = !!item;
    $('#payslipBase').value = item ? item.base_salary : 0;
    $('#payslipAllow').value = item ? item.allowances : 0;
    $('#payslipOver').value = item ? item.overtime_pay : 0;
    $('#payslipDeduct').value = item ? item.deductions : 0;
    $('#payslipNote').value = item ? (item.note||'') : '';
    $('#payslipPublished').checked = item ? !!item.published : true;
    const err = $('#payslipFormError'); if (err) err.classList.add('hidden');
    $('#payslipModal').classList.remove('hidden'); document.body.style.overflow='hidden';
  }

  async function savePayslip(e){
    e.preventDefault();
    const id = $('#payslipId').value;
    const err = $('#payslipFormError'); err.classList.add('hidden');
    const body = {
      employee_id: Number($('#payslipEmployee').value),
      period: $('#payslipPeriod').value,
      base_salary: Number($('#payslipBase').value||0),
      allowances: Number($('#payslipAllow').value||0),
      overtime_pay: Number($('#payslipOver').value||0),
      deductions: Number($('#payslipDeduct').value||0),
      note: $('#payslipNote').value.trim(),
      published: $('#payslipPublished').checked ? 1 : 0,
    };
    const saveBtn = $('#payslipSave');
    saveBtn.disabled = true;
    try {
      if (id) await api('/api/admin/payslips/' + id, { method:'PUT', body });
      else await api('/api/admin/payslips', { method:'POST', body });
      toast('Slip gaji disimpan.', 'success');
      closePayslipModal();
      loadPayslips();
    } catch (ex) {
      err.textContent = ex.message; err.classList.remove('hidden');
    } finally { saveBtn.disabled = false; }
  }

  async function deletePayslip(item){
    if(!window.confirm('Hapus slip gaji ' + periodLabel(item.period) + ' untuk ' + (item.employee_name||'karyawan ini') + '?')) return;
    try { await api('/api/admin/payslips/' + item.id, { method:'DELETE' }); toast('Slip gaji dihapus.','success'); loadPayslips(); }
    catch(err){ fail(err); }
  }

  if (els.refreshPayslips) els.refreshPayslips.addEventListener('click', loadPayslips);
  if (els.payslipPeriodFilter) els.payslipPeriodFilter.addEventListener('change', loadPayslips);
  if (els.addPayslip) els.addPayslip.addEventListener('click', async ()=>{ if(!state.employees.length){ try{ await loadEmployees(); }catch{} } openPayslipModal(null); });

  /* ------------------------------ Pengaturan -------------------------- */

  async function loadOffice() {
    try {
      const data = await api('/api/admin/office');
      state.office = data.office;
      fillOfficeForm(data.office);
    } catch (error) {
      fail(error);
    }
  }

  function fillOfficeForm(office) {
    els.officeNameInput.value = office.name;
    els.officeLat.value = office.lat;
    els.officeLng.value = office.lng;
    els.officeRadius.value = office.radius_m;
    els.workStart.value = office.work_start;
    els.workEnd.value = office.work_end;

    if (![...els.officeTz.options].some((option) => option.value === office.timezone)) {
      const option = el('option', null, office.timezone);
      option.value = office.timezone;
      els.officeTz.append(option);
    }
    els.officeTz.value = office.timezone;
  }

  els.officeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.saveOffice.disabled = true;
    els.saveOffice.textContent = 'Menyimpan…';
    try {
      const data = await api('/api/admin/office', {
        method: 'PUT',
        body: {
          name: els.officeNameInput.value.trim(),
          lat: Number(els.officeLat.value),
          lng: Number(els.officeLng.value),
          radius_m: Number(els.officeRadius.value),
          timezone: els.officeTz.value,
          work_start: els.workStart.value,
          work_end: els.workEnd.value,
        },
      });
      state.office = data.office;
      toast('Pengaturan kantor disimpan.', 'success');
    } catch (error) {
      fail(error);
    } finally {
      els.saveOffice.disabled = false;
      els.saveOffice.textContent = 'Simpan pengaturan';
    }
  });

  els.useMyLocation.addEventListener('click', () => {
    if (!navigator.geolocation) {
      toast('Browser tidak mendukung GPS.', 'error');
      return;
    }
    els.useMyLocation.disabled = true;
    els.useMyLocation.textContent = 'Mengambil lokasi…';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        els.officeLat.value = Number(pos.coords.latitude).toFixed(6);
        els.officeLng.value = Number(pos.coords.longitude).toFixed(6);
        toast('Koordinat diisi dari lokasi Anda. Jangan lupa simpan.', 'success');
        els.useMyLocation.disabled = false;
        els.useMyLocation.textContent = 'Gunakan lokasi saya';
      },
      (error) => {
        const message =
          error.code === 1
            ? 'Akses lokasi ditolak. Izinkan lokasi pada browser.'
            : 'Gagal mengambil lokasi. Coba lagi.';
        toast(message, 'error');
        els.useMyLocation.disabled = false;
        els.useMyLocation.textContent = 'Gunakan lokasi saya';
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  });

  /* ------------------------------ Init -------------------------------- */

  (async () => {
    try {
      const data = await api('/api/admin/me');
      state.admin = data.admin;
      state.mustChangePassword = Boolean(data.must_change_password);
      enterAdmin();
    } catch {
      showLogin();
      els.username.focus();
    }
  })();
})();
