'use strict';

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const state = {
    tab: 'attendance',
    office: null,
    employees: [],
    attendance: null,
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
    if (tab === 'employees') loadEmployees();
    if (tab === 'settings') loadOffice();
    if (tab === 'users') loadAdminUsers();
  }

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
      td.colSpan = 5;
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
        const body = { name, active: els.employeeActive.checked };
        if (pin) body.pin = pin;
        await api(`/api/admin/employees/${id}`, { method: 'PUT', body });
        toast('Data karyawan diperbarui.', 'success');
      } else {
        await api('/api/admin/employees', { method: 'POST', body: { nip, name, pin } });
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
