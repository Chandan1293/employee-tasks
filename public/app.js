const API = {
  list: "/api/employees",
  addEmployee: "/api/employees",
  delEmployee: (id) => `/api/employees/${id}`,
  addTask: "/api/tasks",
  updateTask: (id) => `/api/tasks/${id}`,
  delTask: (id) => `/api/tasks/${id}`,
  sse: "/api/events",
};

const sectionsRoot = document.getElementById("departmentSections");
const deptTmpl = document.getElementById("departmentSectionTemplate");
const empTmpl = document.getElementById("employeeCardTemplate");
const statEmployees = document.getElementById("statEmployees");
const statTasks = document.getElementById("statTasks");
const statCompleted = document.getElementById("statCompleted");
// NEW:
const statPriority = document.getElementById("statPriority");

const searchInput = document.getElementById("searchInput");
const addEmployeeCard = document.getElementById("addEmployeeCard");
const modalBackdrop = document.getElementById("modalBackdrop");
const closeModalBtn = document.getElementById("closeModalBtn");
const addEmployeeForm = document.getElementById("addEmployeeForm");

let employees = []; // cache

async function fetchData() {
  const res = await fetch(API.list, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to fetch data");
  const data = await res.json();
  employees = data.employees || [];
  renderAll(data);
}

function groupByDepartment(list) {
  const map = new Map();
  for (const e of list) {
    const key = (e.department || "Unassigned").trim() || "Unassigned";
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  return map;
}

function renderAll(data) {
  const { employees: list, totals } = data;

  // Stats
  statEmployees.textContent = totals.totalEmployees ?? 0;
  statTasks.textContent = totals.totalTasks ?? 0;
  statCompleted.textContent = totals.totalCompleted ?? 0;
  // NEW:
  statPriority.textContent = totals.totalPriorityOpen ?? 0;

  // Sections
  sectionsRoot.innerHTML = "";
  const map = groupByDepartment(list);
  for (const [dept, emps] of map.entries()) {
    const section = deptTmpl.content.firstElementChild.cloneNode(true);
    section.dataset.dept = dept;
    section.querySelector(".dept-title").textContent = dept;
    const grid = section.querySelector(".dept-grid");
    for (const e of emps) grid.appendChild(renderEmployeeCard(e));
    sectionsRoot.appendChild(section);
  }
}

function avatarLetter(name) {
  return (name?.trim()?.charAt(0) || "E").toUpperCase();
}

function renderEmployeeCard(e) {
  const node = empTmpl.content.firstElementChild.cloneNode(true);
  node.dataset.employeeId = e.id;

  node.querySelector(".avatar").textContent = avatarLetter(e.name);
  node.querySelector(".emp-name").textContent = e.name;
  node.querySelector(".emp-dept").textContent = e.department;
  node.querySelector(".badge.pending").textContent = `${e.pending} pending`;
  node.querySelector(".badge.total").textContent = `${e.total} total`;

  const pb = node.querySelector(".progress-bar");
  pb.style.width = `${e.progress}%`;
  pb.setAttribute("aria-valuenow", String(e.progress));

  const list = node.querySelector(".task-list");
  list.innerHTML = "";

  for (const t of e.tasks) {
    const li = document.createElement("li");
    li.className = "task-item" + (t.priority ? " priority" : "");
    li.dataset.taskId = t.id;

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!t.done;
    cb.className = "task-check";
    cb.setAttribute("aria-label", "Mark task done");

    const span = document.createElement("span");
    span.className = "task-text" + (t.done ? " done" : "");
    span.textContent = t.task;

    const star = document.createElement("button");
    star.className = "icon-btn task-priority" + (t.priority ? " active" : "");
    star.title = "Mark priority";
    star.setAttribute("aria-label", "Toggle priority");
    star.textContent = "★";

    const edit = document.createElement("button");
    edit.className = "icon-btn task-edit";
    edit.title = "Edit task";
    edit.setAttribute("aria-label", "Edit task");
    edit.textContent = "✎";

    const del = document.createElement("button");
    del.className = "icon-btn task-delete";
    del.title = "Delete task";
    del.setAttribute("aria-label", "Delete task");
    del.textContent = "✖";

    li.append(cb, span, star, edit, del);
    list.appendChild(li);
  }

  const addForm = node.querySelector(".add-task-form");
  addForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const input = addForm.querySelector(".task-input");
    const task = input.value.trim();
    if (!task) return;
    input.disabled = true;
    addForm.querySelector(".btn.add").disabled = true;
    try {
      await fetch(API.addTask, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId: e.id, task }),
      });
      input.value = "";
      await fetchData();
    } finally {
      input.disabled = false;
      addForm.querySelector(".btn.add").disabled = false;
    }
  });

  return node;
}

// Delegated interactions
sectionsRoot.addEventListener("click", async (ev) => {
  const target = ev.target;

  if (target.closest(".delete-employee")) {
    const card = target.closest(".employee-card");
    const id = card?.dataset.employeeId;
    if (!id) return;
    if (!confirm("Delete this employee and all their tasks?")) return;
    await fetch(API.delEmployee(id), { method: "DELETE" });
    await fetchData();
    return;
  }

  if (target.closest(".task-delete")) {
    const li = target.closest(".task-item");
    const taskId = li?.dataset.taskId;
    if (!taskId) return;
    await fetch(API.delTask(taskId), { method: "DELETE" });
    await fetchData();
    return;
  }

  if (target.closest(".task-edit")) {
    const li = target.closest(".task-item");
    const text = li.querySelector(".task-text");
    if (!text) return;
    const current = text.textContent;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "task-editing-input";
    input.value = current;
    text.replaceWith(input);
    input.focus();
    input.setSelectionRange(current.length, current.length);

    async function save() {
      const newVal = input.value.trim();
      if (newVal && newVal !== current) {
        const taskId = li.dataset.taskId;
        await fetch(API.updateTask(taskId), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task: newVal }),
        });
      }
      await fetchData();
    }
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") save();
      if (e.key === "Escape") fetchData();
    });
    input.addEventListener("blur", save);
    return;
  }

  // Toggle priority ⭐
  if (target.closest(".task-priority")) {
    const li = target.closest(".task-item");
    const taskId = li?.dataset.taskId;
    if (!taskId) return;
    const isActive = li.classList.contains("priority");
    await fetch(API.updateTask(taskId), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ priority: !isActive }),
    });
    await fetchData();
    return;
  }
});

sectionsRoot.addEventListener("change", async (ev) => {
  const target = ev.target;
  if (target.matches(".task-check")) {
    const li = target.closest(".task-item");
    const taskId = li?.dataset.taskId;
    if (!taskId) return;
    await fetch(API.updateTask(taskId), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ done: target.checked }),
    });
    await fetchData();
  }
});

// Search
const searchInputEl = document.getElementById("searchInput");
searchInputEl.addEventListener("input", () => {
  const q = searchInputEl.value.trim().toLowerCase();
  const cards = sectionsRoot.querySelectorAll(".employee-card");
  cards.forEach((card) => {
    const id = card.dataset.employeeId;
    const emp = employees.find((e) => e.id === id);
    if (!emp) return;
    const hay = [emp.name, emp.department, ...emp.tasks.map((t) => t.task)]
      .join(" ")
      .toLowerCase();
    const match = hay.includes(q);
    card.style.display = match ? "" : "none";
  });
  sectionsRoot.querySelectorAll(".dept-section").forEach((sec) => {
    const anyVisible = Array.from(sec.querySelectorAll(".employee-card")).some(
      (el) => el.style.display !== "none"
    );
    sec.style.display = anyVisible ? "" : "none";
  });
});

// Add Employee Modal
function openModal() {
  modalBackdrop.classList.remove("hidden");
  modalBackdrop.setAttribute("aria-hidden", "false");
  addEmployeeForm.reset();
  addEmployeeForm.elements.name.focus();
}
function closeModal() {
  modalBackdrop.classList.add("hidden");
  modalBackdrop.setAttribute("aria-hidden", "true");
}
addEmployeeCard.addEventListener("click", openModal);
addEmployeeCard.addEventListener("keyup", (e) => {
  if (e.key === "Enter" || e.key === " ") openModal();
});
closeModalBtn.addEventListener("click", closeModal);
modalBackdrop.addEventListener("click", (e) => {
  if (e.target === modalBackdrop) closeModal();
});
addEmployeeForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = new FormData(addEmployeeForm);
  const name = (form.get("name") || "").toString().trim();
  const department = (form.get("department") || "").toString().trim();
  if (!name || !department) return;
  const btn = addEmployeeForm.querySelector(".btn.primary");
  btn.disabled = true;
  try {
    await fetch(API.addEmployee, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, department }),
    });
    closeModal();
    await fetchData();
  } finally {
    btn.disabled = false;
  }
});

// SSE
function connectSSE() {
  const ev = new EventSource(API.sse, { withCredentials: false });
  ev.onmessage = (msg) => {
    try {
      const data = JSON.parse(msg.data);
      if (data.type === "refresh") {
        fetchData();
      }
    } catch {}
  };
  ev.onerror = () => {
    ev.close();
    setTimeout(connectSSE, 1500);
  };
}

(async function init() {
  await fetchData();
  connectSSE();
})();
