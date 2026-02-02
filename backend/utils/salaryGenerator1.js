const db = require('../db');

function formatMonth(monthStr) {
  const [year, month] = monthStr.split('-').map(Number);
  const date = new Date(year, month - 1, 1);
  const options = { year: 'numeric', month: 'long' };
  return date.toLocaleDateString('en-US', options);
}

function getWorkingDays(year, month) {
  let totalDays = new Date(year, month, 0).getDate();
  let sundays = 0;
  for (let day = 1; day <= totalDays; day++) {
    let date = new Date(year, month - 1, day);
    if (date.getDay() === 0) sundays++;
  }
  return totalDays - sundays;
}

async function generateSalary(staffId, monthInput) {
  try {
    if (!staffId || !monthInput) throw new Error("Missing staffId or month");

    const dateObj = new Date(`${monthInput}-01`);
    if (isNaN(dateObj.getTime())) throw new Error("Invalid month format");

    const monthStr = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}`;
    const [year, monthNum] = monthStr.split("-").map(Number);
    const workingDays = getWorkingDays(year, monthNum);

    // Get employee details
    const [staffRes] = await db.promise().query(
      'SELECT name, department, designation, basicPay FROM staff WHERE staffId = ? AND status = "active"',
      [staffId]
    );
    if (!staffRes.length) throw new Error("Active employee not found");

    const { name, department, designation, basicPay } = staffRes[0];
    const basic = Number(basicPay);
    if (isNaN(basic) || basic <= 0) throw new Error("Invalid basic pay for this employee");

    // Get unpaid leaves for that month
    const [leaveRes] = await db.promise().query(
      `SELECT SUM(daysTaken) AS unpaidDays 
       FROM leave_requests 
       WHERE staffId = ? AND leaveType = 'Unpaid' AND leaveMonth = ? AND leaveYear = ? AND status = 'Accepted'`,
      [staffId, monthNum, year]
    );
    const unpaidDays = leaveRes[0].unpaidDays || 0;

    // Salary components
    const hra = Math.round(basic * 0.2);
    const da = Math.round(basic * 0.1);
    const pf = Math.round(basic * 0.12);
    const grossSalary = basic + hra + da;

    // Deductions before tax
    const unpaidDaysFinal = Math.min(unpaidDays, workingDays);
    const perDaySalary = grossSalary / workingDays;
    const unpaidDeduction = Math.round(perDaySalary * unpaidDaysFinal);
    const preTaxDeductions = unpaidDeduction + pf;
    const preTaxNetSalary = grossSalary - preTaxDeductions;

    // ===== TAX CALCULATION BASED ON DATABASE =====
    let monthlyTax = 0;
    const annualIncome = preTaxNetSalary * 12;

    const [taxSlabs] = await db.promise().query(
      "SELECT min_income, max_income, rate FROM tax_rules WHERE year = ? ORDER BY min_income ASC",
      [year]
    );

    if (taxSlabs.length) {
      let tax = 0;
      for (let slab of taxSlabs) {
        if (annualIncome > slab.min_income) {
          const taxable = Math.min(
            annualIncome,
            slab.max_income === 99999999 ? annualIncome : slab.max_income
          ) - slab.min_income;
          if (taxable > 0) tax += (taxable * slab.rate) / 100;
        }
      }
      const cess = tax * 0.04; // 4% cess
      monthlyTax = Math.round((tax + cess) / 12);
    }

    // Total deductions now include tax
    const totalDeductions = preTaxDeductions + monthlyTax;

    // Net salary after all deductions
    const net_salary = Math.max(0, grossSalary - totalDeductions);
    const paid_date = new Date().toISOString().split('T')[0];

    // Prevent duplicate salary generation
    const [existing] = await db.promise().query(
      'SELECT id FROM salary WHERE staffId = ? AND month = ?',
      [staffId, monthStr]
    );
    if (existing.length > 0) {
      return { success: false, message: "Salary already generated for this month" };
    }

    // Insert into DB
    await db.promise().query(
      `INSERT INTO salary 
        (staffId, name, department, designation, month, grossSalary, net_salary, hra, da, deductions, basicPay, paid_date, status, unpaidDays, pf, tax)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        staffId,
        name,
        department,
        designation,
        monthStr,
        grossSalary,
        net_salary,
        hra,
        da,
        totalDeductions, // includes PF + unpaidDeduction + tax
        basic,
        paid_date,
        'Paid',
        unpaidDaysFinal,
        pf,
        monthlyTax
      ]
    );

    return {
      success: true,
      data: {
        staffId,
        name,
        department,
        designation,
        month: monthStr,
        basicPay: basic,
        hra,
        da,
        grossSalary,
        unpaidDeduction,
        pf,
        totalDeductions,
        net_salary,
        tax: monthlyTax,
        unpaidDays: unpaidDaysFinal,
        paidDate: paid_date
      }
    };

  } catch (err) {
    console.error("❌ Error generating salary:", err);
    return { success: false, message: err.message };
  }
}

module.exports = generateSalary;
