import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { sign, verify } from 'hono/jwt';
import { createClient } from '@supabase/supabase-js';
import { computeWorkerPayroll, getMonthEndDateIso } from '../utils/payrollCalc.js';

// ---------------------------------------------------------------------------
// Phase 1 credentials (hardcoded per plan — change these anytime)
// ---------------------------------------------------------------------------
const ADMIN_CREDS = { username: 'admin', password: 'admin123' };

const SECRET = 'attendance-tracker-phase1-secret';
const SESSION_TTL = 12 * 60 * 60; // 12h
const BACKFILL_LIMIT_DAYS = 6; // Today + previous 6 days = 7 days total for Supervisor

export const LEAVE_TYPES = ['ml', 'annual', 'emergency', 'work_related', 'casual', 'unpaid', 'unspecified'];
export const LEAVE_LABELS = {
  ml: 'Medical Leave (ML)',
  annual: 'Annual Leave',
  emergency: 'Emergency Leave',
  work_related: 'Work-related',
  casual: 'Casual Leave',
  unpaid: 'Unpaid Leave',
  unspecified: 'Unspecified',
};

export const DEFAULT_COMPANIES = [
  { id: 'cmp_1', name: 'Jelnar Electrical/Creek', active: true, created_at: '2024-01-01T00:00:00Z' },
  { id: 'cmp_2', name: 'Experts Group/Sensoria', active: true, created_at: '2024-01-01T00:00:00Z' },
  { id: 'cmp_3', name: 'Nascon Camelia 515 Vilas', active: true, created_at: '2024-01-01T00:00:00Z' },
  { id: 'cmp_4', name: 'DURAT AL FAIHA', active: true, created_at: '2024-01-01T00:00:00Z' },
  { id: 'cmp_5', name: 'Small Scale Work', active: true, created_at: '2024-01-01T00:00:00Z' },
  { id: 'cmp_6', name: 'Man Power Supply', active: true, created_at: '2024-01-01T00:00:00Z' },
];

export async function getCompaniesList(sb) {
  try {
    const { data } = await sb.from('meta').select('value').eq('key', 'companies_list').single();
    if (data?.value) {
      const parsed = JSON.parse(data.value);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  try {
    await sb.from('meta').upsert({ key: 'companies_list', value: JSON.stringify(DEFAULT_COMPANIES) });
  } catch {}
  return DEFAULT_COMPANIES;
}

export async function saveCompaniesList(sb, list) {
  await sb.from('meta').upsert({ key: 'companies_list', value: JSON.stringify(list) });
}

// ---------------------------------------------------------------------------
export const app = new Hono();

app.onError((err, c) => {
  console.error('[Hono Server Error]:', err);
  return c.json({ error: err?.message || 'Internal server error' }, 500);
});

const FALLBACK_SUPABASE_URL = 'https://jkdnnaqwrbwmnllxkruw.supabase.co';
const FALLBACK_SUPABASE_KEY = 'sb_publishable_ks83OdXO8A6xuYlnCts6Fg_hIprek0J';

export function getEnv(c) {
  const env = c?.env || {};
  return {
    SUPABASE_URL: env.SUPABASE_URL || (typeof process !== 'undefined' ? process.env?.SUPABASE_URL : undefined) || FALLBACK_SUPABASE_URL,
    SUPABASE_KEY: env.SUPABASE_KEY || (typeof process !== 'undefined' ? process.env?.SUPABASE_KEY : undefined) || FALLBACK_SUPABASE_KEY,
    RESEND_API_KEY: env.RESEND_API_KEY || (typeof process !== 'undefined' ? process.env?.RESEND_API_KEY : undefined),
    RESEND_FROM: env.RESEND_FROM || (typeof process !== 'undefined' ? process.env?.RESEND_FROM : undefined) || 'WorkTrack Attendance <onboarding@resend.dev>',
    ASSETS: env.ASSETS,
  };
}

function getSupabase(cOrEnv) {
  const env = cOrEnv?.env ? getEnv(cOrEnv) : (cOrEnv?.SUPABASE_URL ? cOrEnv : getEnv(null));
  return createClient(env.SUPABASE_URL, env.SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// --- seed (safe to run repeatedly via meta marker) -------------------------
let seedPromise = null;
function ensureSeeded(sb) {
  if (!seedPromise) {
    seedPromise = checkAndSeed(sb).catch((e) => {
      seedPromise = null;
      throw e;
    });
  }
  return seedPromise;
}

const UAE_HOLIDAYS = [
  ['01-01', "New Year's Day"],
  ['03-20', "Isra'a Wal Mi'raj"],
  ['03-30', 'Eid Al Fitr (Day 1)'],
  ['03-31', 'Eid Al Fitr (Day 2)'],
  ['04-01', 'Eid Al Fitr (Day 3)'],
  ['06-05', 'Arafat Day (Haj)'],
  ['06-06', 'Eid Al Adha (Day 1)'],
  ['06-07', 'Eid Al Adha (Day 2)'],
  ['06-08', 'Eid Al Adha (Day 3)'],
  ['06-26', 'Al Hijra (Islamic New Year)'],
  ['09-04', "Prophet Muhammad's Birthday"],
  ['11-30', 'Commemoration Day'],
  ['12-02', 'UAE National Day'],
  ['12-03', 'UAE National Day (Day 2)'],
];

async function checkAndSeed(sb) {
  const { data: marker } = await sb.from('meta').select('value').eq('key', 'seed').single();
  if (!marker || marker.value !== 'v12') await seed(sb);
  await sb.from('supervisors').upsert({
    username: 'supervisor',
    password: 'supervisor123',
    name: 'Default Supervisor',
    email: null, phone: null,
    active: true,
    created_at: new Date().toISOString(),
  }, { onConflict: 'username', ignoreDuplicates: true });

  const { data: migMarker } = await sb.from('meta').select('value').eq('key', 'holidays_uae').single();
  if (!migMarker) {
    await sb.from('holidays').delete().neq('id', 0);
    const year = new Date().getUTCFullYear();
    const rows = UAE_HOLIDAYS.map(([md, name]) => ({
      date: `${year}-${md}`, name, type: 'government',
    }));
    await sb.from('holidays').upsert(rows, { onConflict: 'date', ignoreDuplicates: true });
    await sb.from('meta').upsert({ key: 'holidays_uae', value: 'v1' });
  }
}

const DEFAULT_DOBS = {
  W001: '1992-04-10',
  W002: '1994-07-15',
  W003: '1988-12-05',
  W004: '1985-09-22',
  W005: '1990-03-14',
  W006: '1987-11-08',
  W007: '1996-02-20',
  W008: '1993-08-12',
  W009: '1995-10-25',
  W010: '1989-06-18',
  W011: '1997-01-30',
  W012: '1991-09-04',
  W013: '1994-12-19',
  W014: '1998-05-07',
  W015: '1996-09-14',
  W016: '1990-11-23',
};

async function seed(sb) {
  const now = new Date().toISOString();
  const WORKERS = [
    { id: 'W001', name: 'Shahed Ahmed Siraj',          department: 'Ext. Manpower', type: 'contract', basic: 0, allowance: 0, otRate: 8.5,  dutyRateHr: 8.5,  designation: null, dob: '1992-04-10', rovMonth: 550, transportMonth: 300, otherExpHr: 3.66 },
    { id: 'W002', name: 'Ahmad Habib',                  department: 'Ext. Manpower', type: 'contract', basic: 0, allowance: 0, otRate: 8.5,  dutyRateHr: 8.5,  designation: null, dob: '1994-07-15', rovMonth: 550, transportMonth: 300, otherExpHr: 3.66 },
    { id: 'W003', name: 'Nascon Buse',                  department: 'Ext. Manpower', type: 'contract', basic: 0, allowance: 0, otRate: 15,   dutyRateHr: 15,   designation: null, dob: '1988-12-05', rovMonth: 550, transportMonth: 300, otherExpHr: 3.66 },
    { id: 'W004', name: 'Usaman Transport',             department: 'Ext. Manpower', type: 'contract', basic: 0, allowance: 0, otRate: 10,   dutyRateHr: 10,   designation: null, dob: '1985-09-22', rovMonth: 550, transportMonth: 300, otherExpHr: 3.66 },
    { id: 'W005', name: 'Sulthan Abdul Kadar',          department: 'Electrical',    type: 'company',  basic: 1500, allowance: 2000, otRate: 0, dutyRateHr: 0, designation: 'Electrical Engineer', doj: '2023-05-01', dob: '1990-03-14', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W006', name: 'Alli Radha',                   department: 'General',       type: 'company',  basic: 1300, allowance: 700,  otRate: 0, dutyRateHr: 0, designation: 'Owner', doj: '2022-01-27', dob: '1987-11-08', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W007', name: 'Prabakaran Selvarasu',         department: 'Electrical',    type: 'company',  basic: 600,  allowance: 300,  otRate: 0, dutyRateHr: 0, designation: 'Electrician Assistant', doj: '2023-06-16', dob: '1996-02-20', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W008', name: 'Ganagasabai Subramanian',      department: 'Plumbing',      type: 'company',  basic: 800,  allowance: 400,  otRate: 0, dutyRateHr: 0, designation: 'Plumber', doj: '2023-06-16', dob: '1993-08-12', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W009', name: 'Aravindran Rajendran',         department: 'Electrical',    type: 'company',  basic: 1000, allowance: 500,  otRate: 0, dutyRateHr: 0, designation: 'Electrician Assistant', doj: '2023-03-28', dob: '1995-10-25', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W010', name: 'Arulazhagan Goplakrishnan',    department: 'Masonry',       type: 'company',  basic: 1000, allowance: 600,  otRate: 0, dutyRateHr: 0, designation: 'Brick Layer', doj: '2022-05-14', dob: '1989-06-18', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W011', name: 'Rajiv Nallathampi',            department: 'Admin',         type: 'company',  basic: 600,  allowance: 300,  otRate: 0, dutyRateHr: 0, designation: 'Data Entry Clerk', doj: '2022-05-14', dob: '1997-01-30', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W012', name: 'Krishna Samy',                 department: 'HVAC',          type: 'company',  basic: 1300, allowance: 500,  otRate: 0, dutyRateHr: 0, designation: 'A/C Mechanic', doj: '2022-05-14', dob: '1991-09-04', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W013', name: 'Krishnarasu Kaliyaperumal',    department: 'Mechanical',    type: 'company',  basic: 900,  allowance: 300,  otRate: 0, dutyRateHr: 0, designation: 'Mechanic Assistant', doj: '2023-04-17', dob: '1994-12-19', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W014', name: 'Moorthy Krishnamoorthy',       department: 'General',       type: 'company',  basic: 600,  allowance: 300,  otRate: 0, dutyRateHr: 0, designation: null, dob: '1998-05-07', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W015', name: 'Muppudathi Periyasamy',        department: 'Tiling',        type: 'company',  basic: 800,  allowance: 500,  otRate: 0, dutyRateHr: 0, designation: 'Tile Layer Assistant', doj: '2023-12-03', dob: '1996-09-14', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
    { id: 'W016', name: 'Michael Kumarimannan',         department: 'Masonry',       type: 'company',  basic: 900,  allowance: 300,  otRate: 0, dutyRateHr: 0, designation: 'Brick Layer', doj: '2022-05-21', dob: '1990-11-23', rovMonth: 1050, transportMonth: 300, otherExpHr: 5.82 },
  ];

  await sb.from('attendance').delete().neq('worker_id', '');
  await sb.from('workers').delete().neq('id', '');

  for (const w of WORKERS) {
    const full = {
      id: w.id, name: w.name, department: w.department,
      daily_rate: 0, basic_salary: w.basic, allowance: w.allowance,
      ot_rate: w.otRate, designation: w.designation,
      active: true, created_at: now,
    };
    let { error } = await sb.from('workers').upsert(full, { onConflict: 'id' });
    if (error) {
      await sb.from('workers').upsert({
        id: w.id, name: w.name, department: w.department,
        daily_rate: 0, active: true, created_at: now,
      }, { onConflict: 'id' });
    }
    await sb.from('meta').upsert({
      key: `worker_extra:${w.id}`,
      value: JSON.stringify({
        worker_type: w.type,
        duty_rate_hr: w.dutyRateHr,
        basic_salary: w.basic,
        allowance: w.allowance,
        ot_rate: w.otRate,
        designation: w.designation || null,
        doj: w.doj || null,
        dob: w.dob || null,
        rov_monthly: w.rovMonth || 0,
        transport_monthly: w.transportMonth || 0,
        other_expense_hr: w.otherExpHr || 0,
        additional_allowance: w.additionalAllowance || 0,
      }),
    }, { onConflict: 'key' });
  }

  const WORK_HRS = 8;
  const LUNCH_HRS = 1;

  const pad = (n) => String(n).padStart(2, '0');
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const end = midnight.getTime();
  const start = end - 60 * 864e5;
  const attRows = [];
  const timeRows = [];

  function seedCalcWages(w, dutyHrs, otHrs, dateStr) {
    const [y, m] = dateStr.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const basic = w.basic || 0;
    const allow = w.allowance || 0;
    const isContract = w.type === 'contract';
    let hourlyRate, otRate;
    if (isContract) {
      const fixedRate = w.dutyRateHr || w.otRate || 0;
      hourlyRate = fixedRate;
      otRate = w.otRate || fixedRate;
    } else {
      hourlyRate = (basic + allow) > 0
        ? (basic + allow) / (daysInMonth * WORK_HRS)
        : 0;
      otRate = w.otRate || (basic > 0 ? basic / (daysInMonth * WORK_HRS) : 0);
    }
    return {
      dailyWage: Math.round(dutyHrs * hourlyRate * 100) / 100,
      overtimeWage: Math.round(otHrs * otRate * 100) / 100,
      hourlyRate: Math.round(hourlyRate * 100) / 100,
      otRate: Math.round(otRate * 100) / 100,
    };
  }

  for (let t = start; t < end; t += 864e5) {
    const d = new Date(t);
    const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    if (d.getUTCDay() === 0) continue;
    for (const w of WORKERS) {
      const r = Math.random();
      const inH = 7 + Math.floor(Math.random() * 2);
      const inM = Math.floor(Math.random() * 30);
      const timeIn = `${pad(inH)}:${pad(inM)}`;
      const ts = `${date}T${timeIn}:00Z`;

      if (r < 0.85) {
        const outH = w.type === 'contract'
          ? 15 + Math.floor(Math.random() * 7)
          : 17 + Math.floor(Math.random() * 5);
        const outM = Math.floor(Math.random() * 60);
        const timeOut = `${pad(Math.min(outH, 23))}:${pad(outM)}`;
        const totalHrs = (parseTimeToMins(timeOut) - parseTimeToMins(timeIn)) / 60;
        const netHrs = Math.max(0, totalHrs - LUNCH_HRS);
        const dutyHrs = Math.min(netHrs, WORK_HRS);
        const otHrs = Math.max(0, netHrs - WORK_HRS);
        const wages = seedCalcWages(w, dutyHrs, otHrs, date);
        const isLate = inH >= 10 || (inH === 9 && inM > 30);

        attRows.push({ worker_id: w.id, date, status: 'present', leave_type: null, notes: null, recorded_by: 'demo-data', recorded_at: ts, updated_at: ts, is_late: isLate });
        timeRows.push({
          key: `time:${w.id}:${date}`,
          value: JSON.stringify({
            time_in: timeIn,
            time_out: timeOut,
            total_hours: Math.round(totalHrs * 100) / 100,
            lunch_hours: LUNCH_HRS,
            duty_hours: Math.round(dutyHrs * 100) / 100,
            overtime_hours: Math.round(otHrs * 100) / 100,
            daily_wage: wages.dailyWage,
            overtime_wage: wages.overtimeWage,
          }),
        });
      } else {
        const lr = Math.random();
        const lt =
          lr < 0.25 ? 'ml' : lr < 0.45 ? 'annual' : lr < 0.60 ? 'emergency' : lr < 0.75 ? 'casual' :
          lr < 0.88 ? 'work_related' : lr < 0.95 ? 'unpaid' : 'unspecified';
        attRows.push({ worker_id: w.id, date, status: 'absent', leave_type: lt, notes: null, recorded_by: 'demo-data', recorded_at: ts, updated_at: ts, is_late: false });
      }
    }
  }

  for (let i = 0; i < attRows.length; i += 500) {
    await sb.from('attendance').upsert(attRows.slice(i, i + 500), { onConflict: 'worker_id,date', ignoreDuplicates: true });
  }
  for (let i = 0; i < timeRows.length; i += 500) {
    await sb.from('meta').upsert(timeRows.slice(i, i + 500), { onConflict: 'key' });
  }

  await sb.from('supervisors').upsert({
    username: 'supervisor',
    password: 'supervisor123',
    name: 'Default Supervisor',
    email: null,
    phone: null,
    active: true,
    created_at: new Date().toISOString(),
  }, { onConflict: 'username', ignoreDuplicates: true });

  await sb.from('meta').upsert({ key: 'seed', value: 'v12' });
}

// --- auth helpers -----------------------------------------------------------
async function makeToken(role) {
  return sign({ role, exp: Math.floor(Date.now() / 1000) + SESSION_TTL }, SECRET);
}

async function getRole(c) {
  const token = getCookie(c, 'at_session');
  if (!token) return null;
  try {
    return (await verify(token, SECRET, 'HS256')).role;
  } catch {
    return null;
  }
}

async function requireRole(c, role) {
  const r = await getRole(c);
  if (r !== role) return c.json({ error: 'unauthorized' }, 401);
  return null;
}

async function requireAnyRole(c, roles) {
  const r = await getRole(c);
  if (!roles.includes(r)) return c.json({ error: 'unauthorized' }, 401);
  c.set('role', r);
  return null;
}

const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const validTime = (s) => /^\d{1,2}:\d{2}$/.test(s || '');

function parseTimeToMins(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
}

function getDaysInMonth(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function calcWages(worker, dutyHrs, otHrs, dateStr, workHoursPerDay) {
  const daysInMonth = getDaysInMonth(dateStr);
  const basic = Number(worker.basic_salary) || 0;
  const allow = Number(worker.allowance) || 0;
  const isContract = worker.worker_type === 'contract' || worker.department === 'Ext. Manpower';

  let hourlyRate, otRate;
  if (isContract) {
    // Contract workers: fixed hourly rate for duty; explicit ot_rate or same as duty rate
    const fixedRate = Number(worker.duty_rate_hr) || Number(worker.ot_rate) || 0;
    hourlyRate = fixedRate;
    otRate = Number(worker.ot_rate) > 0 ? Number(worker.ot_rate) : fixedRate;
  } else {
    // Company workers: (basic + allowance) / (days_in_month * work_hours)
    hourlyRate = (basic + allow) > 0
      ? (basic + allow) / (daysInMonth * workHoursPerDay)
      : (Number(worker.daily_rate) || 0) / workHoursPerDay;
    // Respect explicit ot_rate strictly: 0 / blank means unpaid OT (matches Excel sheet)
    otRate = Math.max(0, Number(worker.ot_rate) || 0);
  }
  return {
    dailyWage: Math.round(dutyHrs * hourlyRate * 100) / 100,
    overtimeWage: Math.round(otHrs * otRate * 100) / 100,
    hourlyRate: Math.round(hourlyRate * 100) / 100,
    otRate: Math.round(otRate * 100) / 100,
  };
}

// --- Supabase paginated fetch helper (avoids 1,000-row PostgREST truncation) ---
async function fetchAllRows(buildQuery, pageSize = 1000) {
  const all = [];
  let from = 0;
  while (true) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) return { data: all.length > 0 ? all : null, error };
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return { data: all, error: null };
}

function buildTimeMetaQuery(sb, prefixes) {
  const uniq = [...new Set((prefixes || []).filter(Boolean))];
  let q = sb.from('meta').select('key, value');
  if (uniq.length === 1) {
    q = q.like('key', uniq[0]);
  } else if (uniq.length > 1) {
    q = q.or(uniq.map((p) => `key.like.${p}`).join(','));
  } else {
    q = q.like('key', 'time:%');
  }
  return q.order('key');
}

// --- shift config (stored in meta table — no migration needed) ----------------
const SHIFT_DEFAULTS = { shift_start: '07:00', shift_end: '16:00', work_hours: 8, lunch_hours: 1, weekly_off_day: 0 };

async function getShiftConfig(sb) {
  const { data } = await sb.from('meta').select('value').eq('key', 'shift_config').single();
  if (data?.value) try { return { ...SHIFT_DEFAULTS, ...JSON.parse(data.value) }; } catch {}
  return { ...SHIFT_DEFAULTS };
}

export function computeDailyMetricsFromWorker(worker, date, timeIn, timeOut, otType, shiftCfg) {
  const workHrs = Number(shiftCfg?.work_hours) > 0 ? Number(shiftCfg.work_hours) : 8;
  const globalLunch = shiftCfg?.lunch_hours != null && shiftCfg?.lunch_hours !== ''
    ? Math.max(0, Number(shiftCfg.lunch_hours))
    : 1;
  const workerLunch = worker?.lunch_hours != null && worker?.lunch_hours !== ''
    ? Math.max(0, Number(worker.lunch_hours))
    : globalLunch;
  const isContract = worker?.worker_type === 'contract' || worker?.department === 'Ext. Manpower';
  const daysInMonth = getDaysInMonth(date);
  const isWeeklyOff = otType === 'weekly_off' || otType === 'saturday';
  const hasTimes = Boolean(timeIn && timeOut);
  const inMins = hasTimes ? parseTimeToMins(timeIn) : 0;
  const outMins = hasTimes ? parseTimeToMins(timeOut) : 0;
  const totalHrs = hasTimes && outMins > inMins ? (outMins - inMins) / 60 : 0;

  let lunchHrs = isWeeklyOff ? 0 : workerLunch;
  let dutyHrs = 0;
  let otHrs = 0;

  if (isWeeklyOff) {
    // Weekly off day (e.g. Saturday): Company staff earn 8h paid duty even if not working;
    // any hours actually worked on the off day count in full as OT (no lunch deduction).
    dutyHrs = isContract ? 0 : workHrs;
    otHrs = totalHrs;
    lunchHrs = 0;
  } else if (otType === 'sunday' || otType === 'holiday' || otType === 'full_ot') {
    const netHrs = Math.max(0, totalHrs - workerLunch);
    dutyHrs = 0;
    otHrs = netHrs;
  } else if (totalHrs > 0) {
    const netHrs = Math.max(0, totalHrs - workerLunch);
    const sameContractRate = isContract && (Number(worker?.ot_rate) <= 0 || Number(worker?.ot_rate) === Number(worker?.duty_rate_hr));
    if (sameContractRate) {
      dutyHrs = netHrs;
      otHrs = 0;
    } else {
      dutyHrs = Math.min(netHrs, workHrs);
      otHrs = Math.max(0, netHrs - workHrs);
    }
  }

  const dailyLunchAllow = !isContract && !isWeeklyOff && Number(worker?.lunch_allowance) > 0
    ? Math.round((Number(worker.lunch_allowance) / daysInMonth) * 100) / 100
    : 0;

  const wages = calcWages(worker, dutyHrs, otHrs, date, workHrs);

  return {
    hours: {
      total: Math.round(totalHrs * 100) / 100,
      lunch: lunchHrs,
      duty: Math.round(dutyHrs * 100) / 100,
      overtime: Math.round(otHrs * 100) / 100,
    },
    wages,
    dailyLunchAllow,
    timeIn: timeIn || null,
    timeOut: timeOut || null,
  };
}

async function calculateAttendanceWages(sb, workerId, date, timeIn, timeOut, otType = null) {
  const shiftCfg = await getShiftConfig(sb);
  let { data: worker } = await sb.from('workers')
    .select('department, basic_salary, allowance, ot_rate, daily_rate')
    .eq('id', workerId).single();
  if (!worker) {
    ({ data: worker } = await sb.from('workers').select('department, daily_rate').eq('id', workerId).single());
  }
  const { data: wExtra } = await sb.from('meta').select('value').eq('key', `worker_extra:${workerId}`).single();
  if (wExtra?.value) { try { Object.assign(worker, JSON.parse(wExtra.value)); } catch {} }
  if (!worker) worker = {};
  if (!worker.worker_type) worker.worker_type = worker.department === 'Ext. Manpower' ? 'contract' : 'company';

  return computeDailyMetricsFromWorker(worker, date, timeIn, timeOut, otType, shiftCfg);
}

// --- middleware: init supabase + seed check ---------------------------------
app.use('/api/*', async (c, next) => {
  const sb = getSupabase(c);
  c.set('sb', sb);
  await ensureSeeded(sb);
  await next();
});

// --- session ----------------------------------------------------------------
app.post('/api/login', async (c) => {
  const { portal, username, password } = await c.req.json();
  const sb = c.get('sb');

  if (portal === 'admin') {
    if (username !== ADMIN_CREDS.username || password !== ADMIN_CREDS.password) {
      return c.json({ error: 'Invalid username or password' }, 401);
    }
  } else if (portal === 'supervisor') {
    const { data: sup } = await sb
      .from('supervisors')
      .select('id, active')
      .eq('username', username)
      .eq('password', password)
      .single();
    if (!sup) return c.json({ error: 'Invalid username or password' }, 401);
    if (!sup.active) return c.json({ error: 'This supervisor account has been deactivated' }, 403);
  } else {
    return c.json({ error: 'Unknown portal' }, 400);
  }

  const token = await makeToken(portal);
  setCookie(c, 'at_session', token, {
    path: '/', httpOnly: true, sameSite: 'Lax', maxAge: SESSION_TTL,
  });
  return c.json({ ok: true, role: portal });
});

app.post('/api/logout', (c) => {
  deleteCookie(c, 'at_session', { path: '/' });
  return c.json({ ok: true });
});

app.get('/api/me', async (c) => {
  try {
    const role = await getRole(c);
    return c.json({ role: role || null });
  } catch {
    return c.json({ role: null });
  }
});

// --- supervisor + admin shared attendance APIs --------------------------------
app.use('/api/workers', async (c, next) => {
  const denied = await requireAnyRole(c, ['supervisor', 'admin']);
  if (denied) return denied;
  await next();
});
app.use('/api/attendance*', async (c, next) => {
  const denied = await requireAnyRole(c, ['supervisor', 'admin']);
  if (denied) return denied;
  await next();
});

app.get('/api/workers', async (c) => {
  const sb = c.get('sb');
  let { data, error } = await sb.from('workers')
    .select('id, name, department, email, phone, daily_rate, basic_salary, allowance, ot_rate, designation')
    .eq('active', true).order('name');
  if (error) {
    ({ data, error } = await sb.from('workers')
      .select('id, name, department, email, phone, daily_rate')
      .eq('active', true).order('name'));
  }
  if (error) return c.json({ error: error.message }, 500);

  const { data: extras } = await sb.from('meta').select('key, value').like('key', 'worker_extra:%');
  const extraMap = {};
  for (const e of extras || []) {
    const wid = e.key.replace('worker_extra:', '');
    try { extraMap[wid] = JSON.parse(e.value); } catch {}
  }
  for (const w of data || []) {
    const ex = extraMap[w.id];
    if (ex) {
      w.worker_type = ex.worker_type || 'company';
      w.duty_rate_hr = ex.duty_rate_hr || 0;
      if (!w.doj && ex.doj) w.doj = ex.doj;
      w.dob = 'dob' in ex ? (ex.dob || null) : (DEFAULT_DOBS[w.id] || null);
      let desig = ex.designation || w.designation || null;
      if (desig && String(desig).trim().toLowerCase() === 'oner') {
        desig = 'Owner';
        ex.designation = 'Owner';
      }
      w.designation = desig;
      if (!w.basic_salary && ex.basic_salary) w.basic_salary = ex.basic_salary;
      if (!w.allowance && ex.allowance) w.allowance = ex.allowance;
      if (!w.ot_rate && ex.ot_rate) w.ot_rate = ex.ot_rate;
      if (ex.rov_monthly != null) w.rov_monthly = ex.rov_monthly;
      if (ex.transport_monthly != null) w.transport_monthly = ex.transport_monthly;
      if (ex.other_expense_hr != null) w.other_expense_hr = ex.other_expense_hr;
      if (ex.additional_allowance != null) w.additional_allowance = ex.additional_allowance;
      if (ex.lunch_allowance != null) w.lunch_allowance = ex.lunch_allowance;
      if (ex.lunch_hours != null && ex.lunch_hours !== '') w.lunch_hours = ex.lunch_hours;
      if (ex.pay_slip_no != null) w.pay_slip_no = ex.pay_slip_no;
      if (ex.paid_in) w.paid_in = ex.paid_in;
      if (ex.wps_provider) w.wps_provider = ex.wps_provider;
      if (ex.reference_no) w.reference_no = ex.reference_no;
      if (ex.lulu_charge != null) w.lulu_charge = ex.lulu_charge;
      if (ex.housing_expense != null) w.housing_expense = ex.housing_expense;
    }
    else {
      w.worker_type = 'company';
      w.duty_rate_hr = 0;
      w.dob = DEFAULT_DOBS[w.id] || null;
      if (w.designation && String(w.designation).trim().toLowerCase() === 'oner') {
        w.designation = 'Owner';
      }
    }
  }

  return c.json({ workers: data });
});

app.post('/api/workers', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const name = (body.name || '').trim();
  const department = (body.department || '').trim();
  const email = (body.email || '').trim().toLowerCase();
  const phone = (body.phone || '').trim();
  const dailyRate = Math.max(0, Number(body.dailyRate) || 0);

  if (!name || name.length > 120) return c.json({ error: 'Worker name is required' }, 400);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({ error: 'Invalid email address' }, 400);
  }
  if (phone && !/^[+\d\-()\s]{5,20}$/.test(phone)) {
    return c.json({ error: 'Invalid phone number' }, 400);
  }

  const { data: maxRow } = await sb
    .from('workers')
    .select('id')
    .like('id', 'W%')
    .order('id', { ascending: false })
    .limit(1)
    .single();

  let workerId;
  const m = maxRow && /^W(\d{3,4})$/.exec(maxRow.id);
  if (m) {
    const n = Number(m[1]) + 1;
    workerId = `W${String(n).padStart(m[1].length, '0')}`;
  } else {
    workerId = `W${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  }

  const basicSalary = Math.max(0, Number(body.basicSalary) || 0);
  const allowanceAmt = Math.max(0, Number(body.allowance) || 0);
  const otRateVal = Math.max(0, Number(body.otRate) || 0);
  const designation = (body.designation || '').trim() || null;

  let { error } = await sb.from('workers').insert({
    id: workerId, name, department,
    email: email || null, phone: phone || null,
    daily_rate: dailyRate, basic_salary: basicSalary, allowance: allowanceAmt,
    ot_rate: otRateVal, designation,
    active: true, created_at: new Date().toISOString(),
  });
  if (error) {
    ({ error } = await sb.from('workers').insert({
      id: workerId, name, department,
      email: email || null, phone: phone || null,
      daily_rate: dailyRate, active: true, created_at: new Date().toISOString(),
    }));
  }
  if (error) return c.json({ error: error.message }, 500);

  const workerType = body.workerType === 'contract' ? 'contract' : 'company';
  const dutyRateHr = Math.max(0, Number(body.dutyRateHr) || 0);
  const lunchHours = body.lunchHours !== '' && body.lunchHours != null ? Math.max(0, Math.min(4, Number(body.lunchHours) || 0)) : null;
  await sb.from('meta').upsert({ key: `worker_extra:${workerId}`, value: JSON.stringify({
    worker_type: workerType, duty_rate_hr: dutyRateHr,
    basic_salary: basicSalary, allowance: allowanceAmt, ot_rate: otRateVal, designation,
    doj: body.doj || null,
    dob: body.dob || null,
    rov_monthly: Math.max(0, Number(body.rovMonthly) || 0),
    transport_monthly: Math.max(0, Number(body.transportMonthly) || 0),
    other_expense_hr: Math.max(0, Number(body.otherExpenseHr) || 0),
    additional_allowance: Math.max(0, Number(body.additionalAllowance) || 0),
    lunch_allowance: Math.max(0, Number(body.lunchAllowance) || 0),
    lunch_hours: lunchHours,
    pay_slip_no: body.paySlipNo ? String(body.paySlipNo).trim() : null,
    paid_in: body.paidIn ? String(body.paidIn).trim() : null,
    wps_provider: body.wpsProvider ? String(body.wpsProvider).trim() : null,
    reference_no: body.referenceNo ? String(body.referenceNo).trim() : null,
    lulu_charge: Math.max(0, Number(body.luluCharge) || 0),
    housing_expense: Math.max(0, Number(body.housingExpense) || 0),
  }) });

  return c.json({ ok: true, worker: { id: workerId, name, department, email: email || null, phone: phone || null, daily_rate: dailyRate, basic_salary: basicSalary, allowance: allowanceAmt, ot_rate: otRateVal, designation, worker_type: workerType, duty_rate_hr: dutyRateHr, doj: body.doj || null, dob: body.dob || null } });
});

app.patch('/api/workers/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const body = await c.req.json();
  const updates = {};

  if ('name' in body && body.name?.trim()) updates.name = body.name.trim();
  if ('department' in body) updates.department = (body.department || '').trim();
  if ('email' in body) {
    const em = (body.email || '').trim().toLowerCase();
    if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return c.json({ error: 'Invalid email address' }, 400);
    updates.email = em || null;
  }
  if ('phone' in body) {
    const ph = (body.phone || '').trim();
    if (ph && !/^[+\d\-()\s]{5,20}$/.test(ph)) return c.json({ error: 'Invalid phone number' }, 400);
    updates.phone = ph || null;
  }
  if ('dailyRate' in body) updates.daily_rate = Math.max(0, Number(body.dailyRate) || 0);
  if ('basicSalary' in body) updates.basic_salary = Math.max(0, Number(body.basicSalary) || 0);
  if ('allowance' in body) updates.allowance = Math.max(0, Number(body.allowance) || 0);
  if ('otRate' in body) updates.ot_rate = Math.max(0, Number(body.otRate) || 0);
  if ('designation' in body) updates.designation = (body.designation || '').trim() || null;

  const hasExtraFields = ['photo', 'workerType', 'dutyRateHr', 'basicSalary', 'allowance', 'otRate', 'designation', 'doj', 'dob', 'rovMonthly', 'transportMonthly', 'otherExpenseHr', 'additionalAllowance', 'lunchAllowance', 'lunchHours', 'paySlipNo', 'paidIn', 'wpsProvider', 'referenceNo', 'luluCharge', 'housingExpense'].some(k => k in body);
  if (Object.keys(updates).length === 0 && !hasExtraFields) return c.json({ error: 'No valid fields to update' }, 400);

  let data = null;
  let error = null;
  if (Object.keys(updates).length > 0) {
    ({ data, error } = await sb.from('workers').update(updates).eq('id', id)
      .select('id, name, department, email, phone, daily_rate, basic_salary, allowance, ot_rate, designation').single());
    if (error) {
      const safeUpdates = {};
      for (const k of ['name', 'department', 'email', 'phone', 'daily_rate']) {
        if (k in updates) safeUpdates[k] = updates[k];
      }
      if (Object.keys(safeUpdates).length > 0) {
        ({ data, error } = await sb.from('workers').update(safeUpdates).eq('id', id)
          .select('id, name, department, email, phone, daily_rate').single());
      }
    }
    if (error) return c.json({ error: error.message }, 500);
  } else {
    ({ data, error } = await sb.from('workers').select('id, name, department, email, phone, daily_rate, basic_salary, allowance, ot_rate, designation').eq('id', id).single());
    if (error) return c.json({ error: error.message }, 500);
  }
  if (!data) return c.json({ error: 'Worker not found' }, 404);

  {
    const metaKey = `worker_extra:${id}`;
    const { data: existing } = await sb.from('meta').select('value').eq('key', metaKey).single();
    let extra = {};
    if (existing?.value) try { extra = JSON.parse(existing.value); } catch {}
    if ('photo' in body) extra.photo = body.photo || null;
    if ('workerType' in body) extra.worker_type = body.workerType === 'contract' ? 'contract' : 'company';
    if ('dutyRateHr' in body) extra.duty_rate_hr = Math.max(0, Number(body.dutyRateHr) || 0);
    if ('basicSalary' in body) extra.basic_salary = Math.max(0, Number(body.basicSalary) || 0);
    if ('allowance' in body) extra.allowance = Math.max(0, Number(body.allowance) || 0);
    if ('otRate' in body) extra.ot_rate = Math.max(0, Number(body.otRate) || 0);
    if ('designation' in body) extra.designation = (body.designation || '').trim() || null;
    if ('doj' in body) extra.doj = body.doj || null;
    if ('dob' in body) extra.dob = body.dob || null;
    if ('rovMonthly' in body) extra.rov_monthly = Math.max(0, Number(body.rovMonthly) || 0);
    if ('transportMonthly' in body) extra.transport_monthly = Math.max(0, Number(body.transportMonthly) || 0);
    if ('otherExpenseHr' in body) extra.other_expense_hr = Math.max(0, Number(body.otherExpenseHr) || 0);
    if ('additionalAllowance' in body) extra.additional_allowance = Math.max(0, Number(body.additionalAllowance) || 0);
    if ('lunchAllowance' in body) extra.lunch_allowance = Math.max(0, Number(body.lunchAllowance) || 0);
    if ('lunchHours' in body) extra.lunch_hours = body.lunchHours !== '' && body.lunchHours != null ? Math.max(0, Math.min(4, Number(body.lunchHours) || 0)) : null;
    if ('paySlipNo' in body) extra.pay_slip_no = body.paySlipNo ? String(body.paySlipNo).trim() : null;
    if ('paidIn' in body) extra.paid_in = body.paidIn ? String(body.paidIn).trim() : null;
    if ('wpsProvider' in body) extra.wps_provider = body.wpsProvider ? String(body.wpsProvider).trim() : null;
    if ('referenceNo' in body) extra.reference_no = body.referenceNo ? String(body.referenceNo).trim() : null;
    if ('luluCharge' in body) extra.lulu_charge = Math.max(0, Number(body.luluCharge) || 0);
    if ('housingExpense' in body) extra.housing_expense = Math.max(0, Number(body.housingExpense) || 0);
    await sb.from('meta').upsert({ key: metaKey, value: JSON.stringify(extra) });
    Object.assign(data, extra);
  }

  return c.json({ ok: true, worker: data });
});

app.get('/api/companies', async (c) => {
  const role = await getRole(c);
  if (!role) return c.json({ error: 'unauthorized' }, 401);
  const sb = c.get('sb');
  const all = c.req.query('all') === '1' || c.req.query('all') === 'true';
  const list = await getCompaniesList(sb);
  return c.json({ companies: all ? list : list.filter(item => item.active !== false) });
});

app.get('/api/attendance', async (c) => {
  const date = c.req.query('date');
  if (!validDate(date)) return c.json({ error: 'bad date' }, 400);
  const sb = c.get('sb');
  let { data, error } = await sb.from('attendance')
    .select('worker_id, status, leave_type, notes, is_late, recorded_by, recorded_at, updated_at, time_in, time_out, total_hours, lunch_hours, duty_hours, overtime_hours, daily_wage, overtime_wage')
    .eq('date', date);
  if (error) {
    ({ data, error } = await sb.from('attendance')
      .select('worker_id, status, leave_type, notes, is_late, recorded_by, recorded_at, updated_at')
      .eq('date', date));
  }
  if (error) {
    ({ data, error } = await sb.from('attendance')
      .select('worker_id, status, leave_type, notes, is_late, recorded_at')
      .eq('date', date));
  }
  if (error) return c.json({ error: error.message }, 500);

  const { data: timeEntries } = await sb.from('meta').select('key, value').like('key', `time:%:${date}`);
  const timeMap = {};
  for (const t of timeEntries || []) {
    const wid = t.key.split(':')[1];
    try { timeMap[wid] = JSON.parse(t.value); } catch {}
  }

  const { data: siteEntries } = await sb.from('meta').select('key, value').like('key', 'worker_site:%');
  const lastSites = {};
  for (const s of siteEntries || []) {
    const wid = s.key.replace('worker_site:', '');
    try {
      const parsed = JSON.parse(s.value);
      if (parsed?.site) lastSites[wid] = parsed.site;
    } catch {}
  }

  for (const r of data || []) {
    if (r.leave_type === 'no_work' || r.status === 'no_work') {
      r.status = 'no_work';
      r.leave_type = null;
    }
    const td = timeMap[r.worker_id];
    if (td) {
      if (!r.time_in) r.time_in = td.time_in || null;
      if (!r.time_out) r.time_out = td.time_out || null;
      if (r.duty_hours === null || r.duty_hours === undefined) r.duty_hours = td.duty_hours;
      if (r.overtime_hours === null || r.overtime_hours === undefined) r.overtime_hours = td.overtime_hours;
      if (r.daily_wage === null || r.daily_wage === undefined) r.daily_wage = td.daily_wage;
      if (r.overtime_wage === null || r.overtime_wage === undefined) r.overtime_wage = td.overtime_wage;
      if (td.ot_type) r.ot_type = td.ot_type;
      if (td.site) r.site = td.site;
      if (td.recorded_by) r.recorded_by = td.recorded_by;
      if (td.updated_at) r.updated_at = td.updated_at;
    }
    if (!r.ot_type && r.status === 'present') {
      if (r.notes?.includes('Sunday Overtime')) r.ot_type = 'sunday';
      else if (r.notes?.includes('Holiday Overtime')) r.ot_type = 'holiday';
      else if (r.notes?.includes('Full Day Overtime') || r.notes?.includes('Full Day OT')) r.ot_type = 'full_ot';
      else if (r.notes?.includes('Weekly Off') || r.notes?.includes('Saturday OT')) r.ot_type = 'weekly_off';
    }
  }
  return c.json({ records: data, lastSites });
});

app.post('/api/attendance', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const { workerId, date, status } = body;
  const leaveType = status === 'absent' ? (body.leaveType || 'unspecified') : null;
  const otType = status === 'present' && ['sunday', 'holiday', 'weekly_off', 'saturday', 'full_ot'].includes(body.otType) ? body.otType : null;
  const isWeeklyOff = otType === 'weekly_off' || otType === 'saturday';
  const defaultNotes = otType === 'sunday' ? 'Sunday Overtime'
    : otType === 'holiday' ? 'Holiday Overtime'
    : otType === 'full_ot' ? 'Full Day Overtime'
    : isWeeklyOff ? 'Weekly Off / Saturday OT'
    : null;
  const notes = body.notes ? String(body.notes).slice(0, 300) : defaultNotes;
  const isLate = status === 'present' && !otType && body.isLate ? true : false;

  if (!validDate(date) || !['present', 'absent', 'no_work'].includes(status)) {
    return c.json({ error: 'bad input' }, 400);
  }
  if (status === 'absent' && !LEAVE_TYPES.includes(leaveType)) {
    return c.json({ error: 'bad leave type' }, 400);
  }

  const role = c.get('role') || (await getRole(c)) || 'supervisor';
  const today = validDate(body.today) ? body.today : new Date().toISOString().slice(0, 10);
  if (role !== 'admin') {
    const limit = new Date(new Date(today + 'T00:00:00Z').getTime() - BACKFILL_LIMIT_DAYS * 864e5)
      .toISOString().slice(0, 10);
    if (date > today || date < limit) {
      return c.json({ error: `Supervisors can only edit the last 7 days (${limit} to ${today})` }, 400);
    }
  } else if (date > '2037-12-31' || date < '2020-01-01') {
    return c.json({ error: 'Date must be between 2020-01-01 and 2037-12-31' }, 400);
  }

  const { data: worker } = await sb
    .from('workers')
    .select('id, name, email')
    .eq('id', workerId).eq('active', true)
    .single();
  if (!worker) return c.json({ error: 'unknown worker' }, 404);

  const { data: prior } = await sb
    .from('attendance')
    .select('status')
    .eq('worker_id', workerId).eq('date', date)
    .single();
  const justMarkedAbsent = status === 'absent' && (!prior || prior.status === 'present');

  const shiftCfg = (status === 'present' || (status === 'absent' && leaveType === 'annual')) ? await getShiftConfig(sb) : null;
  let isSpecialShiftDate = false;
  if (status === 'present') {
    const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) {
      isSpecialShiftDate = true;
    } else if (!validTime(body.timeIn) || !validTime(body.timeOut)) {
      const { data: holRow } = await sb.from('holidays').select('id').eq('date', date).limit(1);
      if (holRow && holRow.length > 0) isSpecialShiftDate = true;
    }
  }
  const fallbackStart = isSpecialShiftDate ? '07:00' : (shiftCfg?.shift_start || '07:00');
  const fallbackEnd = isSpecialShiftDate ? '15:00' : (shiftCfg?.shift_end || '16:00');
  const timeIn = status === 'present'
    ? (validTime(body.timeIn) ? body.timeIn : fallbackStart)
    : null;
  const timeOut = status === 'present'
    ? (validTime(body.timeOut) ? body.timeOut : fallbackEnd)
    : null;

  let wageCalc = null;
  if (status === 'present' && (isWeeklyOff || (timeIn && timeOut))) {
    wageCalc = await calculateAttendanceWages(sb, workerId, date, timeIn, timeOut, otType);
  } else if (status === 'absent' && leaveType === 'annual') {
    const workHrs = Number(shiftCfg?.work_hours) > 0 ? Number(shiftCfg.work_hours) : 8;
    const { data: wBase } = await sb.from('workers').select('department, basic_salary, allowance, ot_rate, daily_rate').eq('id', workerId).single();
    const { data: wEx } = await sb.from('meta').select('value').eq('key', `worker_extra:${workerId}`).single();
    const fullW = { ...(wBase || {}), ...(wEx?.value ? (() => { try { return JSON.parse(wEx.value); } catch { return {}; } })() : {}) };
    if (!fullW.worker_type) fullW.worker_type = fullW.department === 'Ext. Manpower' ? 'contract' : 'company';
    const isContractW = fullW.worker_type === 'contract' || fullW.department === 'Ext. Manpower';
    if (!isContractW) {
      const wages = calcWages(fullW, workHrs, 0, date, workHrs);
      const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay();
      const isOffDay = dayOfWeek === Number(shiftCfg?.weekly_off_day ?? 0);
      const dailyLunch = !isOffDay && Number(fullW.lunch_allowance) > 0
        ? Math.round((Number(fullW.lunch_allowance) / getDaysInMonth(date)) * 100) / 100
        : 0;
      wageCalc = {
        hours: { total: workHrs, lunch: 0, duty: workHrs, overtime: 0 },
        wages,
        dailyLunchAllow: dailyLunch,
        timeIn: null,
        timeOut: null,
      };
    }
  }

  const now = new Date().toISOString();
  const actor = role === 'admin' ? 'admin' : 'supervisor';
  // If status is 'no_work', map to dbStatus: 'absent' and dbLeaveType: 'no_work'
  // for seamless compatibility with PostgreSQL attendance_status_check constraint ('present', 'absent').
  const dbStatus = status === 'no_work' ? 'absent' : status;
  const dbLeaveType = status === 'no_work' ? 'no_work' : leaveType;

  const row = {
    worker_id: workerId, date, status: dbStatus,
    leave_type: dbLeaveType, notes,
    recorded_by: actor, recorded_at: now, updated_at: now,
    is_late: isLate,
  };
  if (timeIn) row.time_in = timeIn;
  if (timeOut) row.time_out = timeOut;
  if (wageCalc) {
    row.total_hours = wageCalc.hours.total;
    row.lunch_hours = wageCalc.hours.lunch;
    row.duty_hours = wageCalc.hours.duty;
    row.overtime_hours = wageCalc.hours.overtime;
    row.daily_wage = wageCalc.wages.dailyWage;
    row.overtime_wage = wageCalc.wages.overtimeWage;
  }
  if (status === 'absent' || status === 'no_work') {
    row.time_in = null; row.time_out = null; row.total_hours = null;
    row.lunch_hours = 0;
    row.duty_hours = wageCalc ? wageCalc.hours.duty : 0;
    row.overtime_hours = 0;
    row.daily_wage = wageCalc ? wageCalc.wages.dailyWage : 0;
    row.overtime_wage = 0;
  }

  let { error } = await sb.from('attendance').upsert(row, { onConflict: 'worker_id,date' });
  if (error) {
    const basic = { worker_id: workerId, date, status: dbStatus, leave_type: dbLeaveType, notes, recorded_by: actor, recorded_at: now, updated_at: now, is_late: isLate };
    ({ error } = await sb.from('attendance').upsert(basic, { onConflict: 'worker_id,date' }));
  }
  if (error) return c.json({ error: error.message }, 500);

  if (status === 'present') {
    const metaKey = `time:${workerId}:${date}`;
    const { data: curMeta } = await sb.from('meta').select('value').eq('key', metaKey).single();
    let curData = {};
    if (curMeta?.value) try { curData = JSON.parse(curMeta.value); } catch {}
    const updatedMeta = {
      ...curData,
      recorded_by: actor,
      updated_at: now,
      time_in: timeIn,
      time_out: timeOut,
      ...(wageCalc ? {
        total_hours: wageCalc.hours.total,
        lunch_hours: wageCalc.hours.lunch,
        duty_hours: wageCalc.hours.duty,
        overtime_hours: wageCalc.hours.overtime,
        daily_wage: wageCalc.wages.dailyWage,
        overtime_wage: wageCalc.wages.overtimeWage,
        daily_lunch_allow: wageCalc.dailyLunchAllow || 0,
      } : {}),
    };
    if (otType) {
      updatedMeta.ot_type = otType;
    } else {
      delete updatedMeta.ot_type;
    }
    if (body.site !== undefined) {
      if (body.site) {
        const cleanSite = String(body.site).trim();
        updatedMeta.site = cleanSite;
        await sb.from('meta').upsert({
          key: `worker_site:${workerId}`,
          value: JSON.stringify({ site: cleanSite, date, updated_at: now }),
        });
      } else {
        delete updatedMeta.site;
      }
    }
    await sb.from('meta').upsert({ key: metaKey, value: JSON.stringify(updatedMeta) });
  }
  if (status === 'absent' || status === 'no_work') {
    await sb.from('meta').upsert({
      key: `time:${workerId}:${date}`,
      value: JSON.stringify({
        recorded_by: actor,
        updated_at: now,
        time_in: null,
        time_out: null,
        total_hours: wageCalc ? wageCalc.hours.total : 0,
        lunch_hours: 0,
        duty_hours: wageCalc ? wageCalc.hours.duty : 0,
        overtime_hours: 0,
        daily_wage: wageCalc ? wageCalc.wages.dailyWage : 0,
        overtime_wage: 0,
        daily_lunch_allow: wageCalc ? (wageCalc.dailyLunchAllow || 0) : 0,
        leave_type: dbLeaveType,
      }),
    });
  }

  let emailSent = false;
  const env = getEnv(c);
  if (justMarkedAbsent && worker.email && env.RESEND_API_KEY) {
    try {
      await sendAbsenceEmail(env, worker, date, leaveType, notes);
      emailSent = true;
    } catch {}
  }

  return c.json({
    ok: true,
    emailSent,
    recordedBy: actor,
    updatedAt: now,
    hours: wageCalc?.hours || null,
    wages: wageCalc?.wages || null,
    timeIn,
    timeOut,
  });
});

app.delete('/api/attendance', async (c) => {
  const sb = c.get('sb');
  const workerId = c.req.query('workerId');
  const date = c.req.query('date');
  const todayParam = c.req.query('today');
  if (!workerId || !validDate(date)) {
    return c.json({ error: 'Invalid workerId or date' }, 400);
  }
  const role = c.get('role') || (await getRole(c)) || 'supervisor';
  if (role !== 'admin') {
    const todayIso = validDate(todayParam) ? todayParam : new Date().toISOString().slice(0, 10);
    const limit = new Date(new Date(todayIso + 'T00:00:00Z').getTime() - BACKFILL_LIMIT_DAYS * 864e5).toISOString().slice(0, 10);
    if (date > todayIso || date < limit) {
      return c.json({ error: `Supervisors can only clear marks from the last 7 days (${limit} to ${todayIso})` }, 400);
    }
  }
  const { error } = await sb.from('attendance').delete().eq('worker_id', workerId).eq('date', date);
  if (error) return c.json({ error: error.message }, 500);
  await sb.from('meta').delete().eq('key', `time:${workerId}:${date}`);
  return c.json({ ok: true, workerId, date });
});

app.post('/api/attendance/site', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const { workerId, date } = body;
  if (!workerId || !validDate(date)) {
    return c.json({ error: 'Invalid workerId or date' }, 400);
  }
  const role = c.get('role') || (await getRole(c)) || 'supervisor';
  if (role !== 'admin') {
    const todayIso = validDate(body.today) ? body.today : new Date().toISOString().slice(0, 10);
    const limit = new Date(new Date(todayIso + 'T00:00:00Z').getTime() - BACKFILL_LIMIT_DAYS * 864e5).toISOString().slice(0, 10);
    if (date > todayIso || date < limit) {
      return c.json({ error: `Supervisors can only edit the last 7 days (${limit} to ${todayIso})` }, 400);
    }
  }
  const cleanSite = body.site ? String(body.site).trim() : null;
  const now = new Date().toISOString();

  const metaKey = `time:${workerId}:${date}`;
  const { data: curMeta } = await sb.from('meta').select('value').eq('key', metaKey).single();
  let curData = {};
  if (curMeta?.value) try { curData = JSON.parse(curMeta.value); } catch {}

  if (cleanSite) {
    curData.site = cleanSite;
  } else {
    delete curData.site;
  }
  await sb.from('meta').upsert({ key: metaKey, value: JSON.stringify(curData) });

  if (cleanSite) {
    await sb.from('meta').upsert({
      key: `worker_site:${workerId}`,
      value: JSON.stringify({ site: cleanSite, date, updated_at: now }),
    });
  }

  return c.json({ ok: true, site: cleanSite });
});

app.post('/api/attendance/leave-range', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const { workerId, startDate, endDate } = body;
  const leaveType = body.leaveType || 'annual';
  const notes = body.notes ? String(body.notes).slice(0, 300) : null;

  if (!workerId || !validDate(startDate) || !validDate(endDate) || startDate > endDate) {
    return c.json({ error: 'Invalid workerId or date range' }, 400);
  }
  if (!LEAVE_TYPES.includes(leaveType)) {
    return c.json({ error: 'bad leave type' }, 400);
  }

  const { data: worker } = await sb
    .from('workers')
    .select('id, name, email')
    .eq('id', workerId).eq('active', true)
    .single();
  if (!worker) return c.json({ error: 'unknown worker' }, 404);

  const dates = [];
  let cur = new Date(startDate + 'T00:00:00Z');
  const end = new Date(endDate + 'T00:00:00Z');

  const diffDays = Math.round((end - cur) / 864e5) + 1;
  if (diffDays > 90) {
    return c.json({ error: 'Date range cannot exceed 90 days' }, 400);
  }

  while (cur <= end) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }

  const role = c.get('role') || (await getRole(c)) || 'supervisor';
  const now = new Date().toISOString();
  const rows = dates.map((d) => ({
    worker_id: workerId,
    date: d,
    status: 'absent',
    leave_type: leaveType,
    notes: notes || (dates.length > 1 ? `Annual Leave (${startDate} to ${endDate})` : null),
    recorded_by: role === 'admin' ? 'admin' : 'supervisor',
    recorded_at: now,
    updated_at: now,
    is_late: false,
    time_in: null,
    time_out: null,
    total_hours: null,
    lunch_hours: 0,
    duty_hours: 0,
    overtime_hours: 0,
    daily_wage: 0,
    overtime_wage: 0,
  }));

  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100);
    let { error } = await sb.from('attendance').upsert(chunk, { onConflict: 'worker_id,date' });
    if (error) {
      const basicChunk = chunk.map(({ worker_id, date, status, leave_type, notes, recorded_by, recorded_at, updated_at, is_late }) => ({
        worker_id, date, status, leave_type, notes, recorded_by, recorded_at, updated_at, is_late,
      }));
      ({ error } = await sb.from('attendance').upsert(basicChunk, { onConflict: 'worker_id,date' }));
      if (error) return c.json({ error: error.message }, 500);
    }
  }

  const actor = role === 'admin' ? 'admin' : 'supervisor';
  for (const d of dates) {
    await sb.from('meta').upsert({
      key: `time:${workerId}:${d}`,
      value: JSON.stringify({
        recorded_by: actor,
        updated_at: now,
        time_in: null,
        time_out: null,
        total_hours: 0,
        lunch_hours: 0,
        duty_hours: 0,
        overtime_hours: 0,
        daily_wage: 0,
        overtime_wage: 0,
        daily_lunch_allow: 0,
        leave_type: leaveType,
      }),
    });
  }

  const env = getEnv(c);
  if (worker.email && env.RESEND_API_KEY) {
    try {
      await sendLeaveRangeEmail(env, worker, startDate, endDate, dates.length, leaveType, notes);
    } catch {}
  }

  return c.json({ ok: true, count: dates.length, startDate, endDate, dates });
});

async function sendLeaveRangeEmail(env, worker, startDate, endDate, daysCount, leaveType, notes) {
  if (!env.RESEND_API_KEY || !worker.email) return;
  const label = LEAVE_LABELS[leaveType || 'annual'] || 'Annual Leave';
  const fmtStart = new Date(startDate + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const fmtEnd = new Date(endDate + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.RESEND_FROM || 'WorkTrack Attendance <onboarding@resend.dev>',
      to: [worker.email],
      subject: `Approved ${label}: ${fmtStart} to ${fmtEnd} (${daysCount} days)`,
      text:
        `Hello ${worker.name},\n\n` +
        `Your ${label} has been recorded from ${fmtStart} to ${fmtEnd} (${daysCount} days).\n` +
        (notes ? `Note from supervisor: ${notes}\n` : '') +
        `\nWorkTrack Attendance System`,
    }),
  });
}

// --- absence notification email ----------------------------------------------
async function sendAbsenceEmail(env, worker, date, leaveType, notes) {
  if (!env.RESEND_API_KEY || !worker.email) return;
  const label = LEAVE_LABELS[leaveType || 'unspecified'] || 'Unspecified';
  const fmt = new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.RESEND_FROM || 'WorkTrack Attendance <onboarding@resend.dev>',
      to: [worker.email],
      subject: `Absence recorded — ${fmt}`,
      text:
        `Hello ${worker.name},\n\n` +
        `You have been marked ABSENT on ${fmt}.\n` +
        `Type of leave: ${label}\n` +
        (notes ? `Note from supervisor: ${notes}\n` : '') +
        `\nIf you believe this is a mistake, please contact your supervisor.`,
      html:
        `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;` +
        `background:#0b132b;color:#e8edf7;border-radius:12px">` +
        `<h2 style="color:#f4d6b0;margin:0 0 4px">Absence recorded</h2>` +
        `<p style="color:#9db0cd;margin:0 0 18px">WorkTrack Attendance System</p>` +
        `<p>Hello <strong>${worker.name}</strong>,</p>` +
        `<p>You have been marked <strong style="color:#d97706">ABSENT</strong> on ` +
        `<strong>${fmt}</strong>.</p>` +
        `<p style="background:#3a506b66;padding:10px 16px;border-radius:8px">Type of leave: <strong>${label}</strong></p>` +
        (notes ? `<p style="background:#3a506b66;padding:10px 16px;border-radius:8px">Note from supervisor: ${notes}</p>` : '') +
        `<p style="color:#9db0cd">If you believe this is a mistake, please contact your supervisor.</p>` +
        `</div>`,
    }),
  });
}

// --- clock out / edit work hours (record in/out time + calculate wages) ---------------------------
app.post('/api/attendance/clock-out', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const { workerId, date } = body;
  const timeOut = body.timeOut;
  const timeInOverride = body.timeIn;

  if (!validDate(date) || !validTime(timeOut)) return c.json({ error: 'bad input' }, 400);
  const role = c.get('role') || (await getRole(c)) || 'supervisor';
  if (role !== 'admin') {
    const todayIso = validDate(body.today) ? body.today : new Date().toISOString().slice(0, 10);
    const limit = new Date(new Date(todayIso + 'T00:00:00Z').getTime() - BACKFILL_LIMIT_DAYS * 864e5).toISOString().slice(0, 10);
    if (date > todayIso || date < limit) {
      return c.json({ error: `Supervisors can only edit the last 7 days (${limit} to ${todayIso})` }, 400);
    }
  }

  let { data: rec } = await sb.from('attendance')
    .select('worker_id, status, notes')
    .eq('worker_id', workerId).eq('date', date).single();
  if (!rec) return c.json({ error: 'No attendance record for this date' }, 404);
  if (rec.status !== 'present') return c.json({ error: 'Worker is not marked present' }, 400);

  const metaKey = `time:${workerId}:${date}`;
  const { data: timeMeta } = await sb.from('meta').select('value').eq('key', metaKey).single();
  let timeData = {};
  if (timeMeta?.value) try { timeData = JSON.parse(timeMeta.value); } catch {}

  let otType = body.otType || timeData.ot_type;
  if (!otType && rec.notes) {
    if (rec.notes.includes('Sunday Overtime')) otType = 'sunday';
    else if (rec.notes.includes('Holiday Overtime')) otType = 'holiday';
    else if (rec.notes.includes('Full Day Overtime') || rec.notes.includes('Full Day OT')) otType = 'full_ot';
    else if (rec.notes.includes('Weekly Off') || rec.notes.includes('Saturday OT')) otType = 'weekly_off';
  }

  const shiftCfg = await getShiftConfig(sb);
  const timeIn = timeInOverride || timeData.time_in || shiftCfg.shift_start || '07:00';
  if (!validTime(timeIn)) return c.json({ error: 'No clock-in time available' }, 400);

  const inMins = parseTimeToMins(timeIn);
  const outMins = parseTimeToMins(timeOut);
  if (outMins <= inMins) return c.json({ error: 'Out time must be after in time' }, 400);

  const wageCalc = await calculateAttendanceWages(sb, workerId, date, timeIn, timeOut, otType);
  const now = new Date().toISOString();
  const actor = role === 'admin' ? 'admin' : 'supervisor';

  await sb.from('meta').upsert({
    key: metaKey,
    value: JSON.stringify({
      ...timeData,
      recorded_by: actor,
      updated_at: now,
      time_in: timeIn,
      time_out: timeOut,
      total_hours: wageCalc.hours.total,
      lunch_hours: wageCalc.hours.lunch,
      duty_hours: wageCalc.hours.duty,
      overtime_hours: wageCalc.hours.overtime,
      daily_wage: wageCalc.wages.dailyWage,
      overtime_wage: wageCalc.wages.overtimeWage,
      daily_lunch_allow: wageCalc.dailyLunchAllow || 0,
      ot_type: otType || undefined,
    }),
  });

  try {
    await sb.from('attendance').update({
      time_in: timeIn,
      time_out: timeOut,
      total_hours: wageCalc.hours.total,
      lunch_hours: wageCalc.hours.lunch,
      duty_hours: wageCalc.hours.duty,
      overtime_hours: wageCalc.hours.overtime,
      daily_wage: wageCalc.wages.dailyWage,
      overtime_wage: wageCalc.wages.overtimeWage,
      recorded_by: actor,
      updated_at: now,
    }).eq('worker_id', workerId).eq('date', date);
  } catch {}

  return c.json({
    ok: true,
    recordedBy: actor,
    updatedAt: now,
    hours: wageCalc.hours,
    wages: wageCalc.wages,
    timeIn,
    timeOut,
    otType: otType || null,
  });
});

app.get('/api/shift-config', async (c) => {
  return c.json({ config: await getShiftConfig(c.get('sb')) });
});

app.patch('/api/shift-config', async (c) => {
  const sb = c.get('sb');
  const role = await getRole(c);
  if (!role) return c.json({ error: 'unauthorized' }, 401);

  const body = await c.req.json();
  const current = await getShiftConfig(sb);
  if (body.shift_start && validTime(body.shift_start)) current.shift_start = body.shift_start;
  if (body.shift_end && validTime(body.shift_end)) current.shift_end = body.shift_end;
  if (body.work_hours != null) current.work_hours = Math.max(1, Math.min(24, Number(body.work_hours) || 8));
  if (body.lunch_hours != null) current.lunch_hours = Math.max(0, Math.min(4, Number(body.lunch_hours) || 0));
  if (body.weekly_off_day != null) {
    const d = Number(body.weekly_off_day);
    if (Number.isInteger(d) && d >= 0 && d <= 6) current.weekly_off_day = d;
  }

  const { error } = await sb.from('meta').upsert({ key: 'shift_config', value: JSON.stringify(current) });
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ ok: true, config: current });
});

// --- close day (auto-mark unmarked as absent, notify absent + late) -----------
app.get('/api/attendance/closed', async (c) => {
  const date = c.req.query('date');
  if (!validDate(date)) return c.json({ error: 'bad date' }, 400);
  const sb = c.get('sb');
  const { data: marker } = await sb.from('meta').select('value').eq('key', `closed:${date}`).single();
  return c.json({ closed: !!marker, closedAt: marker?.value || null });
});

app.post('/api/attendance/close', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const date = body.date;
  if (!validDate(date)) return c.json({ error: 'bad date' }, 400);

  const { data: already } = await sb.from('meta').select('value').eq('key', `closed:${date}`).single();
  if (already) return c.json({ error: 'This day is already closed' }, 409);

  const { data: allWorkers } = await sb
    .from('workers')
    .select('id, name, email')
    .eq('active', true);

  const { data: existing } = await sb
    .from('attendance')
    .select('worker_id, status, leave_type, is_late')
    .eq('date', date);

  for (const r of existing || []) {
    if (r.leave_type === 'no_work' || r.status === 'no_work') {
      r.status = 'no_work';
      r.leave_type = null;
    }
  }

  const markedIds = new Set((existing || []).map((r) => r.worker_id));
  const unmarked = allWorkers.filter((w) => !markedIds.has(w.id));

  const now = new Date().toISOString();
  if (unmarked.length > 0) {
    const rows = unmarked.map((w) => ({
      worker_id: w.id, date, status: 'absent',
      leave_type: 'unspecified', notes: 'Auto-marked on day close',
      recorded_by: 'day-close', recorded_at: now, updated_at: now, is_late: false,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await sb.from('attendance').upsert(rows.slice(i, i + 500), { onConflict: 'worker_id,date' });
    }
  }

  await sb.from('meta').upsert({ key: `closed:${date}`, value: now });

  const absentWorkers = [
    ...(existing || []).filter((r) => r.status === 'absent'),
    ...unmarked.map((w) => ({ worker_id: w.id, status: 'absent', is_late: false })),
  ];
  const lateWorkers = (existing || []).filter((r) => r.status === 'present' && r.is_late);

  const workerMap = {};
  for (const w of allWorkers) workerMap[w.id] = w;

  const toNotify = [];
  for (const r of absentWorkers) {
    const w = workerMap[r.worker_id];
    if (w) toNotify.push({ ...w, reason: 'absent' });
  }
  for (const r of lateWorkers) {
    const w = workerMap[r.worker_id];
    if (w) toNotify.push({ ...w, reason: 'late' });
  }

  let emailsSent = 0;
  const withEmail = toNotify.filter((w) => w.email);
  const env = getEnv(c);
  if (env.RESEND_API_KEY && withEmail.length > 0) {
    const results = await Promise.allSettled(
      withEmail.map((w) => sendCloseNotification(env, w, date, w.reason)),
    );
    emailsSent = results.filter((r) => r.status === 'fulfilled').length;
  }

  return c.json({
    ok: true,
    closedAt: now,
    autoMarkedAbsent: unmarked.length,
    totalAbsent: absentWorkers.length,
    totalLate: lateWorkers.length,
    emailsSent,
    emailsQueued: withEmail.length,
  });
});

async function sendCloseNotification(env, worker, date, reason) {
  if (!env.RESEND_API_KEY || !worker.email) return;
  const fmt = new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  const isLate = reason === 'late';
  const statusLabel = isLate ? 'LATE PRESENT' : 'ABSENT';
  const statusColor = isLate ? '#F59E0B' : '#d97706';
  const subject = isLate
    ? `Late attendance recorded — ${fmt}`
    : `Absence recorded — ${fmt}`;
  const bodyText = isLate
    ? `You were marked as arriving LATE on ${fmt}.`
    : `You have been marked ABSENT on ${fmt}.`;

  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.RESEND_FROM || 'WorkTrack Attendance <onboarding@resend.dev>',
      to: [worker.email],
      subject,
      text:
        `Hello ${worker.name},\n\n${bodyText}\n\n` +
        `Attendance for this day has been finalized by the supervisor.\n` +
        `If you believe this is a mistake, please contact your supervisor.`,
      html:
        `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;` +
        `background:#0b132b;color:#e8edf7;border-radius:12px">` +
        `<h2 style="color:#f4d6b0;margin:0 0 4px">${isLate ? 'Late Attendance' : 'Absence'} Notification</h2>` +
        `<p style="color:#9db0cd;margin:0 0 18px">WorkTrack — Day Closed</p>` +
        `<p>Hello <strong>${worker.name}</strong>,</p>` +
        `<p>You have been marked <strong style="color:${statusColor}">${statusLabel}</strong> on ` +
        `<strong>${fmt}</strong>.</p>` +
        `<p style="background:#3a506b66;padding:10px 16px;border-radius:8px">` +
        `Attendance for this day has been finalized by the supervisor.</p>` +
        `<p style="color:#9db0cd">If you believe this is a mistake, please contact your supervisor.</p>` +
        `</div>`,
    }),
  });
}

// --- holidays (accessible by both roles) ----------------------------------------
app.get('/api/holidays', async (c) => {
  const sb = c.get('sb');
  const year = c.req.query('year') || String(new Date().getUTCFullYear());
  const { data, error } = await sb
    .from('holidays')
    .select('id, date, name, type')
    .gte('date', `${year}-01-01`).lte('date', `${year}-12-31`)
    .order('date');
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ holidays: data || [] });
});

// --- public worker verification & digital credential card API ----------------
app.get('/api/public/worker/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');

  let { data: worker } = await sb.from('workers')
    .select('id, name, department, designation, active, created_at')
    .eq('id', id).single();
  if (!worker) return c.json({ error: 'Worker not found' }, 404);

  const { data: wExtra } = await sb.from('meta').select('value').eq('key', `worker_extra:${id}`).single();
  if (wExtra?.value) { try { Object.assign(worker, JSON.parse(wExtra.value)); } catch {} }
  if (!worker.worker_type) worker.worker_type = 'company';

  let experience = null;
  if (worker.doj && worker.worker_type !== 'contract' && worker.department !== 'Ext. Manpower') {
    const dojDate = new Date(worker.doj + 'T00:00:00');
    const now = new Date();
    if (!isNaN(dojDate.getTime()) && now >= dojDate) {
      let years = now.getFullYear() - dojDate.getFullYear();
      let months = now.getMonth() - dojDate.getMonth();
      if (now.getDate() < dojDate.getDate()) months--;
      if (months < 0) { years--; months += 12; }
      if (years === 0 && months === 0) experience = '< 1 mo';
      else if (years <= 0) experience = `${months} mo${months === 1 ? '' : 's'}`;
      else if (months === 0) experience = `${years} yr${years === 1 ? '' : 's'}`;
      else experience = `${years} yr${years === 1 ? '' : 's'} ${months} mo${months === 1 ? '' : 's'}`;
    }
  }

  return c.json({
    worker: {
      id: worker.id,
      name: worker.name,
      department: worker.department,
      designation: worker.designation || (worker.worker_type === 'contract' ? 'External Contractor' : 'Company Staff'),
      worker_type: worker.worker_type,
      doj: worker.doj || null,
      experience,
      service: experience,
      photo: worker.photo || null,
      active: worker.active !== false,
      // Contact communication channels
      phone: worker.phone || '+971 4 3470252',
      mobile: worker.mobile || worker.phone || '+971 50 634 4209',
      whatsapp: worker.whatsapp || worker.mobile || worker.phone || '+9715063442009',
      telegram: worker.telegram || 'altabadubai',
      email: worker.email || 'altabadubai@gmail.com',
      // Company official credentials
      company: 'AL TABA TECHNICAL SERVICES L.L.C',
      company_phone: '+971 4 3470252',
      company_email: 'altabadubai@gmail.com',
      company_address: 'P.O. Box: 410634, Deira Murar Building No. 14, Flat No. 204, Frij Al Murra, Deira Dubai, UAE',
      verified: true,
      verified_at: new Date().toISOString()
    }
  });
});

// --- admin APIs ----------------------------------------------------------------
app.use('/api/admin/*', async (c, next) => {
  const denied = await requireRole(c, 'admin');
  if (denied) return denied;
  await next();
});

app.post('/api/admin/holidays', async (c) => {
  const sb = c.get('sb');
  const { date, name, type } = await c.req.json();
  if (!validDate(date) || !name?.trim()) return c.json({ error: 'Date and name required' }, 400);
  const holType = type === 'company' ? 'company' : 'government';
  const { data, error } = await sb.from('holidays').insert({ date, name: name.trim(), type: holType }).select().single();
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ ok: true, holiday: data });
});

app.delete('/api/admin/holidays/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const { error } = await sb.from('holidays').delete().eq('id', id);
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ ok: true });
});

// --- companies management (admin only) ----------------------------------------
app.post('/api/admin/companies', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const name = (body.name || '').trim();
  if (!name) return c.json({ error: 'Company name is required' }, 400);

  const list = await getCompaniesList(sb);
  const exists = list.some(item => item.name.toLowerCase() === name.toLowerCase());
  if (exists) return c.json({ error: 'Company with this name already exists' }, 400);

  const newCompany = {
    id: 'cmp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    active: true,
    created_at: new Date().toISOString()
  };
  list.push(newCompany);
  await saveCompaniesList(sb, list);
  return c.json({ ok: true, company: newCompany });
});

app.patch('/api/admin/companies/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const body = await c.req.json();
  const list = await getCompaniesList(sb);
  const idx = list.findIndex(item => item.id === id);
  if (idx === -1) return c.json({ error: 'Company not found' }, 404);

  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) return c.json({ error: 'Company name cannot be empty' }, 400);
    list[idx].name = name;
  }
  if (body.active !== undefined) {
    list[idx].active = Boolean(body.active);
  }
  list[idx].updated_at = new Date().toISOString();
  await saveCompaniesList(sb, list);
  return c.json({ ok: true, company: list[idx] });
});

app.delete('/api/admin/companies/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  let list = await getCompaniesList(sb);
  list = list.filter(item => item.id !== id);
  await saveCompaniesList(sb, list);
  return c.json({ ok: true });
});

// --- supervisor management (admin only) ----------------------------------------
app.get('/api/admin/supervisors', async (c) => {
  const sb = c.get('sb');
  const { data, error } = await sb
    .from('supervisors')
    .select('id, username, name, email, phone, active, created_at')
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ supervisors: data || [] });
});

app.post('/api/admin/supervisors', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const username = (body.username || '').trim().toLowerCase();
  const password = (body.password || '').trim();
  const name = (body.name || '').trim();
  const email = (body.email || '').trim().toLowerCase();
  const phone = (body.phone || '').trim();

  if (!username || username.length < 3 || username.length > 50) {
    return c.json({ error: 'Username must be 3-50 characters' }, 400);
  }
  if (!/^[a-z0-9._-]+$/.test(username)) {
    return c.json({ error: 'Username can only contain letters, numbers, dots, hyphens and underscores' }, 400);
  }
  if (!password || password.length < 6) {
    return c.json({ error: 'Password must be at least 6 characters' }, 400);
  }
  if (!name || name.length > 120) {
    return c.json({ error: 'Full name is required' }, 400);
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({ error: 'Invalid email address' }, 400);
  }

  const { data: existing } = await sb.from('supervisors').select('id').eq('username', username).single();
  if (existing) return c.json({ error: 'A supervisor with this username already exists' }, 409);

  const { data, error } = await sb.from('supervisors').insert({
    username, password, name,
    email: email || null, phone: phone || null,
    active: true, created_at: new Date().toISOString(),
  }).select('id, username, name, email, phone, active, created_at').single();
  if (error) return c.json({ error: error.message }, 500);

  return c.json({ ok: true, supervisor: data });
});

app.patch('/api/admin/supervisors/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const body = await c.req.json();
  const updates = {};

  if ('active' in body) updates.active = !!body.active;
  if ('name' in body && body.name?.trim()) updates.name = body.name.trim();
  if ('email' in body) updates.email = body.email?.trim().toLowerCase() || null;
  if ('phone' in body) updates.phone = body.phone?.trim() || null;
  if ('password' in body && body.password?.trim().length >= 6) updates.password = body.password.trim();

  if (Object.keys(updates).length === 0) {
    return c.json({ error: 'No valid fields to update' }, 400);
  }

  const { data, error } = await sb
    .from('supervisors')
    .update(updates)
    .eq('id', id)
    .select('id, username, name, email, phone, active, created_at')
    .single();
  if (error) return c.json({ error: error.message }, 500);
  if (!data) return c.json({ error: 'Supervisor not found' }, 404);

  return c.json({ ok: true, supervisor: data });
});

app.delete('/api/admin/supervisors/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const { error } = await sb.from('supervisors').delete().eq('id', id);
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ ok: true, id });
});

// --- workers archive / restore / delete (admin only) -------------------------
app.get('/api/admin/workers/archived', async (c) => {
  const sb = c.get('sb');
  let { data, error } = await sb
    .from('workers')
    .select('id, name, department, designation, active')
    .eq('active', false)
    .order('name');
  if (error) {
    ({ data, error } = await sb
      .from('workers')
      .select('id, name, department, active')
      .eq('active', false)
      .order('name'));
  }
  if (error) return c.json({ error: error.message }, 500);
  const workers = data || [];
  if (workers.length === 0) return c.json({ workers: [] });

  const { data: extras } = await sb.from('meta').select('key, value').like('key', 'worker_extra:%');
  const extraMap = {};
  for (const e of extras || []) {
    const wid = e.key.replace('worker_extra:', '');
    try { extraMap[wid] = JSON.parse(e.value); } catch {}
  }

  const enriched = await Promise.all(workers.map(async (w) => {
    const ex = extraMap[w.id] || {};
    const { count } = await sb
      .from('attendance')
      .select('date', { count: 'exact', head: true })
      .eq('worker_id', w.id);
    return {
      ...w,
      worker_type: ex.worker_type || (w.department === 'Ext. Manpower' ? 'contract' : 'company'),
      designation: ex.designation || w.designation || null,
      attendanceCount: count || 0,
    };
  }));
  return c.json({ workers: enriched });
});

app.patch('/api/admin/workers/:id/restore', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const { data, error } = await sb
    .from('workers')
    .update({ active: true })
    .eq('id', id)
    .select('id, name, active')
    .single();
  if (error) return c.json({ error: error.message }, 500);
  if (!data) return c.json({ error: 'Worker not found' }, 404);
  return c.json({ ok: true, worker: data });
});

app.delete('/api/admin/workers/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const permanent = c.req.query('permanent') === '1' || c.req.query('permanent') === 'true';

  if (!permanent) {
    // Soft-delete / archive: hides from rosters, dashboard, payroll & trends while preserving historical records
    const { data, error } = await sb
      .from('workers')
      .update({ active: false })
      .eq('id', id)
      .select('id, name, active')
      .single();
    if (error) return c.json({ error: error.message }, 500);
    if (!data) return c.json({ error: 'Worker not found' }, 404);
    return c.json({ ok: true, mode: 'archived', worker: data });
  }

  // Permanent delete: remove attendance records and associated meta keys first, then worker row
  const { error: attErr } = await sb.from('attendance').delete().eq('worker_id', id);
  if (attErr) return c.json({ error: attErr.message }, 500);
  await Promise.all([
    sb.from('meta').delete().eq('key', `worker_extra:${id}`),
    sb.from('meta').delete().eq('key', `worker_site:${id}`),
    sb.from('meta').delete().like('key', `time:${id}:%`),
    sb.from('meta').delete().like('key', `payslip_override:%:${id}`),
  ]);
  const { error: wErr } = await sb.from('workers').delete().eq('id', id);
  if (wErr) return c.json({ error: wErr.message }, 500);
  return c.json({ ok: true, mode: 'deleted', id });
});

// --- delete single attendance record (admin only) ----------------------------
app.delete('/api/admin/attendance', async (c) => {
  const sb = c.get('sb');
  const workerId = c.req.query('workerId');
  const date = c.req.query('date');
  if (!workerId || !validDate(date)) {
    return c.json({ error: 'Invalid workerId or date' }, 400);
  }
  const { error } = await sb.from('attendance').delete().eq('worker_id', workerId).eq('date', date);
  if (error) return c.json({ error: error.message }, 500);
  await sb.from('meta').delete().eq('key', `time:${workerId}:${date}`);
  return c.json({ ok: true, workerId, date });
});

app.get('/api/settings/:key', async (c) => {
  const sb = c.get('sb');
  const key = c.req.param('key');
  const { data } = await sb.from('meta').select('value').eq('key', `setting:${key}`).single();
  return c.json({ key, value: data?.value ?? null });
});

app.patch('/api/settings/:key', async (c) => {
  const sb = c.get('sb');
  const denied = await requireRole(c, 'admin');
  if (denied) return denied;
  const key = c.req.param('key');
  const { value } = await c.req.json();
  const { error } = await sb.from('meta').upsert({ key: `setting:${key}`, value: String(value) });
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ ok: true, key, value: String(value) });
});

app.get('/api/admin/overview', async (c) => {
  const sb = c.get('sb');
  const year = (c.req.query('year') || String(new Date().getUTCFullYear())).slice(0, 4);
  const month = c.req.query('month') ? c.req.query('month').slice(0, 2) : '';
  const today = validDate(c.req.query('today')) ? c.req.query('today') : '';

  const dateStart = month ? `${year}-${month}-01` : `${year}-01-01`;
  const dateEnd = month ? getMonthEndDateIso(year, month) : `${year}-12-31`;

  const timePrefixes = [month ? `time:%:${year}-${month}-%` : `time:%:${year}-%`];
  if (today && ((month && !today.startsWith(`${year}-${month}-`)) || (!month && !today.startsWith(`${year}-`)))) {
    timePrefixes.push(`time:%:${today}`);
  }

  let pYear = Number(year);
  let pMonth = month ? Number(month) - 1 : 0;
  if (month && pMonth < 1) { pMonth = 12; pYear -= 1; }
  const pM = month ? String(pMonth).padStart(2, '0') : '';
  const pEnd = month ? getMonthEndDateIso(pYear, pMonth) : '';

  const ovPrefix = month ? `payslip_override:${year}-${month}:%` : `payslip_override:${year}-%`;
  const [workersRes, recordsRes, extraMetaRes, timeMetaRes, { data: supRows }, companiesList, shiftConfig, todayAttRes, prevRecsRes, latestDateRes, ovMetaRes] = await Promise.all([
    sb.from('workers').select('id, name, department').eq('active', true).order('name'),
    fetchAllRows(() => sb.from('attendance').select('worker_id, date, status, leave_type, is_late').gte('date', dateStart).lte('date', dateEnd).order('date').order('worker_id')),
    fetchAllRows(() => sb.from('meta').select('key, value').like('key', 'worker_extra:%').order('key')),
    fetchAllRows(() => buildTimeMetaQuery(sb, timePrefixes)),
    sb.from('supervisors').select('id, name, active').eq('active', true),
    getCompaniesList(sb),
    getShiftConfig(sb),
    today ? sb.from('attendance').select('worker_id, status, leave_type, is_late').eq('date', today) : Promise.resolve({ data: [] }),
    month ? fetchAllRows(() => sb.from('attendance').select('worker_id, status, leave_type').gte('date', `${pYear}-${pM}-01`).lte('date', pEnd).order('date').order('worker_id')) : Promise.resolve({ data: [] }),
    sb.from('attendance').select('date').order('date', { ascending: false }).limit(1),
    fetchAllRows(() => sb.from('meta').select('key, value').like('key', ovPrefix).order('key')),
  ]);
  if (workersRes?.error) return c.json({ error: `Database unavailable: ${workersRes.error.message}` }, 503);
  if (recordsRes?.error) return c.json({ error: `Database unavailable: ${recordsRes.error.message}` }, 503);
  const workers = workersRes?.data;
  const records = recordsRes?.data;
  const extraMeta = extraMetaRes?.data;
  const timeMeta = timeMetaRes?.data;

  const extraMap = {};
  for (const e of extraMeta || []) {
    const wid = e.key.replace('worker_extra:', '');
    try {
      const parsed = JSON.parse(e.value);
      if (parsed.designation && String(parsed.designation).trim().toLowerCase() === 'oner') {
        parsed.designation = 'Owner';
      }
      extraMap[wid] = parsed;
    } catch {}
  }

  const ovMap = {};
  const ovHousingSumMap = {};
  for (const row of ovMetaRes?.data || []) {
    const parts = row.key.split(':');
    const wid = parts[2];
    if (!wid) continue;
    try {
      const parsed = JSON.parse(row.value);
      if (month) {
        ovMap[wid] = parsed;
      } else {
        const hv = parsed.housingExpense != null ? Math.max(0, Number(parsed.housingExpense) || 0) : null;
        if (hv != null) {
          ovHousingSumMap[wid] = (ovHousingSumMap[wid] || 0) + hv;
        }
      }
    } catch {}
  }

  const workerTypeMap = {};
  const workerInfoMap = {};
  const byWorker = {};
  for (const w of workers || []) {
    const ex = extraMap[w.id] || {};
    const wt = ex.worker_type === 'contract' || w.department === 'Ext. Manpower' ? 'contract' : 'company';
    workerTypeMap[w.id] = wt;
    workerInfoMap[w.id] = w;
    byWorker[w.id] = { ...w, presentDays: 0, lateDays: 0, absentDays: 0, noWorkDays: 0, ml: 0, annual: 0, emergency: 0, workRelated: 0, casual: 0, unpaid: 0, unspecified: 0 };
  }

  const dailyBuckets = {};
  const ensureDay = (d) => {
    if (!dailyBuckets[d]) {
      dailyBuckets[d] = {
        date: d,
        company: { dutyHours: 0, overtimeHours: 0, wage: 0, present: 0, late: 0, absent: 0, noWork: 0, timedPresent: 0 },
        contract: { dutyHours: 0, overtimeHours: 0, wage: 0, present: 0, late: 0, absent: 0, noWork: 0, timedPresent: 0 },
      };
    }
    return dailyBuckets[d];
  };

  const presentSet = new Set();
  const annualSet = new Set();
  for (const r of records || []) {
    if (r.leave_type === 'no_work' || r.status === 'no_work') {
      r.status = 'no_work';
      r.leave_type = null;
    }
    const w = byWorker[r.worker_id];
    if (!w) continue;
    const wt = workerTypeMap[r.worker_id] || 'company';
    const dayBucket = r.date ? ensureDay(r.date)[wt] : null;
    if (r.status === 'present') {
      w.presentDays++;
      if (r.date) presentSet.add(`${r.worker_id}:${r.date}`);
      if (dayBucket) dayBucket.present++;
      if (r.is_late) {
        w.lateDays++;
        if (dayBucket) dayBucket.late++;
      }
    } else if (r.status === 'no_work') {
      w.noWorkDays = (w.noWorkDays || 0) + 1;
      if (dayBucket) dayBucket.noWork++;
    } else {
      w.absentDays++;
      if (dayBucket) dayBucket.absent++;
      const lt = r.leave_type || 'unspecified';
      if (lt === 'annual' && r.date) annualSet.add(`${r.worker_id}:${r.date}`);
      const key = lt === 'work_related' ? 'workRelated' : lt;
      if (key in w) w[key]++;
    }
  }

  let todayRecs = [];
  if (today) {
    todayRecs = (todayAttRes?.data || []).filter((r) => Boolean(workerInfoMap[r.worker_id]));
  }
  const todayPresentSet = new Set();
  for (const r of todayRecs) {
    if (r.leave_type === 'no_work' || r.status === 'no_work') {
      r.status = 'no_work';
      r.leave_type = null;
    }
    if (r.status === 'present') todayPresentSet.add(r.worker_id);
  }

  const wageMap = {};
  const siteCounts = {};
  let todayLoggedHours = 0;
  let todayTimedCount = 0;
  let todayPendingOut = 0;
  let todayClockedIn = 0;
  const todayTimeMap = {};

  for (const t of timeMeta || []) {
    const parts = t.key.split(':');
    const wid = parts[1], date = parts[2];
    if (!byWorker[wid]) continue;
    try {
      const tv = JSON.parse(t.value);
      if (today && date === today && todayPresentSet.has(wid)) {
        todayTimeMap[wid] = tv;
        if (tv.time_in) todayClockedIn++;
        if (tv.time_in && !tv.time_out) todayPendingOut++;
        todayLoggedHours += (Number(tv.duty_hours) || 0) + (Number(tv.overtime_hours) || 0);
        todayTimedCount++;
      }
      if (date < dateStart || date > dateEnd) continue;
      const isPres = presentSet.has(`${wid}:${date}`);
      const isAnn = annualSet.has(`${wid}:${date}`);
      if (!isPres && !isAnn) continue;
      if (!wageMap[wid]) wageMap[wid] = { totalDutyHours: 0, totalOvertimeHours: 0, totalDailyWage: 0, totalOvertimeWage: 0, totalLunchAllow: 0 };
      const dHrs = Number(tv.duty_hours) || 0;
      const oHrs = isPres ? (Number(tv.overtime_hours) || 0) : 0;
      const dWage = Number(tv.daily_wage) || 0;
      const oWage = isPres ? (Number(tv.overtime_wage) || 0) : 0;
      const dLunch = Number(tv.daily_lunch_allow) || 0;
      wageMap[wid].totalDutyHours += dHrs;
      wageMap[wid].totalOvertimeHours += oHrs;
      wageMap[wid].totalDailyWage += dWage;
      wageMap[wid].totalOvertimeWage += oWage;
      wageMap[wid].totalLunchAllow += dLunch;

      const wt = workerTypeMap[wid] || 'company';
      const db = ensureDay(date)[wt];
      db.dutyHours += dHrs;
      db.overtimeHours += oHrs;
      db.wage += dWage + oWage;
      if (isPres) db.timedPresent++;

      if (tv.site && typeof tv.site === 'string') {
        const sName = tv.site.trim();
        if (sName) {
          if (!siteCounts[wid]) siteCounts[wid] = {};
          siteCounts[wid][sName] = (siteCounts[wid][sName] || 0) + 1;
        }
      }
    } catch {}
  }

  const rows = Object.values(byWorker).map((r) => {
    const extra = extraMap[r.id] || {};
    const wages = wageMap[r.id] || {};
    const sc = siteCounts[r.id] || {};
    let primarySite = null;
    let primarySiteName = null;
    let maxSiteDays = 0;
    for (const [sName, sDays] of Object.entries(sc)) {
      if (sDays > maxSiteDays) {
        maxSiteDays = sDays;
        primarySiteName = sName;
        primarySite = `${sName} (${sDays}d)`;
      }
    }
    const dob = 'dob' in extra ? (extra.dob || null) : (DEFAULT_DOBS[r.id] || null);
    let desig = extra.designation || r.designation || null;
    if (desig && String(desig).trim().toLowerCase() === 'oner') desig = 'Owner';
    const workerOverride = month ? (ovMap[r.id] || null) : null;
    const defaultHousingMo = Math.max(0, Number(extra.housing_expense || 0));
    const effectiveHousingTotal = month
      ? (workerOverride && workerOverride.housingExpense != null && workerOverride.housingExpense !== ''
          ? Math.max(0, Number(workerOverride.housingExpense) || 0)
          : defaultHousingMo)
      : (Math.max(0, Number(ovHousingSumMap[r.id] || 0)) || Math.round(defaultHousingMo * 12 * 100) / 100);
    return {
      ...r,
      ...extra,
      dob,
      designation: desig,
      primarySite,
      primarySiteName,
      payslipOverride: workerOverride,
      effectiveHousingExpense: Math.round(effectiveHousingTotal * 100) / 100,
      totalDutyHours: Math.round((wages.totalDutyHours || 0) * 100) / 100,
      totalOvertimeHours: Math.round((wages.totalOvertimeHours || 0) * 100) / 100,
      totalDailyWage: Math.round((wages.totalDailyWage || 0) * 100) / 100,
      totalOvertimeWage: Math.round((wages.totalOvertimeWage || 0) * 100) / 100,
      totalLunchAllow: Math.round((wages.totalLunchAllow || 0) * 100) / 100,
      totalWage: Math.round(((wages.totalDailyWage || 0) + (wages.totalOvertimeWage || 0)) * 100) / 100,
      pct: r.presentDays + r.absentDays > 0
        ? Math.round((r.presentDays / (r.presentDays + r.absentDays)) * 1000) / 10
        : null,
    };
  });

  let todayStats = null;
  if (today) {
    const absentTodayList = [];
    const byScope = {
      company: { present: 0, late: 0, onTime: 0, absent: 0, noWork: 0, totalWorkers: 0 },
      contract: { present: 0, late: 0, onTime: 0, absent: 0, noWork: 0, totalWorkers: 0 },
    };
    for (const w of workers || []) {
      const wt = workerTypeMap[w.id] || 'company';
      byScope[wt].totalWorkers++;
    }
    for (const r of todayRecs) {
      const wt = workerTypeMap[r.worker_id] || 'company';
      if (r.status === 'present') {
        byScope[wt].present++;
        if (r.is_late) byScope[wt].late++;
        else byScope[wt].onTime++;
      } else if (r.status === 'no_work') {
        byScope[wt].noWork++;
      } else if (r.status === 'absent') {
        byScope[wt].absent++;
        const wInfo = workerInfoMap[r.worker_id];
        if (wInfo) {
          absentTodayList.push({
            id: wInfo.id,
            name: wInfo.name,
            department: wInfo.department,
            leaveType: r.leave_type || 'unspecified',
          });
        }
      }
    }
    const present = byScope.company.present + byScope.contract.present;
    const late = byScope.company.late + byScope.contract.late;
    const absent = byScope.company.absent + byScope.contract.absent;
    const noWork = byScope.company.noWork + byScope.contract.noWork;
    const defaultShiftHrs = Number(shiftConfig?.work_hours) > 0 ? Number(shiftConfig.work_hours) : 8;
    // Fill fallback hours only for present workers missing time metadata
    if (present > todayTimedCount) {
      todayLoggedHours += (present - todayTimedCount) * defaultShiftHrs;
    }
    const clockedOrMarked = Math.max(todayClockedIn, present);
    todayStats = {
      marked: todayRecs.length,
      present,
      onTime: Math.max(0, present - late),
      late,
      absent,
      noWork,
      totalWorkers: (workers || []).length,
      loggedHours: Math.round(todayLoggedHours * 10) / 10,
      clockedIn: clockedOrMarked,
      pendingClockOut: todayPendingOut,
      unmarked: Math.max(0, (workers || []).length - todayRecs.length),
      absentTodayList,
      company: byScope.company,
      contract: byScope.contract,
    };
  }

  // Previous month comparison for attendance delta badge (already fetched in parallel)
  let prevPct = null;
  if (month) {
    let pPres = 0, pAbs = 0;
    for (const r of prevRecsRes?.data || []) {
      if (!workerInfoMap[r.worker_id]) continue;
      if (r.leave_type === 'no_work' || r.status === 'no_work') continue;
      if (r.status === 'present') pPres++;
      else pAbs++;
    }
    if (pPres + pAbs > 0) {
      prevPct = Math.round((pPres / (pPres + pAbs)) * 1000) / 10;
    }
  }
  const latestRowDate = latestDateRes?.data?.[0]?.date || null;
  const latestDataPeriod = latestRowDate && /^\d{4}-\d{2}-\d{2}$/.test(latestRowDate)
    ? { year: latestRowDate.slice(0, 4), month: latestRowDate.slice(5, 7), date: latestRowDate }
    : null;

  const defaultShiftHrs = Number(shiftConfig?.work_hours) > 0 ? Number(shiftConfig.work_hours) : 8;
  const dailySeries = Object.values(dailyBuckets)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      const coMissing = Math.max(0, d.company.present - (d.company.timedPresent || 0));
      const ctMissing = Math.max(0, d.contract.present - (d.contract.timedPresent || 0));
      const coDuty = d.company.dutyHours + coMissing * defaultShiftHrs;
      const ctDuty = d.contract.dutyHours + ctMissing * defaultShiftHrs;
      return {
        date: d.date,
        company: {
          ...d.company,
          dutyHours: Math.round(coDuty * 100) / 100,
          overtimeHours: Math.round(d.company.overtimeHours * 100) / 100,
          wage: Math.round(d.company.wage * 100) / 100,
        },
        contract: {
          ...d.contract,
          dutyHours: Math.round(ctDuty * 100) / 100,
          overtimeHours: Math.round(d.contract.overtimeHours * 100) / 100,
          wage: Math.round(d.contract.wage * 100) / 100,
        },
      };
    });

  const sumPresent = rows.reduce((s, r) => s + r.presentDays, 0);
  const sumAbsent = rows.reduce((s, r) => s + r.absentDays, 0);
  const sumNoWork = rows.reduce((s, r) => s + (r.noWorkDays || 0), 0);
  const period = month ? `${year}-${month}` : year;
  return c.json({
    year, month,
    todayStats,
    rows,
    dailySeries,
    activeSitesCount: (companiesList || []).filter((cmp) => cmp.active !== false).length,
    activeSitesList: (companiesList || []).filter((cmp) => cmp.active !== false).map((cmp) => cmp.name),
    activeSupervisorsCount: (supRows || []).length,
    shiftConfig,
    prevPct,
    latestDataPeriod,
    overall: {
      presentDays: sumPresent,
      absentDays: sumAbsent,
      noWorkDays: sumNoWork,
      pct: sumPresent + sumAbsent > 0
        ? Math.round((sumPresent / (sumPresent + sumAbsent)) * 1000) / 10
        : null,
    },
  });
});

function buildIsoDateRange(startIso, endIso) {
  const out = [];
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  let cur = Date.UTC(sy, sm - 1, sd);
  const stop = Date.UTC(ey, em - 1, ed);
  while (cur <= stop && out.length < 35) {
    out.push(new Date(cur).toISOString().slice(0, 10));
    cur += 86400000;
  }
  return out;
}

app.get('/api/admin/attendance-details', async (c) => {
  const sb = c.get('sb');
  const fallbackToday = new Date().toISOString().slice(0, 10);
  const todayParam = validDate(c.req.query('today')) ? c.req.query('today') : fallbackToday;
  let start = validDate(c.req.query('start')) ? c.req.query('start') : todayParam;
  let end = validDate(c.req.query('end')) ? c.req.query('end') : start;
  if (start > end) [start, end] = [end, start];

  const dates = buildIsoDateRange(start, end);
  const effectiveEnd = dates[dates.length - 1] || end;

  const monthPrefixes = [];
  if (dates.length > 0 && dates.length <= 62) {
    const monthsSet = new Set(dates.map((d) => `time:%:${d.slice(0, 7)}-%`));
    monthPrefixes.push(...monthsSet);
  } else {
    monthPrefixes.push('time:%');
  }

  const [{ data: workers }, recordsRes, { data: holidayRows }, { data: extraMeta }, { data: timeMeta }, shiftConfig] = await Promise.all([
    sb.from('workers').select('id, name, department').eq('active', true).order('name'),
    fetchAllRows(() => sb.from('attendance').select('worker_id, date, status, leave_type, is_late, notes, recorded_by, updated_at, time_in, time_out, duty_hours, overtime_hours').gte('date', start).lte('date', effectiveEnd).order('date').order('worker_id')),
    sb.from('holidays').select('date, name, type').gte('date', start).lte('date', effectiveEnd),
    fetchAllRows(() => sb.from('meta').select('key, value').like('key', 'worker_extra:%').order('key')),
    fetchAllRows(() => buildTimeMetaQuery(sb, monthPrefixes)),
    getShiftConfig(sb),
  ]);
  let records = recordsRes?.data;
  if (recordsRes?.error) {
    ({ data: records } = await fetchAllRows(() => sb.from('attendance').select('worker_id, date, status, leave_type, is_late, notes, recorded_by, updated_at').gte('date', start).lte('date', effectiveEnd).order('date').order('worker_id')));
  }
  if (!records) {
    ({ data: records } = await fetchAllRows(() => sb.from('attendance').select('worker_id, date, status, leave_type, is_late, notes').gte('date', start).lte('date', effectiveEnd).order('date').order('worker_id')));
  }

  const extraMap = {};
  for (const e of extraMeta || []) {
    const wid = e.key.replace('worker_extra:', '');
    try {
      const parsed = JSON.parse(e.value);
      if (parsed.designation && String(parsed.designation).trim().toLowerCase() === 'oner') {
        parsed.designation = 'Owner';
      }
      extraMap[wid] = parsed;
    } catch {}
  }

  const timeMap = {};
  for (const t of timeMeta || []) {
    const parts = t.key.split(':');
    const wid = parts[1];
    const date = parts[2];
    if (!wid || !date || date < start || date > effectiveEnd) continue;
    try {
      timeMap[`${wid}:${date}`] = JSON.parse(t.value);
    } catch {}
  }

  const holidayMap = {};
  for (const h of holidayRows || []) {
    if (h.date) holidayMap[h.date] = { name: h.name, type: h.type || 'public' };
  }

  const recordMap = {};
  for (const r of records || []) {
    if (!r.worker_id || !r.date) continue;
    const isNoWork = r.leave_type === 'no_work' || r.status === 'no_work';
    const normStatus = isNoWork
      ? 'no_work'
      : (r.status === 'present' ? (r.is_late ? 'late' : 'present') : 'absent');
    const normLeave = isNoWork ? null : (r.status === 'absent' ? (r.leave_type || 'unspecified') : null);
    recordMap[`${r.worker_id}:${r.date}`] = {
      status: normStatus,
      leaveType: normLeave,
      isLate: Boolean(r.is_late && normStatus === 'late'),
      notes: r.notes || '',
      timeIn: r.time_in || null,
      timeOut: r.time_out || null,
      dutyHours: r.duty_hours,
      overtimeHours: r.overtime_hours,
      recordedBy: r.recorded_by || null,
      updatedAt: r.updated_at || null,
    };
  }

  const defaultShiftHrs = shiftConfig?.work_hours || 8;
  const dailyMap = {};
  for (const d of dates) {
    const [yy, mm, dd] = d.split('-').map(Number);
    const dow = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
    dailyMap[d] = {
      date: d,
      dow,
      isSunday: dow === 0,
      holiday: holidayMap[d] || null,
      present: 0,
      onTime: 0,
      late: 0,
      absent: 0,
      noWork: 0,
      unmarked: 0,
    };
  }

  const workerRows = (workers || []).map((w) => {
    const ex = extraMap[w.id] || {};
    const workerType = ex.worker_type === 'contract' || w.department === 'Ext. Manpower' ? 'contract' : 'company';
    let desig = ex.designation || null;
    if (desig && String(desig).trim().toLowerCase() === 'oner') desig = 'Owner';

    let present = 0;
    let onTime = 0;
    let late = 0;
    let absent = 0;
    let noWork = 0;
    let unmarked = 0;
    let totalDutyHours = 0;
    let totalOvertimeHours = 0;
    const leaves = { ml: 0, annual: 0, emergency: 0, work_related: 0, casual: 0, unpaid: 0, unspecified: 0 };
    const siteCounts = {};
    const recordsByDate = {};

    for (const d of dates) {
      const rec = recordMap[`${w.id}:${d}`];
      const tv = timeMap[`${w.id}:${d}`];
      const dm = dailyMap[d];

      if (!rec) {
        unmarked++;
        dm.unmarked++;
        continue;
      }

      const rawDuty = tv?.duty_hours != null ? Number(tv.duty_hours) : rec.dutyHours;
      const rawOt = tv?.overtime_hours != null ? Number(tv.overtime_hours) : rec.overtimeHours;
      const dHrs = rawDuty != null
        ? Number(rawDuty)
        : ((rec.status === 'present' || rec.status === 'late') ? defaultShiftHrs : 0);
      const oHrs = Number(rawOt || 0);
      const site = tv?.site && typeof tv.site === 'string' ? tv.site.trim() : null;

      if (site) siteCounts[site] = (siteCounts[site] || 0) + 1;

      if (rec.status === 'present') {
        present++;
        onTime++;
        dm.present++;
        dm.onTime++;
        totalDutyHours += dHrs;
        totalOvertimeHours += oHrs;
      } else if (rec.status === 'late') {
        present++;
        late++;
        dm.present++;
        dm.late++;
        totalDutyHours += dHrs;
        totalOvertimeHours += oHrs;
      } else if (rec.status === 'no_work') {
        noWork++;
        dm.noWork++;
      } else {
        absent++;
        dm.absent++;
        const lk = rec.leaveType || 'unspecified';
        if (lk in leaves) leaves[lk]++;
        else leaves.unspecified++;
      }

      recordsByDate[d] = {
        status: rec.status,
        leaveType: rec.leaveType,
        timeIn: tv?.time_in || rec.timeIn || null,
        timeOut: tv?.time_out || rec.timeOut || null,
        dutyHours: Math.round(dHrs * 100) / 100,
        overtimeHours: Math.round(oHrs * 100) / 100,
        site,
        otType: tv?.ot_type || null,
        notes: rec.notes || '',
        recordedBy: tv?.recorded_by || rec.recordedBy || null,
        updatedAt: tv?.updated_at || rec.updatedAt || null,
      };
    }

    let primarySite = null;
    let maxSiteDays = 0;
    for (const [sName, cnt] of Object.entries(siteCounts)) {
      if (cnt > maxSiteDays) {
        maxSiteDays = cnt;
        primarySite = sName;
      }
    }

    const totalMarked = present + absent;
    return {
      id: w.id,
      name: w.name,
      department: w.department,
      worker_type: workerType,
      designation: desig,
      primarySite,
      summary: {
        present,
        onTime,
        late,
        absent,
        noWork,
        unmarked,
        totalMarked,
        attendancePct: totalMarked > 0 ? Math.round((present / totalMarked) * 1000) / 10 : null,
        totalDutyHours: Math.round(totalDutyHours * 10) / 10,
        totalOvertimeHours: Math.round(totalOvertimeHours * 10) / 10,
      },
      leaves,
      recordsByDate,
    };
  });

  const totals = workerRows.reduce(
    (acc, w) => {
      acc.presentMarks += w.summary.present;
      acc.onTimeMarks += w.summary.onTime;
      acc.lateMarks += w.summary.late;
      acc.absentMarks += w.summary.absent;
      acc.noWorkMarks += w.summary.noWork;
      acc.unmarkedSlots += w.summary.unmarked;
      acc.dutyHours += w.summary.totalDutyHours;
      acc.overtimeHours += w.summary.totalOvertimeHours;
      acc.ml += w.leaves.ml;
      acc.annual += w.leaves.annual;
      acc.otherLeaves += w.leaves.emergency + w.leaves.work_related + w.leaves.casual + w.leaves.unpaid + w.leaves.unspecified;
      return acc;
    },
    {
      totalWorkers: workerRows.length,
      presentMarks: 0,
      onTimeMarks: 0,
      lateMarks: 0,
      absentMarks: 0,
      noWorkMarks: 0,
      unmarkedSlots: 0,
      dutyHours: 0,
      overtimeHours: 0,
      ml: 0,
      annual: 0,
      otherLeaves: 0,
    }
  );
  totals.dutyHours = Math.round(totals.dutyHours * 10) / 10;
  totals.overtimeHours = Math.round(totals.overtimeHours * 10) / 10;
  totals.overallPct = totals.presentMarks + totals.absentMarks > 0
    ? Math.round((totals.presentMarks / (totals.presentMarks + totals.absentMarks)) * 1000) / 10
    : null;

  return c.json({
    start,
    end: effectiveEnd,
    dates,
    dailyTotals: dates.map((d) => dailyMap[d]),
    holidays: holidayRows || [],
    shiftConfig,
    totals,
    workers: workerRows,
  });
});

app.get('/api/admin/worker/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const year = (c.req.query('year') || String(new Date().getUTCFullYear())).slice(0, 4);

  let { data: worker } = await sb.from('workers')
    .select('id, name, department, daily_rate, basic_salary, allowance, ot_rate, designation, active, created_at')
    .eq('id', id).single();
  if (!worker) {
    ({ data: worker } = await sb.from('workers')
      .select('id, name, department, daily_rate, active, created_at')
      .eq('id', id).single());
  }
  if (!worker) return c.json({ error: 'unknown worker' }, 404);

  const { data: wExtra } = await sb.from('meta').select('value').eq('key', `worker_extra:${id}`).single();
  if (wExtra?.value) { try { Object.assign(worker, JSON.parse(wExtra.value)); } catch {} }
  if (!worker.worker_type) worker.worker_type = 'company';

  const dateStart = `${year}-01-01`;
  const dateEnd = `${year}-12-31`;

  let { data: records } = await sb.from('attendance')
    .select('date, status, leave_type, notes, recorded_by, recorded_at, updated_at, is_late, time_in, time_out, duty_hours, overtime_hours, daily_wage, overtime_wage')
    .eq('worker_id', id).gte('date', dateStart).lte('date', dateEnd).order('date');
  if (!records) {
    ({ data: records } = await sb.from('attendance')
      .select('date, status, leave_type, notes, recorded_by, recorded_at, updated_at, is_late')
      .eq('worker_id', id).gte('date', dateStart).lte('date', dateEnd).order('date'));
  }

  const { data: timeEntries } = await fetchAllRows(() => sb.from('meta').select('key, value').like('key', `time:${id}:${year}-%`).order('key'));
  const timeMap = {};
  for (const t of timeEntries || []) {
    const d = t.key.split(':')[2];
    try { timeMap[d] = JSON.parse(t.value); } catch {}
  }
  for (const r of records || []) {
    if (r.leave_type === 'no_work' || r.status === 'no_work') {
      r.status = 'no_work';
      r.leave_type = null;
    }
    const td = timeMap[r.date];
    if (td) {
      if (!r.time_in) r.time_in = td.time_in || null;
      if (!r.time_out) r.time_out = td.time_out || null;
      if (r.duty_hours === null || r.duty_hours === undefined) r.duty_hours = td.duty_hours;
      if (r.overtime_hours === null || r.overtime_hours === undefined) r.overtime_hours = td.overtime_hours;
      if (r.daily_wage === null || r.daily_wage === undefined) r.daily_wage = td.daily_wage;
      if (r.overtime_wage === null || r.overtime_wage === undefined) r.overtime_wage = td.overtime_wage;
      if (td.ot_type) r.ot_type = td.ot_type;
      if (td.site) r.site = td.site;
    }
    if (!r.ot_type && r.status === 'present') {
      if (r.notes?.includes('Sunday Overtime')) r.ot_type = 'sunday';
      else if (r.notes?.includes('Holiday Overtime')) r.ot_type = 'holiday';
      else if (r.notes?.includes('Full Day Overtime') || r.notes?.includes('Full Day OT')) r.ot_type = 'full_ot';
      else if (r.notes?.includes('Weekly Off') || r.notes?.includes('Saturday OT')) r.ot_type = 'weekly_off';
    }
  }

  const monthMap = {};
  for (const r of records || []) {
    const m = r.date.slice(5, 7);
    if (!monthMap[m]) monthMap[m] = {
      month: m,
      presentDays: 0,
      lateDays: 0,
      absentDays: 0,
      noWorkDays: 0,
      ml: 0,
      annual: 0,
      emergency: 0,
      workRelated: 0,
      casual: 0,
      unpaid: 0,
      unspecified: 0,
      totalDutyHours: 0,
      totalOvertimeHours: 0,
      sundayOtHours: 0,
      holidayOtHours: 0,
      totalDailyWage: 0,
      totalOvertimeWage: 0,
      totalLunchAllow: 0,
    };
    const mm = monthMap[m];
    if (r.status === 'present') {
      mm.presentDays++;
      if (r.is_late) mm.lateDays++;
      mm.totalDutyHours += Number(r.duty_hours) || 0;
      const otH = Number(r.overtime_hours) || 0;
      mm.totalOvertimeHours += otH;
      if (r.ot_type === 'sunday' || r.ot_type === 'weekly_off' || r.ot_type === 'saturday') {
        mm.sundayOtHours += otH;
      } else if (r.ot_type === 'holiday') {
        mm.holidayOtHours += otH;
      }
      mm.totalDailyWage += Number(r.daily_wage) || 0;
      mm.totalOvertimeWage += Number(r.overtime_wage) || 0;
      mm.totalLunchAllow += Number(timeMap[r.date]?.daily_lunch_allow) || 0;
    } else if (r.status === 'no_work') {
      mm.noWorkDays = (mm.noWorkDays || 0) + 1;
    } else {
      mm.absentDays++;
      const lt = r.leave_type || 'unspecified';
      if (lt === 'annual') {
        mm.totalDutyHours += Number(r.duty_hours) || 0;
        mm.totalDailyWage += Number(r.daily_wage) || 0;
        mm.totalLunchAllow += Number(timeMap[r.date]?.daily_lunch_allow) || 0;
      }
      const key = lt === 'work_related' ? 'workRelated' : lt;
      if (key in mm) mm[key]++;
    }
  }
  for (const mm of Object.values(monthMap)) {
    mm.totalDutyHours = Math.round(mm.totalDutyHours * 100) / 100;
    mm.totalOvertimeHours = Math.round(mm.totalOvertimeHours * 100) / 100;
    mm.sundayOtHours = Math.round(mm.sundayOtHours * 100) / 100;
    mm.holidayOtHours = Math.round(mm.holidayOtHours * 100) / 100;
    mm.totalDailyWage = Math.round(mm.totalDailyWage * 100) / 100;
    mm.totalOvertimeWage = Math.round(mm.totalOvertimeWage * 100) / 100;
    mm.totalLunchAllow = Math.round(mm.totalLunchAllow * 100) / 100;
    mm.totalWage = mm.totalDailyWage + mm.totalOvertimeWage;
  }
  const monthly = Object.values(monthMap).sort((a, b) => a.month.localeCompare(b.month));

  let payroll = null;
  const dailyRate = worker.daily_rate || 0;
  const basicSalary = worker.basic_salary || 0;
  const dutyRateHr = worker.duty_rate_hr || 0;
  const isContract = worker.worker_type === 'contract' || worker.department === 'Ext. Manpower';
  const hasSalaryInfo = dailyRate > 0 || basicSalary > 0 || dutyRateHr > 0 || isContract || (records && records.length > 0);
  if (hasSalaryInfo) {
    const paidLeaves = ['ml', 'annual', 'casual', 'emergency', 'work_related'];
    let paidDays = 0;
    let unpaidDays = 0;
    let totalDutyHours = 0;
    let totalOvertimeHours = 0;
    let totalDailyWage = 0;
    let totalOvertimeWage = 0;
    for (const r of records || []) {
      if (r.status === 'present') {
        paidDays++;
        totalDutyHours += Number(r.duty_hours) || 0;
        totalOvertimeHours += Number(r.overtime_hours) || 0;
        totalDailyWage += Number(r.daily_wage) || 0;
        totalOvertimeWage += Number(r.overtime_wage) || 0;
      }
      else if (r.status === 'absent' && paidLeaves.includes(r.leave_type)) paidDays++;
      else if (r.status === 'no_work') unpaidDays++;
      else unpaidDays++;
    }
    payroll = {
      dailyRate,
      basicSalary,
      allowance: worker.allowance || 0,
      otRate: worker.ot_rate || 0,
      dutyRateHr,
      paidDays,
      unpaidDays,
      totalDays: paidDays + unpaidDays,
      totalDutyHours: Math.round(totalDutyHours * 100) / 100,
      totalOvertimeHours: Math.round(totalOvertimeHours * 100) / 100,
      totalDailyWage: Math.round(totalDailyWage * 100) / 100,
      totalOvertimeWage: Math.round(totalOvertimeWage * 100) / 100,
      net: Math.round((totalDailyWage + totalOvertimeWage) * 100) / 100,
    };
  }

  return c.json({ worker, year, monthly, records: records || [], payroll });
});

// --- pay slip data ----------------------------------------------------------
app.get('/api/admin/worker/:id/payslip', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const month = c.req.query('month');
  const year = c.req.query('year') || String(new Date().getUTCFullYear());
  if (!month || !/^\d{2}$/.test(month)) return c.json({ error: 'month required (01-12)' }, 400);

  let { data: worker } = await sb.from('workers')
    .select('id, name, department, daily_rate, basic_salary, allowance, ot_rate, designation, created_at')
    .eq('id', id).single();
  if (!worker) {
    ({ data: worker } = await sb.from('workers')
      .select('id, name, department, daily_rate, created_at')
      .eq('id', id).single());
  }
  if (!worker) return c.json({ error: 'unknown worker' }, 404);

  const { data: wExtra } = await sb.from('meta').select('value').eq('key', `worker_extra:${id}`).single();
  if (wExtra?.value) { try { Object.assign(worker, JSON.parse(wExtra.value)); } catch {} }
  if (!worker.worker_type) worker.worker_type = 'company';

  const dateStart = `${year}-${month}-01`;
  const dateEnd = getMonthEndDateIso(year, month);
  const daysInMonth = getDaysInMonth(`${year}-${month}-01`);

  let { data: records } = await sb.from('attendance')
    .select('date, status, leave_type, is_late')
    .eq('worker_id', id).gte('date', dateStart).lte('date', dateEnd).order('date');
  if (!records) records = [];

  const { data: timeEntries } = await sb.from('meta').select('key, value').like('key', `time:${id}:${year}-${month}-%`);
  const timeMap = {};
  for (const t of timeEntries || []) {
    const d = t.key.split(':')[2];
    try { timeMap[d] = JSON.parse(t.value); } catch {}
  }

  const shiftCfg = await getShiftConfig(sb);
  const workHrs = Number(shiftCfg.work_hours) > 0 ? Number(shiftCfg.work_hours) : 8;

  let presentDays = 0, absentDays = 0, lateDays = 0, noWorkDays = 0;
  let totalDutyHours = 0, totalOvertimeHours = 0;
  let totalDutyWage = 0, totalOvertimeWage = 0, totalLunchAllow = 0;
  const leaveCounts = { ml: 0, annual: 0, emergency: 0, workRelated: 0, casual: 0, unpaid: 0, unspecified: 0 };

  for (const r of records) {
    if (r.leave_type === 'no_work' || r.status === 'no_work') {
      r.status = 'no_work';
      r.leave_type = null;
    }
    const td = timeMap[r.date] || {};
    if (r.status === 'present') {
      presentDays++;
      if (r.is_late) lateDays++;
      totalDutyHours += Number(td.duty_hours) || 0;
      totalOvertimeHours += Number(td.overtime_hours) || 0;
      totalDutyWage += Number(td.daily_wage) || 0;
      totalOvertimeWage += Number(td.overtime_wage) || 0;
      totalLunchAllow += Number(td.daily_lunch_allow) || 0;
    } else if (r.status === 'no_work') {
      noWorkDays++;
    } else {
      absentDays++;
      const lt = r.leave_type || 'unspecified';
      if (lt === 'annual') {
        totalDutyHours += Number(td.duty_hours) || 0;
        totalDutyWage += Number(td.daily_wage) || 0;
        totalLunchAllow += Number(td.daily_lunch_allow) || 0;
      }
      const lk = lt === 'work_related' ? 'workRelated' : lt;
      if (lk in leaveCounts) leaveCounts[lk]++;
      else leaveCounts.unspecified++;
    }
  }

  const basic = Number(worker.basic_salary) || 0;
  const allow = Number(worker.allowance) || 0;
  const lunchAllow = Number(worker.lunch_allowance) || 0;
  const addlAllow = Number(worker.additional_allowance) || 0;
  const isContract = worker.worker_type === 'contract' || worker.department === 'Ext. Manpower';

  let hourlyRate, otRateVal;
  if (isContract) {
    hourlyRate = Number(worker.duty_rate_hr) || Number(worker.ot_rate) || 0;
    otRateVal = Number(worker.ot_rate) > 0 ? Number(worker.ot_rate) : hourlyRate;
  } else {
    hourlyRate = (basic + allow) > 0 ? (basic + allow) / (daysInMonth * workHrs) : 0;
    otRateVal = Math.max(0, Number(worker.ot_rate) || 0);
  }

  const payrollCalc = computeWorkerPayroll({
    ...worker,
    ...leaveCounts,
    presentDays,
    absentDays,
    noWorkDays,
    totalDutyHours,
    totalOvertimeHours,
    totalDailyWage: totalDutyWage,
    totalOvertimeWage,
    totalLunchAllow,
  }, { year, month, daysInMonth, mp: 1 });

  const { data: ovRow } = await sb.from('meta').select('value').eq('key', `payslip_override:${year}-${month}:${id}`).single();
  let savedOverride = null;
  if (ovRow?.value) { try { savedOverride = JSON.parse(ovRow.value); } catch {} }

  return c.json({
    worker: {
      id: worker.id, name: worker.name, department: worker.department,
      designation: worker.designation || '', worker_type: worker.worker_type,
      doj: worker.doj || (worker.created_at ? worker.created_at.split('T')[0] : ''),
      lunch_allowance: lunchAllow,
      additional_allowance: addlAllow,
      pay_slip_no: worker.pay_slip_no || null,
      paid_in: worker.paid_in || null,
      wps_provider: worker.wps_provider || null,
      reference_no: worker.reference_no || null,
      lulu_charge: Number(worker.lulu_charge) || 0,
      housing_expense: Number(worker.housing_expense) || 0,
    },
    month, year, daysInMonth,
    override: savedOverride,
    salary: {
      basic, allowance: allow, lunch_allowance: lunchAllow, additional_allowance: addlAllow,
      totalLunchAllow: Math.round(totalLunchAllow * 100) / 100,
      hourlyRate: Math.round(hourlyRate * 100) / 100,
      otRate: Math.round(otRateVal * 100) / 100,
      presentDays, absentDays, lateDays, noWorkDays,
      ...leaveCounts,
      unpaidAbsentDays: payrollCalc.unpaidAbsentDays,
      paidLeaveDays: payrollCalc.paidLeaveDays,
      deduction: payrollCalc.deduction,
      housingExpense: payrollCalc.housingExpense || 0,
      totalDeductions: payrollCalc.totalDeductions ?? payrollCalc.deduction,
      luluCharge: payrollCalc.luluCharge,
      totalDutyHours: Math.round(totalDutyHours * 100) / 100,
      totalOvertimeHours: Math.round(totalOvertimeHours * 100) / 100,
      dutyWage: Math.round(totalDutyWage * 100) / 100,
      overtimeWage: Math.round(totalOvertimeWage * 100) / 100,
      totalSalary: payrollCalc.netPay,
      totalSalaryExact: payrollCalc.netPayExact,
      totalSalaryInt: payrollCalc.netPayInt,
    },
  });
});

// --- Monthly Payslip Manual Overrides --------------------------------------
app.get('/api/admin/payslip-overrides', async (c) => {
  const sb = c.get('sb');
  const year = (c.req.query('year') || String(new Date().getUTCFullYear())).slice(0, 4);
  const month = String(c.req.query('month') || '').padStart(2, '0').slice(0, 2);
  if (!month || month === '00') return c.json({ overrides: {} });
  const prefix = `payslip_override:${year}-${month}:`;
  const { data } = await sb.from('meta').select('key, value').like('key', `${prefix}%`);
  const overrides = {};
  for (const row of data || []) {
    const wid = row.key.slice(prefix.length);
    try { overrides[wid] = JSON.parse(row.value); } catch {}
  }
  return c.json({ overrides });
});

app.put('/api/admin/payslip-override', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const workerId = String(body.workerId || '').trim();
  const year = String(body.year || '').slice(0, 4);
  const month = String(body.month || '').padStart(2, '0').slice(0, 2);
  if (!workerId || !/^\d{4}$/.test(year) || !/^\d{2}$/.test(month)) {
    return c.json({ error: 'Invalid workerId, year, or month' }, 400);
  }
  const key = `payslip_override:${year}-${month}:${workerId}`;
  if (!body.override) {
    const { error } = await sb.from('meta').delete().eq('key', key);
    if (error) return c.json({ error: error.message }, 500);
    return c.json({ ok: true, deleted: true });
  }
  const ov = body.override;
  const cleanNum = (v) => (v !== '' && v != null && Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : null);
  const cleanStr = (v) => (v != null && String(v).trim() !== '' ? String(v).trim() : null);
  const value = {
    name: cleanStr(ov.name),
    designation: cleanStr(ov.designation),
    doj: cleanStr(ov.doj),
    absentDays: cleanNum(ov.absentDays),
    leaveDays: cleanNum(ov.leaveDays),
    dutyHrs: cleanNum(ov.dutyHrs),
    dutyRate: cleanNum(ov.dutyRate),
    dutyPay: cleanNum(ov.dutyPay),
    otHrs: cleanNum(ov.otHrs),
    otRate: cleanNum(ov.otRate),
    otPay: cleanNum(ov.otPay),
    basic: cleanNum(ov.basic),
    allowance: cleanNum(ov.allowance),
    specialAllow: cleanNum(ov.specialAllow),
    specialAllowLabel: cleanStr(ov.specialAllowLabel),
    deduction: cleanNum(ov.deduction),
    housingExpense: cleanNum(ov.housingExpense),
    paidIn: cleanStr(ov.paidIn),
    wpsProvider: cleanStr(ov.wpsProvider),
    referenceNo: cleanStr(ov.referenceNo),
    paySlipNo: cleanStr(ov.paySlipNo),
    updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from('meta').upsert({ key, value: JSON.stringify(value) });
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ ok: true, override: value });
});

// --- Monthly Income & Expense Statement (invoice / sponsor expense, per-site) --------
function sanitizeSiteMoneyMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const name = String(k || '').trim();
    if (!name) continue;
    out[name] = {
      invoice_amount: Math.max(0, Math.round((Number(v?.invoice_amount) || 0) * 100) / 100),
      sponsor_expense: Math.max(0, Math.round((Number(v?.sponsor_expense) || 0) * 100) / 100),
    };
  }
  return out;
}

app.get('/api/admin/income-expense', async (c) => {
  const sb = c.get('sb');
  const year = (c.req.query('year') || String(new Date().getUTCFullYear())).slice(0, 4);
  const month = (c.req.query('month') || '').slice(0, 2);
  const key = month ? `income_expense:${year}-${month}` : `income_expense:${year}`;
  const { data } = await sb.from('meta').select('value').eq('key', key).single();
  let parsed = { invoice_amount: 0, sponsor_expense: 0, sites: {} };
  if (data?.value) {
    try {
      const raw = JSON.parse(data.value);
      parsed = {
        ...parsed,
        ...raw,
        invoice_amount: Math.max(0, Number(raw?.invoice_amount) || 0),
        sponsor_expense: Math.max(0, Number(raw?.sponsor_expense) || 0),
        sites: sanitizeSiteMoneyMap(raw?.sites),
      };
    } catch {}
  }
  return c.json(parsed);
});

app.put('/api/admin/income-expense', async (c) => {
  const sb = c.get('sb');
  const body = await c.req.json();
  const year = String(body.year || new Date().getUTCFullYear()).slice(0, 4);
  const month = body.month ? String(body.month).padStart(2, '0').slice(0, 2) : '';
  const key = month ? `income_expense:${year}-${month}` : `income_expense:${year}`;
  const { data: existingRow } = await sb.from('meta').select('value').eq('key', key).single();
  let existingSites = {};
  if (existingRow?.value) {
    try {
      existingSites = sanitizeSiteMoneyMap(JSON.parse(existingRow.value)?.sites);
    } catch {}
  }

  let nextSites = { ...existingSites };
  let invoiceAmount = Math.max(0, Math.round((Number(body.invoice_amount) || 0) * 100) / 100);
  let sponsorExpense = Math.max(0, Math.round((Number(body.sponsor_expense) || 0) * 100) / 100);

  if (body.sites && typeof body.sites === 'object') {
    nextSites = sanitizeSiteMoneyMap(body.sites);
    const vals = Object.values(nextSites);
    if (vals.length > 0) {
      invoiceAmount = Math.round(vals.reduce((s, v) => s + v.invoice_amount, 0) * 100) / 100;
      sponsorExpense = Math.round(vals.reduce((s, v) => s + v.sponsor_expense, 0) * 100) / 100;
    }
  } else if (body.site && String(body.site).trim()) {
    const cleanSite = String(body.site).trim();
    nextSites[cleanSite] = { invoice_amount: invoiceAmount, sponsor_expense: sponsorExpense };
    const vals = Object.values(nextSites);
    invoiceAmount = Math.round(vals.reduce((s, v) => s + v.invoice_amount, 0) * 100) / 100;
    sponsorExpense = Math.round(vals.reduce((s, v) => s + v.sponsor_expense, 0) * 100) / 100;
  } else {
    const siteKeys = Object.keys(nextSites);
    if (siteKeys.length === 1) {
      nextSites[siteKeys[0]] = { invoice_amount: invoiceAmount, sponsor_expense: sponsorExpense };
    }
  }

  const value = {
    invoice_amount: invoiceAmount,
    sponsor_expense: sponsorExpense,
    sites: nextSites,
    updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from('meta').upsert({ key, value: JSON.stringify(value) });
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ ok: true, ...value });
});

// --- Trends, Charts & AUTO Report Analytics ---------------------------------
function buildAnalyticsDateRange(startIso, endIso, maxDays = 370) {
  const out = [];
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  let cur = Date.UTC(sy, sm - 1, sd);
  const stop = Date.UTC(ey, em - 1, ed);
  while (cur <= stop && out.length < maxDays) {
    out.push(new Date(cur).toISOString().slice(0, 10));
    cur += 86400000;
  }
  return out;
}

function computePrevAnalyticsRange(startIso, endIso) {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const startMonthEnd = new Date(Date.UTC(sy, sm, 0)).getUTCDate();
  // Full calendar month -> previous calendar month
  if (sy === ey && sm === em && sd === 1 && ed === startMonthEnd) {
    const py = sm === 1 ? sy - 1 : sy;
    const pm = sm === 1 ? 12 : sm - 1;
    const pmStr = String(pm).padStart(2, '0');
    const pmEnd = String(new Date(Date.UTC(py, pm, 0)).getUTCDate()).padStart(2, '0');
    return { prevStart: `${py}-${pmStr}-01`, prevEnd: `${py}-${pmStr}-${pmEnd}` };
  }
  // Full calendar year -> previous calendar year
  if (sy === ey && sm === 1 && sd === 1 && em === 12 && ed === 31) {
    return { prevStart: `${sy - 1}-01-01`, prevEnd: `${sy - 1}-12-31` };
  }
  const sMs = Date.UTC(sy, sm - 1, sd);
  const eMs = Date.UTC(ey, em - 1, ed);
  const days = Math.max(1, Math.round((eMs - sMs) / 86400000) + 1);
  const pEndMs = sMs - 86400000;
  const pStartMs = pEndMs - (days - 1) * 86400000;
  return {
    prevStart: new Date(pStartMs).toISOString().slice(0, 10),
    prevEnd: new Date(pEndMs).toISOString().slice(0, 10),
  };
}

function listYearMonthsBetween(startIso, endIso) {
  const months = [];
  let [y, m] = startIso.slice(0, 7).split('-').map(Number);
  const [ey, em] = endIso.slice(0, 7).split('-').map(Number);
  let guard = 0;
  while ((y < ey || (y === ey && m <= em)) && guard < 24) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    guard += 1;
  }
  return months;
}

app.get('/api/admin/analytics', async (c) => {
  const sb = c.get('sb');
  const fallbackToday = new Date().toISOString().slice(0, 10);
  const todayParam = validDate(c.req.query('today')) ? c.req.query('today') : fallbackToday;
  let start = validDate(c.req.query('start')) ? c.req.query('start') : `${todayParam.slice(0, 7)}-01`;
  let end = validDate(c.req.query('end')) ? c.req.query('end') : getMonthEndDateIso(todayParam.slice(0, 4), todayParam.slice(5, 7));
  if (start > end) [start, end] = [end, start];

  const dates = buildAnalyticsDateRange(start, end, 370);
  const effectiveEnd = dates[dates.length - 1] || end;
  const { prevStart, prevEnd } = computePrevAnalyticsRange(start, effectiveEnd);
  const activeMonths = listYearMonthsBetween(start, effectiveEnd);
  const prevMonths = listYearMonthsBetween(prevStart, prevEnd);
  const allNeededMonths = [...new Set([...activeMonths, ...prevMonths])];
  const monthPrefixes = allNeededMonths.length <= 6
    ? allNeededMonths.map((ym) => `time:%:${ym}-%`)
    : ['time:%'];

  const [
    workersRes,
    attRes,
    prevAttRes,
    holidayRes,
    extraMetaRes,
    timeMetaRes,
    ieMetaRes,
    ovMetaRes,
    companiesList,
    shiftConfig,
    allAttDatesRes,
  ] = await Promise.all([
    sb.from('workers').select('id, name, department, daily_rate, basic_salary, allowance, ot_rate, designation').eq('active', true).order('name'),
    fetchAllRows(() => sb.from('attendance').select('worker_id, date, status, leave_type, is_late, duty_hours, overtime_hours, daily_wage, overtime_wage').gte('date', start).lte('date', effectiveEnd).order('date').order('worker_id')),
    fetchAllRows(() => sb.from('attendance').select('worker_id, date, status, leave_type, is_late, duty_hours, overtime_hours, daily_wage, overtime_wage').gte('date', prevStart).lte('date', prevEnd).order('date').order('worker_id')),
    sb.from('holidays').select('date, name, type').gte('date', start).lte('date', effectiveEnd),
    fetchAllRows(() => sb.from('meta').select('key, value').like('key', 'worker_extra:%').order('key')),
    fetchAllRows(() => buildTimeMetaQuery(sb, monthPrefixes)),
    fetchAllRows(() => sb.from('meta').select('key, value').like('key', 'income_expense:%').order('key')),
    fetchAllRows(() => sb.from('meta').select('key, value').like('key', 'payslip_override:%').order('key')),
    getCompaniesList(sb),
    getShiftConfig(sb),
    fetchAllRows(() => sb.from('attendance').select('date').order('date', { ascending: false })),
  ]);

  let workers = workersRes?.data || [];
  if (workersRes?.error) {
    const fb = await sb.from('workers').select('id, name, department, daily_rate').eq('active', true).order('name');
    if (fb.error) return c.json({ error: `Database unavailable: ${fb.error.message}` }, 503);
    workers = fb.data || [];
  }
  let attRows = attRes?.data || [];
  if (attRes?.error) {
    const fb = await fetchAllRows(() => sb.from('attendance').select('worker_id, date, status, leave_type, is_late').gte('date', start).lte('date', effectiveEnd).order('date').order('worker_id'));
    if (fb.error) return c.json({ error: `Database unavailable: ${fb.error.message}` }, 503);
    attRows = fb.data || [];
  }
  let prevAttRows = prevAttRes?.data || [];
  if (prevAttRes?.error) {
    const fb = await fetchAllRows(() => sb.from('attendance').select('worker_id, date, status, leave_type, is_late').gte('date', prevStart).lte('date', prevEnd).order('date').order('worker_id'));
    prevAttRows = fb.data || [];
  }

  const extraMap = {};
  for (const e of extraMetaRes?.data || []) {
    const wid = e.key.replace('worker_extra:', '');
    try {
      const parsed = JSON.parse(e.value);
      if (parsed.designation && String(parsed.designation).trim().toLowerCase() === 'oner') {
        parsed.designation = 'Owner';
      }
      extraMap[wid] = parsed;
    } catch {}
  }

  const workerMetaMap = {};
  const workerList = workers.map((w) => {
    const ex = extraMap[w.id] || {};
    const workerType = ex.worker_type === 'contract' || w.department === 'Ext. Manpower' ? 'contract' : 'company';
    let desig = ex.designation || w.designation || null;
    if (desig && String(desig).trim().toLowerCase() === 'oner') desig = 'Owner';
    const meta = {
      id: w.id,
      name: w.name,
      department: w.department || 'General',
      worker_type: workerType,
      designation: desig,
      doj: ex.doj || null,
      basic_salary: Number(ex.basic_salary ?? w.basic_salary ?? 0) || 0,
      allowance: Number(ex.allowance ?? w.allowance ?? 0) || 0,
      lunch_allowance: Number(ex.lunch_allowance ?? 0) || 0,
      additional_allowance: Number(ex.additional_allowance ?? 0) || 0,
      rov_monthly: Number(ex.rov_monthly ?? 0) || 0,
      transport_monthly: Number(ex.transport_monthly ?? 0) || 0,
      other_expense_hr: Number(ex.other_expense_hr ?? 0) || 0,
      duty_rate_hr: Number(ex.duty_rate_hr ?? 0) || 0,
      ot_rate: Number(ex.ot_rate ?? w.ot_rate ?? 0) || 0,
      housing_expense: Number(ex.housing_expense ?? 0) || 0,
    };
    workerMetaMap[w.id] = meta;
    return meta;
  });

  const timeMap = {};
  for (const t of timeMetaRes?.data || []) {
    const parts = t.key.split(':');
    const wid = parts[1];
    const date = parts[2];
    if (!wid || !date) continue;
    if ((date < start || date > effectiveEnd) && (date < prevStart || date > prevEnd)) continue;
    try {
      timeMap[`${wid}:${date}`] = JSON.parse(t.value);
    } catch {}
  }

  const incomeExpenseByMonth = {};
  for (const row of ieMetaRes?.data || []) {
    const period = row.key.replace('income_expense:', '');
    if (!/^\d{4}-\d{2}$/.test(period)) continue;
    try {
      const raw = JSON.parse(row.value);
      incomeExpenseByMonth[period] = {
        invoice_amount: Math.max(0, Number(raw?.invoice_amount) || 0),
        sponsor_expense: Math.max(0, Number(raw?.sponsor_expense) || 0),
        sites: sanitizeSiteMoneyMap(raw?.sites),
        updated_at: raw?.updated_at || null,
      };
    } catch {}
  }

  const housingOverridesByMonth = {};
  for (const row of ovMetaRes?.data || []) {
    const parts = row.key.split(':');
    const ym = parts[1];
    const wid = parts[2];
    if (!/^\d{4}-\d{2}$/.test(ym || '') || !wid) continue;
    try {
      const parsed = JSON.parse(row.value);
      if (parsed.housingExpense != null && parsed.housingExpense !== '') {
        if (!housingOverridesByMonth[ym]) housingOverridesByMonth[ym] = {};
        housingOverridesByMonth[ym][wid] = Math.max(0, Number(parsed.housingExpense) || 0);
      }
    } catch {}
  }

  const defaultShiftHrs = Number(shiftConfig?.work_hours) > 0 ? Number(shiftConfig.work_hours) : 8;
  const siteNamesSet = new Set(
    (companiesList || [])
      .map((co) => (typeof co === 'string' ? co : co?.name))
      .map((n) => String(n || '').trim())
      .filter(Boolean)
  );

  const normalizeRecord = (r) => {
    const w = workerMetaMap[r.worker_id];
    if (!w || !r.date) return null;
    const tv = timeMap[`${r.worker_id}:${r.date}`];
    const isNoWork = r.leave_type === 'no_work' || r.status === 'no_work';
    const isPresent = !isNoWork && r.status === 'present';
    const isLate = isPresent && Boolean(r.is_late);
    const isAnnual = !isNoWork && !isPresent && r.leave_type === 'annual';
    const normStatus = isNoWork ? 'no_work' : (isPresent ? 'present' : 'absent');
    const leaveType = normStatus === 'absent' ? (r.leave_type || 'unspecified') : null;

    const rawDuty = tv?.duty_hours != null ? Number(tv.duty_hours) : (r.duty_hours != null ? Number(r.duty_hours) : null);
    const rawOt = tv?.overtime_hours != null ? Number(tv.overtime_hours) : (r.overtime_hours != null ? Number(r.overtime_hours) : 0);
    const dy = (isPresent || isAnnual)
      ? (rawDuty != null ? Math.round(rawDuty * 100) / 100 : (isPresent ? defaultShiftHrs : 0))
      : 0;
    const ot = isPresent ? Math.round((Number(rawOt) || 0) * 100) / 100 : 0;

    const dw = (isPresent || isAnnual)
      ? Math.round((Number(tv?.daily_wage ?? r.daily_wage ?? 0) || 0) * 100) / 100
      : 0;
    const ow = isPresent
      ? Math.round((Number(tv?.overtime_wage ?? r.overtime_wage ?? 0) || 0) * 100) / 100
      : 0;
    const la = (isPresent || isAnnual)
      ? Math.round((Number(tv?.daily_lunch_allow ?? 0) || 0) * 100) / 100
      : 0;

    // Exact daily overhead allocation matching Excel NOV - 2026: (ROV + Transport) / daysInMonth
    const fixedMonthly = (w.rov_monthly || 0) + (w.transport_monthly || 0);
    const daysInMo = getDaysInMonth(r.date);
    let oe = 0;
    if (fixedMonthly > 0) {
      oe = Math.round((fixedMonthly / daysInMo) * 10000) / 10000;
    } else if (w.other_expense_hr > 0) {
      oe = Math.round((w.other_expense_hr * (dy + ot)) * 10000) / 10000;
    }

    const rawSite = tv?.site && typeof tv.site === 'string' ? tv.site.trim() : '';
    const site = rawSite || 'Unassigned Site';
    if (rawSite) siteNamesSet.add(rawSite);

    return {
      w: r.worker_id,
      d: r.date,
      s: normStatus,
      l: isLate ? 1 : 0,
      lt: leaveType,
      dy,
      ot,
      dw,
      ow,
      la,
      oe,
      site,
      otType: tv?.ot_type || null,
    };
  };

  const records = [];
  for (const r of attRows) {
    const rec = normalizeRecord(r);
    if (rec) records.push(rec);
  }

  // Aggregate previous period summary for accurate period-over-period delta badges
  const prevSummary = {
    present: 0,
    onTime: 0,
    late: 0,
    absent: 0,
    noWork: 0,
    dutyHours: 0,
    overtimeHours: 0,
    companySalary: 0,
    extSalary: 0,
    lunchAllow: 0,
    otherExpense: 0,
    dutyWage: 0,
    overtimeWage: 0,
    sponsorExpense: 0,
    invoiceAmount: 0,
    totalExpense: 0,
    balance: 0,
    profitPct: 0,
    attendancePct: null,
  };
  for (const r of prevAttRows) {
    const rec = normalizeRecord(r);
    if (!rec) continue;
    const w = workerMetaMap[rec.w];
    const isExt = w.worker_type === 'contract';
    if (rec.s === 'present') {
      prevSummary.present++;
      if (rec.l) prevSummary.late++;
      else prevSummary.onTime++;
    } else if (rec.s === 'no_work') {
      prevSummary.noWork++;
    } else {
      prevSummary.absent++;
    }
    prevSummary.dutyHours += rec.dy;
    prevSummary.overtimeHours += rec.ot;
    prevSummary.dutyWage += rec.dw;
    prevSummary.overtimeWage += rec.ow;
    prevSummary.lunchAllow += rec.la;
    prevSummary.otherExpense += rec.oe;
    if (isExt) prevSummary.extSalary += rec.dw + rec.ow;
    else prevSummary.companySalary += rec.dw + rec.ow + rec.la;
  }
  for (const ym of prevMonths) {
    const ie = incomeExpenseByMonth[ym];
    if (!ie) continue;
    const [py, pm] = ym.split('-').map(Number);
    const moStart = `${ym}-01`;
    const moEnd = getMonthEndDateIso(py, pm);
    const overlapStart = prevStart > moStart ? prevStart : moStart;
    const overlapEnd = prevEnd < moEnd ? prevEnd : moEnd;
    if (overlapStart > overlapEnd) continue;
    const overlapDays = Math.round((Date.parse(`${overlapEnd}T00:00:00Z`) - Date.parse(`${overlapStart}T00:00:00Z`)) / 86400000) + 1;
    const ratio = overlapDays / new Date(Date.UTC(py, pm, 0)).getUTCDate();
    prevSummary.invoiceAmount += (ie.invoice_amount || 0) * ratio;
    prevSummary.sponsorExpense += (ie.sponsor_expense || 0) * ratio;
  }
  prevSummary.dutyHours = Math.round(prevSummary.dutyHours * 100) / 100;
  prevSummary.overtimeHours = Math.round(prevSummary.overtimeHours * 100) / 100;
  prevSummary.dutyWage = Math.round(prevSummary.dutyWage * 100) / 100;
  prevSummary.overtimeWage = Math.round(prevSummary.overtimeWage * 100) / 100;
  prevSummary.lunchAllow = Math.round(prevSummary.lunchAllow * 100) / 100;
  prevSummary.otherExpense = Math.round(prevSummary.otherExpense * 100) / 100;
  prevSummary.companySalary = Math.round(prevSummary.companySalary * 100) / 100;
  prevSummary.extSalary = Math.round(prevSummary.extSalary * 100) / 100;
  prevSummary.invoiceAmount = Math.round(prevSummary.invoiceAmount * 100) / 100;
  prevSummary.sponsorExpense = Math.round(prevSummary.sponsorExpense * 100) / 100;
  prevSummary.totalExpense = Math.round((prevSummary.extSalary + prevSummary.companySalary + prevSummary.otherExpense + prevSummary.sponsorExpense) * 100) / 100;
  prevSummary.balance = Math.round((prevSummary.invoiceAmount - prevSummary.totalExpense) * 100) / 100;
  prevSummary.profitPct = prevSummary.invoiceAmount > 0 ? Math.round((prevSummary.balance / prevSummary.invoiceAmount) * 10000) / 100 : 0;
  prevSummary.attendancePct = (prevSummary.present + prevSummary.absent) > 0
    ? Math.round((prevSummary.present / (prevSummary.present + prevSummary.absent)) * 1000) / 10
    : null;

  const monthCounts = {};
  let latestDataDate = null;
  for (const r of allAttDatesRes?.data || []) {
    if (!r?.date) continue;
    if (!latestDataDate || r.date > latestDataDate) latestDataDate = r.date;
    const ym = r.date.slice(0, 7);
    monthCounts[ym] = (monthCounts[ym] || 0) + 1;
  }
  const availableMonths = Object.entries(monthCounts)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([ym, count]) => ({ ym, count }));

  return c.json({
    start,
    end: effectiveEnd,
    dates,
    prevStart,
    prevEnd,
    activeMonths,
    sites: [...siteNamesSet].sort(),
    workers: workerList,
    holidays: holidayRes?.data || [],
    shiftConfig,
    records,
    incomeExpenseByMonth,
    housingOverridesByMonth,
    prevSummary,
    latestDataDate,
    availableMonths,
  });
});

// --- CSV reports ------------------------------------------------------------
function csvEscape(v) {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

app.get('/api/admin/report/all.csv', async (c) => {
  const sb = c.get('sb');
  const year = (c.req.query('year') || String(new Date().getUTCFullYear())).slice(0, 4);
  const month = c.req.query('month') ? c.req.query('month').slice(0, 2) : '';
  const period = month ? `${year}-${month}` : year;

  const dateStart = month ? `${year}-${month}-01` : `${year}-01-01`;
  const dateEnd = month ? getMonthEndDateIso(year, month) : `${year}-12-31`;

  const { data: workers } = await sb.from('workers').select('id, name, department').eq('active', true).order('name');
  const { data: records } = await fetchAllRows(() => sb.from('attendance').select('worker_id, status, leave_type').gte('date', dateStart).lte('date', dateEnd).order('date').order('worker_id'));

  const byWorker = {};
  for (const w of workers) byWorker[w.id] = { ...w, presentDays: 0, absentDays: 0, noWorkDays: 0, ml: 0, annual: 0, emergency: 0, workRelated: 0, casual: 0, unpaid: 0, unspecified: 0 };
  for (const r of records || []) {
    if (r.leave_type === 'no_work' || r.status === 'no_work') {
      r.status = 'no_work';
      r.leave_type = null;
    }
    const w = byWorker[r.worker_id];
    if (!w) continue;
    if (r.status === 'present') w.presentDays++;
    else if (r.status === 'no_work') w.noWorkDays++;
    else {
      w.absentDays++;
      const lt = r.leave_type || 'unspecified';
      const key = lt === 'work_related' ? 'workRelated' : lt;
      if (key in w) w[key]++;
    }
  }

  const rows = Object.values(byWorker).map((r) => ({
    ...r,
    pct: r.presentDays + r.absentDays > 0
      ? Math.round((r.presentDays / (r.presentDays + r.absentDays)) * 1000) / 10
      : null,
  }));

  const lines = [
    `Attendance Summary - ${period}`,
    `Worker ID,Worker Name,Department,Present Days,Absent Days,No Work Days,ML,Annual,Emergency,Work-related,Casual,Unpaid,Unspecified,Attendance %`,
    ...rows.map((r) =>
      [r.id, r.name, r.department, r.presentDays, r.absentDays, r.noWorkDays, r.ml, r.annual, r.emergency,
       r.workRelated, r.casual, r.unpaid, r.unspecified, r.pct ?? ''].map(csvEscape).join(',')),
  ];
  return csvResponse(c, lines.join('\n'), `attendance-summary-${period}.csv`);
});

app.get('/api/admin/report/worker/:id', async (c) => {
  const sb = c.get('sb');
  const id = c.req.param('id');
  const year = (c.req.query('year') || String(new Date().getUTCFullYear())).slice(0, 4);

  const { data: worker } = await sb.from('workers').select('*').eq('id', id).single();
  if (!worker) return c.json({ error: 'unknown worker' }, 404);

  const { data: records } = await sb
    .from('attendance')
    .select('date, status, leave_type, notes, recorded_by')
    .eq('worker_id', id)
    .gte('date', `${year}-01-01`).lte('date', `${year}-12-31`)
    .order('date');

  const dow = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  for (const r of records || []) {
    if (r.leave_type === 'no_work' || r.status === 'no_work') {
      r.status = 'no_work';
      r.leave_type = null;
    }
  }
  const lines = [
    `Attendance Record - ${worker.name} (${worker.id}, ${worker.department}) - ${year}`,
    `Date,Day,Status,Leave Type,Notes,Marked By`,
    ...(records || []).map((r) =>
      [r.date,
       dow[new Date(r.date + 'T00:00:00Z').getUTCDay()],
       r.status === 'no_work' ? 'No Work' : (r.status === 'present' ? 'Present' : 'Absent'),
       r.leave_type ? LEAVE_LABELS[r.leave_type] : '',
       r.notes || '', r.recorded_by || ''].map(csvEscape).join(',')),
  ];

  const byMonth = {};
  for (const r of records || []) {
    const m = r.date.slice(5, 7);
    if (!byMonth[m]) byMonth[m] = { p: 0, a: 0, nw: 0 };
    const statKey = r.status === 'present' ? 'p' : (r.status === 'no_work' ? 'nw' : 'a');
    byMonth[m][statKey] = (byMonth[m][statKey] || 0) + 1;
  }
  lines.push('');
  lines.push('Month,Present Days,Absent Days,No Work Days,Attendance %');
  for (const m of Object.keys(byMonth).sort()) {
    const { p, a, nw } = byMonth[m];
    lines.push([m, p, a, nw || 0, p + a ? Math.round((p / (p + a)) * 1000) / 10 : ''].join(','));
  }
  return csvResponse(c, lines.join('\n'), `attendance-${worker.id}-${year}.csv`);
});

function csvResponse(c, text, filename) {
  return new Response('﻿' + text, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}

// --- SPA fallback -------------------------------------------------------------
app.all('*', (c) => {
  const env = getEnv(c);
  if (env.ASSETS?.fetch) {
    return env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Not found', 404);
});

export default {
  fetch: (req, env, ctx) => app.fetch(req, env, ctx),
};
