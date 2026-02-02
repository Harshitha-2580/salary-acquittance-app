const express = require("express");
const path = require("path");
const router = express.Router();
const db = require("../db");
const crypto = require("crypto");
const { sendPasswordSetupMail } = require("../mailer");
const fs = require('fs');
const PDFDocument = require('pdfkit');
const generateSalary = require('../utils/salaryGenerator');
const nodemailer = require('nodemailer');
// Helper to generate unique staffId
function generateStaffId() {
  return "S" + Date.now();
}

// --- Fetch base salary for a designation ---


// ✅ POST: Add new staff with passwordToken
router.post("/", (req, res) => {
  const {
    name, phone, email, designation, department, joiningDate,
    basicPay, bankAccount, bankName, ifsc
  } = req.body;

  const staffId = generateStaffId();
  const passwordToken = crypto.randomBytes(32).toString("hex");

  const query = `
    INSERT INTO staff (
      staffId, name, phone, email, designation, department, joiningDate,
      basicPay, bankAccount, bankName, ifsc, passwordToken
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  db.query(
    query,
    [staffId, name, phone, email, designation, department, joiningDate, basicPay, bankAccount, bankName, ifsc, passwordToken],
    (err) => {
      if (err) {
        console.error("Error inserting staff:", err);
        return res.status(500).send("Error inserting staff.");
      }

      const baseUrl = process.env.BASE_URL || "http://localhost:3000";
      sendPasswordSetupMail(email, staffId, passwordToken, baseUrl);
      res.redirect("/admin-home");
    }
  );
});



// GET: Fetch all staff
router.get("/all", (req, res) => {
  db.query("SELECT * FROM staff", (err, results) => {
    if (err) {
      console.error("Error fetching staff:", err);
      return res.status(500).send("Error fetching staff.");
    }
    res.json(results);
  });
});

// GET: Filtered staff list (staffId & name)
router.get("/list", (req, res) => {
  const { designation, department, joiningDate, active } = req.query;

  let sql = `SELECT staffId, name FROM staff WHERE 1=1`;
  const params = [];

  if (designation) {
    sql += ` AND designation = ?`;
    params.push(designation);
  }
  if (department) {
    sql += ` AND department = ?`;
    params.push(department);
  }
  if (joiningDate) {
    sql += ` AND joiningDate = ?`;
    params.push(joiningDate);
  }
  if (active === 'true') {
    sql += ` AND joiningDate IS NOT NULL`;
  }

  db.query(sql, params, (err, results) => {
    if (err) {
      console.error("Error fetching staff list:", err);
      return res.status(500).send("Error fetching staff list.");
    }
    res.json(results);
  });
});

// GET: Fetch specific employee details (excluding bank info)
router.get("/employee/:staffId", (req, res) => {
  const { staffId } = req.params;

  const sql = `
    SELECT staffId, name, phone, email, designation, department, joiningDate, status, basicPay
    FROM staff
    WHERE staffId = ?
  `;

  db.query(sql, [staffId], (err, results) => {
    if (err) {
      console.error("Error fetching staff details:", err);
      return res.status(500).send("Error fetching staff details.");
    }
    if (results.length === 0) {
      return res.status(404).send("Employee not found.");
    }
    res.json(results[0]);
  });
});

// GET: Edit employee view (fetch data)
router.get("/edit-employee/:staffId", async (req, res) => {
  const { staffId } = req.params;
  try {
    const [rows] = await db.promise().query(
      "SELECT staffId, name, phone, email, designation, department, joiningDate, basicPay FROM staff WHERE staffId = ?",
      [staffId]
    );
    if (rows.length === 0) return res.status(404).send("Employee not found");
    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).send("Server error");
  }
});

// ✅ PUT: Update employee details
router.put("/edit-employee/:staffId", async (req, res) => {
  const { staffId } = req.params;
  const { name, phone, email, designation, department, basicPay } = req.body;

  try {
    const [result] = await db.promise().query(
      `UPDATE staff
       SET name = ?, phone = ?, email = ?, designation = ?, department = ?, basicPay = ?
       WHERE staffId = ?`,
      [name, phone, email, designation, department, basicPay, staffId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).send("Employee not found or nothing to update");
    }

    res.send("Employee updated successfully");
  } catch (err) {
    console.error("Update error:", err);
    res.status(500).send("Error updating employee");
  }
});


router.get("/stats", (req, res) => {
  const statsQuery = `
    SELECT 
      (SELECT COUNT(*) FROM staff) AS total,
      (SELECT COUNT(*) FROM staff WHERE status = 'active') AS active,
      (SELECT COUNT(*) FROM staff WHERE status = 'relieved') AS relieved,
      (SELECT month FROM salary ORDER BY paid_date DESC LIMIT 1) AS lastSalaryMonth
  `;
  
  db.query(statsQuery, (err, results) => {
    if (err) {
      console.error("Stats fetch failed:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
    res.json(results[0]);
  });
});


router.post("/update-status", (req, res) => {
  const { staffId, status } = req.body;
  if (!staffId || !status) {
    return res.json({ success: false, message: "Employee ID and status required." });
  }

  const query = `UPDATE staff SET status = ? WHERE staffId = ?`;
  db.query(query, [status, staffId], (err, result) => {
    if (err) {
      console.error("Status update error:", err);
      return res.json({ success: false, message: "Error updating status." });
    }
    if (result.affectedRows === 0) {
      return res.json({ success: false, message: "No employee found with that ID." });
    }
    res.json({ success: true, message: "Status updated successfully." });
  });
});

const bcrypt = require("bcrypt");
const saltRounds = 10;

router.post("/set-password", (req, res) => {
  const { staffId, token, password } = req.body;

  // Step 1: Verify token from staff table
  const verifyQuery = `SELECT passwordToken FROM staff WHERE staffId = ?`;

  db.query(verifyQuery, [staffId], (err, results) => {
    if (err) {
      console.error("Error verifying token:", err);
      return res.status(500).send("Server error");
    }

    if (results.length === 0 || results[0].passwordToken !== token) {
      return res.status(400).send("Invalid token or staff ID");
    }

    // Step 2: Hash the password
    bcrypt.hash(password, saltRounds, (hashErr, hashedPassword) => {
      if (hashErr) {
        console.error("Error hashing password:", hashErr);
        return res.status(500).send("Error processing password");
      }

      // Step 3: Save hashed password to employeeAuth
      const insertAuthQuery = `
        INSERT INTO employeeAuth (id, password) 
        VALUES (?, ?) 
        ON DUPLICATE KEY UPDATE password = VALUES(password)
      `;

      db.query(insertAuthQuery, [staffId, hashedPassword], (err2) => {
        if (err2) {
          console.error("Error setting password:", err2);
          return res.status(500).send("Server error");
        }

        // Step 4: Clear token
        const clearTokenQuery = `UPDATE staff SET passwordToken = NULL WHERE staffId = ?`;
        db.query(clearTokenQuery, [staffId]);

        return res.send("Password set successfully!");
      });
    });
  });
});


router.get("/department-count", (req, res) => {
  const query = `SELECT department, COUNT(*) AS count FROM staff GROUP BY department`;
  db.query(query, (err, results) => {
    if (err) return res.status(500).json({ error: "Database error" });
    res.json(results);
  });
});

 

router.post("/employee-login", async (req, res) => {
  const { id, password } = req.body;

  try {
    const [rows] = await db.promise().query("SELECT password FROM employeeAuth WHERE id = ?", [id]);

    if (rows.length === 0) {
      return res.status(401).json({ message: "Invalid ID or Password" });
    }

    const storedPassword = rows[0].password;

    // If using bcrypt (recommended):
     const match = await bcrypt.compare(password, storedPassword);
    //const match = password === storedPassword; // For plain text (Not secure)

    if (match) {
      return res.json({ success: true });
    } else {
      return res.status(401).json({ message: "Invalid ID or Password" });
    }
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({ message: "Server error" });
  }
});



// 🟢 Get Dashboard Data


router.get("/dashboard-data", async (req, res) => {
  const staffId = req.query.staff_id;

  if (!staffId) {
    return res.status(400).json({ success: false, message: "Missing staff ID" });
  }

  try {
    // 🔹 Fetch staff details
    const [staffRows] = await db.promise().query(
      `SELECT staffId, name, department, designation, phone, email, bankAccount, bankName, joiningDate, basicPay
       FROM staff WHERE staffId = ?`,
      [staffId]
    );

    if (staffRows.length === 0) {
      return res.status(404).json({ success: false, message: "Staff not found" });
    }

    const staffDetails = staffRows[0];

    // 🔹 Fetch latest salary details
    const [latestSalaryRows] = await db.promise().query(
      `SELECT month, grossSalary, net_salary, hra, da, deductions, basicPay, paid_date, status
       FROM salary WHERE staffId = ?
       ORDER BY paid_date DESC LIMIT 1`,
      [staffId]
    );

    const latestSalary = latestSalaryRows[0] || null;

    // 🔹 Fetch recent 5 salary payments
    const [recentSalaries] = await db.promise().query(
      `SELECT month, net_salary, paid_date, status
       FROM salary WHERE staffId = ?
       ORDER BY paid_date DESC LIMIT 5`,
      [staffId]
    );

    // ✅ Send combined data
    res.json({
      success: true,
      staffDetails,
      latestSalary,
      recentSalaries
    });

  } catch (error) {
    console.error("❌ Error fetching dashboard data:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});




// ✅ Serve Staff Home Page
router.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'dashboard.html'));
});

router.post('/generate-payslip', async (req, res) => {
  const { staffId, month } = req.body;

  if (!staffId || !month) {
    return res.status(400).json({ error: "Missing staffId or month" });
  }

  try {
    const [[salaryData]] = await db.promise().query(
      'SELECT * FROM salary WHERE staffId = ? AND month = ?',
      [staffId, month]
    );

    if (!salaryData) {
      return res.status(404).json({ error: `❌ No salary data found for ${month}` });
    }

    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    const buffers = [];
    doc.on('data', buffers.push.bind(buffers));
    doc.on('end', () => {
      const pdfData = Buffer.concat(buffers);
      res.writeHead(200, {
        'Content-Length': Buffer.byteLength(pdfData),
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename=payslip_${month}.pdf`
      });
      res.end(pdfData);
    });

    const projectRoot = path.resolve(__dirname, "../..");
    const bgPath = path.join(projectRoot, "public/images/bg-faded.png");
    const logoPath = path.join(projectRoot, "public/images/logo.png");

    if (fs.existsSync(bgPath)) doc.image(bgPath, 100, 150, { width: 400, opacity: 0.1 });
    if (fs.existsSync(logoPath)) doc.image(logoPath, 50, 30, { width: 80 });

    doc.font("Helvetica-Bold").fontSize(20).fillColor("#007BFF").text("Narayana Engineering College", { align: "center" });
    doc.moveDown(0.2).fontSize(14).fillColor("black").text(`Payslip for ${month}`, { align: "center" }).moveDown();

   const startX = 60;
const startY = 140;
const colGap = 250;

doc.fontSize(12);
doc.text(`Staff ID: ${salaryData.staffId}`, startX, startY);
doc.text(`Name: ${salaryData.name || "N/A"}`, startX, startY + 20);
doc.text(`Department: ${salaryData.department || "N/A"}`, startX, startY + 40);
doc.text(`Designation: ${salaryData.designation || "N/A"}`, startX, startY + 60);
doc.text(`Month: ${month}`, startX, startY + 80);

// 🔹 Add blue line after Month
doc.moveTo(startX, startY + 105) // y-position just below Month
   .lineTo(doc.page.width - startX, startY + 105)
   .stroke("#007BFF");




    // Earnings & Deductions Columns
    const earnings = [
      ["Basic Pay", salaryData.basicPay],
      ["DA", salaryData.da],
      ["HRA", salaryData.hra],
      ["Special Allowance", salaryData.special_allowance || 0],
      ["Transport Allowance", salaryData.transport_allowance || 0],
      ["Medical Allowance", salaryData.medical_allowance || 0]
    ];

    const deductions = [
      ["PF", salaryData.pf || 0],
      ["ESI", salaryData.esi || 0],
      ["Professional Tax (PT)", salaryData.pt || 0],
      ["Income Tax (TDS)", salaryData.tds || salaryData.tax || 0],
      ["Other Deductions", salaryData.other_deductions || 0],
      ["Unpaid Leave Deduction", salaryData.unpaidDays ? (salaryData.deductions - (salaryData.pf||0) - (salaryData.esi||0) - (salaryData.pt||0) - (salaryData.tds||salaryData.tax||0) - (salaryData.other_deductions||0)) : 0]
    ];

    const tableStartY = startY + 120;
    doc.font("Helvetica-Bold").text("Earnings", startX, tableStartY);
    doc.text("Deductions", startX + colGap, tableStartY);

    doc.font("Helvetica");
    const rowHeight = 20;
    for (let i = 0; i < Math.max(earnings.length, deductions.length); i++) {
      const y = tableStartY + 20 + i * rowHeight;
      if (earnings[i]) doc.text(`${earnings[i][0]}: Rs. ${parseFloat(earnings[i][1]).toFixed(2)}`, startX, y);
      if (deductions[i]) doc.text(`${deductions[i][0]}: Rs. ${parseFloat(deductions[i][1]).toFixed(2)}`, startX + colGap, y);
    }

    // Gross, Total Deductions & Net Salary
    const bottomY = tableStartY + 20 + Math.max(earnings.length, deductions.length) * rowHeight + 30;
    doc.moveTo(startX, bottomY - 10).lineTo(doc.page.width - startX, bottomY - 10).stroke("#007BFF");

    doc.font("Helvetica-Bold").fontSize(12);
    doc.text(`Gross Salary: Rs. ${salaryData.grossSalary}`, startX, bottomY);
    doc.text(`Total Deductions: Rs. ${salaryData.deductions}`, startX, bottomY + 20);
    doc.text(`Net Salary: Rs. ${salaryData.net_salary}`, startX, bottomY + 40);

    doc.font("Helvetica").fontSize(12);
    doc.text("Authorized Signature", startX + colGap, bottomY + 60, { align: "right" });

    doc.end();

  } catch (err) {
    console.error("Payslip generation error:", err);
    res.status(500).json({ error: "Internal error generating payslip." });
  }
});

// GET /salary-history
router.get('/salary-history', async (req, res) => {
  try {
    const staffId = req.query.staff_id;
    if (!staffId) {
      return res.status(400).json({ success: false, message: "staff_id is required" });
    }

    const [rows] = await db.promise().query(
      `SELECT month,
              basicPay AS basic_pay,
              hra,
              da,
              deductions,
              net_salary AS net_pay,
              paid_date AS paid_on,
              unpaidDays AS unpaid_days
       FROM salary
       WHERE staffId = ?
       ORDER BY month DESC`,
      [staffId]
    );

    if (rows.length === 0) {
      return res.json({ success: false, message: "No salary history found" });
    }

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: err.message });
  }
});


//staff raise query
router.post('/raise-query', async (req, res) => {
  const { staff_id, email, message } = req.body;

  try {
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: 'harshitha.bheemireddy@gmail.com',
        pass: 'cchkucwknypcqwwm'
      }
    });

    const mailOptions = {
  from: 'harshitha.bheemireddy@gmail.com',  // Must match authenticated Gmail
  to: 'harshitha.bheemireddy@gmail.com',    // Or another admin email
  replyTo: email,                           // user's email from the form
  subject: `Query from ${staff_id}`,
  text: `Staff ID: ${staff_id}\nEmail: ${email}\n\nMessage:\n${message}`
};


    await transporter.sendMail(mailOptions);
    res.json({ success: true });
  } catch (err) {
    console.error("Email send error:", err);
    res.status(500).json({ success: false, error: "Email send failed" });
  }
});
// Route to get all pending leave requests for admin inbox
// Make sure dbConn or db is your promise-based MySQL connection
router.get('/leave-requests', (req, res) => {
  const query = `
    SELECT id, staffId, leaveType, fromDate, toDate, reason
    FROM leave_requests
    WHERE status = 'Pending'
    ORDER BY fromDate DESC
  `;

  db.query(query, (err, results) => {
    if (err) {
      console.error('DB error fetching leave requests:', err);
      return res.status(500).json({ success: false, message: 'Database error' });
    }
    res.json(results);
  });
});

router.post('/update-leave-status', async (req, res) => {
  try {
    const { id, status } = req.body;
    if (!id || !['Accepted', 'Declined'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid id or status' });
    }

    // Fetch the leave request details
    const [rows] = await db.promise().query(
      'SELECT staffId, leaveType, fromDate, toDate, daysTaken, leaveMonth, leaveYear FROM leave_requests WHERE id = ?',
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Leave request not found' });
    }

    const { staffId, leaveType, daysTaken, leaveMonth, leaveYear } = rows[0];
    const maxAllowed = leaveLimits[leaveType] || 0;

    if (status === 'Accepted') {
      // 1️⃣ Check how many of this leave type already accepted this month
      const [countRows] = await db.promise().query(
        `SELECT SUM(daysTaken) AS acceptedDays
         FROM leave_requests
         WHERE staffId = ? 
           AND leaveType = ? 
           AND leaveMonth = ? 
           AND leaveYear = ? 
           AND status = 'Accepted' 
           AND id != ?`,
        [staffId, leaveType, leaveMonth, leaveYear, id]
      );

      const alreadyAcceptedDays = countRows[0].acceptedDays || 0;

      // 2️⃣ Special handling for Paid leave (limit = 4 per month)
      if (leaveType === 'Paid') {
        const paidLimitPerMonth = 4;
        const newTotal = alreadyAcceptedDays + daysTaken;

        if (newTotal > paidLimitPerMonth) {
          // ❌ Instead of warning, auto-clear pending requests
          await db.promise().query(
            `DELETE FROM leave_requests 
             WHERE staffId = ? 
               AND leaveType = 'Paid' 
               AND leaveMonth = ? 
               AND leaveYear = ? 
               AND status = 'Pending'`,
            [staffId, leaveMonth, leaveYear]
          );

          return res.json({
            success: false,
            message: `Request exceeds Paid leave limit (${paidLimitPerMonth}). All pending Paid leave requests for staff ${staffId} cleared automatically.`
          });
        }

        // ✅ Accept this request
        await db.promise().query(
          `UPDATE leave_requests SET status = 'Accepted' WHERE id = ?`,
          [id]
        );

        // 3️⃣ Remove any other pending requests that cannot fit in remaining balance
        const remaining = paidLimitPerMonth - newTotal;
        await db.promise().query(
          `DELETE FROM leave_requests 
           WHERE staffId = ? 
             AND leaveType = 'Paid' 
             AND leaveMonth = ? 
             AND leaveYear = ? 
             AND status = 'Pending'
             AND daysTaken > ?`,
          [staffId, leaveMonth, leaveYear, remaining]
        );
      }

      // ✅ For other leave types, just respect monthly limit
      if (alreadyAcceptedDays + daysTaken > maxAllowed && leaveType !== 'Unpaid') {
        // Auto-clear pending requests of this leave type
        await db.promise().query(
          `DELETE FROM leave_requests 
           WHERE staffId = ? 
             AND leaveType = ? 
             AND leaveMonth = ? 
             AND leaveYear = ? 
             AND status = 'Pending'`,
          [staffId, leaveType, leaveMonth, leaveYear]
        );

        return res.json({
          success: false,
          message: `Exceeded monthly ${leaveType} limit (${maxAllowed}). Pending ${leaveType} requests cleared.`
        });
      }

      // Accept normally
      await db.promise().query(
        `UPDATE leave_requests SET status = 'Accepted' WHERE id = ?`,
        [id]
      );
    } else {
      // Declined case
      await db.promise().query(
        `UPDATE leave_requests SET status = 'Declined' WHERE id = ?`,
        [id]
      );
    }

    // 📧 Send Mail Notification
    const [staffRows] = await db.promise().query(
      `SELECT name, email FROM staff WHERE staffId = ?`,
      [staffId]
    );

    if (staffRows.length) {
      const { name, email } = staffRows[0];

      const nodemailer = require("nodemailer");
      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: {
          user: process.env.MAIL_USER,
          pass: process.env.MAIL_PASS,
        },
      });

      const mailOptions = {
        from: process.env.MAIL_USER,
        to: email,
        subject: `Leave Request ${status}`,
        html: `
          <p>Dear ${name},</p>
          <p>Your leave request from <b>${rows[0].fromDate}</b> to <b>${rows[0].toDate}</b> 
          (${rows[0].daysTaken} days, type: ${rows[0].leaveType}) has been 
          <b>${status}</b>.</p>
          <p>Regards,<br/>HR Team</p>
        `
      };

      transporter.sendMail(mailOptions, (err, info) => {
        if (err) {
          console.error(`❌ Failed to send leave status mail to ${email}:`, err);
        } else {
          console.log(`📩 Leave status mail sent to ${email}: ${info.response}`);
        }
      });
    }

    res.json({ success: true, message: `Leave ${status}` });

  } catch (err) {
    console.error('update-leave-status error:', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});

const leaveLimits = {
  Paid: 4,   // per month
  Unpaid: 999
};




router.post('/apply-leave', (req, res) => {
  const { staffId, leaveType, fromDate, toDate, reason, forceUnpaid } = req.body;

  if (!staffId || !leaveType || !fromDate || !toDate || !reason) {
    return res.status(400).json({ success: false, message: 'All fields are required' });
  }

  const start = new Date(fromDate);
  const end = new Date(toDate);
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);

  if (start.getMonth() !== end.getMonth() || start.getFullYear() !== end.getFullYear()) {
    return res.status(400).json({
      success: false,
      message: 'Leave must be within the same month.'
    });
  }

  const daysTaken = Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1;
  const leaveMonth = start.getMonth() + 1;
  const leaveYear = start.getFullYear();

  db.query(
    `SELECT COALESCE(SUM(daysTaken), 0) AS totalPaid
     FROM leave_requests
     WHERE staffId = ? 
       AND leaveType = 'Paid'
       AND leaveMonth = ?
       AND leaveYear = ?
       AND status = 'Accepted'`,
    [staffId, leaveMonth, leaveYear],
    (err, results) => {
      if (err) {
        console.error('DB Error:', err);
        return res.status(500).json({ success: false, message: 'Database error' });
      }

      const totalPaid = results[0].totalPaid;
      const paidLimit = leaveLimits.Paid;
      const remainingPaid = Math.max(0, paidLimit - totalPaid);

      // ✅ Step 1: Warn if split needed and not confirmed yet
      if (leaveType === 'Paid' && !forceUnpaid) {
        if (remainingPaid > 0 && daysTaken > remainingPaid) {
          const unpaidDays = daysTaken - remainingPaid;
          return res.json({
            success: false,
            requiresConfirmation: true,
            message: `Only ${remainingPaid} Paid leave(s) left. Convert remaining ${unpaidDays} day(s) to Unpaid?`
          });
        } else if (remainingPaid === 0) {
          return res.json({
            success: false,
            requiresConfirmation: true,
            message: `You have already used all ${paidLimit} Paid leave days. Apply as unpaid?`
          });
        }
      }

      // ✅ Step 2: If forceUnpaid is true and split is required
      if (forceUnpaid && leaveType === 'Paid' && remainingPaid > 0 && daysTaken > remainingPaid) {
        const unpaidDays = daysTaken - remainingPaid;

        // First insert the Paid portion
        const paidStart = new Date(fromDate);
        const paidEnd = new Date(paidStart);
        paidEnd.setDate(paidStart.getDate() + remainingPaid - 1);

        // Then insert the Unpaid portion
        const unpaidStart = new Date(paidEnd);
        unpaidStart.setDate(unpaidStart.getDate() + 1);
        const unpaidEnd = new Date(toDate);

        db.query(
          `INSERT INTO leave_requests 
           (staffId, leaveType, fromDate, toDate, reason, daysTaken, leaveMonth, leaveYear, status)
           VALUES (?, 'Paid', ?, ?, ?, ?, ?, ?, 'Pending')`,
          [staffId, paidStart, paidEnd, reason, remainingPaid, leaveMonth, leaveYear],
          (errPaid) => {
            if (errPaid) {
              console.error('Insert error (Paid part):', errPaid);
              return res.status(500).json({ success: false, message: 'Could not apply for Paid leave' });
            }

            db.query(
              `INSERT INTO leave_requests 
               (staffId, leaveType, fromDate, toDate, reason, daysTaken, leaveMonth, leaveYear, status)
               VALUES (?, 'Unpaid', ?, ?, ?, ?, ?, ?, 'Pending')`,
              [staffId, unpaidStart, unpaidEnd, reason, unpaidDays, leaveMonth, leaveYear],
              (errUnpaid) => {
                if (errUnpaid) {
                  console.error('Insert error (Unpaid part):', errUnpaid);
                  return res.status(500).json({ success: false, message: 'Could not apply for Unpaid leave' });
                }
                res.json({ success: true, message: 'Leave request (Paid + Unpaid) submitted' });
              }
            );
          }
        );
        return;
      }

      // ✅ Step 3: Normal insert if no split
      const finalLeaveType = (forceUnpaid && leaveType === 'Paid') ? 'Unpaid' : leaveType;
      db.query(
        `INSERT INTO leave_requests 
         (staffId, leaveType, fromDate, toDate, reason, daysTaken, leaveMonth, leaveYear, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending')`,
        [staffId, finalLeaveType, fromDate, toDate, reason, daysTaken, leaveMonth, leaveYear],
        (err2) => {
          if (err2) {
            console.error('Insert error:', err2);
            return res.status(500).json({ success: false, message: 'Could not apply for leave' });
          }
          res.json({ success: true, message: 'Leave request submitted' });
        }
      );
    }
  );
});





// View leave history for a staff member
router.get("/leave-history", async (req, res) => {
  const { staff_id } = req.query;

  if (!staff_id) return res.status(400).json({ error: "Missing staff_id" });

  try {
    const [rows] = await db.promise().query(
      "SELECT * FROM leave_requests WHERE staffId = ? ORDER BY requestDate DESC",
      [staff_id]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error("Fetching leave history failed:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});



// // Example: POST /generate-salary
router.post('/generate-salary', async (req, res) => {
  try {
    const { type, month, staffId, department, designation } = req.body;

    if (!type || !month) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const db = require('../db');
    const nodemailer = require("nodemailer");

    // Mail transporter
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.MAIL_USER,
        pass: process.env.MAIL_PASS,
      },
    });

    // ✅ Paid Date defaults to today
    const paidDate = new Date().toISOString().split("T")[0]; // YYYY-MM-DD

    let staffList = [];

    if (type === 'all') {
      [staffList] = await db.promise().query(
        'SELECT staffId, email, name FROM staff WHERE status = "active"'
      );
    } else if (type === 'filter') {
      let query = 'SELECT staffId, email, name FROM staff WHERE status = "active"';
      let params = [];

      if (staffId) {
        query += ' AND staffId = ?';
        params.push(staffId);
      }
      if (department) {
        query += ' AND department = ?';
        params.push(department);
      }
      if (designation) {
        query += ' AND designation = ?';
        params.push(designation);
      }

      [staffList] = await db.promise().query(query, params);
    }

    let count = 0;
    for (let staff of staffList) {
      // ✅ Call generator without paidDate
      const result = await generateSalary(staff.staffId, month);

      if (result.success) {
        count++;

        // Send email
        const mailOptions = {
          from: process.env.MAIL_USER,
          to: staff.email,
          subject: `Salary Credited for ${month}`,
          html: `
            <p>Dear ${staff.name},</p>
            <p>Your salary for <strong>${month}</strong> has been successfully credited.</p>
            <p><strong>Paid Date:</strong> ${paidDate}</p>
            <p>You can log in to your Salary Acquittance portal to download your payslip.</p>
            <br/>
            <p>Regards,<br/>Narayana Engineering College</p>
          `
        };

        transporter.sendMail(mailOptions, (err, info) => {
          if (err) {
            console.error(`❌ Failed to send mail to ${staff.email}:`, err);
          } else {
            console.log(`📩 Salary mail sent to ${staff.email}: ${info.response}`);
          }
        });
      }
    }

    res.json({ success: true, count });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message || 'Server error' });
  }
});

  
// 1. Get latest month
router.get("/latest-salary-month", (req, res) => {
  const query = `SELECT month AS latestMonth FROM salary ORDER BY month DESC LIMIT 1`;
  db.query(query, (err, results) => {
    if (err) {
      console.error("Error fetching latest salary month:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
    res.json(results[0] || { latestMonth: null });
  });
});

// 2. Get salary summary for a given month
router.get("/salary-summary/:monthYear", (req, res) => {
  const { monthYear } = req.params;
  const query = `
    SELECT 
      COALESCE(SUM(net_salary), 0) AS totalNetSalary,
      COALESCE(SUM(deductions), 0) AS totalDeductions,
      COUNT(DISTINCT staffId) AS employeeCount
    FROM salary
    WHERE month = ?
  `;
  db.query(query, [monthYear], (err, results) => {
    if (err) {
      console.error("Error fetching salary summary:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
    res.json(results[0]);
  });
});

// 3. Department count (unchanged)
router.get("/department-count", (req, res) => {
  const query = `
    SELECT department, COUNT(*) AS count
    FROM staff
    GROUP BY department
  `;
  db.query(query, (err, results) => {
    if (err) {
      console.error("Error fetching department data:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
    res.json(results);
  });
});

// In adminRoutes.js

router.get("/salary-distribution/:monthYear", (req, res) => {
  const { monthYear } = req.params;

  const query = `
    SELECT 
      COALESCE(SUM(net_salary), 0) AS totalNetSalary,
      COALESCE(SUM(deductions), 0) AS totalDeductions
    FROM salary
    WHERE month = ?
  `;

  db.query(query, [monthYear], (err, results) => {
    if (err) {
      console.error("Error fetching salary distribution:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
    res.json(results[0]);
  });
});




function formatMonthYear(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

// Unified route for both table and chart
router.get('/salary-summary/:year/:month', async (req, res) => {
  try {
    const { year, month } = req.params;
    const monthYear = formatMonthYear(year, month);

    // Salary details for table
    const [tableData] = await db.promise().query(`
      SELECT staff_id, staff_name, net_salary, deductions
      FROM salaries
      WHERE month = ?
    `, [monthYear]);

    // Totals for chart
    const [totalData] = await db.promise().query(`
      SELECT 
        SUM(net_salary) AS totalNet,
        SUM(deductions) AS totalDeductions
      FROM salaries
      WHERE month = ?
    `, [monthYear]);

    const totalNet = totalData[0].totalNet || 0;
    const totalDeductions = totalData[0].totalDeductions || 0;
    const totalSalary = totalNet + totalDeductions;

    res.json({
      table: tableData,
      chart: {
        totalNet,
        totalDeductions,
        netPercentage: totalSalary > 0 ? ((totalNet / totalSalary) * 100).toFixed(1) : 0,
        deductionsPercentage: totalSalary > 0 ? ((totalDeductions / totalSalary) * 100).toFixed(1) : 0
      }
    });
  } catch (err) {
    console.error('Error fetching salary summary:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// backend/routes/admin.js
router.get('/department-distribution/:monthYear', async (req, res) => {
  const { monthYear } = req.params;

  try {
    const [rows] = await db.query(
      `SELECT department, COALESCE(SUM(net_salary), 0) AS totalNetSalary
       FROM salary
       WHERE month = ?
       GROUP BY department`,
      [monthYear]
    );

    res.json(rows);
  } catch (err) {
    console.error("Error fetching department distribution:", err);
    res.status(500).json({ error: "Internal Server Error" });
  }
});


router.get("/top-performers", async (req, res) => {
  try {
    const { month, year } = req.query;
    if (!month || !year) return res.json({ success: false, message: "Month and year required" });

    const selectedMonth = parseInt(month);
    const selectedYear = parseInt(year);
    const daysInMonth = 31;

    // Get all staff joined <= selected month/year
    const [rows] = await db.promise().query(
      `
      SELECT s.staffId, s.name,
             s.joiningDate,
             COALESCE(SUM(DATEDIFF(l.toDate, l.fromDate) + 1), 0) AS leavesTaken
      FROM staff s
      LEFT JOIN leave_requests l
        ON s.staffId = l.staffId
       AND MONTH(l.fromDate) = ?
       AND YEAR(l.fromDate) = ?
      WHERE s.status = 'active'
        AND (YEAR(s.joiningDate) < ? OR (YEAR(s.joiningDate) = ? AND MONTH(s.joiningDate) <= ?))
      GROUP BY s.staffId, s.name, s.joiningDate;
      `,
      [selectedMonth, selectedYear, selectedYear, selectedYear, selectedMonth]
    );

    if (rows.length === 0) {
      return res.json({ success: false, message: "No employees are there for this month" });
    }

    const result = rows.map(r => {
      const performance = (((daysInMonth - r.leavesTaken) / daysInMonth) * 100).toFixed(2);
      return {
        staffId: r.staffId,
        name: r.name,
        leavesTaken: r.leavesTaken,
        performance: parseFloat(performance)
      };
    });

    // Sort by performance DESC, then name ASC
    result.sort((a, b) => b.performance - a.performance || a.name.localeCompare(b.name));

    // Top 5 only
    const topPerformers = result.slice(0, 5);

    res.json({ success: true, data: topPerformers, daysInMonth });
  } catch (err) {
    console.error("Error fetching top performers:", err);
    res.status(500).json({ success: false, message: "Server Error" });
  }
});

// Fetch acquittance data (JSON)
router.get("/salary-acquittance", async (req, res) => {
  const { month, year } = req.query;

  if (!month || !year) {
    return res.status(400).json({ error: "Month and Year required" });
  }

  try {
    // combine year + month to match your DB format
    const monthYear = `${year}-${month}`; // e.g. "2025-08"

    const [rows] = await db.promise().query(
      `SELECT staffId, name, basicPay, hra, da, 
              special_allowance, transport_allowance, medical_allowance,
              grossSalary, deductions, tax, pf, esi, pt, tds, other_deductions,
              net_salary
       FROM salary 
       WHERE month = ? AND status = 'Paid'`,
      [monthYear]
    );

    res.json(rows);
  } catch (err) {
    console.error("Error fetching acquittance:", err);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

const { Parser } = require("json2csv");

// Download CSV
router.get("/salary-acquittance/csv", async (req, res) => {
  const { month, year } = req.query;

  if (!month || !year) {
    return res.status(400).json({ error: "Month and Year required" });
  }

  try {
    const monthYear = `${year}-${month}`; // e.g. "2025-08"

    const [rows] = await db.promise().query(
      `SELECT staffId, name, basicPay, hra, da, 
              special_allowance, transport_allowance, medical_allowance,
              grossSalary, deductions, tax, pf, esi, pt, tds, other_deductions,
              net_salary
       FROM salary 
       WHERE month = ? AND status = 'Paid'`,
      [monthYear]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: "No records found" });
    }

    // ➕ Add blank Signature column to each row
    const rowsWithSignature = rows.map(r => ({ ...r, Signature: "" }));

    const fields = [
      "staffId",
      "name",
      "basicPay",
      "hra",
      "da",
      "special_allowance",
      "transport_allowance",
      "medical_allowance",
      "grossSalary",
      "deductions",
      "tax",
      "pf",
      "esi",
      "pt",
      "tds",
      "other_deductions",
      "net_salary",
      "Signature"   // ✅ extra column in Excel
    ];

    const parser = new Parser({ fields });
    const csv = parser.parse(rowsWithSignature);

    res.header("Content-Type", "text/csv");
    res.attachment(`Salary_Acquittance_${month}_${year}.csv`);
    return res.send(csv);
  } catch (err) {
    console.error("Error generating CSV:", err);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

// ================= Salary Structure Management (Admin only) =================

// List all component versions (history)
router.get('/salary-components/history', async (req, res) => {
  try {
    const [rows] = await db.promise().query(
      `SELECT id, component_name, type, value, is_percentage, base, effective_date, created_at
       FROM salary_components
       ORDER BY component_name ASC, effective_date DESC, id DESC`
    );
    res.json({ success: true, data: rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, message: 'Failed to fetch history' });
  }
});

// Get the active set for a given month (or latest if not provided)
router.get('/salary-components/active', async (req, res) => {
  try {
    const month = req.query.month || new Date().toISOString().slice(0, 7); // YYYY-MM
    const effectiveBound = `${month}-01`;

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

    res.json({ success: true, data: rows, month });
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, message: 'Failed to fetch active components' });
  }
});

// Create a new component version (with effective_date)
router.post('/salary-components', async (req, res) => {
  try {
    const { component_name, type, value, is_percentage, base, effective_date } = req.body;

    if (!component_name || !type || value === undefined || !effective_date) {
      return res.status(400).json({ success: false, message: 'component_name, type, value, effective_date are required' });
    }
    const isPct = is_percentage ? 1 : 0;
    const baseVal = base || (isPct ? 'basic' : 'fixed');

    await db.promise().query(
      `INSERT INTO salary_components (component_name, type, value, is_percentage, base, effective_date)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [component_name, type, value, isPct, baseVal, effective_date]
    );

    res.json({ success: true, message: 'Component version added' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, message: 'Failed to add component' });
  }
});

// Update an existing row (rarely needed; normally add new effective row)
router.put('/salary-components/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const { component_name, type, value, is_percentage, base, effective_date } = req.body;

    const fields = [];
    const params = [];

    if (component_name) { fields.push('component_name = ?'); params.push(component_name); }
    if (type)           { fields.push('type = ?');           params.push(type); }
    if (value !== undefined) { fields.push('value = ?'); params.push(value); }
    if (is_percentage !== undefined) { fields.push('is_percentage = ?'); params.push(is_percentage ? 1 : 0); }
    if (base)           { fields.push('base = ?');           params.push(base); }
    if (effective_date) { fields.push('effective_date = ?'); params.push(effective_date); }

    if (!fields.length) return res.status(400).json({ success: false, message: 'No updates provided' });

    params.push(id);

    const [result] = await db.promise().query(
      `UPDATE salary_components SET ${fields.join(', ')} WHERE id = ?`,
      params
    );

    if (!result.affectedRows) return res.status(404).json({ success: false, message: 'Component row not found' });

    res.json({ success: true, message: 'Component updated' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, message: 'Failed to update component' });
  }
});

const { sendResetPasswordMail } = require("../mailer");

// --- Forgot Password ---
router.post("/forgot-password", (req, res) => {
  const { id } = req.body; // matches your fetch {id: staffId}
  if (!id) return res.status(400).json({ success: false, message: "Staff ID required" });

  const query = "SELECT id, email FROM staff WHERE staffId = ? LIMIT 1";
  db.query(query, [id], (err, results) => {
    if (err) return res.status(500).json({ success: false, message: "Database error" });
    if (results.length === 0) return res.json({ success: false, message: "Employee not found" });

    const email = results[0].email;
    const token = crypto.randomBytes(32).toString("hex");

    // Save token in DB
    const updateQuery = "UPDATE staff SET passwordToken = ? WHERE staffId = ?";
    db.query(updateQuery, [token, id], (err) => {
      if (err) return res.status(500).json({ success: false, message: "Database error" });

      sendResetPasswordMail(email, id, token);
      res.json({ success: true, message: "Reset link sent to your email." });
    });
  });
});
router.post("/reset-password", async (req, res) => {
  const { staffId, token, password } = req.body;

  if (!staffId || !token || !password) {
    return res.status(400).json({ success: false, message: "All fields are required." });
  }

  // 1️⃣ Check if staff exists and token matches
  const checkQuery = "SELECT id FROM staff WHERE staffId = ? AND passwordToken = ? LIMIT 1";
  db.query(checkQuery, [staffId, token], async (err, results) => {
    if (err) return res.status(500).json({ success: false, message: "Database error" });

    if (results.length === 0) {
      return res.status(400).json({ success: false, message: "Invalid or expired token" });
    }

    try {
      // 2️⃣ Hash the new password
      const hashedPassword = await bcrypt.hash(password, 10);

      // 3️⃣ Update employeeAuth with the new password
      const updateAuthQuery = "UPDATE employeeAuth SET password = ? WHERE id = ?";
      db.query(updateAuthQuery, [hashedPassword, staffId], (err) => {
        if (err) return res.status(500).json({ success: false, message: "Error updating password" });

        // 4️⃣ Expire token and mark password as set in staff table
        const expireTokenQuery = "UPDATE staff SET passwordToken = NULL, passwordSet = 1 WHERE staffId = ?";
        db.query(expireTokenQuery, [staffId], (err) => {
          if (err) return res.status(500).json({ success: false, message: "Error updating staff table" });

          // 5️⃣ Success response
          return res.json({ success: true, message: "Password updated successfully!" });
        });
      });

    } catch (hashErr) {
      return res.status(500).json({ success: false, message: "Server error" });
    }
  });
});


module.exports = router;






