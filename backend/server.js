const express = require("express");
const path = require("path");
const cors = require("cors");
const app = express();
const staffRoutes = require("./routes/staff");
require("dotenv").config();
const db = require("./db");
const managementRoutes = require('./routes/management');
const chatbotRoutes = require("./routes/staffChat");
//const chatbotRoutes = require("./routes/chatbot");
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files
app.use(express.static(path.join(__dirname, "..", "public")));

// API routes
app.use("/admin", staffRoutes);
app.use("/staff", staffRoutes);
app.use('/managers', express.static(path.join(__dirname, 'public/managers')));
app.use("/staffChat", chatbotRoutes);
//app.use("/chatbot", chatbotRoutes);
// HTML routes
app.get("/admin-home", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "admin-home.html"));
});
app.use('/managers', managementRoutes);
app.use('/managers',staffRoutes);
// Serve root public files
app.use(express.static(path.join(__dirname, "..", "public")));

// Serve staff folder static files
app.use('/staff', express.static(path.join(__dirname, '..', 'public', 'staff')));

// Staff API routes
app.use("/staff", staffRoutes);

app.get("/add-staff", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "add-staff.html"));
});

app.get("/view-staff", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "view-employees.html"));
});

// Serve employee.html for viewing a single employee
app.get("/admin/view/:staffId", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "employee.html"));
});

// 🔧 Serve edit-employee.html at /admin/edit-employee
app.get("/admin/edit-employee", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "edit-employee.html"));
});

app.get("/admin/manage-status", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "manage-status.html"));
});


// Serve login.html as the default page
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "login.html"));
});


app.get("/staff/leave-success.html", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "staff", "leave-success.html"));
});

app.get("/staff/leave-request.html", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "leave-request.html"));
});


app.get('/staff/salary-history-page', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/staff/salary-history.html'));
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Server running on http://0.0.0.0:${PORT}`);
});

