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

/**
 * Computes consistent attendance-aware payroll earnings, absent/no-work deductions,
 * and net salary for both Company (salaried) and Contract (hourly) workers.
 */
export function computeWorkerPayroll(w, { year, month, daysInMonth, mp = 1 } = {}) {
  const isContract = w?.worker_type === 'contract' || w?.department === 'Ext. Manpower';
  const dutyHrs = Number(w?.totalDutyHours || 0);
  const otHrs = Number(w?.totalOvertimeHours || 0);
  const dutyPay = Number(w?.totalDailyWage || 0);
  const otPay = Number(w?.totalOvertimeWage || 0);
  const basic = Number(w?.basic_salary || 0);
  const allowance = Number(w?.allowance || 0);
  const addlAllowRaw = Number(w?.additional_allowance || 0);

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
    return {
      isContract,
      hasAttendance,
      earnedDays,
      unpaidAbsentDays,
      paidLeaveDays,
      basic: 0,
      allowance: 0,
      addlAllow: Math.round(addlAllow * 100) / 100,
      basePay: Math.round(basePay * 100) / 100,
      allowancesTotal: Math.round(allowancesTotal * 100) / 100,
      dutyPay: Math.round(dutyPay * 100) / 100,
      otPay: Math.round(otPay * 100) / 100,
      totalEarnings,
      deduction: 0,
      netPay: totalEarnings,
    };
  }

  // Salaried Company Staff with zero attendance records in the period -> 0 earned pay
  if (!hasAttendance) {
    const otRounded = Math.round(otPay * 100) / 100;
    return {
      isContract: false,
      hasAttendance: false,
      earnedDays: 0,
      unpaidAbsentDays: 0,
      paidLeaveDays: 0,
      basic: 0,
      allowance: 0,
      addlAllow: 0,
      basePay: 0,
      allowancesTotal: 0,
      dutyPay: Math.round(dutyPay * 100) / 100,
      otPay: otRounded,
      totalEarnings: otRounded,
      deduction: 0,
      netPay: otRounded,
    };
  }

  const basePay = Math.round(basic * mp * 100) / 100;
  const allowancePay = Math.round(allowance * mp * 100) / 100;
  const addlAllow = earnedDays > 0 ? Math.round(addlAllowRaw * mp * 100) / 100 : 0;
  const allowancesTotal = Math.round((allowancePay + addlAllow) * 100) / 100;
  const monthlyPackage = basePay + allowancePay;
  const totalEarnings = Math.round((monthlyPackage + addlAllow + otPay) * 100) / 100;

  // If marked only absent/no-work with zero present or paid leave days, full monthly package is deducted
  const dailyPkgRate = (basic + allowance) / Math.max(1, monthDays);
  const rawDeduction =
    earnedDays === 0
      ? monthlyPackage
      : Math.min(monthlyPackage, Math.round(unpaidAbsentDays * dailyPkgRate * 100) / 100);
  const deduction = Math.max(0, Math.round(rawDeduction * 100) / 100);
  const netPay = Math.max(0, Math.round((totalEarnings - deduction) * 100) / 100);

  return {
    isContract: false,
    hasAttendance: true,
    earnedDays,
    unpaidAbsentDays,
    paidLeaveDays,
    basic: basePay,
    allowance: allowancePay,
    addlAllow,
    basePay,
    allowancesTotal,
    dutyPay: Math.round(dutyPay * 100) / 100,
    otPay: Math.round(otPay * 100) / 100,
    totalEarnings,
    deduction,
    netPay,
  };
}
