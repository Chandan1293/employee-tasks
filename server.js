import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { v4 as uuidv4 } from "uuid";
import { parse } from "csv-parse";
import { stringify } from "csv-stringify";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_FILE = path.join(__dirname, "employees.csv");
const PUBLIC_DIR = path.join(__dirname, "public");

// ---- Ensure CSV exists with headers ----
const CSV_HEADERS = [
  "id",
  "name",
  "department",
  "task",
  "done",
  "employeeId",
  "priority"
];

function ensureCSV() {
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, CSV_HEADERS.join(",") + "\n", "utf8");
    return;
  }
  // Upgrade header if needed (adds priority column safely)
  const firstLine = fs.readFileSync(DATA_FILE, "utf8").split("\n")[0].trim();
  if (!firstLine.includes(",priority")) {
    const content = fs.readFileSync(DATA_FILE, "utf8");
    const fixed = content
      .split("\n")
      .map((line, idx) => (idx === 0 ? CSV_HEADERS.join(",") : line))
      .join("\n");
    fs.writeFileSync(DATA_FILE, fixed, "utf8");
  }
}
ensureCSV();

// ---- CSV helpers ----
function readCSV() {
  return new Promise((resolve, reject) => {
    const rows = [];
    fs.createReadStream(DATA_FILE)
      .pipe(
        parse({
          columns: true,
          skip_empty_lines: true,
          relax_column_count: true,
          trim: true,
        })
      )
      .on("data", (row) => {
        rows.push({
          id: row.id || "",
          name: row.name || "",
          department: row.department || "",
          task: row.task || "",
          done:
            String(row.done).toLowerCase() === "true"
              ? "true"
              : String(row.done).toLowerCase() === "false"
              ? "false"
              : "",
          employeeId: row.employeeId || "",
          priority: String(row.priority).toLowerCase() === "true" ? "true" : "false",
        });
      })
      .on("end", () => resolve(rows))
      .on("error", reject);
  });
}

function writeCSV(rows) {
  return new Promise((resolve, reject) => {
    stringify(rows, { header: true, columns: CSV_HEADERS }, (err, output) => {
      if (err) return reject(err);
      const tmp = DATA_FILE + ".tmp";
      fs.writeFile(tmp, output, "utf8", (err2) => {
        if (err2) return reject(err2);
        fs.rename(tmp, DATA_FILE, (err3) => {
          if (err3) return reject(err3);
          resolve();
        });
      });
    });
  });
}

// ---- Aggregate ----
async function getEmployeesAggregated() {
  const rows = await readCSV();

  const employeesById = new Map();
  for (const r of rows) {
    if (r.id && r.name && r.department && !r.employeeId && !r.task) {
      employeesById.set(r.id, {
        id: r.id,
        name: r.name,
        department: r.department,
        tasks: [],
      });
    }
  }

  for (const r of rows) {
    if (r.employeeId && r.task) {
      const emp = employeesById.get(r.employeeId);
      if (!emp) continue;
      emp.tasks.push({
        id: r.id,
        task: r.task,
        done: r.done === "true",
        priority: r.priority === "true",
      });
    }
  }

  let employees = Array.from(employeesById.values()).map((e) => {
    const total = e.tasks.length;
    const completed = e.tasks.filter((t) => t.done).length;
    const pending = total - completed;
    const progress = total === 0 ? 0 : Math.round((completed / total) * 100);
    return { ...e, total, completed, pending, progress };
  });

  employees.sort((a, b) => {
    const da = (a.department || "").toLowerCase();
    const db = (b.department || "").toLowerCase();
    if (da < db) return -1;
    if (da > db) return 1;
    return (a.name || "").toLowerCase().localeCompare((b.name || "").toLowerCase());
  });

  const totalPriorityOpen = employees.reduce(
    (sum, e) => sum + e.tasks.filter((t) => t.priority && !t.done).length,
    0
  );

  const totals = {
    totalEmployees: employees.length,
    totalTasks: employees.reduce((acc, e) => acc + e.total, 0),
    totalCompleted: employees.reduce((acc, e) => acc + e.completed, 0),
    totalPriorityOpen, // *** new ***
  };

  return { employees, totals };
}

// ---- SSE ----
const sseClients = new Set();
function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of sseClients) res.write(payload);
}

const appKeepAliveMs = 25000;

app.get("/api/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`);

  sseClients.add(res);
  const interval = setInterval(() => {
    res.write(`data: ${JSON.stringify({ type: "ping", t: Date.now() })}\n\n`);
  }, appKeepAliveMs);

  req.on("close", () => {
    clearInterval(interval);
    sseClients.delete(res);
  });
});

// ---- Middleware & static ----
app.use(cors({ origin: "*" }));
app.use(express.json({ limit: "1mb" }));
app.use(express.static(PUBLIC_DIR));

// ---- API routes ----
app.get("/api/employees", async (req, res) => {
  try {
    const data = await getEmployeesAggregated();
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to read data" });
  }
});

app.post("/api/employees", async (req, res) => {
  const { name, department } = req.body || {};
  if (!name || !department) {
    return res.status(400).json({ error: "name and department are required" });
  }
  try {
    const rows = await readCSV();
    const id = uuidv4();
    rows.push({
      id,
      name,
      department,
      task: "",
      done: "",
      employeeId: "",
      priority: "",
    });
    await writeCSV(rows);
    broadcast({ type: "refresh" });
    res.status(201).json({ id, name, department });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to add employee" });
  }
});

app.delete("/api/employees/:id", async (req, res) => {
  const empId = req.params.id;
  try {
    const rows = await readCSV();
    const filtered = rows.filter(
      (r) =>
        !(
          r.id === empId &&
          r.name &&
          r.department &&
          !r.employeeId
        ) && r.employeeId !== empId
    );
    await writeCSV(filtered);
    broadcast({ type: "refresh" });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to delete employee" });
  }
});

app.post("/api/tasks", async (req, res) => {
  const { employeeId, task } = req.body || {};
  if (!employeeId || !task) {
    return res.status(400).json({ error: "employeeId and task are required" });
  }
  try {
    const rows = await readCSV();
    const employeeExists = rows.some(
      (r) => r.id === employeeId && r.name && r.department && !r.employeeId
    );
    if (!employeeExists) {
      return res.status(404).json({ error: "Employee not found" });
    }

    const id = uuidv4();
    rows.push({
      id,
      name: "",
      department: "",
      task,
      done: "false",
      employeeId,
      priority: "false",
    });

    await writeCSV(rows);
    broadcast({ type: "refresh" });
    res.status(201).json({ id, employeeId, task, done: false, priority: false });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to add task" });
  }
});

app.put("/api/tasks/:id", async (req, res) => {
  const taskId = req.params.id;
  const { task, done, priority } = req.body || {};
  try {
    const rows = await readCSV();
    let found = false;
    for (const r of rows) {
      if (r.id === taskId && r.employeeId) {
        if (typeof task === "string") r.task = task;
        if (typeof done === "boolean") r.done = done ? "true" : "false";
        if (typeof priority === "boolean")
          r.priority = priority ? "true" : "false";
        found = true;
        break;
      }
    }
    if (!found) return res.status(404).json({ error: "Task not found" });
    await writeCSV(rows);
    broadcast({ type: "refresh" });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update task" });
  }
});

app.delete("/api/tasks/:id", async (req, res) => {
  const taskId = req.params.id;
  try {
    const rows = await readCSV();
    const filtered = rows.filter(
      (r) => !(r.id === taskId && r.employeeId && r.task)
    );
    await writeCSV(filtered);
    broadcast({ type: "refresh" });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to delete task" });
  }
});

app.get("*", (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
