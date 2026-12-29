import React, { useEffect, useState, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { api, todayStr, formatExperience, calcAge, cleanDesignation } from '../api.js';
import { useTheme, useIntro } from '../App.jsx';
import { GlassFold } from '@/components/ui/glass-fold';
import { LiquidNavbar } from '@/components/ui/liquid-glass-navbar';
import TeamLanyardRail from '@/components/ui/team-lanyard-rail';
import { BrandLogoHeader } from '../components/BrandIntro.jsx';
import AdminExecutiveDashboard from '../components/AdminExecutiveDashboard.jsx';
import PayslipEditorModal from '../components/PayslipEditorModal.jsx';
import YearSelect from '../components/YearSelect.jsx';
import { computeWorkerPayroll, computeWorkerOverhead, computeWorkerGratuity, getWorkerGratuityForPeriod, getMonthEndDateIso, resolvePayslipValues } from '../utils/payrollCalc.js';
import { generateMonthlyMasterPdf } from '../utils/monthlyReportPdf.js';
import { generateMonthlyMasterExcel } from '../utils/monthlyReportExcel.js';
import { getCalendarYears, getUaeHolidaysForYear, MAX_CALENDAR_DATE } from '../utils/uaeHolidays.js';

const AdminPresentAbsentPage = lazy(() => import('../components/AdminPresentAbsentPage.jsx'));
const AdminMarkAttendancePage = lazy(() => import('../components/AdminMarkAttendancePage.jsx'));
const AdminAnalyticsPage = lazy(() => import('../components/AdminAnalyticsPage.jsx'));

async function loadPdfTools() {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  return { jsPDF, autoTable };
}

async function loadXlsx() {
  return import('xlsx');
}

const DEFAULT_16_WORKERS = [
  { id: 'W001', name: 'Shahed Ahmed Siraj', department: 'Ext. Manpower', worker_type: 'contract', designation: 'External Contractor', doj: null, dob: '1992-04-10', presentDays: 24, totalDutyHours: 192, totalOvertimeHours: 28, totalWage: 1870, duty_rate_hr: 8.5 },
  { id: 'W002', name: 'Ahmad Habib', department: 'Ext. Manpower', worker_type: 'contract', designation: 'External Contractor', doj: null, dob: '1994-07-15', presentDays: 25, totalDutyHours: 200, totalOvertimeHours: 32, totalWage: 1972, duty_rate_hr: 8.5 },
  { id: 'W003', name: 'Nascon Buse', department: 'Ext. Manpower', worker_type: 'contract', designation: 'External Contractor', doj: null, dob: '1988-12-05', presentDays: 22, totalDutyHours: 176, totalOvertimeHours: 18, totalWage: 2910, duty_rate_hr: 15 },
  { id: 'W004', name: 'Usaman Transport', department: 'Ext. Manpower', worker_type: 'contract', designation: 'Transport Contractor', doj: null, dob: '1985-09-22', presentDays: 26, totalDutyHours: 208, totalOvertimeHours: 40, totalWage: 2480, duty_rate_hr: 10 },
  { id: 'W005', name: 'Sulthan Abdul Kadar', department: 'Electrical', worker_type: 'company', designation: 'Electrical Engineer', doj: '2023-05-01', dob: '1990-03-14', presentDays: 26, totalDutyHours: 208, totalOvertimeHours: 14, totalWage: 3500, duty_rate_hr: 0 },
  { id: 'W006', name: 'Alli Radha', department: 'General', worker_type: 'company', designation: 'Owner', doj: '2022-01-27', dob: '1987-11-08', presentDays: 25, totalDutyHours: 200, totalOvertimeHours: 10, totalWage: 2000, duty_rate_hr: 0 },
  { id: 'W007', name: 'Prabakaran Selvarasu', department: 'Electrical', worker_type: 'company', designation: 'Electrician Assistant', doj: '2023-06-16', dob: '1996-02-20', presentDays: 24, totalDutyHours: 192, totalOvertimeHours: 20, totalWage: 900, duty_rate_hr: 0 },
  { id: 'W008', name: 'Ganagasabai Subramanian', department: 'Plumbing', worker_type: 'company', designation: 'Plumber', doj: '2023-06-16', dob: '1993-08-12', presentDays: 25, totalDutyHours: 200, totalOvertimeHours: 16, totalWage: 1200, duty_rate_hr: 0 },
  { id: 'W009', name: 'Aravindran Rajendran', department: 'Electrical', worker_type: 'company', designation: 'Electrician Assistant', doj: '2023-03-28', dob: '1995-10-25', presentDays: 23, totalDutyHours: 184, totalOvertimeHours: 22, totalWage: 1500, duty_rate_hr: 0 },
  { id: 'W010', name: 'Arulazhagan Goplakrishnan', department: 'Masonry', worker_type: 'company', designation: 'Brick Layer', doj: '2022-05-14', dob: '1989-06-18', presentDays: 26, totalDutyHours: 208, totalOvertimeHours: 30, totalWage: 1600, duty_rate_hr: 0 },
  { id: 'W011', name: 'Rajiv Nallathampi', department: 'Admin', worker_type: 'company', designation: 'Data Entry Clerk', doj: '2022-05-14', dob: '1997-01-30', presentDays: 26, totalDutyHours: 208, totalOvertimeHours: 8, totalWage: 900, duty_rate_hr: 0 },
  { id: 'W012', name: 'Krishna Samy', department: 'HVAC', worker_type: 'company', designation: 'A/C Mechanic', doj: '2022-05-14', dob: '1991-09-04', presentDays: 24, totalDutyHours: 192, totalOvertimeHours: 25, totalWage: 1800, duty_rate_hr: 0 },
  { id: 'W013', name: 'Krishnarasu Kaliyaperumal', department: 'Mechanical', worker_type: 'company', designation: 'Mechanic Assistant', doj: '2023-04-17', dob: '1994-12-19', presentDays: 25, totalDutyHours: 200, totalOvertimeHours: 18, totalWage: 1200, duty_rate_hr: 0 },
  { id: 'W014', name: 'Moorthy Krishnamoorthy', department: 'General', worker_type: 'company', designation: 'Field Specialist', doj: '2023-08-10', dob: '1998-05-07', presentDays: 24, totalDutyHours: 192, totalOvertimeHours: 15, totalWage: 900, duty_rate_hr: 0 },
  { id: 'W015', name: 'Muppudathi Periyasamy', department: 'Tiling', worker_type: 'company', designation: 'Tile Layer Assistant', doj: '2023-12-03', dob: '1996-09-14', presentDays: 25, totalDutyHours: 200, totalOvertimeHours: 22, totalWage: 1300, duty_rate_hr: 0 },
  { id: 'W016', name: 'Michael Kumarimannan', department: 'Masonry', worker_type: 'company', designation: 'Brick Layer', doj: '2022-05-21', dob: '1990-11-23', presentDays: 26, totalDutyHours: 208, totalOvertimeHours: 20, totalWage: 1200, duty_rate_hr: 0 },
];

const ADMIN_NAV_KEYS = ['dashboard', 'mark', 'presence', 'trackrecord', 'employees', 'analytics', 'payroll', 'manage', 'holidays', 'supervisors'];

const ADMIN_NAV_ITEMS = [
  {
    label: 'Dashboard',
    fx: 'glow',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    label: 'Mark Attendance',
    fx: 'glow',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
        <path d="M9 16l2 2 4-4" />
      </svg>
    ),
  },
  {
    label: 'Present / Absent',
    fx: 'drop',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    ),
  },
  {
    label: 'Track Record',
    fx: 'glow',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <line x1="8" y1="8" x2="16" y2="8" />
        <line x1="8" y1="12" x2="16" y2="12" />
        <line x1="8" y1="16" x2="12" y2="16" />
      </svg>
    ),
  },
  {
    label: 'Employee Track',
    fx: 'wave',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    label: 'Trends',
    fx: 'pop',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 3v18h18" />
        <rect x="7" y="12" width="3" height="6" rx="0.8" />
        <rect x="12" y="8" width="3" height="10" rx="0.8" />
        <rect x="17" y="5" width="3" height="13" rx="0.8" />
      </svg>
    ),
  },
  {
    label: 'Payroll',
    fx: 'pop',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2" y="4" width="20" height="16" rx="2" />
        <path d="M12 9v6M9 12h6" />
        <line x1="2" y1="9" x2="22" y2="9" />
      </svg>
    ),
  },
  {
    label: 'Manage Workers',
    fx: 'pop',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
      </svg>
    ),
  },
  {
    label: 'Holidays',
    fx: 'spin',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
      </svg>
    ),
  },
  {
    label: 'Supervisors',
    fx: 'drop',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 2l-2 2m-1.5 1.5L14 9l-1.5-1.5L11 9l-1.5-1.5L8 9" />
        <circle cx="7.5" cy="15.5" r="5.5" />
        <path d="m15.5 4.5 4 4" />
      </svg>
    ),
  },
];

const LEAVE_COLS = [
  ['ml', 'ML'], ['annual', 'Annual'], ['emergency', 'Emer.'], ['workRelated', 'Work'], ['casual', 'Casual'], ['unpaid', 'Unpaid'], ['unspecified', 'Unspec.'],
];

const UAE_GOVT_HOLIDAYS = [
  ['01-01', 'New Year\'s Day'],
  ['03-20', 'Isra\'a Wal Mi\'raj'],
  ['03-30', 'Eid Al Fitr (Day 1)'],
  ['03-31', 'Eid Al Fitr (Day 2)'],
  ['04-01', 'Eid Al Fitr (Day 3)'],
  ['06-05', 'Arafat Day (Haj)'],
  ['06-06', 'Eid Al Adha (Day 1)'],
  ['06-07', 'Eid Al Adha (Day 2)'],
  ['06-08', 'Eid Al Adha (Day 3)'],
  ['06-26', 'Al Hijra (Islamic New Year)'],
  ['09-04', 'Prophet Muhammad\'s Birthday'],
  ['11-30', 'Commemoration Day'],
  ['12-02', 'UAE National Day'],
  ['12-03', 'UAE National Day (Day 2)'],
];

function getEffectiveHousing(r, mp = 1) {
  if (r?.effectiveHousingExpense != null && Number.isFinite(Number(r.effectiveHousingExpense))) {
    return Math.round(Math.max(0, Number(r.effectiveHousingExpense)) * 100) / 100;
  }
  const ov = r?.payslipOverride;
  if (ov && ov.housingExpense != null && ov.housingExpense !== '' && Number.isFinite(Number(ov.housingExpense))) {
    return Math.round(Math.max(0, Number(ov.housingExpense)) * 100) / 100;
  }
  return Math.round(Math.max(0, Number(r?.housing_expense || 0)) * mp * 100) / 100;
}

function buildExpenseRows(eRows, mp, year, monthNum) {
  return eRows.map((r, idx) => {
    const totalHrs = (r.totalDutyHours || 0) + (r.totalOvertimeHours || 0);
    const { rov, trans, otherExp, overheadTotal } = computeWorkerOverhead(r, { mp, totalHrs });
    const dutyPayHr = r.totalDutyHours > 0 ? Math.round(((r.totalDailyWage || 0) / r.totalDutyHours) * 100) / 100 : Number(r.duty_rate_hr || 0);
    const otPayHr = r.totalOvertimeHours > 0 ? Math.round(((r.totalOvertimeWage || 0) / r.totalOvertimeHours) * 100) / 100 : Number(r.ot_rate || 0);
    const lunchAllow = Math.round((r.totalLunchAllow || 0) * 100) / 100;
    const addlAllow = Math.round((r.additional_allowance || 0) * mp * 100) / 100;
    const housingExp = getEffectiveHousing(r, mp);
    const gratuityMo = getWorkerGratuityForPeriod(r, year, monthNum).monthlyAccrual;
    const totalCostFull = Math.round(((r.totalWage || 0) + overheadTotal + lunchAllow + addlAllow + housingExp + gratuityMo) * 100) / 100;
    return [
      idx + 1,
      r.name,
      r.worker_type === 'contract' ? 'Contract' : 'Company',
      r.primarySite || '–',
      r.designation || '–',
      r.presentDays,
      (r.totalDutyHours || 0).toFixed(1),
      (r.totalOvertimeHours || 0).toFixed(1),
      dutyPayHr,
      otPayHr,
      Math.round((r.totalDailyWage || 0) * 100) / 100,
      Math.round((r.totalOvertimeWage || 0) * 100) / 100,
      Math.round((r.totalWage || 0) * 100) / 100,
      rov,
      trans,
      otherExp,
      lunchAllow,
      addlAllow,
      housingExp,
      gratuityMo,
      totalCostFull,
    ];
  });
}
const EXP_COLS = ['#', 'Worker', 'Type', 'Site (most freq.)', 'Designation', 'Present', 'Duty Hrs', 'OT Hrs', 'Duty Pay/Hr', 'OT Pay/Hr', 'Duty Pay', 'OT Pay', 'Total Wages', 'Room/Office/Visa', 'Transport', 'Other Expense', 'Lunch Allow', 'Addl. Allowance', 'Housing Exp.', 'Gratuity/Mo', 'Total Cost'];

async function downloadExpense(fmt, eRows, mp, period, year, filterLabel, monthNum = '') {
  const rows = buildExpenseRows(eRows, mp, year, monthNum);
  const tag = filterLabel === 'all' ? 'All' : filterLabel === 'company' ? 'Company' : 'ExtWorkers';
  const fname = `Expense_${tag}_${period}_${year}`;
  const totals = EXP_COLS.map((_, ci) => {
    if (ci === 0) return '';
    if (ci === 1) return `Total (${rows.length})`;
    if (ci <= 4) return '';
    if (ci === 8 || ci === 9) return '–';
    return rows.reduce((s, r) => s + (Number(r[ci]) || 0), 0);
  });

  if (fmt === 'pdf') {
    const { jsPDF, autoTable } = await loadPdfTools();
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFontSize(14);
    doc.text(`Employee Expense — ${tag} — ${period} ${year}`, 14, 16);
    autoTable(doc, {
      head: [EXP_COLS],
      body: rows,
      foot: [totals],
      startY: 22,
      styles: { fontSize: 7 },
      headStyles: { fillColor: [30, 41, 59] },
      footStyles: { fillColor: [240, 240, 240], textColor: [0, 0, 0], fontStyle: 'bold' },
    });
    doc.save(`${fname}.pdf`);
  } else if (fmt === 'csv') {
    const lines = [EXP_COLS.join(','), ...rows.map(r => r.map(c => `"${c}"`).join(',')), totals.map(c => `"${c}"`).join(',')];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${fname}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  } else {
    const XLSX = await loadXlsx();
    const ws = XLSX.utils.aoa_to_sheet([EXP_COLS, ...rows, totals]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
    XLSX.writeFile(wb, `${fname}.xlsx`);
  }
}

const PAYROLL_EXPORT_COLS = ['#', 'Employee', 'ID', 'Department', 'Type', 'Designation', 'Duty Hrs', 'OT Hrs', 'Base Pay (AED)', 'OT Pay (AED)', 'Allowances (AED)', 'Lunch Allow (Daily, AED)', 'Deductions (AED)', 'Housing Expense (AED)', 'AAE Charge (AED)', 'Net Pay (AED)', 'Exact Net (AED)', 'Gratuity (AED)', 'Gratuity/Mo (AED)'];

async function downloadPayrollReport(fmt, payrollWorkers, period, year, filterLabel, monthNum, overrides = {}) {
  const tag = filterLabel === 'all' ? 'All' : filterLabel === 'company' ? 'Company' : 'ExtWorkers';
  const fname = `Payroll_${tag}_${period}_${year}`;
  const asOfIso = getMonthEndDateIso(year, monthNum || 12);
  const rows = payrollWorkers.map((w, idx) => {
    const calc = resolvePayslipValues(w, { year, month: monthNum, mp: 1, override: overrides?.[w.id] });
    const grat = computeWorkerGratuity(w, asOfIso);
    return [
      idx + 1,
      calc.name,
      w.id || '–',
      w.department || '–',
      calc.isContract ? 'Contract' : 'Company',
      calc.designation || '–',
      Number((calc.dutyHrs || 0).toFixed(1)),
      Number((calc.otHrs || 0).toFixed(1)),
      Math.round(calc.basePay * 100) / 100,
      Math.round(calc.otPay * 100) / 100,
      Math.round(calc.allowancesTotal * 100) / 100,
      Math.round(calc.dailyLunchTotal * 100) / 100,
      Math.round(calc.deduction * 100) / 100,
      Math.round(calc.housingExpense * 100) / 100,
      Math.round(calc.luluCharge * 100) / 100,
      calc.netPay,
      Math.round(calc.netPayExact * 100) / 100,
      grat.totalGratuity,
      grat.monthlyAccrual,
    ];
  });

  const sumCol = (ci) => Math.round(rows.reduce((s, r) => s + (Number(r[ci]) || 0), 0) * 100) / 100;
  const totals = [
    '',
    `Total (${rows.length})`,
    '', '', '', '',
    Number(rows.reduce((s, r) => s + (Number(r[6]) || 0), 0).toFixed(1)),
    Number(rows.reduce((s, r) => s + (Number(r[7]) || 0), 0).toFixed(1)),
    sumCol(8),
    sumCol(9),
    sumCol(10),
    sumCol(11),
    sumCol(12),
    sumCol(13),
    sumCol(14),
    sumCol(15),
    sumCol(16),
    sumCol(17),
    sumCol(18),
  ];

  if (fmt === 'pdf') {
    const { jsPDF, autoTable } = await loadPdfTools();
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFontSize(14);
    doc.text(`Payroll Summary Report — ${tag} — ${period} ${year}`, 14, 16);
    autoTable(doc, {
      head: [PAYROLL_EXPORT_COLS],
      body: rows,
      foot: [totals],
      startY: 22,
      styles: { fontSize: 8 },
      headStyles: { fillColor: [30, 41, 59] },
      footStyles: { fillColor: [240, 240, 240], textColor: [0, 0, 0], fontStyle: 'bold' },
    });
    doc.save(`${fname}.pdf`);
  } else if (fmt === 'csv') {
    const lines = [PAYROLL_EXPORT_COLS.join(','), ...rows.map(r => r.map(c => `"${c}"`).join(',')), totals.map(c => `"${c}"`).join(',')];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${fname}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  } else {
    const XLSX = await loadXlsx();
    const ws = XLSX.utils.aoa_to_sheet([PAYROLL_EXPORT_COLS, ...rows, totals]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Payroll Summary');
    XLSX.writeFile(wb, `${fname}.xlsx`);
  }
}

async function downloadAllPayslips(workers, monthNum, year, mp, overrides = {}) {
  const [{ jsPDF }, { loadPayslipAssets, drawPayslipPage }] = await Promise.all([
    loadPdfTools(),
    import('../utils/payslipPdf.js'),
  ]);
  const assets = await loadPayslipAssets();
  const doc = new jsPDF();
  workers.forEach((w, i) => drawPayslipPage(doc, assets, { ...w, payslipOverride: overrides?.[w.id] || null }, monthNum, year, mp, i === 0));
  const MONTHS = ['','January','February','March','April','May','June','July','August','September','October','November','December'];
  const mName = mp === 1 ? (MONTHS[Number(monthNum)] || monthNum) : monthNum;
  doc.save(`Payslips_All_${mName}_${year}.pdf`);
}

async function downloadSinglePayslip(w, monthNum, year, mp, override = null) {
  const [{ jsPDF }, { loadPayslipAssets, drawPayslipPage }] = await Promise.all([
    loadPdfTools(),
    import('../utils/payslipPdf.js'),
  ]);
  const assets = await loadPayslipAssets();
  const doc = new jsPDF();
  drawPayslipPage(doc, assets, { ...w, payslipOverride: override || null }, monthNum, year, mp, true);
  const MONTHS = ['','January','February','March','April','May','June','July','August','September','October','November','December'];
  const mName = mp === 1 ? (MONTHS[Number(monthNum)] || monthNum) : monthNum;
  doc.save(`Payslip_${(override?.name || w.name).replace(/\s+/g, '_')}_${mName}_${year}.pdf`);
}

const WORKER_REPORT_COLS = ['#', 'Worker', 'ID', 'Department', 'Type', 'Site (most freq.)', 'Service', 'Present', 'Late', 'Absent', 'No Work', 'ML', 'Annual', 'Emer.', 'Work', 'Casual', 'Unpaid', 'Unspec.', 'Avg %'];

async function downloadWorkersReport(fmt, sortedRows, period, year, filterLabel) {
  const tag = filterLabel === 'All' ? 'All' : filterLabel === 'Workers' ? 'Workers' : 'ExtWorkers';
  const fname = `Workers_Attendance_${tag}_${period}_${year}`;
  const rows = (sortedRows || []).map((r, idx) => [
    idx + 1,
    r.name,
    r.id,
    r.department || '–',
    r.worker_type === 'contract' ? 'Contract' : 'Company',
    r.primarySite || '–',
    formatExperience(r.doj, r.worker_type, r.department),
    r.presentDays ?? 0,
    r.lateDays || 0,
    r.absentDays ?? 0,
    r.noWorkDays || 0,
    r.ml || 0,
    r.annual || 0,
    r.emergency || 0,
    r.workRelated || 0,
    r.casual || 0,
    r.unpaid || 0,
    r.unspecified || 0,
    r.pct != null ? `${r.pct}%` : '–',
  ]);

  const totals = [
    '',
    `Total (${rows.length})`,
    '',
    '',
    '',
    '',
    '',
    (sortedRows || []).reduce((s, r) => s + (r.presentDays || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.lateDays || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.absentDays || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.noWorkDays || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.ml || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.annual || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.emergency || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.workRelated || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.casual || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.unpaid || 0), 0),
    (sortedRows || []).reduce((s, r) => s + (r.unspecified || 0), 0),
    '',
  ];

  if (fmt === 'pdf') {
    const { jsPDF, autoTable } = await loadPdfTools();
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFontSize(14);
    doc.text(`Workers Attendance Report — ${tag} — ${period} ${year}`, 14, 16);
    autoTable(doc, {
      head: [WORKER_REPORT_COLS],
      body: rows,
      foot: [totals],
      startY: 22,
      styles: { fontSize: 7 },
      headStyles: { fillColor: [30, 41, 59] },
      footStyles: { fillColor: [240, 240, 240], textColor: [0, 0, 0], fontStyle: 'bold' },
    });
    doc.save(`${fname}.pdf`);
  } else if (fmt === 'csv') {
    const lines = [
      WORKER_REPORT_COLS.join(','),
      ...rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')),
      totals.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${fname}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  } else {
    const XLSX = await loadXlsx();
    const ws = XLSX.utils.aoa_to_sheet([WORKER_REPORT_COLS, ...rows, totals]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Workers Attendance');
    XLSX.writeFile(wb, `${fname}.xlsx`);
  }
}

export default function Admin({ me, onSignOut, initialTab = 'dashboard' }) {
  const { dark, toggleTheme } = useTheme();
  const { replayIntro, introActive } = useIntro() || {};
  const now = new Date();
  const [year, setYearRaw] = useState(String(now.getFullYear()));
  const [month, setMonthRaw] = useState(String(now.getMonth() + 1).padStart(2, '0'));
  const overviewCacheRef = useRef(new Map());
  const holidaysCacheRef = useRef(new Map());
  const autoJumpedRef = useRef(false);
  const userPickedPeriodRef = useRef(false);
  const [autoJumpNotice, setAutoJumpNotice] = useState(null);
  const setYear = useCallback((v) => {
    userPickedPeriodRef.current = true;
    setAutoJumpNotice(null);
    setYearRaw(v);
  }, []);
  const setMonth = useCallback((v) => {
    userPickedPeriodRef.current = true;
    setAutoJumpNotice(null);
    setMonthRaw(v);
  }, []);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('All');
  const [sortKey, setSortKey] = useState('name');
  const [sortDir, setSortDir] = useState('asc');
  const [holidays, setHolidays] = useState([]);
  const [holErr, setHolErr] = useState('');
  const [activeTab, setActiveTab] = useState(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [empTypeFilter, setEmpTypeFilter] = useState('all');
  const [lanyardActive, setLanyardActive] = useState(0);
  const [lanyardFlipped, setLanyardFlipped] = useState(null);
  const [editingWorker, setEditingWorker] = useState(null);
  const [deletingWorker, setDeletingWorker] = useState(null);
  const [archivedWorkers, setArchivedWorkers] = useState([]);
  const [showArchived, setShowArchived] = useState(false);
  const [restoringId, setRestoringId] = useState(null);
  const [workerMsg, setWorkerMsg] = useState('');
  const [addingWorker, setAddingWorker] = useState(false);

  const loadArchivedWorkers = useCallback(() => {
    api.archivedWorkers()
      .then((res) => setArchivedWorkers(res.workers || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (activeTab === 'manage') loadArchivedWorkers();
  }, [activeTab, loadArchivedWorkers]);

  const refreshAfterWorkerChange = useCallback((msg = '') => {
    if (msg) {
      setWorkerMsg(msg);
      setTimeout(() => setWorkerMsg(''), 4000);
    }
    overviewCacheRef.current.clear();
    api.overview(year, month, todayStr()).then((d) => {
      overviewCacheRef.current.set(`${year}-${month || 'ALL'}`, d);
      setData(d);
    }).catch(() => {});
    loadArchivedWorkers();
  }, [year, month, loadArchivedWorkers]);
  const [supCanAdd, setSupCanAdd] = useState(false);
  const [supCanAddLoading, setSupCanAddLoading] = useState(true);
  const [payMonth, setPayMonth] = useState(() => String(now.getMonth() + 1));
  const [payYear, setPayYear] = useState(() => String(now.getFullYear()));
  const [paySearch, setPaySearch] = useState('');
  const [payTypeFilter, setPayTypeFilter] = useState('all');
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [generatingMasterPdf, setGeneratingMasterPdf] = useState(false);
  const [generatingMasterXlsx, setGeneratingMasterXlsx] = useState(false);
  const [masterPdfErr, setMasterPdfErr] = useState('');
  const [payslipOverrides, setPayslipOverrides] = useState({});
  const [editingPayslip, setEditingPayslip] = useState(null); // { initialWorkerId, workers }

  useEffect(() => {
    let alive = true;
    const mStr = String(payMonth).padStart(2, '0');
    api.getPayslipOverrides(payYear, mStr)
      .then((res) => { if (alive) setPayslipOverrides(res?.overrides || {}); })
      .catch(() => { if (alive) setPayslipOverrides({}); });
    return () => { alive = false; };
  }, [payYear, payMonth]);

  // Keep Payroll month/year synchronized with Dashboard/Expense filter and ensure Payroll always views a single month
  useEffect(() => {
    setPayYear(String(year));
    if (month) {
      setPayMonth(String(Number(month)));
    }
  }, [year, month]);

  useEffect(() => {
    if (activeTab === 'payroll' && !month) {
      setMonth(String(payMonth).padStart(2, '0'));
    }
  }, [activeTab, month, payMonth]);
  const [scrolled, setScrolled] = useState(false);
  const workersSectionRef = useRef(null);

  const scrollToWorkersTable = useCallback(() => {
    setActiveTab('trackrecord');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenSitesManager = useCallback(() => {
    setActiveTab('manage');
    setTimeout(() => {
      document.getElementById('admin-company-manager')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  }, []);

  useEffect(() => {
    let rafId = 0;
    const getScrollY = () => window.scrollY ?? window.pageYOffset ?? document.documentElement.scrollTop ?? document.body.scrollTop ?? 0;
    let lastScrolled = getScrollY() > 10;
    setScrolled(lastScrolled);
    const handleScroll = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const next = getScrollY() > 10;
        if (next !== lastScrolled) {
          lastScrolled = next;
          setScrolled(next);
        }
      });
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const cacheKey = `${year}-${month || 'ALL'}`;
    const cachedOv = overviewCacheRef.current.get(cacheKey);
    if (cachedOv) setData(cachedOv);
    else setData(null);

    const cachedHols = holidaysCacheRef.current.get(year);
    if (cachedHols) setHolidays(cachedHols);

    const ovPromise = api.overview(year, month, todayStr());
    const holPromise = cachedHols
      ? Promise.resolve({ holidays: cachedHols })
      : api.holidays(year).catch(() => ({ holidays: [] }));

    Promise.all([ovPromise, holPromise]).then(([d, h]) => {
      if (!alive) return;
      overviewCacheRef.current.set(cacheKey, d);
      const holList = h?.holidays || [];
      if (!cachedHols) holidaysCacheRef.current.set(year, holList);

      const ovAct = (d?.overall?.presentDays || 0) + (d?.overall?.absentDays || 0) + (d?.overall?.noWorkDays || 0);
      const lp = d?.latestDataPeriod;
      if (!userPickedPeriodRef.current && !autoJumpedRef.current && month && ovAct === 0 && lp && (lp.year !== year || lp.month !== month)) {
        autoJumpedRef.current = true;
        setAutoJumpNotice({
          fromLabel: `${monthName(month)} ${year}`,
          toLabel: `${monthName(lp.month)} ${lp.year}`,
          fromYear: year,
          fromMonth: month,
        });
        setYearRaw(lp.year);
        setMonthRaw(lp.month);
        return;
      }

      setErr('');
      setData(d);
      setHolidays(holList);
    }).catch((e) => {
      if (!alive) return;
      setErr(e.message);
    });
    return () => { alive = false; };
  }, [year, month]);

  const handleSort = useCallback((key) => {
    setSortKey((prev) => {
      if (prev === key) {
        setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
        return key;
      }
      setSortDir(key === 'name' ? 'asc' : 'desc');
      return key;
    });
  }, []);

  useEffect(() => {
    api.getSetting('supervisor_can_add_workers')
      .then(d => { setSupCanAdd(d.value === 'true'); setSupCanAddLoading(false); })
      .catch(() => setSupCanAddLoading(false));
  }, []);

  async function toggleSupAdd() {
    const newVal = !supCanAdd;
    setSupCanAdd(newVal);
    try { await api.updateSetting('supervisor_can_add_workers', String(newVal)); }
    catch { setSupCanAdd(!newVal); }
  }

  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape') {
        if (editingPayslip) setEditingPayslip(null);
        else if (editingWorker) setEditingWorker(null);
        else if (addingWorker) setAddingWorker(false);
        else {
          setSearch('');
          setDeptFilter('All');
        }
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [editingPayslip, editingWorker, addingWorker]);

  const period = month ? `${year}-${month}` : year;
  const csvHref = `/api/admin/report/all.csv?year=${year}${month ? `&month=${month}` : ''}`;
  const monthlyAvg = data?.overall?.pct;

  const { companyCount, extCount, sorted, lanyardMembers } = useMemo(() => {
    const rows = data?.rows || [];
    const cCount = rows.filter((r) => r.worker_type === 'company' || (r.worker_type !== 'contract' && r.department !== 'Ext. Manpower')).length;
    const eCount = rows.filter((r) => r.worker_type === 'contract' || r.department === 'Ext. Manpower').length;

    let list = rows;
    if (deptFilter === 'Workers') {
      list = list.filter((r) => r.worker_type === 'company' || (r.worker_type !== 'contract' && r.department !== 'Ext. Manpower'));
    } else if (deptFilter === 'Ext. Workers') {
      list = list.filter((r) => r.worker_type === 'contract' || r.department === 'Ext. Manpower');
    }
    if (search) {
      const q = search.toLowerCase();
      list = list.filter((r) =>
        r.name.toLowerCase().includes(q) || (r.department || '').toLowerCase().includes(q) || r.id.toLowerCase().includes(q));
    }

    const sortedRows = [...list].sort((a, b) => {
      let va, vb;
      switch (sortKey) {
        case 'name': va = a.name.toLowerCase(); vb = b.name.toLowerCase(); break;
        case 'service':
        case 'experience':
        case 'doj': {
          const getExpVal = (w) => {
            if (!w.doj || w.worker_type === 'contract' || w.department === 'Ext. Manpower') return 0;
            return new Date(w.doj).getTime() || 0;
          };
          va = getExpVal(a);
          vb = getExpVal(b);
          if (va === 0 && vb === 0) return 0;
          if (va === 0) return 1;
          if (vb === 0) return -1;
          return sortDir === 'asc' ? vb - va : va - vb;
        }
        case 'presentDays': va = a.presentDays; vb = b.presentDays; break;
        case 'lateDays': va = a.lateDays; vb = b.lateDays; break;
        case 'absentDays': va = a.absentDays; vb = b.absentDays; break;
        case 'noWorkDays': va = a.noWorkDays || 0; vb = b.noWorkDays || 0; break;
        case 'pct': va = a.pct ?? -1; vb = b.pct ?? -1; break;
        default: va = a.name.toLowerCase(); vb = b.name.toLowerCase();
      }
      if (va < vb) return sortDir === 'asc' ? -1 : 1;
      if (va > vb) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });

    const rowsSource = rows.length > 0 ? rows : DEFAULT_16_WORKERS;
    const members = rowsSource.map((r, idx) => {
      const tone = (((idx % 5) + 1));
      const isContract = r.worker_type === 'contract';
      const roleTitle = r.designation || (isContract ? 'External Contractor' : 'Company Staff');
      const dept = r.department || 'Operations';
      const presentDays = r.presentDays ?? 0;
      const dutyHrs = Number(r.totalDutyHours || 0).toFixed(0);
      const otHrs = Number(r.totalOvertimeHours || 0).toFixed(0);
      const totalWage = Math.round(r.totalWage || 0);

      return {
        id: String(r.id),
        name: r.name,
        role: roleTitle,
        team: `${dept} · ID: ${r.id}`,
        tone,
        image: '',
        bio: `${r.name} has recorded ${presentDays} days on duty (${dutyHrs}h regular + ${otHrs}h OT) with AED ${totalWage.toLocaleString()} total wages earned this cycle.`,
        tags: [
          isContract ? 'Contractor' : 'Company Staff',
          dept,
          `${presentDays} Days Present`,
          isContract ? `AED ${r.duty_rate_hr || 8.5}/hr` : 'Monthly Salaried',
        ],
        links: [
          { label: 'View Track Record →', href: `/admin/worker/${r.id}` },
          { label: 'View Profile', href: `/admin/worker/${r.id}` },
        ],
      };
    });

    return { companyCount: cCount, extCount: eCount, sorted: sortedRows, lanyardMembers: members };
  }, [data, deptFilter, search, sortKey, sortDir]);

  const SortTh = ({ colKey, label, className, style }) => (
    <th className={`sort-th ${className || ''}`} style={style} onClick={() => handleSort(colKey)}>
      {label}
      {sortKey === colKey && <span className="sort-arrow">{sortDir === 'asc' ? ' ↑' : ' ↓'}</span>}
    </th>
  );

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="ad-portal-root">
      <div className="dash-bg" aria-hidden="true">
        <GlassFold
          color1="#1e3cc8"
          color2="#06081e"
          color3="#96d7ff"
          speed={0.4}
          scale={1}
          noise={0.08}
          paused={Boolean(introActive)}
          className="dash-canvas"
        />
        <div className="grid-bg" />
        <div className="ad-orb ad-orb-1" />
        <div className="ad-orb ad-orb-2" />
        <div className="ad-orb ad-orb-3" />
        <div className="ad-orb ad-orb-4" />
        <div className="ad-orb ad-orb-5" />
        <div className="ad-orb ad-orb-6" />
      </div>

      {/* Fixed Sticky Topbar Strip: Company Logo + Center Menu + Theme & Sign Out */}
      <header className={`ad-sticky-topbar ${scrolled ? 'is-scrolled' : ''}`}>
        {/* Top Brand Logo - Left Anchor (At true corner of screen) */}
        <div className="top-left-bar">
          <BrandLogoHeader onReplay={replayIntro} subtitle="Admin Console" />
        </div>

        {/* Liquid Glass Navigation Bar (Waterline) - Top & Centered */}
        <div className="admin-liquid-nav-container">
          <LiquidNavbar
            tone="dark"
            active={Math.max(0, ADMIN_NAV_KEYS.indexOf(activeTab))}
            onChange={(index) => setActiveTab(ADMIN_NAV_KEYS[index])}
            items={ADMIN_NAV_ITEMS}
            sound={true}
            className="admin-liquid-nav"
          />
        </div>

        {/* Top-Right Portal Actions: Theme Toggle & Sign Out (At true corner of screen) */}
        <div className="top-right-bar">
          <button
            className="top-theme-btn"
            onClick={toggleTheme}
            title={dark ? 'Switch to Light mode' : 'Switch to Dark mode'}
            aria-label={dark ? 'Switch to Light mode' : 'Switch to Dark mode'}
          >
            {dark ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="5" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>

          <button className="top-signout-btn" onClick={onSignOut} title="Sign out of portal">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
            <span>Sign out</span>
          </button>
        </div>
      </header>

      {/* Centered Main Content Container */}
      <div className="page dash-premium ad-page">

      {activeTab === 'dashboard' && <>
      <AdminExecutiveDashboard
        data={data}
        holidays={holidays}
        year={year}
        month={month}
        setYear={setYear}
        setMonth={setMonth}
        monthName={monthName}
        yearsList={years()}
        greeting={greeting}
        onNavigateTab={setActiveTab}
        onScrollToWorkers={scrollToWorkersTable}
        onScrollToSites={handleOpenSitesManager}
        autoJumpNotice={autoJumpNotice}
        onDismissAutoJump={() => setAutoJumpNotice(null)}
      />

      {/* Hanging Team Lanyard Rail / Sliding Card Animation in Dashboard at the very bottom separately */}
      <div style={{ width: '100%', margin: '40px 0 24px 0', position: 'relative' }}>
        <TeamLanyardRail
          items={lanyardMembers}
          autoplay={false}
        />
      </div>

      </>}

      {activeTab === 'trackrecord' && (
        <div className="ad-exec-root pa-page-root">
          <div className="ad-exec-topbar">
            <div className="ad-welcome">
              <h1 className="ad-greeting">
                Track <span className="ad-user-highlight">Record</span>
              </h1>
              <p className="ad-period">
                {monthName(month) || 'Full Year'} {year} &nbsp;·&nbsp; Click any employee’s <strong>Track record →</strong> link to view their full profile, calendar &amp; report
              </p>
            </div>
            <div className="ad-exec-controls">
              <div className="ad-pill-select-wrap">
                <select className="ad-pill-select" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Select month">
                  <option value="">Whole year</option>
                  {Array.from({ length: 12 }, (_, i) => {
                    const m = String(i + 1).padStart(2, '0');
                    return <option key={m} value={m}>{monthName(m)}</option>;
                  })}
                </select>
              </div>
              <YearSelect value={year} options={years()} onChange={(val) => setYear(val)} variant="pill" ariaLabel="Select year" />
            </div>
          </div>

          <div ref={workersSectionRef} className="ad-card-wrapper" style={{ scrollMarginTop: '115px' }}>
            <div className="ad-card-border-glow" aria-hidden="true" />
            <div className="ad-card">
              <div className="ad-card-shine-line" aria-hidden="true" />
              <div className="ad-card-corner-blob" aria-hidden="true" />
              <div className="ad-card-head">
                <div>
                  <h2 className="ad-card-title">Workers · {monthName(month) || 'Year'} {year}</h2>
                  <p className="ad-card-sub">Click a worker’s Track record link for their complete attendance log, calendar and individual report.</p>
                </div>
                <div className="ad-header-actions" style={{ marginLeft: 'auto', flexWrap: 'wrap' }}>
                  <div className="ad-export-btns" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {[
                      { label: 'PDF', cls: 'ad-btn-export-pdf', fn: () => downloadWorkersReport('pdf', sorted, monthName(month) || 'Year', year, deptFilter) },
                      { label: 'CSV', cls: 'ad-btn-export-csv', fn: () => downloadWorkersReport('csv', sorted, monthName(month) || 'Year', year, deptFilter) },
                      { label: 'Excel', cls: 'ad-btn-export-xlsx', fn: () => downloadWorkersReport('xlsx', sorted, monthName(month) || 'Year', year, deptFilter) },
                    ].map(b => (
                      <button key={b.label} className={`ad-btn ${b.cls}`} style={{ fontSize: 12, padding: '7px 14px' }} onClick={b.fn}>{b.label}</button>
                    ))}
                  </div>
                </div>
              </div>

              {data?.rows && data.rows.length > 0 && (
                <div className="ad-table-toolbar">
                  <div className="ad-chips">
                    <button className={`ad-chip${deptFilter === 'All' ? ' active' : ''}`} onClick={() => setDeptFilter('All')}>All ({data.rows.length})</button>
                    <button className={`ad-chip${deptFilter === 'Workers' ? ' active' : ''}`} onClick={() => setDeptFilter('Workers')}>Workers ({companyCount})</button>
                    <button className={`ad-chip${deptFilter === 'Ext. Workers' ? ' active' : ''}`} onClick={() => setDeptFilter('Ext. Workers')}>Ext. Workers ({extCount})</button>
                  </div>
                  <div className="ad-toolbar-actions">
                    <div className="ad-search-wrap ad-pay-search-wrap">
                      <svg className="ad-search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <circle cx="11" cy="11" r="8" />
                        <line x1="21" y1="21" x2="16.65" y2="16.65" />
                      </svg>
                      <input
                        className="ad-search ad-search-compact"
                        placeholder="Search worker, ID, department…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        aria-label="Search employees"
                      />
                      {search && (
                        <button type="button" className="ad-search-clear" onClick={() => setSearch('')} aria-label="Clear search">×</button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {err && <div className="error-msg">{err}</div>}
              {!data && !err ? (
                <div className="admin-skeleton">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="skeleton-row">
                      <div className="skeleton-cell wide" />
                      <div className="skeleton-cell" />
                      <div className="skeleton-cell" />
                      <div className="skeleton-cell" />
                      <div className="skeleton-cell narrow" />
                    </div>
                  ))}
                </div>
              ) : data ? (
                <div className="ad-table-container">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th className="num th-col-id" style={{ width: 44, textAlign: 'center' }}>#</th>
                        <SortTh colKey="name" label="Worker" className="th-col-worker" />
                        <th className="th-col-site">Site (most freq.)</th>
                        <SortTh colKey="service" label="Service" className="th-col-exp" style={{ textAlign: 'center' }} />
                        <SortTh colKey="presentDays" label="Present" className="num th-col-present" />
                        <SortTh colKey="lateDays" label="Late" className="num th-col-late" />
                        <SortTh colKey="absentDays" label="Absent" className="num th-col-absent" />
                        <SortTh colKey="noWorkDays" label="No Work" className="num th-col-nowork" />
                        {LEAVE_COLS.map(([k, l]) => <th key={k} className={`num th-col-${k}`}>{l}</th>)}
                        <SortTh colKey="pct" label="Avg %" className="num th-col-avg" />
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {sorted.map((r, idx) => (
                        <tr key={r.id}>
                          <td className="num th-col-id">{idx + 1}</td>
                          <td className="th-col-worker"><div className="name">{r.name}</div><div className="dep">{r.department} · {r.id}</div></td>
                          <td className="th-col-site">{r.primarySite ? <span className="site-pill">{r.primarySite}</span> : <span className="exp-dash">—</span>}</td>
                          <td className="th-col-exp" style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                            {r.worker_type === 'contract' || r.department === 'Ext. Manpower' || !r.doj ? (
                              <span className="exp-dash">—</span>
                            ) : (
                              <span className="exp-pill">{formatExperience(r.doj, r.worker_type, r.department)}</span>
                            )}
                          </td>
                          <td className="num th-col-present">{r.presentDays}</td>
                          <td className="num th-col-late" style={{ color: r.lateDays ? '#F59E0B' : 'inherit' }}>{r.lateDays || '–'}</td>
                          <td className="num th-col-absent">{r.absentDays}</td>
                          <td className="num th-col-nowork" style={{ color: r.noWorkDays ? '#64748B' : 'inherit' }}>{r.noWorkDays || '–'}</td>
                          {LEAVE_COLS.map(([k]) => <td key={k} className={`num th-col-${k}`} style={{ color: r[k] ? '#f0a54c' : 'inherit' }}>{r[k] || '–'}</td>)}
                          <td className="num th-col-avg">{r.pct != null && <span className={`pct ${r.pct < 80 ? 'low' : ''}`}>{r.pct}%</span>}</td>
                          <td><Link className="rowlink" to={`/admin/worker/${r.id}`}>Track record →</Link></td>
                        </tr>
                      ))}
                      {sorted.length === 0 && (
                        <tr><td colSpan={16} className="muted" style={{ textAlign: 'center', padding: 28 }}>{search || deptFilter !== 'All' ? 'No workers match the current filter.' : 'No worker data yet.'}</td></tr>
                      )}
                    </tbody>
                  </table>
                  {sorted.length > 0 && (
                    <div className="tbl-note">Showing {sorted.length} of {data.rows.length} workers{deptFilter !== 'All' ? ` in ${deptFilter}` : ''}{search ? ` matching "${search}"` : ''}</div>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'mark' && (
        <Suspense fallback={<div className="spin" />}>
          <AdminMarkAttendancePage
            onAttendanceChanged={() => {
              overviewCacheRef.current.clear();
              api.overview(year, month, todayStr())
                .then((d) => {
                  overviewCacheRef.current.set(`${year}-${month || 'ALL'}`, d);
                  setData(d);
                })
                .catch(() => {});
            }}
          />
        </Suspense>
      )}

      {activeTab === 'presence' && (
        <Suspense fallback={<div className="spin" />}>
          <AdminPresentAbsentPage
            yearsList={years()}
            onAttendanceChanged={() => {
              overviewCacheRef.current.clear();
              api.overview(year, month, todayStr())
                .then((d) => {
                  overviewCacheRef.current.set(`${year}-${month || 'ALL'}`, d);
                  setData(d);
                })
                .catch(() => {});
            }}
          />
        </Suspense>
      )}

      {activeTab === 'analytics' && (
        <Suspense fallback={<div className="spin" />}>
          <AdminAnalyticsPage yearsList={years()} initialYear={year} initialMonth={month} />
        </Suspense>
      )}

      {activeTab === 'employees' && (() => {
        const mp = month ? 1 : 12;
        const allRows = data?.rows || [];
        const eRows = empTypeFilter === 'all' ? allRows
          : empTypeFilter === 'company' ? allRows.filter(r => r.worker_type === 'company')
          : allRows.filter(r => r.worker_type === 'contract');
        const companyCount = allRows.filter(r => r.worker_type === 'company').length;
        const contractCount = allRows.filter(r => r.worker_type === 'contract').length;
        const sumWages = eRows.reduce((s, r) => s + (r.totalWage || 0), 0);
        const sumAdditional = eRows.reduce((s, r) => {
          const totalHrs = (r.totalDutyHours || 0) + (r.totalOvertimeHours || 0);
          const { overheadTotal } = computeWorkerOverhead(r, { mp, totalHrs });
          const gratMo = getWorkerGratuityForPeriod(r, year, month).monthlyAccrual;
          return s + overheadTotal + (r.totalLunchAllow || 0) + ((r.additional_allowance || 0) * mp) + getEffectiveHousing(r, mp) + gratMo;
        }, 0);
        const sumTotal = sumWages + sumAdditional;
        const contractTotalAll = allRows
          .filter(r => r.worker_type === 'contract' || r.department === 'Ext. Manpower')
          .reduce((s, r) => s + (r.totalWage || 0) + ((r.additional_allowance || 0) * mp) + getEffectiveHousing(r, mp), 0);
        const companyTotalAll = allRows
          .filter(r => !(r.worker_type === 'contract' || r.department === 'Ext. Manpower'))
          .reduce((s, r) => s + (r.totalWage || 0) + (r.totalLunchAllow || 0) + ((r.additional_allowance || 0) * mp) + getEffectiveHousing(r, mp), 0);
        const overheadTotalAll = allRows.reduce((s, r) => {
          const totalHrs = (r.totalDutyHours || 0) + (r.totalOvertimeHours || 0);
          const gratMo = getWorkerGratuityForPeriod(r, year, month).monthlyAccrual;
          return s + computeWorkerOverhead(r, { mp, totalHrs }).overheadTotal + gratMo;
        }, 0);

        return <>
        <div className="ad-stats">
          <div className="ad-stat">
            <div className="ad-stat-icon">👥</div>
            <div className="ad-stat-body">
              <div className="ad-stat-num">{eRows.length}</div>
              <div className="ad-stat-label">Total Workforce</div>
            </div>
          </div>
          <div className="ad-stat">
            <div className="ad-stat-icon">💰</div>
            <div className="ad-stat-body">
              <div className="ad-stat-num ad-stat-num-currency">AED {Math.round(sumWages).toLocaleString()}</div>
              <div className="ad-stat-label">Total Wages · {monthName(month) || year}</div>
            </div>
          </div>
          <div className="ad-stat">
            <div className="ad-stat-icon">🏠</div>
            <div className="ad-stat-body">
              <div className="ad-stat-num ad-stat-num-currency">AED {Math.round(sumAdditional).toLocaleString()}</div>
              <div className="ad-stat-label">Additional Costs · {monthName(month) || year}</div>
            </div>
          </div>
          <div className="ad-stat ad-stat-accent">
            <div className="ad-stat-icon">📋</div>
            <div className="ad-stat-body">
              <div className="ad-stat-num ad-stat-num-currency">AED {Math.round(sumTotal).toLocaleString()}</div>
              <div className="ad-stat-label">Total Company Expense · {monthName(month) || year}</div>
            </div>
          </div>
        </div>

        <div className="ad-card-wrapper">
          <div className="ad-card-border-glow" aria-hidden="true" />
          <div className="ad-card">
            <div className="ad-card-shine-line" aria-hidden="true" />
            <div className="ad-card-corner-blob" aria-hidden="true" />
            <div className="ad-card-head">
              <div>
                <h2 className="ad-card-title">Employee Expense Breakdown — {monthName(month) || 'Year'} {year}</h2>
                <p className="ad-card-sub">Wages, overtime, daily lunch allowance, and overhead per employee. When monthly Room/Office/Visa or Transport is set, Other Expense/hr is skipped to prevent double-counting.</p>
              </div>
            </div>
            <div className="ad-table-toolbar">
              <div className="ad-chips">
                <button className={`ad-chip${empTypeFilter === 'all' ? ' active' : ''}`} onClick={() => setEmpTypeFilter('all')}>All ({allRows.length})</button>
                <button className={`ad-chip${empTypeFilter === 'company' ? ' active' : ''}`} onClick={() => setEmpTypeFilter('company')}>Company Workers ({companyCount})</button>
                <button className={`ad-chip${empTypeFilter === 'contract' ? ' active' : ''}`} onClick={() => setEmpTypeFilter('contract')}>Ext. Workers ({contractCount})</button>
              </div>
              <div className="ad-toolbar-actions">
                <div className="ad-date-selects">
                  <select className="ad-select" value={month} onChange={(e) => setMonth(e.target.value)}>
                    <option value="">Whole year</option>
                    {Array.from({ length: 12 }, (_, i) => {
                      const m = String(i + 1).padStart(2, '0');
                      return <option key={m} value={m}>{monthName(m)}</option>;
                    })}
                  </select>
                  <YearSelect value={year} options={years()} onChange={(val) => setYear(val)} ariaLabel="Select year" />
                </div>
                <div className="ad-export-btns" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {[
                    { label: 'PDF', cls: 'ad-btn-export-pdf', fn: () => downloadExpense('pdf', eRows, mp, monthName(month) || 'Year', year, empTypeFilter, month) },
                    { label: 'CSV', cls: 'ad-btn-export-csv', fn: () => downloadExpense('csv', eRows, mp, monthName(month) || 'Year', year, empTypeFilter, month) },
                    { label: 'Excel', cls: 'ad-btn-export-xlsx', fn: () => downloadExpense('xlsx', eRows, mp, monthName(month) || 'Year', year, empTypeFilter, month) },
                  ].map(b => (
                    <button key={b.label} className={`ad-btn ${b.cls}`} style={{ fontSize: 12, padding: '7px 14px' }} onClick={b.fn}>{b.label}</button>
                  ))}
                </div>
              </div>
            </div>
            {!data && !err ? (
              <div className="admin-skeleton">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="skeleton-row"><div className="skeleton-cell wide" /><div className="skeleton-cell" /><div className="skeleton-cell" /><div className="skeleton-cell" /></div>
                ))}
              </div>
            ) : data ? (
              <div className="ad-table-container">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="num th-col-id">#</th>
                      <th className="th-col-worker">Worker</th>
                      <th className="th-col-type">Type</th>
                      <th className="th-col-site">Site (most freq.)</th>
                      <th className="th-col-desig">Designation</th>
                      <th className="th-col-exp">Service</th>
                      <th className="num th-col-present">Present</th>
                      <th className="num th-col-hours">Duty Hrs</th>
                      <th className="num th-col-hours">OT Hrs</th>
                      <th className="num th-col-rate">Duty Pay/Hr</th>
                      <th className="num th-col-rate">OT Pay/Hr</th>
                      <th className="num th-col-wage">Duty Pay</th>
                      <th className="num th-col-wage">OT Pay</th>
                      <th className="num th-col-wage-total">Total Wages</th>
                      <th className="num th-col-overhead">Room/Office/Visa</th>
                      <th className="num th-col-overhead">Transport</th>
                      <th className="num th-col-overhead">Other Expense</th>
                      <th className="num th-col-overhead">Lunch Allow</th>
                      <th className="num th-col-overhead">Addl. Allowance</th>
                      <th className="num th-col-overhead">Housing Exp.</th>
                      <th className="num th-col-overhead" title="Monthly UAE Labor Law Gratuity accrual included in overhead">Gratuity/Mo</th>
                      <th className="num th-col-cost-total">Total Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {eRows.map((r, idx) => {
                      const totalHrs = (r.totalDutyHours || 0) + (r.totalOvertimeHours || 0);
                      const { rov, trans, otherExp, overheadTotal } = computeWorkerOverhead(r, { mp, totalHrs });
                      const lunchAllow = Math.round((r.totalLunchAllow || 0) * 100) / 100;
                      const addlAllow = (r.additional_allowance || 0) * mp;
                      const housingExp = getEffectiveHousing(r, mp);
                      const gratInfo = getWorkerGratuityForPeriod(r, year, month);
                      const gratuityMo = gratInfo.monthlyAccrual;
                      const totalCost = Math.round(((r.totalWage || 0) + overheadTotal + lunchAllow + addlAllow + housingExp + gratuityMo) * 100) / 100;
                      const dutyPayHr = r.totalDutyHours > 0 ? ((r.totalDailyWage || 0) / r.totalDutyHours) : Number(r.duty_rate_hr || 0);
                      const otPayHr = r.totalOvertimeHours > 0 ? ((r.totalOvertimeWage || 0) / r.totalOvertimeHours) : Number(r.ot_rate || 0);
                      return (
                        <tr key={r.id}>
                          <td className="num th-col-id">{idx + 1}</td>
                          <td className="th-col-worker"><div className="name">{r.name}</div><div className="dep">{r.department} · {r.id}</div></td>
                          <td className="th-col-type">
                            <span className={`worker-type-badge ${r.worker_type === 'contract' ? 'contract' : 'company'}`}>
                              {r.worker_type === 'contract' ? 'Contract' : 'Company'}
                            </span>
                          </td>
                          <td className="th-col-site">{r.primarySite ? <span className="site-pill">{r.primarySite}</span> : <span className="exp-dash">—</span>}</td>
                          <td className="th-col-desig">{cleanDesignation(r.designation)}</td>
                          <td className="th-col-exp" style={{ whiteSpace: 'nowrap' }}>
                            {r.worker_type === 'contract' || r.department === 'Ext. Manpower' || !r.doj ? (
                              <span className="exp-dash">—</span>
                            ) : (
                              <span className="exp-pill">{formatExperience(r.doj, r.worker_type, r.department)}</span>
                            )}
                          </td>
                          <td className="num th-col-present">{r.presentDays}</td>
                          <td className="num th-col-hours">{r.totalDutyHours ? r.totalDutyHours.toFixed(1) : '–'}</td>
                          <td className="num th-col-hours">{r.totalOvertimeHours ? r.totalOvertimeHours.toFixed(1) : '–'}</td>
                          <td className="num th-col-rate">{dutyPayHr ? dutyPayHr.toFixed(2) : '–'}</td>
                          <td className="num th-col-rate">{otPayHr ? otPayHr.toFixed(2) : '–'}</td>
                          <td className="num th-col-wage">{r.totalDailyWage ? r.totalDailyWage.toLocaleString() : '–'}</td>
                          <td className="num th-col-wage">{r.totalOvertimeWage ? r.totalOvertimeWage.toLocaleString() : '–'}</td>
                          <td className="num th-col-wage-total"><strong>{r.totalWage ? r.totalWage.toLocaleString() : '–'}</strong></td>
                          <td className="num th-col-overhead">{rov ? rov.toLocaleString() : '–'}</td>
                          <td className="num th-col-overhead">{trans ? trans.toLocaleString() : '–'}</td>
                          <td className="num th-col-overhead">{otherExp ? otherExp.toLocaleString() : '–'}</td>
                          <td className="num th-col-overhead">{lunchAllow ? lunchAllow.toLocaleString() : '–'}</td>
                          <td className="num th-col-overhead">{addlAllow ? addlAllow.toLocaleString() : '–'}</td>
                          <td className="num th-col-overhead">{housingExp ? housingExp.toLocaleString() : '–'}</td>
                          <td className="num th-col-overhead" title={gratInfo.totalGratuity > 0 ? `Total accrued: AED ${gratInfo.totalGratuity.toFixed(2)} (${gratInfo.yearsOfService.toFixed(1)} yrs)` : 'Less than 1 year service'}>
                            {gratuityMo > 0 ? gratuityMo.toFixed(2) : '–'}
                          </td>
                          <td className="num th-col-cost-total"><strong>{totalCost ? totalCost.toLocaleString() : '–'}</strong></td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {eRows.length > 0 && (
                    <tfoot>
                      <tr style={{ fontWeight: 700 }}>
                        <td className="th-col-id"></td>
                        <td className="th-col-worker">Total ({eRows.length} workers)</td>
                        <td className="th-col-type"></td>
                        <td className="th-col-site"></td>
                        <td className="th-col-desig"></td>
                        <td className="th-col-exp"></td>
                        <td className="num th-col-present">{eRows.reduce((s, r) => s + (r.presentDays || 0), 0)}</td>
                        <td className="num th-col-hours">{eRows.reduce((s, r) => s + (r.totalDutyHours || 0), 0).toFixed(1)}</td>
                        <td className="num th-col-hours">{eRows.reduce((s, r) => s + (r.totalOvertimeHours || 0), 0).toFixed(1)}</td>
                        <td className="num th-col-rate">–</td>
                        <td className="num th-col-rate">–</td>
                        <td className="num th-col-wage">{Math.round(eRows.reduce((s, r) => s + (r.totalDailyWage || 0), 0)).toLocaleString()}</td>
                        <td className="num th-col-wage">{Math.round(eRows.reduce((s, r) => s + (r.totalOvertimeWage || 0), 0)).toLocaleString()}</td>
                        <td className="num th-col-wage-total"><strong>{Math.round(sumWages).toLocaleString()}</strong></td>
                        <td className="num th-col-overhead">{Math.round(eRows.reduce((s, r) => s + computeWorkerOverhead(r, { mp, totalHrs: (r.totalDutyHours || 0) + (r.totalOvertimeHours || 0) }).rov, 0)).toLocaleString()}</td>
                        <td className="num th-col-overhead">{Math.round(eRows.reduce((s, r) => s + computeWorkerOverhead(r, { mp, totalHrs: (r.totalDutyHours || 0) + (r.totalOvertimeHours || 0) }).trans, 0)).toLocaleString()}</td>
                        <td className="num th-col-overhead">{Math.round(eRows.reduce((s, r) => s + computeWorkerOverhead(r, { mp, totalHrs: (r.totalDutyHours || 0) + (r.totalOvertimeHours || 0) }).otherExp, 0)).toLocaleString()}</td>
                        <td className="num th-col-overhead">{Math.round(eRows.reduce((s, r) => s + (r.totalLunchAllow || 0), 0)).toLocaleString()}</td>
                        <td className="num th-col-overhead">{Math.round(eRows.reduce((s, r) => s + (r.additional_allowance || 0) * mp, 0)).toLocaleString()}</td>
                        <td className="num th-col-overhead">{Math.round(eRows.reduce((s, r) => s + getEffectiveHousing(r, mp), 0)).toLocaleString()}</td>
                        <td className="num th-col-overhead">{eRows.reduce((s, r) => s + getWorkerGratuityForPeriod(r, year, month).monthlyAccrual, 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td className="num th-col-cost-total"><strong>{Math.round(sumTotal).toLocaleString()}</strong></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            ) : null}
          </div>
        </div>
        {data && (
          <IncomeExpenseStatementCard
            year={year}
            month={month}
            contractTotal={contractTotalAll}
            companyTotal={companyTotalAll}
            overheadTotal={overheadTotalAll}
            onOpenTrends={() => setActiveTab('analytics')}
          />
        )}
        </>;
      })()}

      {activeTab === 'payroll' && (() => {
        const allWorkers = data?.rows || [];

        const companyCount = allWorkers.filter(w => w.worker_type === 'company' || (w.worker_type !== 'contract' && w.department !== 'Ext. Manpower')).length;
        const contractCount = allWorkers.filter(w => w.worker_type === 'contract' || w.department === 'Ext. Manpower').length;

        let filtered = allWorkers;
        if (payTypeFilter === 'company') {
          filtered = filtered.filter(w => w.worker_type === 'company' || (w.worker_type !== 'contract' && w.department !== 'Ext. Manpower'));
        } else if (payTypeFilter === 'contract') {
          filtered = filtered.filter(w => w.worker_type === 'contract' || w.department === 'Ext. Manpower');
        }

        if (paySearch.trim()) {
          const q = paySearch.toLowerCase().trim();
          filtered = filtered.filter(w =>
            (w.name || '').toLowerCase().includes(q) ||
            (w.designation || '').toLowerCase().includes(q) ||
            (w.department || '').toLowerCase().includes(q) ||
            (w.id || '').toLowerCase().includes(q)
          );
        }

        // Global stats across all workers on payroll for current period
        const gratuityAsOfIso = getMonthEndDateIso(payYear, payMonth);
        let sumTotalDisbursed = 0;
        let sumTotalDutyHrs = 0;
        let sumTotalOtHrs = 0;
        let sumTotalOtPay = 0;
        let sumTotalDeductions = 0;
        let sumTotalHousing = 0;
        let sumTotalLulu = 0;
        let sumTotalGratuity = 0;
        let sumMonthlyGratuity = 0;

        allWorkers.forEach(w => {
          const calc = resolvePayslipValues(w, { year: payYear, month: payMonth, mp: 1, override: payslipOverrides[w.id] });
          const grat = computeWorkerGratuity(w, gratuityAsOfIso);
          sumTotalDisbursed += calc.netPay;
          sumTotalDeductions += calc.totalDeductions;
          sumTotalHousing += calc.housingExpense;
          sumTotalLulu += calc.luluCharge;
          sumTotalDutyHrs += (calc.dutyHrs || 0);
          sumTotalOtHrs += (calc.otHrs || 0);
          sumTotalOtPay += calc.otPay;
          sumTotalGratuity += grat.totalGratuity;
          sumMonthlyGratuity += grat.monthlyAccrual;
        });

        // Totals for filtered table in tfoot
        let footDutyHrs = 0;
        let footOtHrs = 0;
        let footBasePay = 0;
        let footAllowances = 0;
        let footOtPay = 0;
        let footDeductions = 0;
        let footHousing = 0;
        let footLulu = 0;
        let footGratuityMo = 0;
        let footTotalPay = 0;
        let footTotalPayExact = 0;

        const filteredWithPayroll = filtered.map(w => {
          const calc = resolvePayslipValues(w, { year: payYear, month: payMonth, mp: 1, override: payslipOverrides[w.id] });
          const grat = computeWorkerGratuity(w, gratuityAsOfIso);
          footDutyHrs += (calc.dutyHrs || 0);
          footOtHrs += (calc.otHrs || 0);
          footBasePay += calc.basePay;
          footAllowances += calc.allowancesTotal;
          footOtPay += calc.otPay;
          footDeductions += calc.deduction;
          footHousing += calc.housingExpense;
          footLulu += calc.luluCharge;
          footGratuityMo += grat.monthlyAccrual;
          footTotalPay += calc.netPay;
          footTotalPayExact += calc.netPayExact;
          return { w, calc, grat };
        });

        return (
          <>
            {/* Bento stat cards matching other tabs */}
            <div className="ad-stats">
              <div className="ad-stat ad-stat-accent">
                <div className="ad-stat-icon">💳</div>
                <div className="ad-stat-body">
                  <div className="ad-stat-num ad-stat-num-currency">
                    {!data ? '—' : `AED ${Math.round(sumTotalDisbursed).toLocaleString()}`}
                  </div>
                  <div className="ad-stat-label">
                    Total Payroll · {monthName(payMonth)} {payYear}
                    {sumTotalHousing > 0 ? ` (+AED ${Math.round(sumTotalHousing).toLocaleString()} housing)` : ''}
                    {sumTotalDeductions > 0 ? ` (−AED ${Math.round(sumTotalDeductions).toLocaleString()} ded.)` : ''}
                  </div>
                </div>
              </div>

              <div className="ad-stat">
                <div className="ad-stat-icon">👥</div>
                <div className="ad-stat-body">
                  <div className="ad-stat-num">{allWorkers.length}</div>
                  <div className="ad-stat-label">Workforce on Payroll</div>
                </div>
              </div>

              <div className="ad-stat">
                <div className="ad-stat-icon">⏱️</div>
                <div className="ad-stat-body">
                  <div className="ad-stat-num">{sumTotalDutyHrs.toFixed(1)}<span>hrs</span></div>
                  <div className="ad-stat-label">Regular Duty Hours</div>
                </div>
              </div>

              <div className="ad-stat ad-stat-orange">
                <div className="ad-stat-icon">⚡</div>
                <div className="ad-stat-body">
                  <div className="ad-stat-num">{sumTotalOtHrs.toFixed(1)}<span>hrs</span></div>
                  <div className="ad-stat-label">Overtime (AED {Math.round(sumTotalOtPay).toLocaleString()})</div>
                </div>
              </div>
            </div>
            {masterPdfErr && <div className="error-msg" style={{ marginBottom: 12 }}>{masterPdfErr}</div>}

            {/* Payroll Card Wrapper with polished glowing glass border */}
            <div className="ad-card-wrapper">
              <div className="ad-card-border-glow" aria-hidden="true" />
              <div className="ad-card">
                <div className="ad-card-shine-line" aria-hidden="true" />
                <div className="ad-card-corner-blob" aria-hidden="true" />

                <div className="ad-card-head">
                  <div>
                    <h2 className="ad-card-title">Payroll — {monthName(payMonth)} {payYear}</h2>
                    <p className="ad-card-sub">Generate and download individual or batch employee payslips, track duty wages, overtime, and allowances.</p>
                  </div>

                  <div className="ad-header-actions" style={{ marginLeft: 'auto', flexWrap: 'wrap' }}>
                    <div className="ad-date-selects">
                      <select
                        className="ad-select"
                        value={Number(payMonth)}
                        onChange={e => {
                          const m = e.target.value;
                          setPayMonth(m);
                          setMonth(String(m).padStart(2, '0'));
                        }}
                      >
                        {['January','February','March','April','May','June','July','August','September','October','November','December'].map((m, i) => (
                          <option key={i + 1} value={i + 1}>{m}</option>
                        ))}
                      </select>
                      <YearSelect
                        value={payYear}
                        options={years()}
                        onChange={(y) => {
                          setPayYear(y);
                          setYear(String(y));
                        }}
                        ariaLabel="Select year"
                      />
                    </div>

                    <div className="ad-export-btns" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <button
                        className="ad-btn"
                        style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '7px 14px' }}
                        disabled={!filtered.length}
                        onClick={() => setEditingPayslip({ initialWorkerId: filtered[0]?.id, workers: filtered })}
                        title="Open payslip editor to edit any employee's payslip before downloading"
                      >
                        <span>Edit Payslips</span>
                      </button>

                      <button
                        className="ad-btn ad-btn-export-pdf"
                        style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '7px 14px' }}
                        disabled={downloadingAll || !filtered.length}
                        onClick={async () => {
                          if (!filtered.length || downloadingAll) return;
                          setDownloadingAll(true);
                          try {
                            await downloadAllPayslips(filtered, payMonth, payYear, 1, payslipOverrides);
                          } finally {
                            setDownloadingAll(false);
                          }
                        }}
                        title="Download A4 Payslip PDF batch for all visible employees"
                      >
                        <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                        <span>{downloadingAll ? 'Generating PDFs...' : 'All Payslips (PDF)'}</span>
                      </button>

                      <button
                        className="ad-monthly-pdf-btn ad-monthly-pdf-btn-compact"
                        disabled={generatingMasterPdf}
                        onClick={async () => {
                          if (generatingMasterPdf) return;
                          setGeneratingMasterPdf(true);
                          setMasterPdfErr('');
                          try {
                            await generateMonthlyMasterPdf({ year: payYear, month: payMonth });
                          } catch (e) {
                            setMasterPdfErr(e?.message || 'Could not generate Monthly PDF');
                            setTimeout(() => setMasterPdfErr(''), 4500);
                          } finally {
                            setGeneratingMasterPdf(false);
                          }
                        }}
                        title={`One-click Monthly PDF for ${monthName(payMonth)} ${payYear}: Present/Absent Summary + Salary & UAE Gratuity + P&L Report & Chart`}
                      >
                        <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                          <path d="M12 18v-6" />
                          <polyline points="9 15 12 18 15 15" />
                        </svg>
                        <span>{generatingMasterPdf ? 'Generating…' : 'Monthly PDF'}</span>
                      </button>

                      <button
                        className="ad-monthly-xlsx-btn ad-monthly-xlsx-btn-compact"
                        disabled={generatingMasterXlsx}
                        onClick={async () => {
                          if (generatingMasterXlsx) return;
                          setGeneratingMasterXlsx(true);
                          setMasterPdfErr('');
                          try {
                            await generateMonthlyMasterExcel({ year: payYear, month: payMonth });
                          } catch (e) {
                            setMasterPdfErr(e?.message || 'Could not generate Master Excel');
                            setTimeout(() => setMasterPdfErr(''), 4500);
                          } finally {
                            setGeneratingMasterXlsx(false);
                          }
                        }}
                        title={`Full 6-sheet Excel Master Workbook for ${monthName(payMonth)} ${payYear}: CONTROL, Daily Log, PIVOT TABLE, Payroll, SPS1 Payslips & AUTO report`}
                      >
                        <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
                          <rect x="3" y="3" width="18" height="18" rx="2" />
                          <line x1="3" y1="9" x2="21" y2="9" />
                          <line x1="3" y1="15" x2="21" y2="15" />
                          <line x1="9" y1="3" x2="9" y2="21" />
                        </svg>
                        <span>{generatingMasterXlsx ? 'Building…' : 'Master Excel'}</span>
                      </button>

                      <button
                        className="ad-btn ad-btn-export-xlsx"
                        style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '7px 14px' }}
                        onClick={() => downloadPayrollReport('xlsx', filtered, monthName(payMonth), payYear, payTypeFilter, payMonth, payslipOverrides)}
                        title="Export payroll table to Excel"
                      >
                        <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                          <line x1="16" y1="13" x2="8" y2="13" />
                          <line x1="16" y1="17" x2="8" y2="17" />
                        </svg>
                        <span>Excel</span>
                      </button>

                      <button
                        className="ad-btn ad-btn-export-csv"
                        style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '7px 14px' }}
                        onClick={() => downloadPayrollReport('csv', filtered, monthName(payMonth), payYear, payTypeFilter, payMonth, payslipOverrides)}
                        title="Export payroll table to CSV"
                      >
                        CSV
                      </button>
                    </div>
                  </div>
                </div>

                <div className="ad-table-toolbar">
                  <div className="ad-chips">
                    <button
                      className={`ad-chip${payTypeFilter === 'all' ? ' active' : ''}`}
                      onClick={() => setPayTypeFilter('all')}
                    >
                      All ({allWorkers.length})
                    </button>
                    <button
                      className={`ad-chip${payTypeFilter === 'company' ? ' active' : ''}`}
                      onClick={() => setPayTypeFilter('company')}
                    >
                      Company Workers ({companyCount})
                    </button>
                    <button
                      className={`ad-chip${payTypeFilter === 'contract' ? ' active' : ''}`}
                      onClick={() => setPayTypeFilter('contract')}
                    >
                      Ext. Workers ({contractCount})
                    </button>
                  </div>

                  <div className="ad-toolbar-actions">
                    <div className="ad-search-wrap ad-pay-search-wrap">
                      <svg
                        className="ad-search-icon"
                        width="15"
                        height="15"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                      >
                        <circle cx="11" cy="11" r="8" />
                        <line x1="21" y1="21" x2="16.65" y2="16.65" />
                      </svg>
                      <input
                        className="ad-search ad-search-compact"
                        placeholder="Search employee, designation, ID..."
                        value={paySearch}
                        onChange={e => setPaySearch(e.target.value)}
                        aria-label="Search payroll employees"
                      />
                      {paySearch && (
                        <button
                          type="button"
                          className="ad-search-clear"
                          onClick={() => setPaySearch('')}
                          title="Clear search"
                          aria-label="Clear search"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {!data && !err ? (
                  <div className="admin-skeleton">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="skeleton-row">
                        <div className="skeleton-cell wide" />
                        <div className="skeleton-cell" />
                        <div className="skeleton-cell" />
                        <div className="skeleton-cell" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="ad-table-container">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th className="num th-col-id" style={{ width: 44, textAlign: 'center' }}>#</th>
                          <th className="th-col-worker">Employee</th>
                          <th className="th-col-desig">Designation</th>
                          <th className="th-col-type">Type</th>
                          <th className="num th-col-hours">Duty Hrs</th>
                          <th className="num th-col-hours">OT Hrs</th>
                          <th className="num th-col-wage">Base Pay</th>
                          <th className="num th-col-wage">Allowances</th>
                          <th className="num th-col-wage">OT Pay</th>
                          <th className="num th-col-wage">Deduction</th>
                          <th className="num th-col-wage">Housing</th>
                          <th className="num th-col-wage">AAE</th>
                          <th className="num th-col-wage" title="Monthly UAE Labor Law Gratuity accrual (included in company overhead)">Gratuity/Mo</th>
                          <th className="num th-col-wage-total">Net Pay (AED)</th>
                          <th style={{ width: 190, textAlign: 'center' }}>Payslip</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredWithPayroll.map(({ w, calc, grat }, idx) => {
                          const { isContract, basePay, allowancesTotal, lunchAllow, otPay, deduction, housingExpense, luluCharge, netPay, netPayExact, unpaidAbsentDays, isEdited } = calc;

                          return (
                            <tr key={w.id || idx}>
                              <td className="num th-col-id">{idx + 1}</td>
                              <td className="th-col-worker">
                                <div className="name">
                                  {calc.name}
                                  {isEdited && (
                                    <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: '#dbeafe', color: '#1d4ed8' }}>
                                      Edited
                                    </span>
                                  )}
                                </div>
                                <div className="dep">
                                  {w.department || '–'} · {w.id}
                                  {grat.monthlyAccrual > 0 ? ` · Gratuity: AED ${grat.monthlyAccrual.toFixed(2)}/mo` : ''}
                                </div>
                              </td>
                              <td className="th-col-desig">{cleanDesignation(calc.designation)}</td>
                              <td className="th-col-type">
                                <span className={`worker-type-badge ${isContract ? 'contract' : 'company'}`}>
                                  {isContract ? 'Contract' : 'Company'}
                                </span>
                              </td>
                              <td className="num th-col-hours">{(calc.dutyHrs || 0).toFixed(1)}</td>
                              <td className="num th-col-hours">
                                {(calc.otHrs || 0) > 0 ? (
                                  <span style={{ color: '#F59E0B' }}>{(calc.otHrs).toFixed(1)}</span>
                                ) : (
                                  '–'
                                )}
                              </td>
                              <td className="num th-col-wage">{Math.round(basePay).toLocaleString()}</td>
                              <td className="num th-col-wage" title={lunchAllow > 0 ? `Includes AED ${lunchAllow} Special/Lunch Allowance` : undefined}>
                                {allowancesTotal > 0 ? Math.round(allowancesTotal).toLocaleString() : '–'}
                              </td>
                              <td className="num th-col-wage">
                                {Math.round(otPay) > 0 ? (
                                  <span style={{ color: '#F59E0B' }}>{Math.round(otPay).toLocaleString()}</span>
                                ) : (
                                  '–'
                                )}
                              </td>
                              <td className="num th-col-wage">
                                {deduction > 0 ? (
                                  <span style={{ color: '#EF4444' }} title={unpaidAbsentDays > 0 ? `${unpaidAbsentDays} unpaid/no-work day(s)` : 'Deduction'}>
                                    −{deduction.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                ) : (
                                  '–'
                                )}
                              </td>
                              <td className="num th-col-wage">
                                {housingExpense > 0 ? (
                                  <span style={{ color: '#10B981', fontWeight: 700 }} title="Added to Total Earnings & Net Pay">
                                    +{housingExpense.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                ) : (
                                  '–'
                                )}
                              </td>
                              <td className="num th-col-wage">
                                {luluCharge > 0 ? luluCharge.toFixed(2) : '–'}
                              </td>
                              <td className="num th-col-wage" title={grat.totalGratuity > 0 ? `Total accrued: AED ${grat.totalGratuity.toFixed(2)} (${grat.yearsOfService.toFixed(1)} yrs)` : 'Less than 1 year service'}>
                                {grat.monthlyAccrual > 0 ? (
                                  <span style={{ color: '#38BDF8', fontWeight: 700 }}>{grat.monthlyAccrual.toFixed(2)}</span>
                                ) : (
                                  '–'
                                )}
                              </td>
                              <td className="num th-col-wage-total">
                                <strong style={{ whiteSpace: 'nowrap' }}>AED {netPay.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                {netPay !== netPayExact && (
                                  <div style={{ fontSize: 10, opacity: 0.65 }}>Exact: {netPayExact.toFixed(2)}</div>
                                )}
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <button
                                    className="ad-btn"
                                    style={{ padding: '6px 10px', fontSize: 12, borderRadius: 8 }}
                                    onClick={() => setEditingPayslip({ initialWorkerId: w.id, workers: filtered })}
                                    title={`Edit payslip values for ${w.name}`}
                                  >
                                    Edit
                                  </button>
                                  <button
                                    className="ad-btn ad-btn-primary"
                                    style={{ padding: '6px 12px', fontSize: 12, borderRadius: 8, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                    onClick={() => downloadSinglePayslip(w, payMonth, payYear, 1, payslipOverrides[w.id] || null)}
                                    title={`Download A4 payslip PDF for ${w.name}`}
                                  >
                                    <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                      <polyline points="7 10 12 15 17 10" />
                                      <line x1="12" y1="15" x2="12" y2="3" />
                                    </svg>
                                    <span>Payslip</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {filtered.length === 0 && (
                          <tr>
                            <td colSpan={15} className="muted" style={{ textAlign: 'center', padding: '36px 12px' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, opacity: 0.7 }}>
                                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                                  <circle cx="11" cy="11" r="8" />
                                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                                </svg>
                                <div>No employees found matching {paySearch ? `"${paySearch}"` : 'the selected filter'}.</div>
                                {paySearch && (
                                  <button
                                    className="ad-btn"
                                    style={{ fontSize: 12, marginTop: 4, padding: '4px 12px' }}
                                    onClick={() => setPaySearch('')}
                                  >
                                    Clear search filter
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </tbody>
                      {filtered.length > 0 && (
                        <tfoot>
                          <tr style={{ fontWeight: 700 }}>
                            <td className="th-col-id"></td>
                            <td className="th-col-worker">Total ({filtered.length} employees)</td>
                            <td className="th-col-desig"></td>
                            <td className="th-col-type"></td>
                            <td className="num th-col-hours">{footDutyHrs.toFixed(1)}</td>
                            <td className="num th-col-hours">{footOtHrs.toFixed(1)}</td>
                            <td className="num th-col-wage">AED {Math.round(footBasePay).toLocaleString()}</td>
                            <td className="num th-col-wage">AED {Math.round(footAllowances).toLocaleString()}</td>
                            <td className="num th-col-wage">AED {Math.round(footOtPay).toLocaleString()}</td>
                            <td className="num th-col-wage" style={{ color: footDeductions > 0 ? '#EF4444' : 'inherit' }}>
                              {footDeductions > 0 ? `−AED ${footDeductions.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '–'}
                            </td>
                            <td className="num th-col-wage" style={{ color: footHousing > 0 ? '#10B981' : 'inherit' }}>
                              {footHousing > 0 ? `+AED ${footHousing.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '–'}
                            </td>
                            <td className="num th-col-wage">
                              {footLulu > 0 ? `AED ${footLulu.toFixed(2)}` : '–'}
                            </td>
                            <td className="num th-col-wage" style={{ color: footGratuityMo > 0 ? '#38BDF8' : 'inherit' }}>
                              {footGratuityMo > 0 ? `AED ${footGratuityMo.toFixed(2)}` : '–'}
                            </td>
                            <td className="num th-col-wage-total">
                              <strong>AED {footTotalPay.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                              {Math.abs(footTotalPay - footTotalPayExact) > 0.005 && (
                                <div style={{ fontSize: 10, opacity: 0.65 }}>Exact: AED {footTotalPayExact.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                              )}
                            </td>
                            <td></td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                    {filtered.length > 0 && (
                      <div className="tbl-note">
                        Showing {filtered.length} of {allWorkers.length} employees
                        {payTypeFilter !== 'all' ? ` (${payTypeFilter === 'company' ? 'Company Workers' : 'External Manpower'})` : ''}
                        {paySearch ? ` matching "${paySearch}"` : ''} · Currency: AED
                        {sumTotalHousing > 0 ? ` · Total Housing Expense: AED ${sumTotalHousing.toFixed(2)}` : ''}
                        {sumTotalLulu > 0 ? ` · Total AAE Charge: AED ${sumTotalLulu.toFixed(2)}` : ''}
                        {sumMonthlyGratuity > 0 ? ` · UAE Gratuity Accrual (as of ${gratuityAsOfIso}): AED ${sumMonthlyGratuity.toFixed(2)}/mo (Total accrued: AED ${sumTotalGratuity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})` : ''}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        );
      })()}

      {activeTab === 'manage' && (
        <>
        <div className="ad-card-wrapper">
          <div className="ad-card-border-glow" aria-hidden="true" />
          <div className="ad-card">
            <div className="ad-card-shine-line" aria-hidden="true" />
            <div className="ad-card-corner-blob" aria-hidden="true" />
            <div className="ad-card-head">
              <div>
                <h2 className="ad-card-title">Manage Workers</h2>
                <p className="ad-card-sub">View and edit employee details, salary information, and expense allocations.</p>
              </div>
              <button className="ad-btn ad-btn-primary" onClick={() => setAddingWorker(true)}>
                <span className="ad-btn-primary-inner">+ Add Worker</span>
              </button>
            </div>
            <div className="toggle-row">
              <label className="toggle-switch">
                <input type="checkbox" checked={supCanAdd} onChange={toggleSupAdd} disabled={supCanAddLoading} />
                <span className="toggle-slider" />
              </label>
              <span>Allow supervisors to add workers</span>
            </div>
            {workerMsg && (
              <div className="del-feedback-banner" role="status">{workerMsg}</div>
            )}
            {!data ? (
              <div className="admin-skeleton">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="skeleton-row"><div className="skeleton-cell wide" /><div className="skeleton-cell" /><div className="skeleton-cell" /></div>
                ))}
              </div>
            ) : (
              <div className="ad-table-container">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="num th-col-id" style={{ width: 44, textAlign: 'center' }}>#</th>
                      <th className="th-col-name">Name</th>
                      <th className="th-col-id">ID</th>
                      <th className="th-col-worker">Department</th>
                      <th className="th-col-type">Type</th>
                      <th className="th-col-desig">Designation</th>
                      <th className="th-col-doj">Date of Joining</th>
                      <th className="th-col-dob">DOB</th>
                      <th className="th-col-age">Age</th>
                      <th className="th-col-exp">Service</th>
                      <th className="num th-col-wage">Basic</th>
                      <th className="num th-col-wage">Allowance</th>
                      <th className="num th-col-hours">Duty Rate/hr</th>
                      <th className="num th-col-hours">OT Rate/hr</th>
                      <th className="num th-col-overhead">ROV/mo</th>
                      <th className="num th-col-overhead">Transport/mo</th>
                      <th className="num th-col-overhead">Other Exp/hr</th>
                      <th className="num th-col-overhead">Addl. Allow/mo</th>
                      <th className="num th-col-overhead">Housing/mo</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.rows || []).map((w, idx) => (
                      <tr key={w.id}>
                        <td className="num th-col-id">{idx + 1}</td>
                        <td className="th-col-name"><strong className="ad-worker-name">{w.name}</strong></td>
                        <td className="th-col-id"><span className="ad-worker-id">{w.id}</span></td>
                        <td className="th-col-worker"><span className="ad-worker-dept">{w.department}</span></td>
                        <td className="th-col-type">
                          <span className={`worker-type-badge ${w.worker_type === 'contract' ? 'contract' : 'company'}`}>
                            {w.worker_type === 'contract' ? 'Contract' : 'Company'}
                          </span>
                        </td>
                        <td className="th-col-desig"><span className="ad-worker-desig">{cleanDesignation(w.designation)}</span></td>
                        <td className="th-col-doj" style={{ whiteSpace: 'nowrap' }}>
                          {w.doj ? new Date(w.doj + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '–'}
                        </td>
                        <td className="th-col-dob" style={{ whiteSpace: 'nowrap' }}>
                          {w.dob ? new Date(w.dob + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '–'}
                        </td>
                        <td className="th-col-age" style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                          {w.dob ? <span className="age-pill">{calcAge(w.dob)}</span> : <span className="exp-dash">—</span>}
                        </td>
                        <td className="th-col-exp" style={{ whiteSpace: 'nowrap' }}>
                          {w.worker_type === 'contract' || w.department === 'Ext. Manpower' || !w.doj ? (
                            <span className="exp-dash">—</span>
                          ) : (
                            <span className="exp-pill">{formatExperience(w.doj, w.worker_type, w.department)}</span>
                          )}
                        </td>
                        <td className="num th-col-wage">{w.basic_salary || '–'}</td>
                        <td className="num th-col-wage">{w.allowance || '–'}</td>
                        <td className="num th-col-hours">{w.duty_rate_hr || '–'}</td>
                        <td className="num th-col-hours">{w.ot_rate || '–'}</td>
                        <td className="num th-col-overhead">{w.rov_monthly || '–'}</td>
                        <td className="num th-col-overhead">{w.transport_monthly || '–'}</td>
                        <td className="num th-col-overhead">{w.other_expense_hr || '–'}</td>
                        <td className="num th-col-overhead">{w.additional_allowance || '–'}</td>
                        <td className="num th-col-overhead">{w.housing_expense > 0 ? w.housing_expense : '–'}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button className="rowlink" onClick={() => setEditingWorker(w)} style={{ marginRight: 10 }}>Edit</button>
                          <button
                            className="rowlink del-row-btn"
                            onClick={() => setDeletingWorker({ worker: w, isArchived: false })}
                            title={`Remove or delete ${w.name}`}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {archivedWorkers.length > 0 && (
              <div className="archived-workers-section">
                <button
                  type="button"
                  className="archived-toggle-btn"
                  onClick={() => setShowArchived((v) => !v)}
                >
                  <span>Archived / Removed Employees ({archivedWorkers.length})</span>
                  <span>{showArchived ? 'Hide ▲' : 'Show ▼'}</span>
                </button>
                {showArchived && (
                  <div className="ad-table-container" style={{ marginTop: 10 }}>
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>ID</th>
                          <th>Department</th>
                          <th>Type</th>
                          <th className="num">Attendance Rows</th>
                          <th style={{ textAlign: 'right' }}>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {archivedWorkers.map((aw) => (
                          <tr key={aw.id}>
                            <td><strong className="ad-worker-name">{aw.name}</strong></td>
                            <td><span className="ad-worker-id">{aw.id}</span></td>
                            <td>{aw.department || '–'}</td>
                            <td>
                              <span className={`worker-type-badge ${aw.worker_type === 'contract' ? 'contract' : 'company'}`}>
                                {aw.worker_type === 'contract' ? 'Contract' : 'Company'}
                              </span>
                            </td>
                            <td className="num">{aw.attendanceCount || 0}</td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <button
                                className="rowlink"
                                style={{ color: '#10b981', marginRight: 12 }}
                                disabled={restoringId === aw.id}
                                onClick={async () => {
                                  setRestoringId(aw.id);
                                  try {
                                    await api.restoreWorker(aw.id);
                                    refreshAfterWorkerChange(`Restored ${aw.name} (${aw.id}) to active employees.`);
                                  } catch (e) {
                                    setErr(e.message || 'Could not restore employee');
                                  } finally {
                                    setRestoringId(null);
                                  }
                                }}
                              >
                                {restoringId === aw.id ? 'Restoring…' : 'Restore'}
                              </button>
                              <button
                                className="rowlink del-row-btn"
                                onClick={() => setDeletingWorker({ worker: aw, isArchived: true })}
                              >
                                Delete Forever
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        <div id="admin-company-manager" style={{ scrollMarginTop: '115px' }}>
          <CompanyManager />
        </div>
        </>
      )}

      {activeTab === 'holidays' && (
        <HolidayManager year={year} holidays={holidays} setHolidays={setHolidays} holErr={holErr} setHolErr={setHolErr} />
      )}

      {activeTab === 'supervisors' && (
        <SupervisorManager />
      )}

      {editingWorker && (
        <EditWorkerModal
          worker={editingWorker}
          onClose={() => setEditingWorker(null)}
          onDelete={() => {
            const target = editingWorker;
            setEditingWorker(null);
            setDeletingWorker({ worker: target, isArchived: false });
          }}
          onSaved={() => {
            setEditingWorker(null);
            refreshAfterWorkerChange();
          }}
        />
      )}

      {deletingWorker && (
        <DeleteWorkerModal
          worker={deletingWorker.worker}
          isArchived={deletingWorker.isArchived}
          onClose={() => setDeletingWorker(null)}
          onDone={(mode, name) => {
            setDeletingWorker(null);
            refreshAfterWorkerChange(
              mode === 'deleted'
                ? `Permanently deleted ${name} and their records.`
                : `Archived ${name}. Past payroll & attendance history is preserved and can be restored anytime.`
            );
          }}
        />
      )}

      {editingPayslip && (
        <PayslipEditorModal
          workers={editingPayslip.workers}
          initialWorkerId={editingPayslip.initialWorkerId}
          year={payYear}
          month={payMonth}
          overrides={payslipOverrides}
          onClose={() => setEditingPayslip(null)}
          onSave={async (worker, override) => {
            const res = await api.savePayslipOverride({ workerId: worker.id, year: payYear, month: payMonth, override });
            const saved = res.override || override;
            setPayslipOverrides((prev) => ({ ...prev, [worker.id]: saved }));
            overviewCacheRef.current.clear();
            setData((prev) => prev ? {
              ...prev,
              rows: (prev.rows || []).map((row) =>
                row.id === worker.id
                  ? {
                      ...row,
                      payslipOverride: saved,
                      effectiveHousingExpense: saved?.housingExpense != null ? Math.max(0, Number(saved.housingExpense) || 0) : (Number(row.housing_expense) || 0),
                    }
                  : row
              ),
            } : prev);
          }}
          onSaveAndDownload={async (worker, override) => {
            const res = await api.savePayslipOverride({ workerId: worker.id, year: payYear, month: payMonth, override });
            const saved = res.override || override;
            setPayslipOverrides((prev) => ({ ...prev, [worker.id]: saved }));
            overviewCacheRef.current.clear();
            setData((prev) => prev ? {
              ...prev,
              rows: (prev.rows || []).map((row) =>
                row.id === worker.id
                  ? {
                      ...row,
                      payslipOverride: saved,
                      effectiveHousingExpense: saved?.housingExpense != null ? Math.max(0, Number(saved.housingExpense) || 0) : (Number(row.housing_expense) || 0),
                    }
                  : row
              ),
            } : prev);
            await downloadSinglePayslip(worker, payMonth, payYear, 1, saved);
          }}
          onReset={async (worker) => {
            await api.savePayslipOverride({ workerId: worker.id, year: payYear, month: payMonth, override: null });
            setPayslipOverrides((prev) => {
              const next = { ...prev };
              delete next[worker.id];
              return next;
            });
            overviewCacheRef.current.clear();
            setData((prev) => prev ? {
              ...prev,
              rows: (prev.rows || []).map((row) =>
                row.id === worker.id
                  ? {
                      ...row,
                      payslipOverride: null,
                      effectiveHousingExpense: Math.max(0, Number(row.housing_expense) || 0),
                    }
                  : row
              ),
            } : prev);
          }}
        />
      )}

      {addingWorker && <AddWorkerModal onClose={() => setAddingWorker(false)} onSaved={() => {
        setAddingWorker(false);
        overviewCacheRef.current.clear();
        api.overview(year, month, todayStr()).then((d) => {
          overviewCacheRef.current.set(`${year}-${month || 'ALL'}`, d);
          setData(d);
        });
      }} />}
      </div>
    </div>
  );
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function IncomeExpenseStatementCard({ year, month, contractTotal, companyTotal, overheadTotal, onOpenTrends }) {
  const [invoiceAmount, setInvoiceAmount] = useState('0');
  const [sponsorExpense, setSponsorExpense] = useState('0');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    setMsg('');
    setErr('');
    api.getIncomeExpense(year, month)
      .then((d) => {
        setInvoiceAmount(String(d?.invoice_amount ?? 0));
        setSponsorExpense(String(d?.sponsor_expense ?? 0));
      })
      .catch(() => {});
  }, [year, month]);

  const sponsorNum = Math.max(0, Number(sponsorExpense) || 0);
  const invoiceNum = Math.max(0, Number(invoiceAmount) || 0);
  const totalExpense = Math.round((contractTotal + companyTotal + overheadTotal + sponsorNum) * 100) / 100;
  const balance = Math.round((invoiceNum - totalExpense) * 100) / 100;
  const profitPct = invoiceNum > 0 ? Math.round((balance / invoiceNum) * 10000) / 100 : 0;

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      await api.saveIncomeExpense({
        year,
        month,
        invoice_amount: invoiceNum,
        sponsor_expense: sponsorNum,
      });
      setMsg('Saved');
    } catch (ex) {
      setErr(ex.message || 'Could not save statement');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ad-card-wrapper" style={{ marginTop: 20 }}>
      <div className="ad-card-border-glow" aria-hidden="true" />
      <div className="ad-card">
        <div className="ad-card-shine-line" aria-hidden="true" />
        <div className="ad-card-corner-blob" aria-hidden="true" />
        <div className="ad-card-head">
          <div>
            <h2 className="ad-card-title">Monthly Income &amp; Expense Statement — {month ? monthName(month) : 'Year'} {year}</h2>
            <p className="ad-card-sub">Matches Excel AUTO report P&amp;L summary: Ext. Manpower + Company Salary (incl. Lunch Allow) + Overhead (incl. UAE Monthly Gratuity) + Sponsor Expense vs Invoice Amount.</p>
          </div>
          {onOpenTrends && (
            <button type="button" className="an-btn-ghost" onClick={onOpenTrends} style={{ flexShrink: 0 }}>
              Open Turnover Chart →
            </button>
          )}
        </div>
        {err && <div className="error-msg">{err}</div>}
        <form onSubmit={save}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14, marginBottom: 16 }}>
            <div className="sc-item">
              <span className="sc-label">Ext. Manpower</span>
              <span className="sc-val">AED {contractTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="sc-item">
              <span className="sc-label">Company Salary + Lunch</span>
              <span className="sc-val">AED {companyTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="sc-item">
              <span className="sc-label">Other Expense (Overhead)</span>
              <span className="sc-val">AED {overheadTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="sc-item">
              <span className="sc-label">Total Expense</span>
              <span className="sc-val">AED {totalExpense.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="sc-item">
              <span className="sc-label">Balance</span>
              <span className="sc-val" style={{ color: balance >= 0 ? '#10B981' : '#EF4444' }}>
                AED {balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
            <div className="sc-item">
              <span className="sc-label">Profit %</span>
              <span className="sc-val" style={{ color: profitPct >= 0 ? '#10B981' : '#EF4444' }}>{profitPct.toFixed(2)}%</span>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
            <div className="field" style={{ minWidth: 200, marginBottom: 0 }}>
              <label>Invoice Amount (AED)</label>
              <input className="input" type="number" step="0.01" min="0" value={invoiceAmount} onChange={(e) => setInvoiceAmount(e.target.value)} />
            </div>
            <div className="field" style={{ minWidth: 200, marginBottom: 0 }}>
              <label>Sponsor Work Expense (AED)</label>
              <input className="input" type="number" step="0.01" min="0" value={sponsorExpense} onChange={(e) => setSponsorExpense(e.target.value)} />
            </div>
            <button className="ad-btn ad-btn-primary" type="submit" disabled={saving}>
              <span className="ad-btn-primary-inner">{saving ? 'Saving…' : 'Save Statement'}</span>
            </button>
            {msg && <span style={{ fontSize: 12, color: '#10B981', fontWeight: 600 }}>{msg}</span>}
          </div>
        </form>
      </div>
    </div>
  );
}

function ShiftConfigManager() {
  const [config, setConfig] = useState(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ shift_start: '07:00', shift_end: '16:00', work_hours: '8', lunch_hours: '1', weekly_off_day: '0' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api.shiftConfig()
      .then((d) => {
        setConfig(d.config);
        setForm({
          shift_start: d.config.shift_start || '07:00',
          shift_end: d.config.shift_end || '16:00',
          work_hours: String(d.config.work_hours ?? 8),
          lunch_hours: String(d.config.lunch_hours ?? 1),
          weekly_off_day: String(d.config.weekly_off_day ?? 0),
        });
      })
      .catch(() => {});
  }, []);

  async function handleSave(e) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const res = await api.updateShiftConfig({
        shift_start: form.shift_start,
        shift_end: form.shift_end,
        work_hours: Number(form.work_hours) || 8,
        lunch_hours: form.lunch_hours !== '' && form.lunch_hours != null ? Number(form.lunch_hours) : 1,
        weekly_off_day: Number(form.weekly_off_day ?? 0),
      });
      setConfig(res.config);
      setEditing(false);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ad-card-wrapper">
      <div className="ad-card-border-glow" aria-hidden="true" />
      <div className="ad-card">
        <div className="ad-card-shine-line" aria-hidden="true" />
        <div className="ad-card-corner-blob" aria-hidden="true" />
        <div className="ad-card-head">
          <div>
            <h2 className="ad-card-title">Shift & Break Configuration</h2>
            <p className="ad-card-sub">Set default shift hours, working hours per day, lunch break duration, and weekly off day.</p>
          </div>
          <button className="ad-btn ad-btn-primary" onClick={() => setEditing((v) => !v)}>
            <span className="ad-btn-primary-inner">{editing ? 'Cancel' : 'Edit Shift'}</span>
          </button>
        </div>

        {err && <div className="error-msg">{err}</div>}

        {!editing && config && (
          <div className="sc-display">
            <div className="sc-item"><span className="sc-label">Shift Start</span><span className="sc-val">{config.shift_start}</span></div>
            <div className="sc-item"><span className="sc-label">Shift End</span><span className="sc-val">{config.shift_end}</span></div>
            <div className="sc-item"><span className="sc-label">Work Hours / Day</span><span className="sc-val">{config.work_hours}h</span></div>
            <div className="sc-item"><span className="sc-label">Lunch Break</span><span className="sc-val">{config.lunch_hours}h</span></div>
            <div className="sc-item"><span className="sc-label">Weekly Off Day</span><span className="sc-val">{WEEKDAY_NAMES[Number(config.weekly_off_day ?? 0)] || 'Sunday'}</span></div>
          </div>
        )}

        {editing && (
          <form className="sc-form" onSubmit={handleSave}>
            <div className="sc-form-grid">
              <div className="field">
                <label>Shift start</label>
                <input className="input" type="time" value={form.shift_start} onChange={(e) => setForm((f) => ({ ...f, shift_start: e.target.value }))} required />
              </div>
              <div className="field">
                <label>Shift end</label>
                <input className="input" type="time" value={form.shift_end} onChange={(e) => setForm((f) => ({ ...f, shift_end: e.target.value }))} required />
              </div>
              <div className="field">
                <label>Work hours/day</label>
                <input className="input" type="number" min="1" max="24" step="0.5" value={form.work_hours} onChange={(e) => setForm((f) => ({ ...f, work_hours: e.target.value }))} required />
              </div>
              <div className="field">
                <label>Lunch break (hrs)</label>
                <input className="input" type="number" min="0" max="4" step="0.25" value={form.lunch_hours} onChange={(e) => setForm((f) => ({ ...f, lunch_hours: e.target.value }))} required />
              </div>
              <div className="field">
                <label>Weekly off day</label>
                <select className="input" value={form.weekly_off_day} onChange={(e) => setForm((f) => ({ ...f, weekly_off_day: e.target.value }))}>
                  {WEEKDAY_NAMES.map((name, i) => <option key={i} value={String(i)}>{name}</option>)}
                </select>
              </div>
            </div>
            <div style={{ marginTop: 12 }}>
              <button className="ad-btn ad-btn-primary" type="submit" disabled={busy}>
                <span className="ad-btn-primary-inner">{busy ? 'Saving…' : 'Save Configuration'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function HolidayManager({ year, holidays, setHolidays, holErr, setHolErr }) {
  const [addDate, setAddDate] = useState('');
  const [addName, setAddName] = useState('');
  const [addType, setAddType] = useState('government');
  const [busy, setBusy] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [typeFilter, setTypeFilter] = useState('all');

  const govtHols = holidays.filter((h) => h.type === 'government');
  const compHols = holidays.filter((h) => h.type === 'company');
  const filtered = typeFilter === 'all' ? holidays
    : typeFilter === 'government' ? govtHols : compHols;

  async function handleAdd(e) {
    e.preventDefault();
    if (!addDate || !addName.trim()) return setHolErr('Date and name are required');
    setBusy(true);
    setHolErr('');
    try {
      const res = await api.addHoliday(addDate, addName.trim(), addType);
      setHolidays((h) => [...h, res.holiday].sort((a, b) => a.date.localeCompare(b.date)));
      setAddDate('');
      setAddName('');
    } catch (e) {
      setHolErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id) {
    try {
      await api.deleteHoliday(id);
      setHolidays((h) => h.filter((x) => x.id !== id));
    } catch (e) {
      setHolErr(e.message);
    }
  }

  async function loadGovtHolidays() {
    setBulkBusy(true);
    setHolErr('');
    const existing = new Set(holidays.map((h) => h.date));
    const uaeList = getUaeHolidaysForYear(year);
    let added = 0;
    for (const h of uaeList) {
      if (existing.has(h.date)) continue;
      try {
        const res = await api.addHoliday(h.date, h.name, 'government');
        setHolidays((cur) => [...cur, res.holiday].sort((a, b) => a.date.localeCompare(b.date)));
        added++;
      } catch {}
    }
    setBulkBusy(false);
    if (added === 0) setHolErr('All UAE government holidays already added for ' + year);
  }

  const fmtDate = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-AE', { weekday: 'short', day: 'numeric', month: 'short' });
  };

  return (
    <div className="ad-card-wrapper">
      <div className="ad-card-border-glow" aria-hidden="true" />
      <div className="ad-card">
        <div className="ad-card-shine-line" aria-hidden="true" />
        <div className="ad-card-corner-blob" aria-hidden="true" />
        <div className="ad-card-head">
          <div>
            <h2 className="ad-card-title">Holiday & Off-Day Calendar — {year}</h2>
            <p className="ad-card-sub">Manage UAE public holidays (accurate through 2037; Islamic dates follow the Umm al-Qura calendar and may shift ±1 day by moon sighting) and company-declared off days.</p>
          </div>
          <button className="ad-btn ad-btn-primary" onClick={loadGovtHolidays} disabled={bulkBusy}>
            <span className="ad-btn-primary-inner">{bulkBusy ? 'Adding…' : 'Load UAE Govt Holidays'}</span>
          </button>
        </div>

        {holErr && <div className="error-msg">{holErr}</div>}

        <form className="hol-form" onSubmit={handleAdd}>
          <input className="input" type="date" max={MAX_CALENDAR_DATE} value={addDate} onChange={(e) => setAddDate(e.target.value)} required />
          <input className="input" placeholder="Holiday name or reason…" value={addName} onChange={(e) => setAddName(e.target.value)} required style={{ flex: 1 }} />
          <select className="input" value={addType} onChange={(e) => setAddType(e.target.value)} style={{ width: 'auto', minWidth: 180 }}>
            <option value="government">Government Holiday</option>
            <option value="company">Company Off Day</option>
          </select>
          <button className="ad-btn ad-btn-primary" type="submit" disabled={busy}>
            <span className="ad-btn-primary-inner">{busy ? 'Adding…' : 'Add'}</span>
          </button>
        </form>

        <div className="ad-chips" style={{ marginTop: 16 }}>
          <button className={`ad-chip${typeFilter === 'all' ? ' active' : ''}`} onClick={() => setTypeFilter('all')}>
            All <span className="ad-chip-count">{holidays.length}</span>
          </button>
          <button className={`ad-chip${typeFilter === 'government' ? ' active' : ''}`} onClick={() => setTypeFilter('government')}>
            Government <span className="ad-chip-count">{govtHols.length}</span>
          </button>
          <button className={`ad-chip${typeFilter === 'company' ? ' active' : ''}`} onClick={() => setTypeFilter('company')}>
            Company <span className="ad-chip-count">{compHols.length}</span>
          </button>
        </div>

        {filtered.length === 0 ? (
          <div className="muted" style={{ padding: 20, textAlign: 'center' }}>
            No holidays added for {year} yet. Use the form above or load UAE government holidays.
          </div>
        ) : (
          <div className="hol-list">
            {filtered.map((h) => (
              <div key={h.id} className="hol-row">
                <div className="hol-info">
                  <span className={`hol-type-badge ${h.type}`}>{h.type === 'government' ? 'Govt' : 'Company'}</span>
                  <span className="hol-date">{fmtDate(h.date)}</span>
                  <span className="hol-name">{h.name}</span>
                </div>
                <button className="hol-del" onClick={() => handleDelete(h.id)} title="Remove">×</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SupervisorManager() {
  const [sups, setSups] = useState([]);
  const [supErr, setSupErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({ username: '', password: '', name: '', email: '', phone: '' });
  const [addBusy, setAddBusy] = useState(false);
  const [toggling, setToggling] = useState(new Set());
  const [editingSup, setEditingSup] = useState(null);
  const [deletingSup, setDeletingSup] = useState(null);
  const [supDelBusy, setSupDelBusy] = useState(false);

  async function confirmDeleteSup() {
    if (!deletingSup) return;
    setSupDelBusy(true);
    setSupErr('');
    try {
      await api.deleteSupervisor(deletingSup.id);
      setSups((prev) => prev.filter((s) => s.id !== deletingSup.id));
      setDeletingSup(null);
    } catch (err) {
      setSupErr(err.message || 'Could not delete supervisor account');
    } finally {
      setSupDelBusy(false);
    }
  }

  useEffect(() => {
    api.supervisors()
      .then((d) => { setSups(d.supervisors || []); setLoading(false); })
      .catch((e) => { setSupErr(e.message); setLoading(false); });
  }, []);

  async function handleAdd(e) {
    e.preventDefault();
    setAddBusy(true);
    setSupErr('');
    try {
      const res = await api.addSupervisor(addForm);
      setSups((prev) => [res.supervisor, ...prev]);
      setAddForm({ username: '', password: '', name: '', email: '', phone: '' });
      setShowAdd(false);
    } catch (err) {
      setSupErr(err.message);
    } finally {
      setAddBusy(false);
    }
  }

  async function toggleActive(sup) {
    setToggling((s) => new Set(s).add(sup.id));
    setSupErr('');
    try {
      const res = await api.updateSupervisor(sup.id, { active: !sup.active });
      setSups((prev) => prev.map((s) => s.id === sup.id ? res.supervisor : s));
    } catch (err) {
      setSupErr(err.message);
    } finally {
      setToggling((s) => { const n = new Set(s); n.delete(sup.id); return n; });
    }
  }

  const active = sups.filter((s) => s.active);
  const inactive = sups.filter((s) => !s.active);

  return (
    <div className="ad-card-wrapper">
      <div className="ad-card-border-glow" aria-hidden="true" />
      <div className="ad-card">
        <div className="ad-card-shine-line" aria-hidden="true" />
        <div className="ad-card-corner-blob" aria-hidden="true" />
        <div className="ad-card-head">
          <div>
            <h2 className="ad-card-title">Supervisor Accounts</h2>
            <p className="ad-card-sub">Add, view or deactivate supervisor login accounts. Deactivated supervisors cannot sign in.</p>
          </div>
          <button className="ad-btn ad-btn-primary" onClick={() => setShowAdd((v) => !v)}>
            <span className="ad-btn-primary-inner">{showAdd ? 'Cancel' : '+ Add Supervisor'}</span>
          </button>
        </div>

        {supErr && <div className="error-msg">{supErr}</div>}

        {showAdd && (
          <form className="sup-add-form" onSubmit={handleAdd}>
            <div className="sup-form-grid">
              <div className="field">
                <label>Full name *</label>
                <input className="input" value={addForm.name} onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Ahmed Hassan" required />
              </div>
              <div className="field">
                <label>Username *</label>
                <input className="input" value={addForm.username} onChange={(e) => setAddForm((f) => ({ ...f, username: e.target.value }))} placeholder="e.g. ahmed.h" required />
              </div>
              <div className="field">
                <label>Password *</label>
                <input className="input" type="password" value={addForm.password} onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))} placeholder="Min 6 characters" required />
              </div>
              <div className="field">
                <label>Email</label>
                <input className="input" type="email" value={addForm.email} onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))} placeholder="supervisor@company.com" />
              </div>
              <div className="field">
                <label>Phone</label>
                <input className="input" value={addForm.phone} onChange={(e) => setAddForm((f) => ({ ...f, phone: e.target.value }))} placeholder="+971 50 123 4567" />
              </div>
            </div>
            <div style={{ marginTop: 12 }}>
              <button className="ad-btn ad-btn-primary" type="submit" disabled={addBusy}>
                <span className="ad-btn-primary-inner">{addBusy ? 'Adding…' : 'Create Supervisor'}</span>
              </button>
            </div>
          </form>
        )}

      {loading ? (
        <div className="admin-skeleton">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="skeleton-row"><div className="skeleton-cell wide" /><div className="skeleton-cell" /><div className="skeleton-cell narrow" /></div>
          ))}
        </div>
      ) : sups.length === 0 ? (
        <div className="muted" style={{ padding: 24, textAlign: 'center' }}>No supervisor accounts yet. Add one above.</div>
      ) : (
        <div className="sup-list">
          {active.length > 0 && (
            <>
              <div className="sup-section-label">Active ({active.length})</div>
              {active.map((s) => (
                <div key={s.id} className="sup-row">
                  <div className="sup-row-info">
                    <div className="sup-row-name">{s.name}</div>
                    <div className="sup-row-meta">@{s.username}{s.email ? ` · ${s.email}` : ''}{s.phone ? ` · ${s.phone}` : ''}</div>
                    <div className="sup-row-date">Added {new Date(s.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</div>
                  </div>
                  <div className="sup-row-actions">
                    <span className="sup-badge active">Active</span>
                    <button className="sup-edit-btn" onClick={() => setEditingSup(s)} title="Edit supervisor">✎</button>
                    <button className="sup-toggle-btn deactivate" onClick={() => toggleActive(s)} disabled={toggling.has(s.id)}>
                      {toggling.has(s.id) ? '…' : 'Deactivate'}
                    </button>
                    <button className="sup-del-btn" onClick={() => setDeletingSup(s)} title="Delete supervisor account">
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
          {inactive.length > 0 && (
            <>
              <div className="sup-section-label">Deactivated ({inactive.length})</div>
              {inactive.map((s) => (
                <div key={s.id} className="sup-row inactive">
                  <div className="sup-row-info">
                    <div className="sup-row-name">{s.name}</div>
                    <div className="sup-row-meta">@{s.username}{s.email ? ` · ${s.email}` : ''}</div>
                  </div>
                  <div className="sup-row-actions">
                    <span className="sup-badge inactive">Inactive</span>
                    <button className="sup-edit-btn" onClick={() => setEditingSup(s)} title="Edit supervisor">✎</button>
                    <button className="sup-toggle-btn activate" onClick={() => toggleActive(s)} disabled={toggling.has(s.id)}>
                      {toggling.has(s.id) ? '…' : 'Reactivate'}
                    </button>
                    <button className="sup-del-btn" onClick={() => setDeletingSup(s)} title="Delete supervisor account">
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {editingSup && <EditSupervisorModal sup={editingSup} onClose={() => setEditingSup(null)} onSaved={(updated) => {
        setSups((prev) => prev.map((s) => s.id === updated.id ? { ...s, ...updated } : s));
        setEditingSup(null);
      }} />}

      {deletingSup && (
        <div className="overlay" onClick={() => !supDelBusy && setDeletingSup(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }} role="dialog" aria-modal="true">
            <h3>Delete Supervisor Account?</h3>
            <div className="msub">
              Permanently delete <strong>{deletingSup.name}</strong> (<code>@{deletingSup.username}</code>)?
              They will no longer be able to sign in. Attendance records already entered will stay untouched.
            </div>
            <div className="modal-actions" style={{ marginTop: 20 }}>
              <button type="button" className="btn ghost" onClick={() => setDeletingSup(null)} disabled={supDelBusy}>Cancel</button>
              <button type="button" className="del-danger-btn" onClick={confirmDeleteSup} disabled={supDelBusy}>
                {supDelBusy ? 'Deleting…' : 'Delete Supervisor'}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

function DeleteWorkerModal({ worker, isArchived, onClose, onDone }) {
  const [confirmPermanent, setConfirmPermanent] = useState(Boolean(isArchived));
  const [busyMode, setBusyMode] = useState(null); // 'archive' | 'permanent' | null
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busyMode) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, busyMode]);

  async function runDelete(permanent) {
    setBusyMode(permanent ? 'permanent' : 'archive');
    setError('');
    try {
      await api.deleteWorker(worker.id, permanent);
      onDone(permanent ? 'deleted' : 'archived', worker.name);
    } catch (err) {
      setError(err.message || 'Could not remove employee');
      setBusyMode(null);
    }
  }

  return (
    <div className="overlay" onClick={() => !busyMode && onClose()}>
      <div className="modal del-worker-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="del-worker-title">
        <h3 id="del-worker-title">{isArchived ? 'Permanently Delete Employee?' : 'Remove / Delete Employee'}</h3>
        <div className="msub">
          Selected: <strong>{worker.name}</strong> ({worker.id}{worker.department ? ` · ${worker.department}` : ''})
        </div>
        {error && <div className="error-msg" style={{ marginBottom: 12 }}>{error}</div>}

        {!isArchived && (
          <div className="del-choice-card safe">
            <div className="del-choice-title">Archive / Remove from Active List (Recommended)</div>
            <p className="del-choice-sub">
              Hides <strong>{worker.name}</strong> from Supervisor rosters, Dashboard, Payroll, Trends, and Manage Workers while keeping past attendance &amp; salary records safe. You can restore anytime from Archived Employees.
            </p>
            <button
              type="button"
              className="del-archive-btn"
              onClick={() => runDelete(false)}
              disabled={Boolean(busyMode)}
            >
              {busyMode === 'archive' ? 'Archiving…' : 'Archive Employee'}
            </button>
          </div>
        )}

        <div className="del-choice-card danger">
          <div className="del-choice-title">Delete Permanently</div>
          <p className="del-choice-sub">
            Removes <strong>{worker.name}</strong> and <strong>all attendance records, time logs, and payslip overrides</strong> forever. This cannot be undone.
          </p>
          {!confirmPermanent ? (
            <button
              type="button"
              className="del-outline-danger-btn"
              onClick={() => setConfirmPermanent(true)}
              disabled={Boolean(busyMode)}
            >
              I want to delete permanently…
            </button>
          ) : (
            <button
              type="button"
              className="del-danger-btn"
              onClick={() => runDelete(true)}
              disabled={Boolean(busyMode)}
            >
              {busyMode === 'permanent' ? 'Deleting Forever…' : 'Confirm Permanent Delete'}
            </button>
          )}
        </div>

        <div className="modal-actions" style={{ marginTop: 18 }}>
          <button type="button" className="btn ghost" onClick={onClose} disabled={Boolean(busyMode)}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function EditWorkerModal({ worker, onClose, onSaved, onDelete }) {
  const [form, setForm] = useState({
    name: worker.name || '',
    department: worker.department || '',
    designation: worker.designation || '',
    workerType: worker.worker_type || 'company',
    basicSalary: worker.basic_salary || 0,
    allowance: worker.allowance || 0,
    lunchAllowance: worker.lunch_allowance || 0,
    lunchHours: worker.lunch_hours != null ? String(worker.lunch_hours) : '',
    otRate: worker.ot_rate || 0,
    dutyRateHr: worker.duty_rate_hr || 0,
    doj: worker.doj || '',
    dob: worker.dob || '',
    rovMonthly: worker.rov_monthly || 0,
    transportMonthly: worker.transport_monthly || 0,
    otherExpenseHr: worker.other_expense_hr || 0,
    additionalAllowance: worker.additional_allowance || 0,
    paySlipNo: worker.pay_slip_no || '',
    paidIn: worker.paid_in || '',
    wpsProvider: worker.wps_provider || '',
    referenceNo: worker.reference_no || '',
    luluCharge: worker.lulu_charge || 0,
    housingExpense: worker.housing_expense || 0,
  });
  const [workHrs, setWorkHrs] = useState(8);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.shiftConfig()
      .then((d) => { if (Number(d?.config?.work_hours) > 0) setWorkHrs(Number(d.config.work_hours)); })
      .catch(() => {});
  }, []);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.updateWorker(worker.id, form);
      onSaved();
    } catch (err) {
      setError(err.message || 'Failed to update worker');
      setBusy(false);
    }
  }

  const isContract = form.workerType === 'contract';

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 640 }}>
        <h3>Edit Worker — {worker.id}</h3>
        <div className="msub">Update details for {worker.name}.</div>
        {error && <div className="error-msg">{error}</div>}
        <form onSubmit={submit}>
          <div className="ad-modal-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 16px' }}>
            <div className="field">
              <label>Name *</label>
              <input className="input" value={form.name} onChange={e => set('name', e.target.value)} required />
            </div>
            <div className="field">
              <label>Department *</label>
              <input className="input" value={form.department} onChange={e => set('department', e.target.value)} required />
            </div>
            <div className="field">
              <label>Designation</label>
              <input className="input" value={form.designation} onChange={e => set('designation', e.target.value)} />
            </div>
            <div className="field">
              <label>Type</label>
              <select className="input" value={form.workerType} onChange={e => set('workerType', e.target.value)}>
                <option value="company">Company</option>
                <option value="contract">Contract</option>
              </select>
            </div>
            <div className="field">
              <label>Date of Joining</label>
              <input className="input" type="date" max={MAX_CALENDAR_DATE} value={form.doj} onChange={e => set('doj', e.target.value)} />
            </div>
            <div className="field">
              <label>Date of Birth (DOB)</label>
              <input className="input" type="date" value={form.dob} onChange={e => set('dob', e.target.value)} />
            </div>
            {!isContract && (
              <>
                <div className="field">
                  <label>Basic Salary (AED)</label>
                  <input className="input" type="number" step="0.01" value={form.basicSalary} onChange={e => set('basicSalary', e.target.value)} />
                </div>
                <div className="field">
                  <label>Allowance (AED)</label>
                  <input className="input" type="number" step="0.01" value={form.allowance} onChange={e => set('allowance', e.target.value)} />
                </div>
                <div className="field">
                  <label>Lunch / Special Allow / mo (AED)</label>
                  <input className="input" type="number" step="0.01" value={form.lunchAllowance} onChange={e => set('lunchAllowance', e.target.value)} placeholder="e.g. 60" />
                </div>
              </>
            )}
            {isContract && (
              <div className="field">
                <label>Duty Rate / hr (AED)</label>
                <input className="input" type="number" step="any" value={form.dutyRateHr} onChange={e => set('dutyRateHr', e.target.value)} />
              </div>
            )}
            <div className="field">
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>OT Rate / hr (AED)</span>
                {!isContract && (
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={() => {
                      const rate = (Number(form.basicSalary) || 0) / (30 * workHrs);
                      set('otRate', Math.round(rate * 10000) / 10000);
                    }}
                    title={`Basic / (30 × ${workHrs}h)`}
                  >
                    Auto-fill OT rate
                  </button>
                )}
              </label>
              <input className="input" type="number" step="any" value={form.otRate} onChange={e => set('otRate', e.target.value)} placeholder="0 = unpaid OT" />
            </div>
            <div className="field">
              <label>Lunch Break Override (hrs)</label>
              <input className="input" type="number" min="0" max="4" step="0.25" value={form.lunchHours} onChange={e => set('lunchHours', e.target.value)} placeholder="Blank = global default, 0 = none" />
            </div>
            <div className="field">
              <label>Room/Office/Visa / mo (AED)</label>
              <input className="input" type="number" step="0.01" value={form.rovMonthly} onChange={e => set('rovMonthly', e.target.value)} />
            </div>
            <div className="field">
              <label>Transport / mo (AED)</label>
              <input className="input" type="number" step="0.01" value={form.transportMonthly} onChange={e => set('transportMonthly', e.target.value)} />
            </div>
            <div className="field">
              <label>Other Expense / hr (AED)</label>
              <input className="input" type="number" step="any" value={form.otherExpenseHr} onChange={e => set('otherExpenseHr', e.target.value)} />
            </div>
            <div className="field">
              <label>Additional Allowance / mo (AED)</label>
              <input className="input" type="number" step="0.01" value={form.additionalAllowance} onChange={e => set('additionalAllowance', e.target.value)} />
            </div>
            <div className="field">
              <label>Housing Expense / mo (AED)</label>
              <input className="input" type="number" step="0.01" min="0" value={form.housingExpense} onChange={e => set('housingExpense', e.target.value)} placeholder="0 (leave blank if none)" />
            </div>
            <div className="field">
              <label>Pay Slip No</label>
              <input className="input" value={form.paySlipNo} onChange={e => set('paySlipNo', e.target.value)} placeholder="e.g. 1" />
            </div>
            <div className="field">
              <label>Paid In</label>
              <input className="input" value={form.paidIn} onChange={e => set('paidIn', e.target.value)} placeholder="e.g. Cash" />
            </div>
            <div className="field">
              <label>WPS Provider</label>
              <input className="input" value={form.wpsProvider} onChange={e => set('wpsProvider', e.target.value)} placeholder="e.g. AL ANSARI EXCHANGE" />
            </div>
            <div className="field">
              <label>Reference No</label>
              <input className="input" value={form.referenceNo} onChange={e => set('referenceNo', e.target.value)} placeholder="e.g. PS-001" />
            </div>
            {!isContract && (
              <div className="field">
                <label>AAE Charge (AED)</label>
                <input className="input" type="number" step="0.01" min="0" value={form.luluCharge} onChange={e => set('luluCharge', e.target.value)} placeholder="e.g. 5" />
              </div>
            )}
          </div>
          <div className="modal-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div>
              {onDelete && (
                <button
                  type="button"
                  className="del-outline-danger-btn"
                  onClick={onDelete}
                  disabled={busy}
                >
                  Remove / Delete Worker
                </button>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
              <button type="submit" className="ad-btn ad-btn-primary" disabled={busy}>
                <span className="ad-btn-primary-inner">{busy ? 'Saving…' : 'Save Changes'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

function AddWorkerModal({ onClose, onSaved }) {
  const [form, setForm] = useState({
    name: '', department: '', designation: '',
    workerType: 'company', basicSalary: '', allowance: '',
    lunchAllowance: '', lunchHours: '',
    otRate: '', dutyRateHr: '', doj: '', dob: '',
    rovMonthly: '', transportMonthly: '', otherExpenseHr: '', additionalAllowance: '',
    paySlipNo: '', paidIn: '', wpsProvider: '', referenceNo: '', luluCharge: '', housingExpense: '',
  });
  const [workHrs, setWorkHrs] = useState(8);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.shiftConfig()
      .then((d) => { if (Number(d?.config?.work_hours) > 0) setWorkHrs(Number(d.config.work_hours)); })
      .catch(() => {});
  }, []);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const isContract = form.workerType === 'contract';

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.addWorker({
        name: form.name, department: form.department, designation: form.designation,
        workerType: form.workerType,
        basicSalary: Number(form.basicSalary) || 0,
        allowance: Number(form.allowance) || 0,
        lunchAllowance: Number(form.lunchAllowance) || 0,
        lunchHours: form.lunchHours !== '' ? Number(form.lunchHours) : null,
        otRate: Number(form.otRate) || 0,
        dutyRateHr: Number(form.dutyRateHr) || 0,
        doj: form.doj || null,
        dob: form.dob || null,
        rovMonthly: Number(form.rovMonthly) || 0,
        transportMonthly: Number(form.transportMonthly) || 0,
        otherExpenseHr: Number(form.otherExpenseHr) || 0,
        additionalAllowance: Number(form.additionalAllowance) || 0,
        paySlipNo: form.paySlipNo || null,
        paidIn: form.paidIn || null,
        wpsProvider: form.wpsProvider || null,
        referenceNo: form.referenceNo || null,
        luluCharge: Number(form.luluCharge) || 0,
        housingExpense: Number(form.housingExpense) || 0,
      });
      onSaved();
    } catch (err) {
      setError(err.message || 'Failed to add worker');
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 640 }}>
        <h3>Add New Worker</h3>
        <div className="msub">Fill in the details for the new employee.</div>
        {error && <div className="error-msg">{error}</div>}
        <form onSubmit={submit}>
          <div className="ad-modal-form-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 16px' }}>
            <div className="field">
              <label>Name *</label>
              <input className="input" autoFocus value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Ahmed Hassan" required />
            </div>
            <div className="field">
              <label>Type *</label>
              <select className="input" value={form.workerType} onChange={e => set('workerType', e.target.value)}>
                <option value="company">Company</option>
                <option value="contract">Contract (Ext.)</option>
              </select>
            </div>
            <div className="field">
              <label>Department *</label>
              <input className="input" value={form.department} onChange={e => set('department', e.target.value)} placeholder={isContract ? 'Ext. Manpower' : 'e.g. Electrical'} required />
            </div>
            <div className="field">
              <label>Designation</label>
              <input className="input" value={form.designation} onChange={e => set('designation', e.target.value)} placeholder="e.g. Electrician" />
            </div>
            <div className="field">
              <label>Date of Joining</label>
              <input className="input" type="date" max={MAX_CALENDAR_DATE} value={form.doj} onChange={e => set('doj', e.target.value)} />
            </div>
            <div className="field">
              <label>Date of Birth (DOB)</label>
              <input className="input" type="date" value={form.dob} onChange={e => set('dob', e.target.value)} />
            </div>
            {!isContract && (
              <>
                <div className="field">
                  <label>Basic Salary (AED)</label>
                  <input className="input" type="number" step="0.01" value={form.basicSalary} onChange={e => set('basicSalary', e.target.value)} placeholder="e.g. 1500" />
                </div>
                <div className="field">
                  <label>Allowance (AED)</label>
                  <input className="input" type="number" step="0.01" value={form.allowance} onChange={e => set('allowance', e.target.value)} placeholder="e.g. 500" />
                </div>
                <div className="field">
                  <label>Lunch / Special Allow / mo (AED)</label>
                  <input className="input" type="number" step="0.01" value={form.lunchAllowance} onChange={e => set('lunchAllowance', e.target.value)} placeholder="e.g. 60" />
                </div>
              </>
            )}
            {isContract && (
              <div className="field">
                <label>Duty Rate / hr (AED)</label>
                <input className="input" type="number" step="any" value={form.dutyRateHr} onChange={e => set('dutyRateHr', e.target.value)} placeholder="e.g. 8.50" />
              </div>
            )}
            <div className="field">
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>OT Rate / hr (AED)</span>
                {!isContract && (
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={() => {
                      const rate = (Number(form.basicSalary) || 0) / (30 * workHrs);
                      set('otRate', Math.round(rate * 10000) / 10000);
                    }}
                    title={`Basic / (30 × ${workHrs}h)`}
                  >
                    Auto-fill OT rate
                  </button>
                )}
              </label>
              <input className="input" type="number" step="any" value={form.otRate} onChange={e => set('otRate', e.target.value)} placeholder={isContract ? 'Same as duty if blank' : '0 = unpaid OT'} />
            </div>
            <div className="field">
              <label>Lunch Break Override (hrs)</label>
              <input className="input" type="number" min="0" max="4" step="0.25" value={form.lunchHours} onChange={e => set('lunchHours', e.target.value)} placeholder="Blank = global default, 0 = none" />
            </div>
            <div className="field">
              <label>Room/Office/Visa / mo (AED)</label>
              <input className="input" type="number" step="0.01" value={form.rovMonthly} onChange={e => set('rovMonthly', e.target.value)} placeholder={isContract ? '0' : '1050'} />
            </div>
            <div className="field">
              <label>Transport / mo (AED)</label>
              <input className="input" type="number" step="0.01" value={form.transportMonthly} onChange={e => set('transportMonthly', e.target.value)} placeholder={isContract ? '0' : '300'} />
            </div>
            <div className="field">
              <label>Other Expense / hr (AED)</label>
              <input className="input" type="number" step="any" value={form.otherExpenseHr} onChange={e => set('otherExpenseHr', e.target.value)} placeholder="0 if ROV+Transport set" />
            </div>
            <div className="field">
              <label>Additional Allowance / mo (AED)</label>
              <input className="input" type="number" step="0.01" value={form.additionalAllowance} onChange={e => set('additionalAllowance', e.target.value)} placeholder="0" />
            </div>
            <div className="field">
              <label>Housing Expense / mo (AED)</label>
              <input className="input" type="number" step="0.01" min="0" value={form.housingExpense} onChange={e => set('housingExpense', e.target.value)} placeholder="0 (leave blank if none)" />
            </div>
            <div className="field">
              <label>Pay Slip No</label>
              <input className="input" value={form.paySlipNo} onChange={e => set('paySlipNo', e.target.value)} placeholder="e.g. 1" />
            </div>
            <div className="field">
              <label>Paid In</label>
              <input className="input" value={form.paidIn} onChange={e => set('paidIn', e.target.value)} placeholder="e.g. Cash" />
            </div>
            <div className="field">
              <label>WPS Provider</label>
              <input className="input" value={form.wpsProvider} onChange={e => set('wpsProvider', e.target.value)} placeholder="e.g. AL ANSARI EXCHANGE" />
            </div>
            <div className="field">
              <label>Reference No</label>
              <input className="input" value={form.referenceNo} onChange={e => set('referenceNo', e.target.value)} placeholder="e.g. PS-001" />
            </div>
            {!isContract && (
              <div className="field">
                <label>AAE Charge (AED)</label>
                <input className="input" type="number" step="0.01" min="0" value={form.luluCharge} onChange={e => set('luluCharge', e.target.value)} placeholder="e.g. 5" />
              </div>
            )}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="ad-btn ad-btn-primary" disabled={busy}>
              <span className="ad-btn-primary-inner">{busy ? 'Adding…' : 'Add Worker'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function EditSupervisorModal({ sup, onClose, onSaved }) {
  const [name, setName] = useState(sup.name);
  const [email, setEmail] = useState(sup.email || '');
  const [phone, setPhone] = useState(sup.phone || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = { name, email, phone };
      if (password.trim()) payload.password = password;
      const d = await api.updateSupervisor(sup.id, payload);
      onSaved(d.supervisor);
    } catch (err) {
      setError(err.message || 'Could not update supervisor');
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Edit supervisor — @{sup.username}</h3>
        <div className="msub">Update details for this supervisor. Leave password blank to keep unchanged.</div>
        {error && <div className="error-msg">{error}</div>}
        <form onSubmit={submit}>
          <div className="field">
            <label>Full name *</label>
            <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label>Email</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label>Phone</label>
            <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="field">
            <label>New password</label>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Leave blank to keep current" />
          </div>
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="ad-btn ad-btn-primary" disabled={busy}>
              <span className="ad-btn-primary-inner">{busy ? 'Saving…' : 'Save changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function monthName(m) {
  if (!m) return '';
  return new Date(2026, Number(m) - 1, 1).toLocaleString('en', { month: 'long' });
}

function years() {
  return getCalendarYears();
}

function CompanyManager() {
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [err, setErr] = useState('');
  const [editingCompany, setEditingCompany] = useState(null);
  const [toggling, setToggling] = useState(new Set());

  useEffect(() => {
    loadCompanies();
  }, []);

  function loadCompanies() {
    setLoading(true);
    api.companies(true)
      .then((d) => { setCompanies(d.companies || []); setLoading(false); })
      .catch((e) => { setErr(e.message); setLoading(false); });
  }

  async function handleAdd(e) {
    e.preventDefault();
    if (!newName.trim()) return;
    setAddBusy(true);
    setErr('');
    try {
      const res = await api.addCompany({ name: newName.trim() });
      setCompanies((prev) => [...prev, res.company]);
      setNewName('');
      setShowAdd(false);
    } catch (error) {
      setErr(error.message);
    } finally {
      setAddBusy(false);
    }
  }

  async function toggleActive(comp) {
    setToggling((s) => new Set(s).add(comp.id));
    setErr('');
    try {
      const res = await api.updateCompany(comp.id, { active: !comp.active });
      setCompanies((prev) => prev.map((c) => c.id === comp.id ? res.company : c));
    } catch (error) {
      setErr(error.message);
    } finally {
      setToggling((s) => { const n = new Set(s); n.delete(comp.id); return n; });
    }
  }

  async function handleDelete(comp) {
    if (!window.confirm(`Are you sure you want to delete company "${comp.name}"?`)) return;
    setErr('');
    try {
      await api.deleteCompany(comp.id);
      setCompanies((prev) => prev.filter((c) => c.id !== comp.id));
    } catch (error) {
      setErr(error.message);
    }
  }

  const filtered = companies.filter((c) =>
    c.name.toLowerCase().includes(search.toLowerCase().trim())
  );

  return (
    <div className="ad-card-wrapper" style={{ marginTop: 28 }}>
      <div className="ad-card-border-glow" aria-hidden="true" />
      <div className="ad-card">
        <div className="ad-card-shine-line" aria-hidden="true" />
        <div className="ad-card-corner-blob" aria-hidden="true" />
        <div className="ad-card-head" style={{ flexWrap: 'wrap', gap: 14 }}>
          <div>
            <h2 className="ad-card-title">Manage Companies / Sites</h2>
            <p className="ad-card-sub">Client companies and job sites for daily worker deployment, site tracking, and billing.</p>
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <button className="ad-btn ad-btn-primary" onClick={() => setShowAdd((v) => !v)}>
              <span className="ad-btn-primary-inner">{showAdd ? 'Cancel' : '+ Add Company'}</span>
            </button>
          </div>
        </div>

        {err && <div className="error-msg">{err}</div>}

        {showAdd && (
          <form className="company-add-form" onSubmit={handleAdd} style={{ marginBottom: 20, padding: '16px 20px', borderRadius: 12, background: 'rgba(148, 163, 184, 0.08)', border: '1px solid rgba(148, 163, 184, 0.24)' }}>
            <h4 className="company-add-title" style={{ margin: '0 0 10px', fontSize: 14 }}>Add New Company / Client Site</h4>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 300px' }}>
                <input
                  className="input"
                  placeholder="e.g. Jelnar Electrical/Creek, Experts Group/Sensoria..."
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <button type="submit" className="ad-btn ad-btn-primary" disabled={addBusy}>
                <span className="ad-btn-primary-inner">{addBusy ? 'Saving…' : 'Save Company'}</span>
              </button>
              <button type="button" className="btn ghost" onClick={() => setShowAdd(false)}>Cancel</button>
            </div>
          </form>
        )}

        <div className="company-search-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
          <div className="company-count-badge" style={{ fontSize: 13 }}>
            Total Companies: <strong>{companies.length}</strong> (Active: {companies.filter(c => c.active).length})
          </div>
          <div className="ad-search-wrap ad-compact-search">
            <svg className="ad-search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              className="ad-search ad-search-compact"
              placeholder="Filter companies..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Filter companies by name"
            />
            {search && (
              <button type="button" className="ad-search-clear" onClick={() => setSearch('')} aria-label="Clear company search">×</button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="admin-skeleton">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton-row">
                <div className="skeleton-cell wide" />
                <div className="skeleton-cell" />
                <div className="skeleton-cell narrow" />
              </div>
            ))}
          </div>
        ) : (
          <div className="ad-table-container">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="num th-col-id" style={{ width: 44, textAlign: 'center' }}>#</th>
                  <th className="th-col-name">Company / Site Name</th>
                  <th style={{ width: 120, textAlign: 'center' }}>Status</th>
                  <th style={{ width: 180, textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c, idx) => (
                  <tr key={c.id || idx}>
                    <td className="num">{idx + 1}</td>
                    <td>
                      <strong style={{ fontSize: '0.96em' }}>{c.name}</strong>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <span className={`site-status-pill ${c.active ? 'active' : 'inactive'}`}>
                        {c.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="rowlink" onClick={() => setEditingCompany(c)} style={{ marginRight: 10 }}>Edit</button>
                      <button
                        className="rowlink"
                        style={{ color: c.active ? '#f59e0b' : '#10b981', marginRight: 10 }}
                        onClick={() => toggleActive(c)}
                        disabled={toggling.has(c.id)}
                      >
                        {c.active ? 'Deactivate' : 'Activate'}
                      </button>
                      <button
                        className="rowlink"
                        style={{ color: '#ef4444' }}
                        onClick={() => handleDelete(c)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                      {search ? `No companies match "${search}".` : 'No companies registered.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editingCompany && (
        <EditCompanyModal
          company={editingCompany}
          onClose={() => setEditingCompany(null)}
          onSaved={(updated) => {
            setCompanies((prev) => prev.map((c) => c.id === updated.id ? updated : c));
            setEditingCompany(null);
          }}
        />
      )}
    </div>
  );
}

function EditCompanyModal({ company, onClose, onSaved }) {
  const [name, setName] = useState(company.name || '');
  const [active, setActive] = useState(company.active !== false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.updateCompany(company.id, { name: name.trim(), active });
      onSaved(res.company);
    } catch (err) {
      setError(err.message || 'Failed to update company');
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
        <h3>Edit Company / Site</h3>
        <div className="msub">Update company name or active status.</div>
        {error && <div className="error-msg">{error}</div>}
        <form onSubmit={submit}>
          <div className="field">
            <label>Company / Site Name *</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </div>
          <div className="field" style={{ marginTop: 14 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              <span>Active (available in supervisor site dropdown)</span>
            </label>
          </div>
          <div className="modal-actions" style={{ marginTop: 22 }}>
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="ad-btn ad-btn-primary" disabled={busy}>
              <span className="ad-btn-primary-inner">{busy ? 'Saving…' : 'Save changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
