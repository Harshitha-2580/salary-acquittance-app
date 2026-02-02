const express = require("express");
const router = express.Router();
const db = require("../db");

// In-memory user session state (for context)
const userState = {};

// Helper functions

// Get highest salary
async function getHighestSalary(staffId) {
  const [rows] = await db
    .promise()
    .query("SELECT * FROM salary WHERE staffId = ? ORDER BY net_salary DESC LIMIT 1", [staffId]);
  return rows[0];
}

// Get least salary
async function getLeastSalary(staffId) {
  const [rows] = await db
    .promise()
    .query("SELECT * FROM salary WHERE staffId = ? ORDER BY net_salary ASC LIMIT 1", [staffId]);
  return rows[0];
}

async function getSalaryByMonth(staffId, month) {
  const [rows] = await db
    .promise()
    .query("SELECT * FROM salary WHERE staffId = ? AND month = ?", [staffId, month]);
  return rows[0];
}

async function getSalaryByYear(staffId, year) {
  const [rows] = await db
    .promise()
    .query("SELECT * FROM salary WHERE staffId = ? AND month LIKE ? ORDER BY month ASC", [
      staffId,
      `${year}-%`,
    ]);
  return rows;
}

async function getLastSalary(staffId) {
  const [rows] = await db
    .promise()
    .query("SELECT * FROM salary WHERE staffId = ? ORDER BY paid_date DESC LIMIT 1", [staffId]);
  return rows[0];
}

async function getStaffInfo(staffId) {
  const [rows] = await db.promise().query("SELECT * FROM staff WHERE staffId = ?", [staffId]);
  return rows[0];
}

async function getRecentLeaves(staffId, limit = 3) {
  const [rows] = await db
    .promise()
    .query("SELECT * FROM leave_requests WHERE staffId = ? ORDER BY requestDate DESC LIMIT ?", [
      staffId,
      limit,
    ]);
  return rows;
}

function monthNameToNumber(monthName) {
  const map = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12"
  };
  return map[monthName.substring(0, 3).toLowerCase()];
}

// Main chat endpoint
router.post("/chat", async (req, res) => {
  try {
    const { staff_id, message } = req.body;
    if (!staff_id || !message) return res.json({ reply: "Please provide staff ID and message." });

    if (!userState[staff_id]) userState[staff_id] = { lastIntent: null, lastMonth: null };

    const msg = message.toLowerCase();
    let reply = "";

    const staffInfo = await getStaffInfo(staff_id);
    if (!staffInfo) return res.json({ reply: "Staff record not found." });

    const lastSalary = await getLastSalary(staff_id);
    

    // ===== Salary for specific month =====
    const monthMatch = msg.match(/(\bjan(?:uary)?|\bfeb(?:ruary)?|\bmar(?:ch)?|\bapr(?:il)?|\bmay|\bjun(?:e)?|\bjul(?:y)?|\baug(?:ust)?|\bsep(?:tember)?|\boct(?:ober)?|\bnov(?:ember)?|\bdec(?:ember)?)[\s-]?(\d{4})/);
    if (monthMatch) {
      const monthKey = `${monthMatch[2]}-${monthNameToNumber(monthMatch[1])}`;
      const salary = await getSalaryByMonth(staff_id, monthKey);
      if (salary) {
        reply = `Your salary for ${monthKey} was ₹${salary.net_salary}, paid on ${new Date(
          salary.paid_date
        ).toDateString()}.`;
      } else {
        reply = `No salary record found for ${monthKey}.`;
        userState[staff_id].lastMonth = monthKey; // store for follow-up
      }
      userState[staff_id].lastIntent = "salary";
    }

        // ===== 0️⃣ Highest / Least Salary (priority) =====
    else if (msg.includes("highest salary") || msg.includes("max salary")) {
      const highest = await getHighestSalary(staff_id);
      reply = highest
        ? `Your highest salary was ₹${highest.net_salary} for ${highest.month}, paid on ${new Date(
            highest.paid_date
          ).toDateString()}.`
        : "No salary records found.";
    } else if (msg.includes("least salary") || msg.includes("minimum salary")) {
      const least = await getLeastSalary(staff_id);
      reply = least
        ? `Your least salary was ₹${least.net_salary} for ${least.month}, paid on ${new Date(
            least.paid_date
          ).toDateString()}.`
        : "No salary records found.";
    } 

    // ===== Salary for year / history =====
    else if (/salary.*(202\d)/.test(msg) || msg.includes("salary history") || msg.includes("past salary")) {
      const yearMatch = msg.match(/(202\d)/);
      const year = yearMatch ? yearMatch[1] : new Date().getFullYear();
      const salaries = await getSalaryByYear(staff_id, year);
      if (salaries.length === 0) reply = `No salary records found for ${year}.`;
      else {
        reply = `📆 Salary records for ${year}:\n`;
        salaries.forEach((s) => {
          reply += `${s.month}: ₹${s.net_salary}, Status: ${s.status}\n`;
        });
      }
      userState[staff_id].lastIntent = "salary";
    }
    // ===== Last salary =====
    else if (msg.includes("last paid") || msg.includes("recent salary")) {
      if (lastSalary) {
        reply = `Your most recent salary was ₹${lastSalary.net_salary} paid on ${new Date(
          lastSalary.paid_date
        ).toDateString()}.`;
      } else reply = "No salary record found.";
      userState[staff_id].lastIntent = "salary";
    }
    // ===== Department =====
    else if (msg.includes("department")) {
      reply = `You are in the ${staffInfo.department} department.`;
      userState[staff_id].lastIntent = "department";
    }
    // ===== Designation =====
    else if (msg.includes("designation") || msg.includes("role")) {
      reply = `Your designation is ${staffInfo.designation}.`;
      userState[staff_id].lastIntent = "designation";
    }
    // ===== Name =====
    else if (msg.includes("name")) {
      reply = `Your name in our records is ${staffInfo.name}.`;
      userState[staff_id].lastIntent = "name";
    }
    // ===== Leave =====
    else if (msg.includes("leave")) {
      const leaves = await getRecentLeaves(staff_id);
      if (leaves.length === 0) reply = "No leave records found.";
      else {
        reply = "Recent leave requests:\n";
        leaves.forEach((l) => {
          reply += `${l.leaveType} from ${l.fromDate.toISOString().split("T")[0]} to ${l.toDate
            .toISOString()
            .split("T")[0]} - Status: ${l.status}\n`;
        });
      }
      userState[staff_id].lastIntent = "leave";
    }
    // ===== Follow-up for missing salary =====
    else if (msg.includes("reason") && userState[staff_id].lastIntent === "salary" && userState[staff_id].lastMonth) {
      reply = `It seems your salary for ${userState[staff_id].lastMonth} hasn't been recorded yet. Please check with HR for details.`;
      userState[staff_id].lastMonth = null;
    }

    // ===== Greetings (after other intents) =====
    else if (/(hi|hello|hey|good morning)/.test(msg)) {
      reply = `Hello ${staffInfo.name}! How can I assist you today?`;
      userState[staff_id].lastIntent = "greeting";
    }
    // ===== Fallback =====
    else {
      reply =
        "Sorry, I couldn't understand your request. You can ask about your salary (specific month, year, or history), department, designation, name, or leave.";
    }

    res.json({ reply });
  } catch (err) {
    console.error("Chatbot error:", err);
    res.json({ reply: "Oops! Something went wrong." });
  }
});

module.exports = router;






// const express = require("express");
// const router = express.Router();
// const db = require("../db");

// // In-memory user session state (for context)
// const userState = {};

// // Helper to fetch salary for a specific month
// async function getSalaryByMonth(staffId, month) {
//   const [rows] = await db
//     .promise()
//     .query("SELECT * FROM salary WHERE staffId = ? AND month = ?", [staffId, month]);
//   return rows[0];
// }

// // Helper to fetch salary for a year
// async function getSalaryByYear(staffId, year) {
//   const [rows] = await db
//     .promise()
//     .query("SELECT * FROM salary WHERE staffId = ? AND month LIKE ? ORDER BY month ASC", [
//       staffId,
//       `${year}-%`,
//     ]);
//   return rows;
// }

// // Helper to fetch last salary
// async function getLastSalary(staffId) {
//   const [rows] = await db
//     .promise()
//     .query("SELECT * FROM salary WHERE staffId = ? ORDER BY paid_date DESC LIMIT 1", [staffId]);
//   return rows[0];
// }

// // Helper to fetch staff info
// async function getStaffInfo(staffId) {
//   const [rows] = await db.promise().query("SELECT * FROM staff WHERE staffId = ?", [staffId]);
//   return rows[0];
// }

// // Helper to fetch recent leaves
// async function getRecentLeaves(staffId, limit = 3) {
//   const [rows] = await db
//     .promise()
//     .query("SELECT * FROM leave_requests WHERE staffId = ? ORDER BY requestDate DESC LIMIT ?", [
//       staffId,
//       limit,
//     ]);
//   return rows;
// }

// // Convert month name to number
// function monthNameToNumber(monthName) {
//   const map = {
//     jan: "01",
//     feb: "02",
//     mar: "03",
//     apr: "04",
//     may: "05",
//     jun: "06",
//     jul: "07",
//     aug: "08",
//     sep: "09",
//     oct: "10",
//     nov: "11",
//     dec: "12",
//   };
//   return map[monthName.substring(0, 3).toLowerCase()];
// }

// // Main chat endpoint
// router.post("/chat", async (req, res) => {
//   try {
//     const { staff_id, message } = req.body;
//     if (!staff_id || !message) return res.json({ reply: "Please provide staff ID and message." });

//     if (!userState[staff_id]) userState[staff_id] = { lastIntent: null };

//     const msg = message.toLowerCase();
//     let reply = "";

//     const staffInfo = await getStaffInfo(staff_id);
//     if (!staffInfo) return res.json({ reply: "Staff record not found." });

//     const lastSalary = await getLastSalary(staff_id);

//     // ===== 1️⃣ Salary for specific month =====
//     const monthRegex = /(\bjan(?:uary)?|\bfeb(?:ruary)?|\bmar(?:ch)?|\bapr(?:il)?|\bmay|\bjun(?:e)?|\bjul(?:y)?|\baug(?:ust)?|\bsep(?:tember)?|\boct(?:ober)?|\bnov(?:ember)?|\bdec(?:ember)?)[\s-]?(\d{4})/;
//     if (monthRegex.test(msg)) {
//       const match = msg.match(monthRegex);
//       const monthKey = `${match[2]}-${monthNameToNumber(match[1])}`;
//       const salary = await getSalaryByMonth(staff_id, monthKey);
//       if (salary) {
//         reply = `Your salary for ${monthKey} was ₹${salary.net_salary}, paid on ${new Date(
//           salary.paid_date
//         ).toDateString()}.`;
//       } else {
//         reply = `No salary record found for ${monthKey}.`;
//       }
//       userState[staff_id].lastIntent = "salary";
//     }
//     // ===== 2️⃣ Salary for year or "complete salary history" =====
//     else if (/salary.*(202\d)/.test(msg) || msg.includes("salary history") || msg.includes("complete salary")) {
//       let yearMatch = msg.match(/(202\d)/);
//       let year = yearMatch ? yearMatch[1] : new Date().getFullYear();
//       const salaries = await getSalaryByYear(staff_id, year);
//       if (salaries.length === 0) {
//         reply = `No salary records found for ${year}.`;
//       } else {
//         reply = `📆 Salary records for ${year}:\n`;
//         salaries.forEach((s) => {
//           reply += `${s.month}: ₹${s.net_salary}, Status: ${s.status}\n`;
//         });
//       }
//       userState[staff_id].lastIntent = "salary";
//     }
//     // ===== 3️⃣ Last salary =====
//     else if (msg.includes("last paid") || msg.includes("recent salary")) {
//       if (lastSalary) {
//         reply = `Your most recent salary was ₹${lastSalary.net_salary} paid on ${new Date(
//           lastSalary.paid_date
//         ).toDateString()}.`;
//       } else {
//         reply = "No salary record found.";
//       }
//       userState[staff_id].lastIntent = "salary";
//     }
//     // ===== 4️⃣ Department =====
//     else if (msg.includes("department")) {
//       reply = `You are in the ${staffInfo.department} department.`;
//       userState[staff_id].lastIntent = "department";
//     }
//     // ===== 5️⃣ Designation / role =====
//     else if (msg.includes("designation") || msg.includes("role")) {
//       reply = `Your designation is ${staffInfo.designation}.`;
//       userState[staff_id].lastIntent = "designation";
//     }
//     // ===== 6️⃣ Name =====
//     else if (msg.includes("name")) {
//       reply = `Your name in our records is ${staffInfo.name}.`;
//       userState[staff_id].lastIntent = "name";
//     }
//     // ===== 7️⃣ Leave =====
//     else if (msg.includes("leave")) {
//       const leaves = await getRecentLeaves(staff_id);
//       if (leaves.length === 0) reply = "No leave records found.";
//       else {
//         reply = "Recent leave requests:\n";
//         leaves.forEach((l) => {
//           reply += `${l.leaveType} from ${l.fromDate.toISOString().split("T")[0]} to ${l.toDate
//             .toISOString()
//             .split("T")[0]} - Status: ${l.status}\n`;
//         });
//       }
//       userState[staff_id].lastIntent = "leave";
//     }
//     // ===== 8️⃣ Greetings =====
//     else if (/(hi|hello|hey|good morning)/.test(msg)) {
//       reply = `Hello ${staffInfo.name}! How can I assist you today?`;
//       userState[staff_id].lastIntent = "greeting";
//     }
//     // Follow-up reason for missing salary
//     else if (userState[staff_id].lastIntent === "salary" && /(why|reason|not paid)/.test(msg)) {
//       reply = "It seems your salary for that month hasn't been recorded yet. Please check with HR for details.";
//     }

//     // ===== 9️⃣ Fallback =====
//     else {
//       // Follow-up handling
//       if (userState[staff_id].lastIntent === "salary") {
//         reply = `You can ask about salary (specific month, year, or history).`;
//       } else if (userState[staff_id].lastIntent === "leave") {
//         reply = `You can ask about your recent leave requests.`;
//       } else {
//         reply =
//           "Sorry, I couldn't understand your request. You can ask about your salary, department, designation, or leave.";
//       }
//     }

//     res.json({ reply });
//   } catch (err) {
//     console.error("Chatbot error:", err);
//     res.json({ reply: "Oops! Something went wrong." });
//   }
// });

// module.exports = router;





