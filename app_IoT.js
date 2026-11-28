// =========================================================================
// 0. การตั้งค่าการเชื่อมต่อ Supabase (นำค่าจริงจาก Project Settings -> API มาใส่)
// =========================================================================
const MY_SUPABASE_URL = "https://suyiheuqkudblavgcasr.supabase.co";
const MY_SUPABASE_KEY = "sb_publishable_Qdno9vmc5QT0JwrC2sGRbQ_0hEg94aO";

// สถานะระบบและการเชื่อมต่อ
let isLiveMode = false;
let supabaseClient = null;
let currentActuatorState = 0;
let autoSendTimer = null;
let countdownTimer = null;
let countdownSec = 5;
let sbClient = null;


// ฐานข้อมูลจำลองในหน่วยความจำ (ทำงานอัตโนมัติเมื่อยังไม่ได้ต่อ Supabase)
let greenhousesList = [];
let devicesList = [];
let sensorLogsList = [];
let actuatorLogsList = [];

// เริ่มต้นทำงานเมื่อโหลดหน้าเว็บเสร็จ
window.addEventListener('DOMContentLoaded', async () => {
  updateTelemetryLabels();
  updatePwmPreview();

  // ตรวจสอบว่ามีการใส่ URL และ Key จริงแล้วหรือยัง
  if (
    MY_SUPABASE_URL &&
    MY_SUPABASE_KEY &&
    MY_SUPABASE_URL.startsWith("https://") &&
    !MY_SUPABASE_URL.includes("xxxx")
  ) {
    try {
      supabaseClient = window.supabase.createClient(MY_SUPABASE_URL, MY_SUPABASE_KEY);
      const { error } = await supabaseClient.from('greenhouses').select('*').limit(1);
      if (error) throw error;

      isLiveMode = true;
      updateModeUI(true);
      appendNetworkLog('INIT', '/rest/v1/system', '200 OK', { mode: 'Supabase Live Mode (Connected)' });
    } catch (err) {
      console.error('Supabase connection failed:', err);
      isLiveMode = false;
      supabaseClient = null;
      updateModeUI(false);
      appendNetworkLog('INIT', '/rest/v1/system', '400 Error', { error: err.message, fallback: 'Demo Mode' });
    }
  } else {
    updateModeUI(false);
    appendNetworkLog('INIT', '/rest/v1/system', '200 OK', { mode: 'Demo Mode (Local Memory)' });
  }

  await refreshAllData();
});

// =========================================================================
// 1. Navbar, Modal & Status UI Helpers
// =========================================================================
function toggleMobileMenu() {
  const menu = document.getElementById('mobileMenu');
  if (menu) menu.classList.toggle('hidden');
}

function showModalElement(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  modal.style.removeProperty('display');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function hideModalElement(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  modal.style.removeProperty('display');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function openAdminModal() { showModalElement('adminModal'); }
function closeAdminModal() { hideModalElement('adminModal'); }
function handleAdminLogin(e) {
  e.preventDefault();
  const user = document.getElementById('adminUser')?.value.trim() || 'Admin';
  closeAdminModal();
  showBanner(`✅ เข้าสู่ระบบผู้ดูแล (${user}) เรียบร้อยแล้ว`, 'success');
}

function showSqlModal() { showModalElement('sqlModal'); }
function closeSqlModal() { hideModalElement('sqlModal'); }
function copySqlCode() {
  const text = document.getElementById('sqlCodeContent')?.textContent || '';
  navigator.clipboard?.writeText(text).catch(() => {});
  const statusEl = document.getElementById('copySqlStatus');
  if (statusEl) {
    statusEl.textContent = '✅ คัดลอกคำสั่ง SQL ลงคลิปบอร์ดแล้ว!';
    setTimeout(() => { statusEl.textContent = ''; }, 3000);
  }
}

function openRequireGreenhouseModal() { showModalElement('modalRequireGreenhouse'); }
function closeRequireGreenhouseModal() { hideModalElement('modalRequireGreenhouse'); }
function goToAddGreenhouseFromAlert() {
  closeRequireGreenhouseModal();
  openMasterModal('greenhouse');
}

function openMasterModal(type, preselectGhId = null) {
  if (type === 'device') {
    if (greenhousesList.length === 0) {
      openRequireGreenhouseModal();
      return;
    }
    const ghSelect = document.getElementById('devGreenhouseId');
    if (ghSelect && preselectGhId) {
      ghSelect.value = preselectGhId;
    }
  }
  showModalElement(type === 'greenhouse' ? 'modalAddGreenhouse' : 'modalAddDevice');
}

function closeMasterModal(type) {
  hideModalElement(type === 'greenhouse' ? 'modalAddGreenhouse' : 'modalAddDevice');
}

function updateModeUI(live) {
  const topDot = document.getElementById('topModeDot');
  const topLabel = document.getElementById('topModeLabel');
  if (!topDot || !topLabel) return;

  if (live) {
    topDot.className = 'w-2 h-2 rounded-full bg-emerald-400 pulse-dot';
    topLabel.textContent = 'Supabase Live Mode (เชื่อมต่อฐานข้อมูลจริง)';
  } else {
    topDot.className = 'w-2 h-2 rounded-full bg-amber-300';
    topLabel.textContent = 'Demo Mode (ข้อมูลจำลองในเครื่อง)';
  }
}

function showBanner(msg, type) {
  const banner = document.getElementById('statusBanner');
  const text = document.getElementById('statusBannerText');
  if (!banner || !text) return;

  text.textContent = msg;
  banner.className = 'mt-4 px-4 py-2.5 rounded-xl border text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2 ';
  if (type === 'success') banner.className += 'bg-emerald-50 border-emerald-200 text-emerald-800';
  else if (type === 'error') banner.className += 'bg-rose-50 border-rose-200 text-rose-800';
  else if (type === 'info') banner.className += 'bg-sky-50 border-sky-200 text-sky-800';
  else banner.className += 'bg-amber-50 border-amber-200 text-amber-800';
}

// =========================================================================
// 2. Step 1: เพิ่มข้อมูล Master Data (greenhouses & devices)
// =========================================================================
async function handleAddGreenhouse(e) {
  e.preventDefault();
  const payload = {
    name: document.getElementById('ghName').value.trim(),
    crop_type: document.getElementById('ghCrop').value.trim(),
    area_sqm: parseFloat(document.getElementById('ghArea').value),
    status: document.getElementById('ghStatus').value
  };

  if (isLiveMode) {
    const { data, error } = await supabaseClient.from('greenhouses').insert([payload]).select();
    if (error) {
      showBanner(`❌ เพิ่มโรงเรือนไม่สำเร็จ: ${error.message}`, 'error');
      appendNetworkLog('POST', '/rest/v1/greenhouses', '400 Error', { error: error.message });
      return;
    }
    appendNetworkLog('POST', '/rest/v1/greenhouses', '201 Created', data[0]);
  } else {
    const newId = greenhousesList.length ? Math.max(...greenhousesList.map(g => g.greenhouse_id)) + 1 : 1;
    const newRow = { greenhouse_id: newId, ...payload };
    greenhousesList.push(newRow);
    appendNetworkLog('POST', '/rest/v1/greenhouses', '201 Created', newRow);
  }

  document.getElementById('formGreenhouse').reset();
  closeMasterModal('greenhouse');
  showBanner(`✅ เพิ่มโรงเรือน "${payload.name}" สำเร็จ!`, 'success');
  await refreshAllData();
}

async function handleAddDevice(e) {
  e.preventDefault();
  const payload = {
    greenhouse_id: parseInt(document.getElementById('devGreenhouseId').value, 10),
    device_name: document.getElementById('devName').value.trim(),
    device_type: document.getElementById('devType').value,
    gpio_pin: document.getElementById('devPin').value.trim()
  };

  if (isLiveMode) {
    const { data, error } = await supabaseClient.from('devices').insert([payload]).select();
    if (error) {
      showBanner(`❌ เพิ่มอุปกรณ์ไม่สำเร็จ: ${error.message}`, 'error');
      appendNetworkLog('POST', '/rest/v1/devices', '400 Error', { error: error.message });
      return;
    }
    appendNetworkLog('POST', '/rest/v1/devices', '201 Created', data[0]);
  } else {
    const newId = devicesList.length ? Math.max(...devicesList.map(d => d.device_id)) + 1 : 1;
    const newRow = { device_id: newId, ...payload };
    devicesList.push(newRow);
    appendNetworkLog('POST', '/rest/v1/devices', '201 Created', newRow);
  }

  document.getElementById('formDevice').reset();
  closeMasterModal('device');
  showBanner(`✅ ติดตั้งอุปกรณ์ "${payload.device_name}" (${payload.device_type}) สำเร็จ!`, 'success');
  await refreshAllData();
}

function renderMasterUI() {
  document.getElementById('statTotalGh').textContent = `${greenhousesList.length} แห่ง`;
  document.getElementById('statTotalDev').textContent = `${devicesList.length} ตัว`;
  document.getElementById('statSensors').textContent = `${devicesList.filter(d => d.device_type === 'sensor').length} ตัว`;
  document.getElementById('statActuators').textContent = `${devicesList.filter(d => d.device_type === 'actuator').length} ตัว`;

  const summaryEl = document.getElementById('recordCountSummary');
  if (summaryEl) {
    summaryEl.textContent = `${greenhousesList.length} โรงเรือน • ${devicesList.length} อุปกรณ์`;
  }

  const ghSelect = document.getElementById('devGreenhouseId');
  if (ghSelect) {
    ghSelect.innerHTML = greenhousesList
      .map(gh => `<option value="${gh.greenhouse_id}">#${gh.greenhouse_id} ${gh.name} (${gh.crop_type})</option>`)
      .join('');
  }

  const grid = document.getElementById('greenhouseCardsGrid');
  if (!grid) return;

  if (greenhousesList.length === 0) {
    grid.className = 'block';
    grid.innerHTML = `
      <div class="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/50 py-12 px-4 text-center">
        <div class="w-12 h-12 rounded-2xl bg-brand-green/10 text-brand-green text-2xl font-bold mx-auto flex items-center justify-center mb-3">
          +
        </div>
        <h3 class="text-base font-semibold text-slate-700">ยังไม่มีข้อมูลโรงเรือนในระบบ</h3>
        <p class="text-xs sm:text-sm text-slate-500 mt-1 mb-4">เริ่มต้นใช้งานโดยการเพิ่มโรงเรือนแห่งแรกของคุณ</p>
        <button type="button" onclick="openMasterModal('greenhouse')"
          class="px-4 py-2 rounded-xl bg-brand-green hover:bg-brand-green/90 text-white text-xs sm:text-sm font-medium shadow-sm transition">
          + เพิ่มโรงเรือนแรก
        </button>
      </div>
    `;
    return;
  }

  grid.className = 'grid grid-cols-1 md:grid-cols-2 gap-5';
  grid.innerHTML = greenhousesList.map(gh => {
    const ghDevices = devicesList.filter(d => d.greenhouse_id === gh.greenhouse_id);
    const isActive = gh.status === 'กำลังใช้งาน';
    const statusBadge = isActive
      ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-brand-green">● ${gh.status}</span>`
      : `<span class="px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">● ${gh.status}</span>`;

    const deviceChips = ghDevices.length
      ? ghDevices.map(d => {
          const isSensor = d.device_type === 'sensor';
          const chipStyle = isSensor
            ? 'bg-sky-50 text-sky-800 border-sky-200'
            : 'bg-amber-50 text-amber-800 border-amber-200';
          const icon = isSensor ? '📡' : '⚡';
          return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-mono ${chipStyle}">
            <span>${icon}</span>
            <strong>${d.device_name}</strong>
            <span class="text-[11px] opacity-75">(${d.gpio_pin})</span>
          </span>`;
        }).join('')
      : `<span class="text-xs text-slate-400 italic">ยังไม่มีอุปกรณ์ติดตั้งในโรงเรือนนี้</span>`;

    return `
      <div class="rounded-2xl border border-slate-200 bg-slate-50/50 hover:bg-white hover:shadow-md transition p-5 flex flex-col justify-between">
        <div>
          <div class="flex items-start justify-between gap-2 mb-3">
            <div>
              <span class="font-mono text-xs font-semibold text-slate-400">GREENHOUSE #${gh.greenhouse_id}</span>
              <h3 class="text-lg font-bold text-slate-800">${gh.name}</h3>
            </div>
            ${statusBadge}
          </div>

          <div class="flex flex-wrap gap-4 text-xs text-slate-600 mb-4 pb-3 border-b border-slate-200/80">
            <span>ชนิดพืช: <strong class="text-slate-800">${gh.crop_type}</strong></span>
            <span>พื้นที่: <strong class="text-slate-800">${gh.area_sqm} ตร.ม.</strong></span>
          </div>

          <div>
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-semibold text-slate-500">อุปกรณ์ที่ติดตั้ง (${ghDevices.length})</span>
              <button type="button" onclick="openMasterModal('device', ${gh.greenhouse_id})"
                class="text-xs font-medium text-brand-green hover:underline">
                + เพิ่มอุปกรณ์ในโรงเรือนนี้
              </button>
            </div>
            <div class="flex flex-wrap gap-1.5">
              ${deviceChips}
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// =========================================================================
// 3. Step 2 & 3: ซิงค์ Dropdown และส่งค่าเซนเซอร์ / คำสั่งควบคุม
// =========================================================================
function syncSimulationSelectors() {
  const ghSelect = document.getElementById('simGhSelect');
  const sensorSelect = document.getElementById('simSensorSelect');
  const actuatorSelect = document.getElementById('simActuatorSelect');
  if (!ghSelect || !sensorSelect || !actuatorSelect) return;

  if (!greenhousesList.length) {
    ghSelect.innerHTML = '<option value="">— ยังไม่มีข้อมูลโรงเรือน —</option>';
    sensorSelect.innerHTML = '<option value="">— ยังไม่มีเซนเซอร์ —</option>';
    actuatorSelect.innerHTML = '<option value="">— ยังไม่มีอุปกรณ์ควบคุม (Actuator) —</option>';
    return;
  }

  const prevGh = ghSelect.value;
  ghSelect.innerHTML = greenhousesList
    .map(gh => `<option value="${gh.greenhouse_id}">#${gh.greenhouse_id} ${gh.name}</option>`)
    .join('');
  if (prevGh && greenhousesList.some(g => String(g.greenhouse_id) === String(prevGh))) {
    ghSelect.value = prevGh;
  }

  syncSensorDeviceDropdown();
}

function syncSensorDeviceDropdown() {
  const ghId = parseInt(document.getElementById('simGhSelect')?.value, 10);
  const sensorSelect = document.getElementById('simSensorSelect');
  const actuatorSelect = document.getElementById('simActuatorSelect');
  if (!sensorSelect || !actuatorSelect) return;

  const sensors = devicesList.filter(d => d.greenhouse_id === ghId && d.device_type === 'sensor');
  sensorSelect.innerHTML = sensors.length
    ? sensors.map(d => `<option value="${d.device_id}">#${d.device_id} ${d.device_name} (${d.gpio_pin})</option>`).join('')
    : '<option value="">— ไม่มีเซนเซอร์ในโรงเรือนนี้ —</option>';

  const actuators = devicesList.filter(d => d.greenhouse_id === ghId && d.device_type === 'actuator');
  actuatorSelect.innerHTML = actuators.length
    ? actuators.map(d => `<option value="${d.device_id}">#${d.device_id} ${d.device_name} (${d.gpio_pin})</option>`).join('')
    : '<option value="">— ไม่มีอุปกรณ์ควบคุมในโรงเรือนนี้ —</option>';
}

function updateTelemetryLabels() {
  const temp = parseFloat(document.getElementById('sliderTemp')?.value || 0).toFixed(1);
  const hum = parseFloat(document.getElementById('sliderHumidity')?.value || 0).toFixed(1);
  const ldr = parseInt(document.getElementById('sliderLdr')?.value || 0, 10);
  const vr = parseInt(document.getElementById('sliderVr')?.value || 0, 10);

  document.getElementById('valTempBadge').textContent = `${temp} °C`;
  document.getElementById('valHumidityBadge').textContent = `${hum} %`;
  document.getElementById('valLdrBadge').textContent = `${ldr}`;
  document.getElementById('valVrBadge').textContent = `${vr}`;
}

function randomizeSensorValues() {
  document.getElementById('sliderTemp').value = (22 + Math.random() * 14).toFixed(1);
  document.getElementById('sliderHumidity').value = (45 + Math.random() * 40).toFixed(1);
  document.getElementById('sliderLdr').value = Math.floor(Math.random() * 4096);
  document.getElementById('sliderVr').value = Math.floor(Math.random() * 4096);
  updateTelemetryLabels();
}

function toggleAutoSendSensor(enabled) {
  const badge = document.getElementById('autoSendCountdown');
  if (autoSendTimer) {
    clearInterval(autoSendTimer);
    clearInterval(countdownTimer);
    autoSendTimer = null;
    countdownTimer = null;
  }

  if (enabled) {
    if (badge) {
      badge.classList.remove('hidden');
      countdownSec = 5;
      badge.textContent = `${countdownSec}s`;
    }

    countdownTimer = setInterval(() => {
      countdownSec--;
      if (countdownSec <= 0) countdownSec = 5;
      if (badge) badge.textContent = `${countdownSec}s`;
    }, 1000);

    autoSendTimer = setInterval(() => {
      randomizeSensorValues();
      handleSendSensorLog(true);
    }, 5000);
  } else {
    if (badge) badge.classList.add('hidden');
  }
}

async function handleSendSensorLog(isAuto = false) {
  const deviceId = parseInt(document.getElementById('simSensorSelect')?.value, 10);
  if (!deviceId) {
    if (!isAuto) alert('กรุณาสร้างโรงเรือนและเพิ่มอุปกรณ์ประเภท sensor ก่อนส่งค่าครับ');
    return;
  }

  const payload = {
    device_id: deviceId,
    temperature: parseFloat(document.getElementById('sliderTemp').value),
    humidity: parseFloat(document.getElementById('sliderHumidity').value),
    ldr_value: parseInt(document.getElementById('sliderLdr').value, 10),
    vr_value: parseInt(document.getElementById('sliderVr').value, 10)
  };

  if (isLiveMode) {
    const { data, error } = await supabaseClient.from('sensor_logs').insert([payload]).select();
    if (error) {
      showBanner(`❌ ส่งค่าเซนเซอร์ไม่สำเร็จ: ${error.message}`, 'error');
      appendNetworkLog('POST', '/rest/v1/sensor_logs', '400 Error', { error: error.message });
      return;
    }
    appendNetworkLog('POST', '/rest/v1/sensor_logs', '201 Created', data[0]);
  } else {
    const newId = sensorLogsList.length ? Math.max(...sensorLogsList.map(s => s.log_id)) + 1 : 1;
    const newRow = { log_id: newId, ...payload, recorded_at: new Date().toISOString() };
    sensorLogsList.unshift(newRow);
    appendNetworkLog('POST', '/rest/v1/sensor_logs', '201 Created', newRow);
  }

  await refreshLogsOnly();
}

function setActuatorState(state) {
  currentActuatorState = state === 1 ? 1 : 0;
  const btnOff = document.getElementById('btnStateOff');
  const btnOn = document.getElementById('btnStateOn');

  if (currentActuatorState === 1) {
    btnOn.className = 'py-2.5 px-4 rounded-xl bg-brand-green hover:bg-brand-green/90 text-white text-xs sm:text-sm font-semibold shadow-sm transition';
    btnOff.className = 'py-2.5 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold transition';
    if (parseInt(document.getElementById('sliderPwm').value, 10) === 0) {
      document.getElementById('sliderPwm').value = 200;
    }
  } else {
    btnOff.className = 'py-2.5 px-4 rounded-xl bg-brand-green hover:bg-brand-green/90 text-white text-xs sm:text-sm font-semibold shadow-sm transition';
    btnOn.className = 'py-2.5 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold transition';
    document.getElementById('sliderPwm').value = 0;
  }
  updatePwmPreview();
}

function updatePwmPreview() {
  const pwm = parseInt(document.getElementById('sliderPwm')?.value || 0, 10);
  const pct = Math.round((pwm / 255) * 100);
  document.getElementById('valPwmBadge').textContent = `${pwm} / 255`;
  document.getElementById('pwmBulbText').textContent = `ความสว่างหลอดไฟจำลอง: ${pct}%`;

  const bulb = document.getElementById('pwmBulbIndicator');
  if (!bulb) return;
  if (pwm > 0) {
    bulb.style.backgroundColor = '#f59e0b';
    bulb.style.boxShadow = `0 0 ${Math.max(4, Math.round(pct / 8))}px rgba(245, 158, 11, 0.85)`;
  } else {
    bulb.style.backgroundColor = '#cbd5e1';
    bulb.style.boxShadow = 'none';
  }
}

async function handleSendActuatorLog() {
  const deviceId = parseInt(document.getElementById('simActuatorSelect')?.value, 10);
  if (!deviceId) {
    alert('กรุณาเพิ่มอุปกรณ์ประเภท actuator ในโรงเรือนนี้ก่อนสั่งงานครับ');
    return;
  }

  const modeEl = document.querySelector('input[name="controlMode"]:checked');
  const payload = {
    device_id: deviceId,
    state: currentActuatorState,
    pwm_brightness: parseInt(document.getElementById('sliderPwm').value, 10),
    control_mode: modeEl ? modeEl.value : 'MANUAL'
  };

  if (isLiveMode) {
    const { data, error } = await supabaseClient.from('actuator_logs').insert([payload]).select();
    if (error) {
      showBanner(`❌ บันทึกคำสั่งควบคุมไม่สำเร็จ: ${error.message}`, 'error');
      appendNetworkLog('POST', '/rest/v1/actuator_logs', '400 Error', { error: error.message });
      return;
    }
    appendNetworkLog('POST', '/rest/v1/actuator_logs', '201 Created', data[0]);
  } else {
    const newId = actuatorLogsList.length ? Math.max(...actuatorLogsList.map(a => a.actuator_logID)) + 1 : 1;
    const newRow = { actuator_logID: newId, ...payload, changed_at: new Date().toISOString() };
    actuatorLogsList.unshift(newRow);
    appendNetworkLog('POST', '/rest/v1/actuator_logs', '201 Created', newRow);
  }

  await refreshLogsOnly();
}

// =========================================================================
// 4. Step 4: โหลดและแสดงผลข้อมูลในตารางทั้งหมด (GET / SELECT)
// =========================================================================
async function refreshAllData() {
  if (isLiveMode) {
    const [ghRes, devRes] = await Promise.all([
      supabaseClient.from('greenhouses').select('*').order('greenhouse_id', { ascending: true }),
      supabaseClient.from('devices').select('*').order('device_id', { ascending: true })
    ]);
    if (!ghRes.error) greenhousesList = ghRes.data || [];
    if (!devRes.error) devicesList = devRes.data || [];
  }

  renderMasterUI();
  syncSimulationSelectors();
  await refreshLogsOnly();
}

// รองรับทั้งชื่อฟังก์ชันเก่าและใหม่เผื่อมีการเรียกจากปุ่มใน HTML
async function refreshLatestLogs() {
  await refreshAllData();
}

async function refreshLogsOnly() {
  if (isLiveMode) {
    const [sRes, aRes] = await Promise.all([
      supabaseClient.from('sensor_logs').select('*').order('log_id', { ascending: false }).limit(10),
      supabaseClient.from('actuator_logs').select('*').order('actuator_logID', { ascending: false }).limit(10)
    ]);
    if (!sRes.error) sensorLogsList = sRes.data || [];
    if (!aRes.error) actuatorLogsList = aRes.data || [];
    appendNetworkLog('GET', '/rest/v1/sensor_logs?select=*&order=log_id.desc&limit=10', '200 OK', { returned_rows: sensorLogsList.length });
  }

  renderLogsTables();
}

function formatThaiTime(isoString) {
  if (!isoString) return '-';
  return new Date(isoString).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function renderLogsTables() {
  const sensorTbody = document.getElementById('sensorLogsTbody');
  const actuatorTbody = document.getElementById('actuatorLogsTbody');
  const sensorBadge = document.getElementById('sensorLogsCountBadge');
  const actuatorBadge = document.getElementById('actuatorLogsCountBadge');

  const sRows = [...sensorLogsList].sort((a, b) => (b.log_id || 0) - (a.log_id || 0)).slice(0, 10);
  const aRows = [...actuatorLogsList].sort((a, b) => (b.actuator_logID || 0) - (a.actuator_logID || 0)).slice(0, 10);

  if (sensorBadge) sensorBadge.textContent = `${sRows.length} rows`;
  if (actuatorBadge) actuatorBadge.textContent = `${aRows.length} rows`;

  if (sensorTbody) {
    if (!sRows.length) {
      sensorTbody.innerHTML = '<tr><td colspan="6" class="py-8 px-4 text-center text-xs text-slate-400">ยังไม่มีข้อมูล sensor_logs ในระบบ</td></tr>';
    } else {
      sensorTbody.innerHTML = sRows.map(row => {
        const dev = devicesList.find(d => d.device_id === row.device_id);
        return `
          <tr class="hover:bg-slate-50 transition">
            <td class="py-2.5 px-3 font-mono text-xs text-slate-500">#${row.log_id}</td>
            <td class="py-2.5 px-3 font-medium text-slate-800">${dev ? dev.device_name : 'Device'} <span class="font-mono text-xs text-slate-400">(#${row.device_id})</span></td>
            <td class="py-2.5 px-3 font-mono font-bold text-brand-green">${Number(row.temperature).toFixed(1)}°C</td>
            <td class="py-2.5 px-3 font-mono font-bold text-brand-navy">${Number(row.humidity).toFixed(1)}%</td>
            <td class="py-2.5 px-3 font-mono text-xs text-slate-600">${row.ldr_value} / ${row.vr_value}</td>
            <td class="py-2.5 px-3 font-mono text-xs text-slate-400">${formatThaiTime(row.recorded_at)}</td>
          </tr>
        `;
      }).join('');
    }
  }

  if (actuatorTbody) {
    if (!aRows.length) {
      actuatorTbody.innerHTML = '<tr><td colspan="6" class="py-8 px-4 text-center text-xs text-slate-400">ยังไม่มีข้อมูล actuator_logs ในระบบ</td></tr>';
    } else {
      actuatorTbody.innerHTML = aRows.map(row => {
        const dev = devicesList.find(d => d.device_id === row.device_id);
        const statePill = Number(row.state) === 1
          ? '<span class="px-2 py-0.5 rounded-full bg-brand-green/15 text-brand-green font-mono text-xs font-bold">1 · ON</span>'
          : '<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-mono text-xs font-bold">0 · OFF</span>';
        return `
          <tr class="hover:bg-slate-50 transition">
            <td class="py-2.5 px-3 font-mono text-xs text-slate-500">#${row.actuator_logID}</td>
            <td class="py-2.5 px-3 font-medium text-slate-800">${dev ? dev.device_name : 'Device'} <span class="font-mono text-xs text-slate-400">(#${row.device_id})</span></td>
            <td class="py-2.5 px-3">${statePill}</td>
            <td class="py-2.5 px-3 font-mono font-bold text-brand-green">${row.pwm_brightness}</td>
            <td class="py-2.5 px-3 font-mono text-xs text-slate-600">${row.control_mode}</td>
            <td class="py-2.5 px-3 font-mono text-xs text-slate-400">${formatThaiTime(row.changed_at)}</td>
          </tr>
        `;
      }).join('');
    }
  }
}

// =========================================================================
// 5. REST API & Network Traffic Inspector
// =========================================================================
function appendNetworkLog(method, endpoint, statusText, payloadObj) {
  const consoleEl = document.getElementById('networkLogConsole');
  if (!consoleEl) return;

  if (consoleEl.querySelector('.text-slate-500')) {
    consoleEl.innerHTML = '';
  }

  const now = new Date().toLocaleTimeString('th-TH');
  const methodColor = method === 'POST' ? 'text-sky-400' : 'text-emerald-400';
  const isError = String(statusText).includes('400') || String(statusText).includes('Error');
  const badgeColor = isError
    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
    : 'bg-brand-green/40 text-emerald-300 border border-emerald-500/30';

  const entry = document.createElement('div');
  entry.className = 'pb-2.5 border-b border-white/10 last:border-b-0 last:pb-0';
  entry.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <span class="text-slate-400">[${now}]</span>
        <span class="font-bold ${methodColor}">${method}</span>
        <span class="text-slate-200">${endpoint}</span>
      </div>
      <span class="px-2 py-0.5 rounded text-[11px] font-bold ${badgeColor}">${statusText}</span>
    </div>
    <div class="text-slate-400 mt-1 break-all">Payload / Response: <span class="text-amber-200">${JSON.stringify(payloadObj)}</span></div>
  `;
  consoleEl.prepend(entry);
}

function clearNetworkInspector() {
  const consoleEl = document.getElementById('networkLogConsole');
  if (!consoleEl) return;
  consoleEl.innerHTML = '<div class="text-slate-500">// ล้างประวัติแล้ว รอรับคำสั่งส่ง-รับข้อมูลจากปุ่มด้านบน...</div>';
}
// =========================================================================
// 6. การโหลดข้อมูลแสดงผลในหน้า tables.html (4 ตารางเต็มรูปแบบ)
// =========================================================================
function formatDateTime(iso) {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('th-TH');
}

async function loadAllTables() {
  // ทำงานเฉพาะเมื่ออยู่ในหน้า tables.html (เช็กจากตาราง tbodyGh)
  const tbodyGh = document.getElementById('tbodyGh');
  if (!tbodyGh) return;

  const dot = document.getElementById('connDot');
  const status = document.getElementById('connStatus');

  try {
    if (!supabaseClient) {
      supabaseClient = window.supabase.createClient(MY_SUPABASE_URL, MY_SUPABASE_KEY);
    }

    const [ghRes, devRes, sRes, aRes] = await Promise.all([
      supabaseClient.from('greenhouses').select('*').order('greenhouse_id', { ascending: true }),
      supabaseClient.from('devices').select('*').order('device_id', { ascending: true }),
      supabaseClient.from('sensor_logs').select('*').order('log_id', { ascending: false }).limit(50),
      supabaseClient.from('actuator_logs').select('*').order('actuator_logID', { ascending: false }).limit(50)
    ]);

    if (ghRes.error) throw ghRes.error;
    if (devRes.error) throw devRes.error;
    if (sRes.error) throw sRes.error;
    if (aRes.error) throw aRes.error;

    if (dot) dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
    if (status) status.textContent = 'Supabase Live Mode (อัปเดตล่าสุด: ' + new Date().toLocaleTimeString('th-TH') + ')';

    const ghData = ghRes.data || [];
    const devData = devRes.data || [];
    const sData = sRes.data || [];
    const aData = aRes.data || [];

    // 1. greenhouses
    document.getElementById('countGh').textContent = `${ghData.length} rows`;
    tbodyGh.innerHTML = ghData.length
      ? ghData.map(g => `
          <tr class="hover:bg-slate-50">
            <td class="py-2.5 px-4 font-mono">#${g.greenhouse_id}</td>
            <td class="py-2.5 px-4 font-semibold text-slate-800">${g.name}</td>
            <td class="py-2.5 px-4">${g.crop_type}</td>
            <td class="py-2.5 px-4 font-mono">${g.area_sqm}</td>
            <td class="py-2.5 px-4">${g.status}</td>
            <td class="py-2.5 px-4 font-mono text-xs text-slate-400">${formatDateTime(g.created_at)}</td>
          </tr>`).join('')
      : '<tr><td colspan="6" class="py-6 text-center text-slate-400">ยังไม่มีข้อมูลในตาราง greenhouses</td></tr>';

    // 2. devices
    document.getElementById('countDev').textContent = `${devData.length} rows`;
    document.getElementById('tbodyDev').innerHTML = devData.length
      ? devData.map(d => `
          <tr class="hover:bg-slate-50">
            <td class="py-2.5 px-4 font-mono">#${d.device_id}</td>
            <td class="py-2.5 px-4 font-mono text-brand-green">#${d.greenhouse_id}</td>
            <td class="py-2.5 px-4 font-semibold text-slate-800">${d.device_name}</td>
            <td class="py-2.5 px-4 font-mono">${d.device_type}</td>
            <td class="py-2.5 px-4 font-mono">${d.gpio_pin}</td>
            <td class="py-2.5 px-4 font-mono text-xs text-slate-400">${d.installed_date || '-'}</td>
          </tr>`).join('')
      : '<tr><td colspan="6" class="py-6 text-center text-slate-400">ยังไม่มีข้อมูลในตาราง devices</td></tr>';

    // 3. sensor_logs
    document.getElementById('countSensor').textContent = `${sData.length} rows`;
    document.getElementById('tbodySensor').innerHTML = sData.length
      ? sData.map(s => `
          <tr class="hover:bg-slate-50">
            <td class="py-2.5 px-4 font-mono">#${s.log_id}</td>
            <td class="py-2.5 px-4 font-mono">#${s.device_id}</td>
            <td class="py-2.5 px-4 font-mono font-bold text-brand-green">${Number(s.temperature).toFixed(1)} °C</td>
            <td class="py-2.5 px-4 font-mono font-bold text-brand-navy">${Number(s.humidity).toFixed(1)} %</td>
            <td class="py-2.5 px-4 font-mono">${s.ldr_value}</td>
            <td class="py-2.5 px-4 font-mono">${s.vr_value}</td>
            <td class="py-2.5 px-4 font-mono text-xs text-slate-400">${formatDateTime(s.recorded_at)}</td>
          </tr>`).join('')
      : '<tr><td colspan="7" class="py-6 text-center text-slate-400">ยังไม่มีข้อมูลในตาราง sensor_logs</td></tr>';

    // 4. actuator_logs
    document.getElementById('countActuator').textContent = `${aData.length} rows`;
    document.getElementById('tbodyActuator').innerHTML = aData.length
      ? aData.map(a => `
          <tr class="hover:bg-slate-50">
            <td class="py-2.5 px-4 font-mono">#${a.actuator_logID}</td>
            <td class="py-2.5 px-4 font-mono">#${a.device_id}</td>
            <td class="py-2.5 px-4 font-mono font-bold">${a.state === 1 ? '1 (ON)' : '0 (OFF)'}</td>
            <td class="py-2.5 px-4 font-mono">${a.pwm_brightness}</td>
            <td class="py-2.5 px-4 font-mono">${a.control_mode}</td>
            <td class="py-2.5 px-4 font-mono text-xs text-slate-400">${formatDateTime(a.changed_at)}</td>
          </tr>`).join('')
      : '<tr><td colspan="6" class="py-6 text-center text-slate-400">ยังไม่มีข้อมูลในตาราง actuator_logs</td></tr>';

  } catch (err) {
    console.error('loadAllTables error:', err);
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-rose-400';
    if (status) status.textContent = 'เกิดข้อผิดพลาด: ' + err.message;
  }
}

window.addEventListener('DOMContentLoaded', loadAllTables);