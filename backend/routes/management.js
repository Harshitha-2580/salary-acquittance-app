// routes/management.js

const express = require('express');
const router = express.Router();
const db = require('../db');  // DB connection

// CSV Download - full staff + salary details
const { Parser } = require('json2csv');

router.get('/staff-summary/csv', (req, res) => {
  const query = `
    SELECT 
      s.staffId,
      s.name,
      s.department,
      s.designation,
      s.status,
      sa.month,
      sa.basicPay,
      sa.hra,
      sa.da,
      sa.deductions,
      sa.grossSalary,
      sa.net_salary,
      sa.paid_date
    FROM staff s
    JOIN salary sa ON s.staffId = sa.staffId
    ORDER BY sa.month DESC
  `;

  db.query(query, (err, results) => {
    if (err) {
      console.error("❌ Error generating CSV:", err);
      return res.status(500).json({ error: "Failed to generate CSV" });
    }

    if (!results || results.length === 0) {
      return res.status(404).json({ message: "No data found" });
    }

    try {
      const json2csvParser = new Parser();
      const csv = json2csvParser.parse(results);

      res.header('Content-Type', 'text/csv');
      res.attachment('staff_summary.csv');
      res.send(csv);
    } catch (csvErr) {
      console.error("❌ CSV parse error:", csvErr);
      res.status(500).json({ error: "Failed to parse CSV" });
    }
  });
});


// Login route
router.post('/login', (req, res) => {
  const { username, password } = req.body;

  db.query(
    'SELECT * FROM management_login WHERE username = ? AND password = ?',
    [username, password],
    (err, loginRows) => {
      if (err) {
        console.error('Login query error:', err);
        return res.status(500).json({ success: false, message: 'Server error' });
      }

      if (loginRows.length === 0) {
        return res.status(401).json({ success: false, message: 'Invalid credentials' });
      }

      const manager_id = loginRows[0].manager_id;

      db.query(
        'SELECT * FROM management WHERE id = ?',
        [manager_id],
        (err, managerRows) => {
          if (err) {
            console.error('Manager detail query error:', err);
            return res.status(500).json({ success: false, message: 'Server error' });
          }

          if (managerRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Manager details not found' });
          }

          return res.json({ success: true, manager: managerRows[0] });
        }
      );
    }
  );
});

// Fetch manager info for dashboard
router.get('/get-info/:id', async (req, res) => {
  const managerId = req.params.id;

  try {
    const [rows] = await pool.query(
      'SELECT * FROM management WHERE id = ?',
      [managerId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Manager not found' });
    }

    res.json({ success: true, manager: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Database error' });
  }
});

// GET: Staff statistics

router.get('/stats', async (req, res) => {
  try {
    const [[{ total }]] = await db.promise().query('SELECT COUNT(*) AS total FROM staff');
    const [[{ active }]] = await db.promise().query('SELECT COUNT(*) AS active FROM staff WHERE status = "active"');
    const [[{ relieved }]] = await db.promise().query('SELECT COUNT(*) AS relieved FROM staff WHERE status = "relieved"');
    const [[{ lastMonth }]] = await db.promise().query('SELECT MAX(month) AS lastMonth FROM salary');

    res.json({
      success: true,
      total_staff: total,
      active_staff: active,
      relieved_staff: relieved,
      last_cycle: lastMonth || "N/A"
    });
  } catch (err) {
    console.error("❌ Error fetching management stats:", err);
    res.json({ success: false, message: "Failed to fetch stats" });
  }
});




// GET /managers/staff-summary
router.get('/staff-summary', (req, res) => {
  const { status, month, from, to } = req.query;

  let query = `
    SELECT 
      s.staffId,
      s.name,
      s.status,
      sa.basicPay,
      sa.hra,
      sa.da,
      sa.special_allowance,
      sa.transport_allowance,
      sa.medical_allowance,
      sa.grossSalary,
      sa.deductions,
      sa.tax,
      sa.pf,
      sa.esi,
      sa.pt,
      sa.tds,
      sa.other_deductions,
      sa.net_salary,
      sa.month,
      sa.paid_date
    FROM staff s
    JOIN salary sa ON s.staffId = sa.staffId
    WHERE 1=1
  `;

  const params = [];

  if (status) {
    query += ` AND s.status = ?`;
    params.push(status);
  }

  if (month) {
    query += ` AND sa.month = ?`;
    params.push(month);
  }

  if (from && to) {
    query += ` AND sa.paid_date BETWEEN ? AND ?`;
    params.push(from, to);
  }

  // Removed LIMIT 10 so all matching rows are returned
  query += ` ORDER BY sa.month DESC`;

  db.query(query, params, (err, results) => {
    if (err) {
      console.error("❌ Error fetching staff summary:", err);
      return res.status(500).json({ error: "Failed to fetch staff summary" });
    }
    res.json(results);
  });
});







// GET: Salary history for a specific staff member
router.get('/salary-history/:staff_id', async (req, res) => {
  const { staff_id } = req.params;
  try {
    const [rows] = await pool.query(`
      SELECT salary_month, basic_pay, hra, da, deductions, net_salary
      FROM salary_transactions
      WHERE staff_id = ?
      ORDER BY salary_month DESC
      LIMIT 6
    `, [staff_id]);

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error("Error fetching salary history:", err);
    res.status(500).json({ success: false, message: "Failed to fetch salary history" });
  }
});

// GET /managers/months - return list of unique months
router.get('/months', (req, res) => {
  const query = `SELECT DISTINCT month FROM salary ORDER BY month DESC`;
  db.query(query, (err, results) => {
    if (err) {
      console.error("Error fetching months:", err);
      return res.status(500).json([]);
    }
    res.json(results);
  });
});


// routes/management.js

// 

// routes/management.js

router.get('/staff-analytics/:staffId', (req, res) => {
  const staffId = req.params.staffId;

  console.log(`Fetching analytics for staffId: ${staffId}`);

  const staffQuery = `
    SELECT staffId, name, department, designation, status,phone,email
    FROM staff
    WHERE staffId = ?
  `;

  const salaryQuery = `
    SELECT s.month, s.basicPay, s.hra, s.da, s.deductions, 
           s.grossSalary, s.net_salary, s.paid_date
    FROM salary s
    INNER JOIN staff st 
      ON s.staffId = st.staffId OR s.staffId = st.id
    WHERE st.staffId = ? OR st.id = ?
    ORDER BY s.month ASC
  `;

  db.query(staffQuery, [staffId], (err, staffResults) => {
    if (err) {
      console.error("Error fetching staff:", err);
      return res.status(500).json({ error: "Failed to fetch staff details" });
    }

    if (!staffResults.length) {
      return res.status(404).json({ error: "Staff not found" });
    }

    db.query(salaryQuery, [staffId, staffId], (err, salaryResults) => {
      if (err) {
        console.error("Error fetching salary history:", err);
        return res.status(500).json({ error: "Failed to fetch salary history" });
      }

      console.log(`Salary history count for staffId ${staffId}:`, salaryResults.length);
      res.json({
        staff: staffResults[0],
        salaryHistory: salaryResults
      });
    });
  });
});



// GET: Leave history for a staff member (with optional month/year filters)
router.get("/staff-leave-history/:staffId", (req, res) => {
  const staffId = req.params.staffId;
  let { month, year } = req.query;

  // Default to current month/year if not provided
  const today = new Date();
  month = month ? parseInt(month, 10) : today.getMonth() + 1; // JS months are 0-indexed
  year = year ? parseInt(year, 10) : today.getFullYear();

  const query = `
    SELECT 
      id, 
      DATE_FORMAT(fromDate, '%d-%m-%Y') AS fromDate, 
      DATE_FORMAT(toDate, '%d-%m-%Y') AS toDate, 
      leaveType, 
      status
    FROM leave_requests
    WHERE staffId = ?
      AND MONTH(fromDate) = ?
      AND YEAR(fromDate) = ?
    ORDER BY fromDate DESC
  `;

  db.query(query, [staffId, month, year], (err, results) => {
    if (err) {
      console.error("Error fetching leave history:", err);
      return res.status(500).json({ error: "Database error" });
    }
    res.json(results);
  });
});



// GET /managers/staff-attendance-summary/:staffId?month=&year=
router.get("/staff-attendance-summary/:staffId", (req, res) => {
  const { staffId } = req.params;
  let { month, year } = req.query;

  if (!staffId) {
    return res.status(400).json({ error: "Staff ID is required" });
  }

  const today = new Date();
  month = month ? parseInt(month, 10) : today.getMonth() + 1;
  year = year ? parseInt(year, 10) : today.getFullYear();

  // Calculate total working days dynamically
  function getWorkingDays(year, month) {
    const totalDays = new Date(year, month, 0).getDate(); // total days in month
    let sundays = 0;
    for (let day = 1; day <= totalDays; day++) {
      const date = new Date(year, month - 1, day); // JS months are 0-indexed
      if (date.getDay() === 0) sundays++; // 0 = Sunday
    }
    return totalDays - sundays;
  }

  const totalWorkingDays = getWorkingDays(year, month);

  // Query leave_requests table
  const sql = `
    SELECT leaveType, SUM(daysTaken) as totalDays
    FROM leave_requests
    WHERE staffId = ? AND leaveMonth = ? AND leaveYear = ? AND status = 'Accepted'
    GROUP BY leaveType
  `;

  db.query(sql, [staffId, month, year], (err, results) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: "Database error" });
    }

    let paidLeaves = 0;
    let unpaidLeaves = 0;

    results.forEach(row => {
      if (row.leaveType === "Paid") paidLeaves = row.totalDays;
      if (row.leaveType === "Unpaid") unpaidLeaves = row.totalDays;
    });

    const workedDays = totalWorkingDays - paidLeaves - unpaidLeaves;

    res.json({
      totalDays: totalWorkingDays,
      workedDays: workedDays,
      paidLeaves: paidLeaves,
      unpaidLeaves: unpaidLeaves
    });
  });
});




module.exports = router;
