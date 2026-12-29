export const PAID_LEAVE_KEYS = ['ml', 'annual', 'casual', 'emergency', 'work_related'];

/**
 * Custom payslip salary rounding rule:
 * - Fraction <= 0.50 rounds DOWN (e.g. 372.50 -> 372)
 * - Fraction > 0.50 rounds UP (e.g. 372.51 -> 373)
 */
export function roundSalaryHalfDown(n) {
  const val = Number(n) || 0;
  if (val <= 0) return 0;
  const whole = Math.floor(val);
  const frac = val - whole;
  return frac > 0.5 + 1e-9 ? whole + 1 : whole;
}

export function getDaysInYearMonth(year, month) {
  const y = Number(year) || new Date().getFullYear();
  const m = Number(month);
  if (!m || m < 1 || m > 12) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function getMonthEndDateIso(year, month) {
  const mStr = String(month).padStart(2, '0');
  const lastDay = String(getDaysInYearMonth(year, month)).padStart(2, '0');
  return `${String(year).slice(0, 4)}-${mStr}-${lastDay}`;
}

export function computeWorkerOverhead(w, { mp = 1, totalHrs = 0 } = {}) {
  const rov = Math.round((Number(w?.rov_monthly) || 0) * mp * 100) / 100;
  const trans = Math.round((Number(w?.transport_monthly) || 0) * mp * 100) / 100;
  const otherExpHr = Number(w?.other_expense_hr) || 0;
  // Avoid double-counting when ROV/Transport monthly costs are already set
  // (in the company Excel sheet, other_expense_hr = (rov + trans) / (30 * 8) = 5.625).
  const otherExp = (rov > 0 || trans > 0)
    ? 0
    : Math.round(otherExpHr * Number(totalHrs || 0) * 100) / 100;
  return {
    rov,
    trans,
    otherExp,
    overheadTotal: Math.round((rov + trans + otherExp) * 100) / 100,
  };
}

/**
 * UAE Labor Law gratuity calculation (matches Excel master formula to 12 decimals):
 * - Under 1 year service: 0
 * - 1 to 5 years: (basic / 30) * 21 * yearsOfService
 * - Over 5 years: (basic / 30) * 21 * 5 + (basic / 30) * 30 * (yearsOfService - 5)
 * Monthly accrual: (basic / 30) * 21 / 12
 */
export function computeWorkerGratuity(w, asOfDateIso) {
  const isContract = w?.worker_type === 'contract' || w?.department === 'Ext. Manpower';
  const basic = Number(w?.basic_salary || 0);
  const dojStr = w?.doj ? String(w.doj).slice(0, 10) : '';
  if (isContract || basic <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dojStr)) {
    return { yearsOfService: 0, totalGratuity: 0, monthlyAccrual: 0 };
  }
  const endStr = asOfDateIso && /^\d{4}-\d{2}-\d{2}$/.test(String(asOfDateIso).slice(0, 10))
    ? String(asOfDateIso).slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const dojMs = Date.parse(`${dojStr}T00:00:00Z`);
  const endMs = Date.parse(`${endStr}T00:00:00Z`);
  if (!Number.isFinite(dojMs) || !Number.isFinite(endMs) || endMs <= dojMs) {
    return { yearsOfService: 0, totalGratuity: 0, monthlyAccrual: 0 };
  }
  const yearsOfService = (endMs - dojMs) / 86400000 / 365.25;
  if (yearsOfService < 1) {
    return { yearsOfService, totalGratuity: 0, monthlyAccrual: 0 };
  }
  const firstFive = Math.min(yearsOfService, 5);
  const beyondFive = Math.max(0, yearsOfService - 5);
  const totalGratuity = (basic / 30) * 21 * firstFive + (basic / 30) * 30 * beyondFive;
  const monthlyAccrual = ((basic / 30) * 21) / 12;
  return {
    yearsOfService,
    totalGratuity: Math.round(totalGratuity * 100) / 100,
    monthlyAccrual: Math.round(monthlyAccrual * 100) / 100,
  };
}

/**
 * Returns period-accurate UAE monthly gratuity accrual to include in overhead:
 * - Single month: monthly accrual as of month-end date
 * - Whole year (month empty/null): sum of each month's accrual (exact across 1-year anniversaries)
 */
export function getWorkerGratuityForPeriod(w, year, month) {
  const y = String(year || new Date().getFullYear()).slice(0, 4);
  if (month && Number(month) >= 1 && Number(month) <= 12) {
    return computeWorkerGratuity(w, getMonthEndDateIso(y, month));
  }
  let monthlySum = 0;
  for (let m = 1; m <= 12; m++) {
    monthlySum += computeWorkerGratuity(w, getMonthEndDateIso(y, m)).monthlyAccrual;
  }
  const endInfo = computeWorkerGratuity(w, getMonthEndDateIso(y, 12));
  return {
    yearsOfService: endInfo.yearsOfService,
    totalGratuity: endInfo.totalGratuity,
    monthlyAccrual: Math.round(monthlySum * 100) / 100,
  };
}

/**
 * Computes consistent attendance-aware payroll earnings, absent/no-work deductions,
 * and net salary for both Company (salaried) and Contract (hourly) workers.
 */
export function computeWorkerPayroll(w, { year, month, daysInMonth, mp = 1, roundMode = 'exact' } = {}) {
  const isContract = w?.worker_type === 'contract' || w?.department === 'Ext. Manpower';
  const dutyHrs = Number(w?.totalDutyHours || 0);
  const otHrs = Number(w?.totalOvertimeHours || 0);
  const dutyPay = Number(w?.totalDailyWage || 0);
  const otPay = Number(w?.totalOvertimeWage || 0);
  const basic = Number(w?.basic_salary || 0);
  const allowance = Number(w?.allowance || 0);
  const lunchAllowRaw = isContract ? 0 : Number(w?.lunch_allowance || 0);
  const addlAllowRaw = Number(w?.additional_allowance || 0);
  const dailyLunchTotal = Math.round(Number(w?.totalLunchAllow || 0) * 100) / 100;
  const luluChargeRaw = Number(w?.lulu_charge || 0);
  const housingRaw = Math.max(0, Number(w?.housing_expense || 0));

  const presentDays = Number(w?.presentDays || 0);
  const absentDays = Number(w?.absentDays || 0);
  const noWorkDays = Number(w?.noWorkDays || 0);
  const paidLeaveDays =
    Number(w?.ml || 0) +
    Number(w?.annual || 0) +
    Number(w?.casual || 0) +
    Number(w?.emergency || 0) +
    Number(w?.workRelated || 0);

  // Unpaid/unexcused absent days & no-work days count as deductible days for salaried staff
  const unpaidAbsentDays =
    w?.unpaidAbsentDays != null
      ? Number(w.unpaidAbsentDays)
      : Number(w?.unpaid || 0) + Number(w?.unspecified || 0) + noWorkDays;

  const earnedDays = presentDays + paidLeaveDays;
  const hasAttendance = presentDays + absentDays + noWorkDays > 0;
  const monthDays = Number(daysInMonth) || getDaysInYearMonth(year, month);

  if (isContract || (basic === 0 && allowance === 0)) {
    const active = earnedDays > 0 || dutyHrs > 0 || otHrs > 0;
    const addlAllow = active ? addlAllowRaw * mp : 0;
    const housingExpense = active ? Math.round(housingRaw * mp * 100) / 100 : 0;
    const basePay = dutyPay;
    const allowancesTotal = addlAllow;
    const totalEarnings = Math.round((dutyPay + otPay + addlAllow + housingExpense) * 100) / 100;
    const totalDeductions = 0;
    const netPayExact = Math.max(0, Math.round((totalEarnings - totalDeductions) * 100) / 100);
    const netPayRounded = roundSalaryHalfDown(netPayExact);
    const netPay = roundMode === 'floor' ? Math.floor(netPayExact + 1e-9) : roundMode === 'exact' ? netPayRounded : netPayExact;
    return {
      isContract,
      hasAttendance,
      earnedDays,
      unpaidAbsentDays,
      paidLeaveDays,
      basic: 0,
      allowance: 0,
      lunchAllow: 0,
      dailyLunchTotal,
      addlAllow: Math.round(addlAllow * 100) / 100,
      basePay: Math.round(basePay * 100) / 100,
      allowancesTotal: Math.round(allowancesTotal * 100) / 100,
      dutyPay: Math.round(dutyPay * 100) / 100,
      otPay: Math.round(otPay * 100) / 100,
      totalEarnings,
      deduction: 0,
      housingExpense,
      totalDeductions,
      luluCharge: 0,
      netPay,
      netPayExact,
      netPayRounded,
      netPayInt: Math.floor(netPayExact + 1e-9),
    };
  }

  // Salaried Company Staff with zero attendance records in the period -> 0 earned pay
  if (!hasAttendance) {
    const otRounded = Math.round(otPay * 100) / 100;
    const netPayRounded = roundSalaryHalfDown(otRounded);
    const netPay = roundMode === 'floor' ? Math.floor(otRounded + 1e-9) : netPayRounded;
    return {
      isContract: false,
      hasAttendance: false,
      earnedDays: 0,
      unpaidAbsentDays: 0,
      paidLeaveDays: 0,
      basic: 0,
      allowance: 0,
      lunchAllow: 0,
      dailyLunchTotal: 0,
      addlAllow: 0,
      basePay: 0,
      allowancesTotal: 0,
      dutyPay: Math.round(dutyPay * 100) / 100,
      otPay: otRounded,
      totalEarnings: otRounded,
      deduction: 0,
      housingExpense: 0,
      totalDeductions: 0,
      luluCharge: 0,
      netPay,
      netPayExact: otRounded,
      netPayRounded,
      netPayInt: Math.floor(otRounded + 1e-9),
    };
  }

  const basePay = Math.round(basic * mp * 100) / 100;
  const allowancePay = Math.round(allowance * mp * 100) / 100;
  const lunchAllowPay = Math.round(lunchAllowRaw * mp * 100) / 100;
  const addlAllow = earnedDays > 0 ? Math.round(addlAllowRaw * mp * 100) / 100 : 0;
  const allowancesTotal = Math.round((allowancePay + lunchAllowPay + addlAllow) * 100) / 100;
  const monthlyPackage = basePay + allowancePay + lunchAllowPay;
  const housingExpense = earnedDays > 0 ? Math.round(housingRaw * mp * 100) / 100 : 0;
  const totalEarnings = Math.round((monthlyPackage + addlAllow + otPay + housingExpense) * 100) / 100;

  // Match company Excel payslip formula: absent day deduction = (Basic + Allowance + Lunch/Special Allowance) / daysInMonth
  const dailyPkgRate = (basic + allowance + lunchAllowRaw) / Math.max(1, monthDays);
  const rawDeduction =
    earnedDays === 0
      ? monthlyPackage
      : Math.min(monthlyPackage, Math.round(unpaidAbsentDays * dailyPkgRate * 100) / 100);
  const deduction = Math.max(0, Math.round(rawDeduction * 100) / 100);
  const totalDeductions = Math.round(deduction * 100) / 100;
  const netPayExact = Math.max(0, Math.round((totalEarnings - totalDeductions) * 100) / 100);
  const netPayRounded = roundSalaryHalfDown(netPayExact);
  const netPayInt = Math.floor(netPayExact + 1e-9);
  const netPay = roundMode === 'floor' ? netPayInt : netPayRounded;
  const luluCharge = earnedDays > 0 ? Math.round(luluChargeRaw * mp * 100) / 100 : 0;

  return {
    isContract: false,
    hasAttendance: true,
    earnedDays,
    unpaidAbsentDays,
    paidLeaveDays,
    basic: basePay,
    allowance: allowancePay,
    lunchAllow: lunchAllowPay,
    dailyLunchTotal,
    addlAllow,
    basePay,
    allowancesTotal,
    dutyPay: Math.round(dutyPay * 100) / 100,
    otPay: Math.round(otPay * 100) / 100,
    totalEarnings,
    deduction,
    housingExpense,
    totalDeductions,
    luluCharge,
    netPay,
    netPayExact,
    netPayRounded,
    netPayInt,
  };
}

/**
 * Merges a manually saved monthly payslip override (if any) over auto-calculated payroll values,
 * keeping Total Earnings, Total Deductions, and rounded Net Salary consistent everywhere.
 */
export function resolvePayslipValues(w, { year, month, daysInMonth, mp = 1, override = null } = {}) {
  const payroll = computeWorkerPayroll(w, { year, month, daysInMonth, mp });
  const ov = override || w?.payslipOverride || null;
  const num = (v, fb) => (v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) : fb);
  const str = (v, fb) => (v != null && String(v).trim() !== '' ? String(v) : fb);

  const isContract = payroll.isContract;
  const dutyHrs = Math.max(0, num(ov?.dutyHrs, Number(w?.totalDutyHours || 0)));
  const otHrs = Math.max(0, num(ov?.otHrs, Number(w?.totalOvertimeHours || 0)));
  const dutyPayRaw = Number(w?.totalDailyWage || 0);
  const otPayAuto = Number(w?.totalOvertimeWage || 0);
  const dutyRateAuto = dutyHrs > 0 ? dutyPayRaw / Math.max(0.0001, Number(w?.totalDutyHours || dutyHrs)) : Number(w?.duty_rate_hr || 0);
  const otRateAuto = Number(w?.totalOvertimeHours || 0) > 0 ? otPayAuto / Number(w.totalOvertimeHours) : Number(w?.ot_rate || 0);

  const dutyPay = Math.max(0, Math.round(num(ov?.dutyPay, dutyPayRaw) * 100) / 100);
  const dutyRate = Math.max(0, num(ov?.dutyRate, dutyRateAuto));
  const otRate = Math.max(0, num(ov?.otRate, otRateAuto));
  const absentDays = Math.max(0, num(ov?.absentDays, Number(w?.absentDays || 0)));
  const leaveDays = Math.max(0, num(ov?.leaveDays, absentDays));

  const basic = Math.max(0, Math.round(num(ov?.basic, payroll.basic) * 100) / 100);
  const allowance = Math.max(0, Math.round(num(ov?.allowance, payroll.allowance) * 100) / 100);
  const specialAllowAuto = Math.round(((payroll.lunchAllow || 0) + (payroll.addlAllow || 0)) * 100) / 100;
  const specialAllow = Math.max(0, Math.round(num(ov?.specialAllow, specialAllowAuto) * 100) / 100);
  const otPay = Math.max(0, Math.round(num(ov?.otPay, payroll.otPay) * 100) / 100);
  const deduction = Math.max(0, Math.round(num(ov?.deduction, payroll.deduction) * 100) / 100);
  const housingExpense = Math.max(0, Math.round(num(ov?.housingExpense, payroll.housingExpense || 0) * 100) / 100);

  const totalEarnings = Math.round(((isContract ? dutyPay : 0) + basic + allowance + specialAllow + otPay + housingExpense) * 100) / 100;
  const totalDeductions = Math.round(deduction * 100) / 100;
  const netPayExact = Math.max(0, Math.round((totalEarnings - totalDeductions) * 100) / 100);
  const netPay = roundSalaryHalfDown(netPayExact);

  return {
    ...payroll,
    isEdited: Boolean(ov),
    name: str(ov?.name, String(w?.name || '—')),
    designation: str(ov?.designation, String(w?.designation || w?.department || '–')),
    doj: str(ov?.doj, w?.doj ? String(w.doj).slice(0, 10) : '–'),
    absentDays,
    leaveDays,
    dutyHrs,
    dutyRate,
    dutyPay,
    otHrs,
    otRate,
    otPay,
    basic: isContract ? Math.max(0, Math.round(num(ov?.basic, 0) * 100) / 100) : basic,
    allowance: isContract ? Math.max(0, Math.round(num(ov?.allowance, 0) * 100) / 100) : allowance,
    specialAllow,
    specialAllowLabel: str(
      ov?.specialAllowLabel,
      payroll.lunchAllow > 0 && payroll.addlAllow > 0
        ? 'Lunch + Addl'
        : payroll.lunchAllow > 0
        ? 'Special / Lunch'
        : payroll.addlAllow > 0
        ? 'Monthly'
        : '–'
    ),
    allowancesTotal: Math.round(((isContract ? Math.max(0, num(ov?.allowance, 0)) : allowance) + specialAllow) * 100) / 100,
    basePay: isContract ? dutyPay : basic,
    deduction,
    housingExpense,
    totalEarnings,
    totalDeductions,
    netPayExact,
    netPayRounded: netPay,
    netPay,
    paidIn: str(ov?.paidIn, w?.paid_in ? String(w.paid_in) : 'Cash / WPS'),
    wpsProvider: str(ov?.wpsProvider, w?.wps_provider ? String(w.wps_provider) : '–'),
    referenceNo: str(ov?.referenceNo, w?.reference_no ? String(w.reference_no) : (w?.pay_slip_no ? `PS-${w.pay_slip_no}` : '–')),
    paySlipNo: str(ov?.paySlipNo, w?.pay_slip_no ? String(w.pay_slip_no) : ''),
  };
}
