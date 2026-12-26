export const PAID_LEAVE_KEYS = ['ml', 'annual', 'casual', 'emergency', 'work_related'];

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
    const addlAllow = (earnedDays > 0 || dutyHrs > 0 || otHrs > 0) ? addlAllowRaw * mp : 0;
    const basePay = dutyPay;
    const allowancesTotal = addlAllow;
    const totalEarnings = Math.round((dutyPay + otPay + addlAllow) * 100) / 100;
    const netPay = roundMode === 'floor' ? Math.floor(totalEarnings + 1e-9) : totalEarnings;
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
      luluCharge: 0,
      netPay,
      netPayExact: totalEarnings,
      netPayInt: Math.floor(totalEarnings + 1e-9),
    };
  }

  // Salaried Company Staff with zero attendance records in the period -> 0 earned pay
  if (!hasAttendance) {
    const otRounded = Math.round(otPay * 100) / 100;
    const netPay = roundMode === 'floor' ? Math.floor(otRounded + 1e-9) : otRounded;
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
      luluCharge: 0,
      netPay,
      netPayExact: otRounded,
      netPayInt: Math.floor(otRounded + 1e-9),
    };
  }

  const basePay = Math.round(basic * mp * 100) / 100;
  const allowancePay = Math.round(allowance * mp * 100) / 100;
  const lunchAllowPay = Math.round(lunchAllowRaw * mp * 100) / 100;
  const addlAllow = earnedDays > 0 ? Math.round(addlAllowRaw * mp * 100) / 100 : 0;
  const allowancesTotal = Math.round((allowancePay + lunchAllowPay + addlAllow) * 100) / 100;
  const monthlyPackage = basePay + allowancePay + lunchAllowPay;
  const totalEarnings = Math.round((monthlyPackage + addlAllow + otPay) * 100) / 100;

  // Match company Excel payslip formula: absent day deduction = (Basic + Allowance + Lunch/Special Allowance) / daysInMonth
  const dailyPkgRate = (basic + allowance + lunchAllowRaw) / Math.max(1, monthDays);
  const rawDeduction =
    earnedDays === 0
      ? monthlyPackage
      : Math.min(monthlyPackage, Math.round(unpaidAbsentDays * dailyPkgRate * 100) / 100);
  const deduction = Math.max(0, Math.round(rawDeduction * 100) / 100);
  const netPayExact = Math.max(0, Math.round((totalEarnings - deduction) * 100) / 100);
  const netPayInt = Math.floor(netPayExact + 1e-9);
  const netPay = roundMode === 'floor' ? netPayInt : netPayExact;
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
    luluCharge,
    netPay,
    netPayExact,
    netPayInt,
  };
}
