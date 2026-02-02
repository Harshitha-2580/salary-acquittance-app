// backend/routes/staffChat.js
const express = require("express");
const fetch = require("node-fetch");
const db = require("../db"); // your MySQL connection
const router = express.Router();
const dbPromise = db.promise(); // wrap for promise queries


const sessionMemory = Object.create(null);
// structure per staff_id:
// { lastIntent, lastOutcome, lastArgs: {}, pendingAction: null|"offer_raise_query" }

const RAISE_QUERY_URL = "/staff/rise-query-page.html"; // adjust if your path differs

function remember(staffId, patch) {
  if (!sessionMemory[staffId]) sessionMemory[staffId] = {};
  Object.assign(sessionMemory[staffId], patch);
}
// ---------------- Helper: Dates & Parsing ----------------

// Convert month name or number + year → numeric month and full year
function getMonthYear(month, year) {
  if (!month || !year) return null;

  // numeric month like "08" or "8"
  if (/^\d{1,2}$/.test(String(month))) {
    return {
      monthNum: String(month).padStart(2, "0"),
      year: parseInt(year, 10),
    };
  }

  // month name like "August"
  const d = new Date(`${month} 1, ${year}`);
  if (isNaN(d)) return null;
  return { monthNum: String(d.getMonth() + 1).padStart(2, "0"), year: d.getFullYear() };
}

// Last month
function lastMonthYear() {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  return { monthNum: String(d.getMonth() + 1).padStart(2, "0"), year: d.getFullYear() };
}

// This month
function thisMonthYear() {
  const d = new Date();
  return { monthNum: String(d.getMonth() + 1).padStart(2, "0"), year: d.getFullYear() };
}

// Format date YYYY-MM-DD
function fmt(date) {
  if (!date) return "";
  const d = new Date(date);
  if (isNaN(d)) return "";
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

// Month name/number → "YYYY-MM"
function toMonthKey(month, year) {
  const my = getMonthYear(month, year);
  return my ? `${my.year}-${my.monthNum}` : null;
}

// If input is "YYYY-MM" or any date → "YYYY-MM"
function toMonthKeyFromDateish(s) {
  if (!s) return null;
  if (/^\d{4}-\d{2}$/.test(s)) return s;            // "2025-05"
  if (/^\d{4}\/\d{2}$/.test(s)) return s.replace("/", "-");
  const d = new Date(String(s).replace(/-/g, "/")); // tolerate 2025-05-20, 05/20/2025
  if (isNaN(d)) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function extractSingleMonthYear(message) {
  // Support full + short month names
  const monthRegex = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
  const yearRegex = /\b(20\d{2})\b/;

  const monthMatch = message.match(monthRegex);
  const yearMatch = message.match(yearRegex);

  if (monthMatch) {
    const monthName = monthMatch[0];
    const monthNum = new Date(Date.parse(monthName + " 1, 2000")).getMonth() + 1;

    return {
      monthNum: String(monthNum).padStart(2, "0"), // ✅ always "01".."12"
      monthName,
      year: yearMatch ? parseInt(yearMatch[0]) : null
    };
  }
  return null;
}



// Extract month range from free text → {fromKey, toKey} | null
function extractMonthRange(message) {
  // Support both "Jan" and "January"
  const monthRegex = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/ig;
  const yearRegex = /\b(20\d{2})\b/g;

  const months = [...message.matchAll(monthRegex)];
  const years = [...message.matchAll(yearRegex)].map(m => parseInt(m[0]));

  if (months.length >= 2) {
    const fromMonth = months[0][0];
    const toMonth = months[1][0];

    const fromMonthNum = new Date(Date.parse(fromMonth + " 1, 2000")).getMonth() + 1;
    const toMonthNum = new Date(Date.parse(toMonth + " 1, 2000")).getMonth() + 1;

    const fromYear = years[0] || new Date().getFullYear();
    const toYear = years[1] || fromYear;

    return {
      fromKey: `${fromYear}-${String(fromMonthNum).padStart(2, "0")}`,
      toKey: `${toYear}-${String(toMonthNum).padStart(2, "0")}`
    };
  }
  return null;
}

// Quick helpers for “this month” / “last month”
function extractRelativeMonth(text) {
  const t = (text || "").toLowerCase();
  if (/\b(last|previous)\s+month\b/.test(t)) return lastMonthYear();
  if (/\b(this|current|present)\s+month\b/.test(t)) return thisMonthYear();
  return null;
}

// ---------------- Intent Classification ----------------

async function classifyWithTinyLlama(message) {
  // Quick keyword routing (fast path)
  if (/recent salary/i.test(message)) return { intent: "salary_recent", args: {} };
  if (/latest salary/i.test(message)) return { intent: "salary_latest", args: {} };
  if (/salary history/i.test(message)) return { intent: "salary_history", args: {} };
  if (/highest salary/i.test(message)) return { intent: "salary_highest", args: {} };
  if (/lowest salary/i.test(message)) return { intent: "salary_lowest", args: {} };
  if (/leave history/i.test(message)) return { intent: "leave_history", args: {} };

// ✅ new check: leave balance with month/year
if (/leave balance.*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d{4})/i.test(message)) {
  return { intent: "leave_balance", args: {} };
}
if (/leave balance|leaves? left|remaining leaves|paid leaves left?/i.test(message)) {
  return { intent: "leave_balance", args: {} };
}
// yes/no salary check phrasing
  if (/\b(did\s+i\s+get\s+paid|was\s+.*salary\s+paid|did\s+i\s+receive\s+salary)\b/i.test(message)) {
    return { intent: "salary_paid_check", args: {} };
  }
// existing generic leave balance

  if (/salary.*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d{1,2})/i.test(message)) {
    return { intent: "salary_paid_check", args: {} };
  }
if (/\b(help|menu|what can you do)\b/i.test(message)) return { intent: "help", args: {} };
  if (/\b(thanks|thank you|ty)\b/i.test(message)) return { intent: "thanks", args: {} };
  if (/\b(why|reason|how come|what happened)\b/i.test(message)) return { intent: "ask_reason", args: {} };
  if (/^\s*(yes|yeah|yup|yep|ok|okay|sure)\s*$/i.test(message)) return { intent: "confirm_yes", args: {} };
  if (/^\s*(no|nah|nope|not now|later)\s*$/i.test(message)) return { intent: "confirm_no", args: {} };
  if (/\b(bye|goodbye|see you)\b/i.test(message)) return { intent: "farewell", args: {} };
  if (/\b(hi|hello|hey|good (morning|afternoon|evening))\b/i.test(message)) return { intent: "greet", args: {} };

  // Fallback → TinyLlama
  try {
    const resp = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "tinyllama:1.1b",
        stream: false,
        format: "json",
        messages: [
          {
            role: "system",
            content: `You are a strict intent classifier for an HR chatbot. Output JSON only:
            {
              "intent": "greet|leave_balance|leave_history|salary_paid_check|salary_highest|salary_lowest|salary_latest|salary_recent|salary_history|farewell|help|thanks|ask_reason|confirm_yes|confirm_no",
              "args": { "month": "MM or name", "year": "YYYY", "from": "YYYY-MM or dateish", "to": "YYYY-MM or dateish" }
            }`
          },
          { role: "user", content: message }
        ]
      })
    });


    const data = await resp.json();
    if (data?.message?.content) {
      try {
        return JSON.parse(data.message.content);
      } catch (e) {
        console.error("Parse error:", e);
        return { intent: "greet", args: {} };
      }
    }
    return { intent: "greet", args: {} };
  } catch (e) {
    console.error("TinyLlama fallback error:", e);
    return { intent: "greet", args: {} };
  }
}

// ---------------- Chat Route (all intents handled) ----------------

router.post("/chat", async (req, res) => {
  const { staff_id, message } = req.body;
  if (!message) return res.json({ reply: "Please type a message." });

  try {
    const parsed = await classifyWithTinyLlama(message);
    let intent = parsed.intent || "greet";
    const args = parsed.args || {};
    let reply = "";
let action = null;

    // 1️⃣ Greeting
    if (intent === "greet") {
      const [rows] = await dbPromise.query(`SELECT name FROM staff WHERE staffId = ?`, [staff_id]);
      const staffName = rows?.[0]?.name || "there";
      reply = `Hello ${staffName} 👋 How can I help with your salary or leaves?`;
      remember(staff_id, { lastIntent: "greet", lastOutcome: null, lastArgs: {}, pendingAction: null });
    }


    // 2) Help (added, does not remove any existing)
  else if (intent === "help") {
      reply = [
        "I can help with:",
        "• recent salary / latest salary",
        "• salary history — e.g., “May 2025”, “between Jan 2025 and May 2025”, “this month”, “last month”",
        "• salary paid check — e.g., “Did I get paid July 2025?”",
        "• highest / lowest salary",
        "• leave balance",
        "• leave history (single month or range)",
        "You can also ask “why?” after a missing record and I’ll help you raise a query.",
      ].join("\n");
      remember(staff_id, { lastIntent: "help", lastOutcome: null, lastArgs: {}, pendingAction: null });
    }

    // 3) Thanks (added, non-destructive)
     else if (intent === "thanks") {
      reply = "You're welcome! If you need anything else, just ask 😊";
      remember(staff_id, { lastIntent: "thanks", lastOutcome: null, lastArgs: {}, pendingAction: null });
    }

    // 4) Leave Balance
    else if (intent === "leave_balance") {
      let { month, year } = args;

      // Prefer explicit args, else parse from message, else use relative keywords, else this month
      if (!(month && year)) {
        const rel = extractRelativeMonth(message);
        if (rel) ({ monthNum: month, year } = rel);
        else {
          const single = extractSingleMonthYear(message);
          if (single) ({ monthNum: month, year } = single);
          else ({ monthNum: month, year } = thisMonthYear());
        }
      } else {
        const my = getMonthYear(month, year);
        if (!my) return res.json({ reply: "I couldn't understand the month/year. Try 'August 2025'." });
        month = my.monthNum; year = my.year;
      }

      const [rows] = await dbPromise.query(
        `SELECT COALESCE(SUM(DATEDIFF(toDate, fromDate) + 1), 0) AS used
         FROM leave_requests
         WHERE staffId = ? AND leaveType = 'Paid' AND status = 'Accepted'
           AND MONTH(fromDate) = ? AND YEAR(fromDate) = ?`,
        [staff_id, month, year]
      );

      const used = rows?.[0]?.used || 0;
      const quota = 4; // adjust if you have per-employee quotas
      reply = `For ${year}-${month}, you have ${Math.max(0, quota - used)} paid leave(s) remaining (out of ${quota}).`;
     remember(staff_id, { lastIntent: "leave_balance", lastOutcome: "ok", lastArgs: { year, month }, pendingAction: null });
    }


    // 5) Leave History
    else if (intent === "leave_history") {
      let { month, year, from, to } = args;
      let sql = "", params = [];
   
      // Try args → else parse range/single/relative from message
      if (!from || !to) {
        const parsedRange = extractMonthRange(message);
        if (parsedRange) {
          from = parsedRange.fromKey;
          to = parsedRange.toKey;
        }
      }
      if (!(month && year)) {
        const rel = extractRelativeMonth(message);
        if (rel) ({ monthNum: month, year } = rel);
        else {
          const single = extractSingleMonthYear(message);
      
         if (single) {
        ({ monthNum: month, year } = single);

        // 🚨 Check if year is missing
        if (!year) {
          reply = `Please specify the year for the month "${single.monthName}".`;
          return res.json({ reply });
        }
      }
    }
      } else {
        const my = getMonthYear(month, year);
        if (my) { month = my.monthNum; year = my.year; }
      }

      if (from && to) {
        // Leave table also has leaveMonth/leaveYear — use them if available
        sql = `SELECT fromDate, toDate, leaveType, status
               FROM leave_requests
               WHERE staffId = ?
                 AND (leaveYear * 100 + leaveMonth) BETWEEN (? * 100 + ?) AND (? * 100 + ?)
               ORDER BY fromDate`;
        // Convert from/to "YYYY-MM" to components
        const [fy, fm] = from.split("-").map(Number);
        const [ty, tm] = to.split("-").map(Number);
        params = [staff_id, fy, fm, ty, tm];
      } else if (month && year) {
        sql = `SELECT fromDate, toDate, leaveType, status
               FROM leave_requests
               WHERE staffId = ? AND leaveMonth = ? AND leaveYear = ?
               ORDER BY fromDate`;
        params = [staff_id, Number(month), Number(year)];
      } else {
        // default: current month
        const cur = thisMonthYear();
        sql = `SELECT fromDate, toDate, leaveType, status
               FROM leave_requests
               WHERE staffId = ? AND leaveMonth = ? AND leaveYear = ?
               ORDER BY fromDate`;
        params = [staff_id, Number(cur.monthNum), Number(cur.year)];
      }

      const [rows] = await dbPromise.query(sql, params);
      reply = rows.length
        ? rows.map(r => `• ${fmt(r.fromDate)} to ${fmt(r.toDate)} (${r.leaveType}, ${r.status})`).join("\n")
        : `No leave records found for this period.`;
      remember(staff_id, { lastIntent: "leave_history", lastOutcome: rows.length ? "ok" : "empty", lastArgs: { month, year, from, to }, pendingAction: null });
    }

    // 6) Salary Paid Check
    else if (intent === "salary_paid_check") {
      let { month, year } = args;

      if (!(month && year)) {
        const rel = extractRelativeMonth(message);
        if (rel) ({ monthNum: month, year } = rel);
        else {
          const single = extractSingleMonthYear(message);
          if (single) ({ monthNum: month, year } = single);
        }
      }

       if (!month || !year) {
        remember(staff_id, { lastIntent: "salary_paid_check", lastOutcome: "need_args", lastArgs: {}, pendingAction: null });
        return res.json({ reply: "Please specify month and year (e.g., 'September 2025')." });
      }

      const monthKey = toMonthKey(month, year);
      if (!monthKey) {
        remember(staff_id, { lastIntent: "salary_paid_check", lastOutcome: "bad_args", lastArgs: {}, pendingAction: null });
        return res.json({ reply: "I couldn't understand the month/year. Try 'August 2025'." });
      }
      const [rows] = await dbPromise.query(
        `SELECT net_salary, paid_date, status FROM salary WHERE staffId = ? AND month = ?`,
        [staff_id, monthKey]
      );

      if (!rows.length) {
        reply = `No salary record found for ${month} ${year}.`;
        remember(staff_id, {
          lastIntent: "salary_paid_check",
          lastOutcome: "no_salary_record",
          lastArgs: { monthKey, month: String(month), year: String(year) },
          pendingAction: null
        });
      } else {
        const r = rows[0];
        if ((r.status || "").toLowerCase() === "paid") {
          reply = `✅ Yes — salary for ${month} ${year}: ₹${r.net_salary} on ${fmt(r.paid_date)}.`;
          remember(staff_id, {
            lastIntent: "salary_paid_check",
            lastOutcome: "paid_found",
            lastArgs: { monthKey, month: String(month), year: String(year), amount: r.net_salary, paid_date: fmt(r.paid_date) },
            pendingAction: null
          });
        } else {
          reply = `❌ Salary for ${month} ${year} is marked as "${r.status}".`;
          remember(staff_id, {
            lastIntent: "salary_paid_check",
            lastOutcome: "status_not_paid",
            lastArgs: { monthKey, status: r.status, month: String(month), year: String(year) },
            pendingAction: null
          });
        }
      }
    }

   // 7️⃣ Salary Highest (kept)
    else if (intent === "salary_highest") {
      const [rows] = await dbPromise.query(
        `SELECT net_salary AS amount, paid_date FROM salary WHERE staffId = ? ORDER BY net_salary DESC, paid_date DESC LIMIT 1`,
        [staff_id]
      );
      reply = rows.length
        ? `Your highest salary was ₹${rows[0].amount} on ${fmt(rows[0].paid_date)}.`
        : "I couldn't find any salary records.";
      remember(staff_id, { lastIntent: "salary_highest", lastOutcome: rows.length ? "ok" : "empty", lastArgs: {}, pendingAction: null });
    }

    // 8️⃣ Salary Lowest (kept)
    else if (intent === "salary_lowest") {
      const [rows] = await dbPromise.query(
        `SELECT net_salary AS amount, paid_date FROM salary WHERE staffId = ? ORDER BY net_salary ASC, paid_date ASC LIMIT 1`,
        [staff_id]
      );
      reply = rows.length
        ? `Your lowest salary was ₹${rows[0].amount} on ${fmt(rows[0].paid_date)}.`
        : "I couldn't find any salary records.";
      remember(staff_id, { lastIntent: "salary_lowest", lastOutcome: rows.length ? "ok" : "empty", lastArgs: {}, pendingAction: null });
    }
    // 9) Salary Latest / Recent
    else if (intent === "salary_latest" || intent === "salary_recent") {
      const [rows] = await dbPromise.query(
        `SELECT net_salary AS amount, paid_date FROM salary WHERE staffId = ? ORDER BY paid_date DESC LIMIT 1`,
        [staff_id]
      );
      reply = rows.length
        ? `Your most recent salary was ₹${rows[0].amount} paid on ${fmt(rows[0].paid_date)}.`
        : "I couldn't find any salary records.";
     remember(staff_id, { lastIntent: "salary_recent", lastOutcome: rows.length ? "ok" : "empty", lastArgs: {}, pendingAction: null });
    }

    // 10) Salary History / Range
    else if (intent === "salary_history") {
      let { month, year, from, to } = args;

      // Try to normalize args first
      let fromKey = toMonthKeyFromDateish(from);
      let toKey = toMonthKeyFromDateish(to);

      // If args missing/empty → parse from message (range or single or relative)
      if (!fromKey || !toKey) {
        const parsedRange = extractMonthRange(message);
        if (parsedRange) {
          fromKey = parsedRange.fromKey;
          toKey = parsedRange.toKey;
        }
      }

      // Single month?
      let singleKey = null;
      if (!(fromKey && toKey)) {
        if (!(month && year)) {
          const rel = extractRelativeMonth(message);
          if (rel) singleKey = `${rel.year}-${rel.monthNum}`;
          else {
            const single = extractSingleMonthYear(message);
            if (single) singleKey = `${single.year}-${single.monthNum}`;
          }
        } else {
          const mk = toMonthKey(month, year);
          if (mk) singleKey = mk;
        }
      }

       if (singleKey) {
        const [rows] = await dbPromise.query(
          `SELECT month, net_salary, status, paid_date
           FROM salary
           WHERE staffId = ? AND month = ?`,
          [staff_id, singleKey]
        );
        reply = rows.length
          ? rows.map(r => `• ${r.month}: ₹${r.net_salary}, Status: ${r.status || "-"}, Paid: ${fmt(r.paid_date)}`).join("\n")
          : `No salary records found for ${singleKey}.`;
        remember(staff_id, { lastIntent: "salary_history", lastOutcome: rows.length ? "ok" : "empty", lastArgs: { singleKey }, pendingAction: null });
      } else if (fromKey && toKey) {
        const [rows] = await dbPromise.query(
          `SELECT month, net_salary, status, paid_date
           FROM salary
           WHERE staffId = ? AND month BETWEEN ? AND ?
           ORDER BY month`,
          [staff_id, fromKey, toKey]
        );
        reply = rows.length
          ? rows.map(r => `• ${r.month}: ₹${r.net_salary}, Status: ${r.status || "-"}, Paid: ${fmt(r.paid_date)}`).join("\n")
          : `No salary records found between ${fromKey} and ${toKey}.`;
        remember(staff_id, { lastIntent: "salary_history", lastOutcome: rows.length ? "ok" : "empty", lastArgs: { fromKey, toKey }, pendingAction: null });
      } else {
        reply = "Please specify a month/year (e.g., 'June 2025') or a range (e.g., 'Jan 2025 to Dec 2025', 'this month', 'last month').";
        remember(staff_id, { lastIntent: "salary_history", lastOutcome: "need_args", lastArgs: {}, pendingAction: null });
      }
    }


   // 1️⃣1️⃣ Ask Reason (NEW) — answers “why / reason” using last context
    else if (intent === "ask_reason") {
      const mem = sessionMemory[staff_id] || {};
      if (mem.lastIntent === "salary_paid_check" && mem.lastOutcome === "no_salary_record" && mem.lastArgs?.monthKey) {
        const pretty = `${mem.lastArgs.month} ${mem.lastArgs.year}`;
        reply = [
          `I couldn't find a salary record for ${pretty}.`,
          "This usually means payroll for that month hasn't been processed yet or the entry is still pending.",
          "If you believe this is an error, I can raise a query to HR for you.",
          "Would you like to raise this as a query? Reply “yes” to proceed."
        ].join(" ");
        remember(staff_id, { pendingAction: "offer_raise_query" });
      } else if (mem.lastIntent === "salary_paid_check" && mem.lastOutcome === "status_not_paid") {
        const pretty = `${mem.lastArgs.month} ${mem.lastArgs.year}`;
        reply = `Salary for ${pretty} is currently "${mem.lastArgs.status}". It may still be in processing. Would you like to raise this as a query? Reply “yes” to proceed.`;
        remember(staff_id, { pendingAction: "offer_raise_query" });
      } else {
        reply = "Could you specify which month you’re asking about? (e.g., “Did I get paid July 2025?”)";
        remember(staff_id, { pendingAction: null });
      }
    }

    // 1️⃣2️⃣ Confirm YES → return action button to raise query
// 1️⃣2️⃣ Confirm YES → directly redirect to raise query page
else if (intent === "confirm_yes") {
  const mem = sessionMemory[staff_id] || {};
  if (mem.pendingAction === "offer_raise_query") {
    // Clear pending action
    remember(staff_id, { pendingAction: null, lastOutcome: "raise_query_invoked" });

    try {
      // Fetch staff email
      const [rows] = await dbPromise.query(
        `SELECT email FROM staff WHERE staffId = ?`,
        [staff_id]
      );
      const userEmail = rows?.[0]?.email || "unknown@example.com";

      // Get month/year from last salary check
      const month = mem.lastArgs?.month || "";
      const year = mem.lastArgs?.year || "";
      const prettyMonth = month && year ? `${month}-${year}` : "unknown period";

      // Prepare email
      const message = `Staff ID: ${staff_id} raised a salary query automatically for ${prettyMonth} because no salary record was found.`;

      const transporter = require("nodemailer").createTransport({
        service: 'gmail',
        auth: {
          user: 'harshitha.bheemireddy@gmail.com',
          pass: 'cchkucwknypcqwwm'
        }
      });

      const mailOptions = {
        from: 'harshitha.bheemireddy@gmail.com',
        to: 'harshitha.bheemireddy@gmail.com',  // HR/admin
        replyTo: userEmail,
        subject: `Salary query from ${staff_id} for ${prettyMonth}`,
        text: message
      };

      await transporter.sendMail(mailOptions);

      reply = `✅ Your query for ${prettyMonth} has been automatically sent to HR. They will get back to you soon.`;
      return res.json({ reply });

    } catch (err) {
      console.error("Raise query error:", err);
      return res.json({ reply: "❌ Sorry, failed to send the query. Please try again later." });
    }

  } else {
    reply = "Sure! How can I help further — salary or leaves?";
    remember(staff_id, { pendingAction: null });
    return res.json({ reply });
  }
}







    // 1️⃣3️⃣ Confirm NO
    else if (intent === "confirm_no") {
      reply = "No problem. If you need anything else, just ask!";
      remember(staff_id, { pendingAction: null });
    }

    // 1️⃣4️⃣ Farewell (kept)
    else if (intent === "farewell") {
      const farewellReplies = [
        "I'm always here to help you. Reach out whenever you need!",
        "You're welcome! I'm here anytime you need assistance.",
        "Take care! Ping me if you need anything else.",
      ];
      reply = farewellReplies[Math.floor(Math.random() * farewellReplies.length)];
      remember(staff_id, { lastIntent: "farewell", lastOutcome: null, lastArgs: {}, pendingAction: null });
    }

    // 1️⃣5️⃣ Default fallback (kept)
    else {
      reply = "I can help with greetings, paid leave balance, leave history, and your salary (highest, lowest, recent, history). Try 'help' to see examples.";
      remember(staff_id, { lastIntent: "fallback", lastOutcome: null, lastArgs: {}, pendingAction: null });
    }

    return res.json(action ? { reply, action } : { reply });
  } catch (err) {
    console.error("Chat error:", err);
    return res.status(500).json({ reply: "Sorry, something went wrong with the chatbot." });
  }
});

module.exports = router;
