const db = require('../db');

function getWorkingDays(year, month) {
  const totalDays = new Date(year, month, 0).getDate();
  let sundays = 0;
  for (let d = 1; d <= totalDays; d++) {
    const dt = new Date(year, month - 1, d);
    if (dt.getDay() === 0) sundays++;
  }
  return totalDays - sundays;
}

// Fetch the latest component rows (by effective_date <= month) per component_name
async function fetchActiveComponentsForMonth(monthStr) {
  const effectiveBound = `${monthStr}-01`;
  const [rows] = await db.promise().query(
    `
    SELECT sc.*
    FROM salary_components sc
    JOIN (
      SELECT component_name, MAX(effective_date) AS eff
      FROM salary_components
      WHERE effective_date <= ?
      GROUP BY component_name
    ) last ON last.component_name = sc.component_name AND last.eff = sc.effective_date
    ORDER BY sc.component_name
    `,
    [effectiveBound]
  );
  return rows;
}

async function generateSalary(staffId, monthInput) {
  try {
    if (!staffId || !monthInput) throw new Error("Missing staffId or month (YYYY-MM)");

    // Normalize month
    const dateObj = new Date(`${monthInput}-01`);
    if (isNaN(dateObj.getTime())) throw new Error("Invalid month format. Use YYYY-MM");

    const monthStr = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}`;
    const [year, monthNum] = monthStr.split('-').map(Number);
    const workingDays = getWorkingDays(year, monthNum);

    // 1) Staff
    const [staffRes] = await db.promise().query(
      `SELECT staffId, name, department, designation, basicPay 
       FROM staff 
       WHERE staffId = ? AND status = 'active'`,
      [staffId]
    );
    if (!staffRes.length) throw new Error("Active employee not found");
    const { name, department, designation, basicPay } = staffRes[0];
    const basic = Number(basicPay || 0);
    if (!basic || basic <= 0) throw new Error("Invalid basic pay for this employee");

    // 2) Leaves
    const [leaveRes] = await db.promise().query(
      `SELECT COALESCE(SUM(daysTaken), 0) AS unpaidDays
       FROM leave_requests
       WHERE staffId = ? 
         AND leaveType = 'Unpaid'
         AND leaveMonth = ? 
         AND leaveYear = ? 
         AND status = 'Accepted'`,
      [staffId, monthNum, year]
    );
    const unpaidDays = Math.min(leaveRes[0].unpaidDays || 0, workingDays);

    // 3) Active components
    const components = await fetchActiveComponentsForMonth(monthStr);

    const computeComponent = (compName, typeWanted) => {
      const row = components.find(
        c => c.component_name.toLowerCase() === compName.toLowerCase() && c.type === typeWanted
      );
      if (!row) return 0;

      if (row.is_percentage) {
        if (row.base === 'basic') return Math.round((basic * row.value) / 100);
        return { __deferredPercent: row.value, base: row.base };
      } else {
        return Math.round(row.value);
      }
    };

    let da = computeComponent('DA', 'earning');
    let hra = computeComponent('HRA', 'earning');
    let special = computeComponent('Special Allowance', 'earning');
    let transport = computeComponent('Transport Allowance', 'earning');
    let medical = computeComponent('Medical Allowance', 'earning');

    const resolveVal = (val, grossBase) => {
      if (typeof val === 'object' && val.__deferredPercent) {
        if (val.base === 'gross') return Math.round((grossBase * val.__deferredPercent) / 100);
        return 0;
      }
      return Number(val || 0);
    };

    let grossSalary = basic + da + hra + special + transport + medical;
    da = resolveVal(da, grossSalary);
    hra = resolveVal(hra, grossSalary);
    special = resolveVal(special, grossSalary);
    transport = resolveVal(transport, grossSalary);
    medical = resolveVal(medical, grossSalary);
    grossSalary = basic + da + hra + special + transport + medical;

    const perDay = grossSalary / (workingDays || 1);
    const unpaidDeduction = Math.round(perDay * unpaidDays);

    let pf = computeComponent('PF', 'deduction');
    let esi = computeComponent('ESI', 'deduction');
    let pt = computeComponent('PT', 'deduction');
    let other = computeComponent('Other Deductions', 'deduction');

    pf = resolveVal(pf, grossSalary);
    esi = resolveVal(esi, grossSalary);
    other = resolveVal(other, grossSalary);

    const preTaxDeductions = unpaidDeduction + pf + esi + pt + other;
    const preTaxNet = grossSalary - preTaxDeductions;

    // ✅ FIX: progressive slab tax
    let monthlyTax = 0;
    const annualIncome = preTaxNet * 12;

    const [taxSlabs] = await db.promise().query(
      `SELECT min_income, max_income, rate 
       FROM tax_rules WHERE year = ? ORDER BY min_income ASC`,
      [year]
    );

    if (taxSlabs.length) {
      let remainingIncome = annualIncome;
      let tax = 0;

      for (const slab of taxSlabs) {
        if (annualIncome > slab.min_income) {
          const slabUpper = (slab.max_income === 99999999) ? annualIncome : slab.max_income;
          const taxableInSlab = Math.min(remainingIncome, slabUpper - slab.min_income);
          if (taxableInSlab > 0) {
            tax += (taxableInSlab * slab.rate) / 100;
            remainingIncome -= taxableInSlab;
          }
        }
      }

      const cess = tax * 0.04;
      monthlyTax = Math.round((tax + cess) / 12);
    }

    const tds = monthlyTax;
    const totalDeductions = preTaxDeductions + tds;
    const net_salary = Math.max(0, Math.round(grossSalary - totalDeductions));
    const paid_date = new Date().toISOString().split('T')[0];

    const [dup] = await db.promise().query(
      `SELECT id FROM salary WHERE staffId = ? AND month = ?`,
      [staffId, monthStr]
    );
    if (dup.length > 0) {
      return { success: false, message: "Salary already generated for this month" };
    }

    await db.promise().query(
      `INSERT INTO salary
       (staffId, name, department, designation, month, 
        grossSalary, net_salary, 
        hra, da, special_allowance, transport_allowance, medical_allowance,
        deductions, basicPay, paid_date, status, unpaidDays, 
        pf, esi, pt, tds, other_deductions, tax)
       VALUES (?, ?, ?, ?, ?, 
               ?, ?, 
               ?, ?, ?, ?, ?,
               ?, ?, ?, 'Paid', ?, 
               ?, ?, ?, ?, ?, ?)`,

      [
        staffId, name, department, designation, monthStr,
        grossSalary, net_salary,
        hra, da, special, transport, medical,
        totalDeductions, basic, paid_date, unpaidDays,
        pf, esi, pt, tds, other, tds
      ]
    );

    return {
      success: true,
      data: {
        staffId, name, department, designation,
        month: monthStr,
        basicPay: basic,
        hra, da, special_allowance: special, transport_allowance: transport, medical_allowance: medical,
        grossSalary,
        unpaidDays, unpaidDeduction,
        pf, esi, pt, tds, other_deductions: other,
        totalDeductions,
        net_salary,
        paidDate: paid_date
      }
    };
  } catch (err) {
    console.error("❌ Error generating salary:", err);
    return { success: false, message: err.message };
  }
}

module.exports = generateSalary;
