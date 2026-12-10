import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, Linkedin, RefreshCw, Users, CheckCircle2, AlertCircle, DownloadCloud, LogIn, LogOut, UserRound, Save, Home, ContactRound, BriefcaseBusiness, Settings, MapPin, Mail, Phone, SlidersHorizontal, ChevronDown, MoreHorizontal, FileSpreadsheet, FileText, ListTodo, Bot, Trash2, Upload } from "lucide-react";
import { profilesFromCsv } from "./csvImport.js";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const API = API_BASE + "/api";
const API_ORIGIN = API_BASE;

const EXPERIENCE_RANGES = [
  { value: "0-2", label: "0 - 2 years", min: 0, max: 2 },
  { value: "2-5", label: "2 - 5 years", min: 2, max: 5 },
  { value: "5-10", label: "5 - 10 years", min: 5, max: 10 },
  { value: "10-15", label: "10 - 15 years", min: 10, max: 15 },
  { value: "15+", label: "15+ years", min: 15, max: Infinity }
];

/** Total work experience in years: SignalHire's experienceYears, else from the earliest job start date. */
function getExperienceYears(profile) {
  const direct = Number(profile?.experienceYears);
  if (profile?.experienceYears !== "" && profile?.experienceYears !== null && Number.isFinite(direct) && direct >= 0) return direct;
  const nowYear = new Date().getFullYear() + new Date().getMonth() / 12;
  const startTexts = Array.isArray(profile?.experiences)
    ? profile.experiences.map((item) => item?.started)
    : (Array.isArray(profile?.experienceStarts) ? profile.experienceStarts : []);
  const starts = startTexts
    .map((started) => {
      const text = String(started || "");
      const year = text.match(/(19|20)\d{2}/);
      if (!year) return null;
      const month = text.match(/(?:19|20)\d{2}-(\d{1,2})/);
      return Number(year[0]) + (month ? (Number(month[1]) - 1) / 12 : 0);
    })
    .filter((value) => value !== null && value <= nowYear);
  if (!starts.length) return null;
  return Math.max(0, Math.round((nowYear - Math.min(...starts)) * 10) / 10);
}

function matchesExperienceFilter(profile, filterValue) {
  if (!filterValue || filterValue === "all") return true;
  const years = getExperienceYears(profile);
  if (filterValue === "unknown") return years === null;
  const range = EXPERIENCE_RANGES.find((item) => item.value === filterValue);
  if (!range || years === null) return false;
  return years >= range.min && (range.max === Infinity ? true : years < range.max);
}

export default function App() {
  const [profiles, setProfiles] = useState([]);
  const [search, setSearch] = useState("");
  const [profileUrl, setProfileUrl] = useState("");
  const [linkedinProfileUrl, setLinkedinProfileUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [authUser, setAuthUser] = useState(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [loginRole, setLoginRole] = useState("Admin");
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPin, setLoginPin] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [adminUsers, setAdminUsers] = useState([]);
  const [assignableUsers, setAssignableUsers] = useState([]);
  const [assignedTasks, setAssignedTasks] = useState([]);
  const [syncingAssignedTasks, setSyncingAssignedTasks] = useState(false);
  const [assignedToId, setAssignedToId] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [leadTab, setLeadTab] = useState("admin");
  const [leadAssignedToFilter, setLeadAssignedToFilter] = useState("all");
  const [savedByFilter, setSavedByFilter] = useState("all");
  const [savedByStats, setSavedByStats] = useState([]);
  const [leadAssignedByFilter, setLeadAssignedByFilter] = useState("all");
  const [leadDateFilter, setLeadDateFilter] = useState("");
  const [leadTodayOnly, setLeadTodayOnly] = useState(false);
  const [taskAssignedToFilter, setTaskAssignedToFilter] = useState("all");
  const [taskAssignedByFilter, setTaskAssignedByFilter] = useState("all");
  const [taskDateFilter, setTaskDateFilter] = useState("");
  const [taskTodayOnly, setTaskTodayOnly] = useState(false);
  const [activePage, setActivePage] = useState(window.location.hash === "#employee-accounts" ? "employees" : window.location.hash === "#assigned-tasks" ? "assigned-tasks" : "leads");
  const [editingAccount, setEditingAccount] = useState(null);
  const [accountToDelete, setAccountToDelete] = useState(null);
  const [accountDeleteBusy, setAccountDeleteBusy] = useState(false);
  const [newAccount, setNewAccount] = useState({ username: "", name: "", email: "", pin: "", role: "Employee" });
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountMessage, setAccountMessage] = useState("");
  const [savingMyProfile, setSavingMyProfile] = useState(false);
  const [editingProfile, setEditingProfile] = useState(null);
  const [viewingProfile, setViewingProfile] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingProfile, setDeletingProfile] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [filters, setFilters] = useState({ name: "", location: "", company: "", title: "", industry: "", revealed: "all", status: "all", experience: "all" });
  const [selectedProfiles, setSelectedProfiles] = useState([]);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [viewLoading, setViewLoading] = useState(false);
  const importInputRef = useRef(null);
  const [importState, setImportState] = useState(null); // { fileName, format, profiles, skippedRows, busy, result, error }
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [exportMenuFor, setExportMenuFor] = useState(null);
  const [exportMenuPosition, setExportMenuPosition] = useState({ left: 0, top: 0 });
  const [exportingFormat, setExportingFormat] = useState("");
  const [automationForm, setAutomationForm] = useState({ city: "", company: "", title: "", limit: 25 });
  const [automationBusy, setAutomationBusy] = useState(false);
  const [automationResult, setAutomationResult] = useState(null);

  
  // Fix export dropdown on scroll and outside click
  useEffect(() => {
    if (exportMenuFor === null) return;

    const closeExportMenu = () => {
      setExportMenuFor(null);
    };

    const handleOutsideClick = (event) => {
      if (
        !event.target.closest(".rowExportWrap") &&
        !event.target.closest(".exportDropdown")
      ) {
        closeExportMenu();
      }
    };

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        closeExportMenu();
      }
    };

    window.addEventListener("scroll", closeExportMenu, true);
    window.addEventListener("resize", closeExportMenu);
    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("scroll", closeExportMenu, true);
      window.removeEventListener("resize", closeExportMenu);
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [exportMenuFor]);


  async function loadProfiles(showLoader = true) {
    if (showLoader) setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API}/profiles`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load profiles.");
      const data = await response.json();
      setProfiles(Array.isArray(data) ? data : []);
    } catch {
      setError("Backend connect aagala. Backend terminal-la npm run dev start pannunga.");
    } finally { setLoading(false); }
  }

  async function loadAuth() {
    setAuthLoading(true);
    try {
      const response = await fetch(`${API}/auth/me`, { credentials: "include" });
      const data = response.ok ? await response.json() : { authenticated: false };
      setAuthUser(data.authenticated ? data.user : null);
    } catch {
      setAuthUser(null);
    } finally {
      setAuthLoading(false);
    }
  }

  useEffect(() => {
    loadAuth();

    const params = new URLSearchParams(window.location.search);
    const authStatus = params.get("linkedin_auth");
    if (authStatus === "success") setNotice("LinkedIn login successful. You can now save your own basic profile.");
    if (authStatus && authStatus !== "success") setError(`LinkedIn login could not be completed (${authStatus.replaceAll("_", " ")}). Please try again.`);
    if (authStatus) {
      params.delete("linkedin_auth");
      const query = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (query ? `?${query}` : ""));
    }

  }, []);

  useEffect(() => {
    if (!authUser) return;
    loadProfiles();
    // Auto refresh: ask the server for a tiny "version" (count + last update) and
    // reload the full Lead List only when something actually changed.
    let lastVersion = null;
    let checking = false;
    const refreshProfiles = async () => {
      if (document.visibilityState !== "visible" || checking) return;
      checking = true;
      try {
        const response = await fetch(`${API}/profiles/version`, { credentials: "include", cache: "no-store" });
        if (!response.ok) return;
        const { version } = await response.json();
        if (lastVersion !== null && version !== lastVersion) await loadProfiles(false);
        lastVersion = version;
      } catch {
        // ignore; next check will retry
      } finally {
        checking = false;
      }
    };
    refreshProfiles();
    const refreshTimer = window.setInterval(refreshProfiles, 15000);
    window.addEventListener("focus", refreshProfiles);
    document.addEventListener("visibilitychange", refreshProfiles);
    return () => {
      window.clearInterval(refreshTimer);
      window.removeEventListener("focus", refreshProfiles);
      document.removeEventListener("visibilitychange", refreshProfiles);
    };
  }, [authUser]);

  useEffect(() => {
    const syncRoute = () => setActivePage(window.location.hash === "#employee-accounts" ? "employees" : window.location.hash === "#assigned-tasks" ? "assigned-tasks" : "leads");
    window.addEventListener("popstate", syncRoute);
    window.addEventListener("hashchange", syncRoute);
    return () => { window.removeEventListener("popstate", syncRoute); window.removeEventListener("hashchange", syncRoute); };
  }, []);

  function navigateToPage(page) {
    const hash = page === "employees" ? "#employee-accounts" : page === "assigned-tasks" ? "#assigned-tasks" : "";
    if (window.location.hash !== hash) window.history.pushState(null, "", window.location.pathname + window.location.search + hash);
    setActivePage(page);
  }

  useEffect(() => {
    if (authUser && authUser.role !== "Admin" && activePage === "employees") navigateToPage("leads");
  }, [authUser, activePage]);

  useEffect(() => {
    if (authUser?.role !== "Admin") return;
    fetch(`${API}/admin/users`, { credentials: "include" })
      .then((response) => response.ok ? response.json() : [])
      .then((users) => setAdminUsers(Array.isArray(users) ? users : []))
      .catch(() => setAdminUsers([]));
  }, [authUser]);

  useEffect(() => {
    if (!authUser || !["Admin", "Sub Admin", "Employee"].includes(authUser.role)) { setAssignableUsers([]); return; }
    fetch(`${API}/assignable-users`, { credentials: "include" })
      .then((response) => response.ok ? response.json() : [])
      .then((users) => setAssignableUsers(Array.isArray(users) ? users : []))
      .catch(() => setAssignableUsers([]));
  }, [authUser]);

  async function loadAssignedTasks() {
    try {
      const response = await fetch(`${API}/assigned-tasks`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load assigned tasks.");
      const data = await response.json();
      setAssignedTasks(Array.isArray(data) ? data : []);
    } catch (err) { setError(err.message || "Could not load assigned tasks."); }
  }

  async function syncExistingAssignedTasksToTelecaller() {
    setSyncingAssignedTasks(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API}/assigned-tasks/sync-telecaller`, {
        method: "POST",
        credentials: "include"
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || "Existing assigned tasks sync failed.");
      setNotice(result.message || "Existing assigned tasks synced to Telecaller.");
    } catch (err) {
      setError(err.message || "Could not sync existing assigned tasks.");
    } finally {
      setSyncingAssignedTasks(false);
    }
  }

  useEffect(() => {
    if (authUser) { setLeadTab("admin"); setSelectedProfiles([]); }
  }, [authUser?.id]);

  useEffect(() => {
    if (authUser && activePage === "assigned-tasks") loadAssignedTasks();
  }, [authUser, activePage]);

  useEffect(() => {
    if (authUser?.role !== "Admin" || activePage !== "leads") return;
    let cancelled = false;
    fetch(`${API}/profiles/saved-by-stats`, { credentials: "include" })
      .then(response => response.ok ? response.json() : { stats: [] })
      .then(data => { if (!cancelled) setSavedByStats(Array.isArray(data.stats) ? data.stats : []); })
      .catch(() => { if (!cancelled) setSavedByStats([]); });
    return () => { cancelled = true; };
  }, [authUser, activePage, profiles]);

  // Admin + every Sub Admin (even with 0 saved), plus anyone else who saved profiles.
  const savedByOptions = useMemo(() => {
    if (authUser?.role !== "Admin") return [];
    const rows = new Map(savedByStats.map(row => [String(row.userId), row]));
    for (const user of assignableUsers) {
      if (user.role === "Sub Admin" && !rows.has(String(user.id))) {
        rows.set(String(user.id), { userId: String(user.id), name: user.name, role: "Sub Admin", total: 0, inLeadList: 0, assigned: 0, today: 0, automation: 0, imported: 0, extension: 0 });
      }
    }
    return [...rows.values()].sort((a, b) => b.total - a.total || String(a.name).localeCompare(String(b.name)));
  }, [authUser, savedByStats, assignableUsers]);
  const selectedSavedBy = savedByOptions.find(row => row.userId === savedByFilter) || null;

  const tabProfiles = useMemo(() => profiles.filter((profile) => {
    const assignment = profile.assignment;
    if (authUser?.role === "Admin") return !assignment;
    if (authUser?.role === "Sub Admin") return leadTab === "admin"
      ? assignment?.assignedToId === authUser.id && assignment?.assignedByRole === "Admin"
      : profile.createdById === authUser.id && !assignment;
    if (authUser?.role === "Employee") return assignment?.assignedToId === authUser.id && assignment?.assignedByRole === (leadTab === "admin" ? "Admin" : "Sub Admin");
    return true;
  }), [profiles, authUser, leadTab]);

  const filtered = useMemo(() => {
    const term = search.toLowerCase().trim();
    return tabProfiles.filter((profile) => {
      const searchable = [
        profile.name, profile.email, profile.personalEmail, profile.headline,
        profile.designation, profile.company, profile.location, profile.city,
        profile.country, profile.description, profile.phone, ...(profile.skills || [])
      ].join(" ").toLowerCase();
      const name = String(profile.name || "").toLowerCase();
      const location = [profile.city, profile.country, profile.location].join(" ").toLowerCase();
      const company = String(profile.company || "").toLowerCase();
      const title = String(profile.designation || profile.headline || "").toLowerCase();
      const hasContact = Boolean((profile.email && profile.email !== "Not Available") || (profile.phone && profile.phone !== "Not Available") || (profile.personalEmail && profile.personalEmail !== "Not Available"));
      const active = profile.status ? String(profile.status).toLowerCase() === "active" : true;
      const assignment = profile.assignment || null;
      const activityDate = assignment?.assignedAt || profile.createdAt || profile.updatedAt;
      const activity = activityDate ? new Date(activityDate) : null;
      const now = new Date();
      const isToday = activity && !Number.isNaN(activity.getTime()) && activity.getFullYear() === now.getFullYear() && activity.getMonth() === now.getMonth() && activity.getDate() === now.getDate();
      const activityDateValue = activity && !Number.isNaN(activity.getTime())
        ? [activity.getFullYear(), String(activity.getMonth() + 1).padStart(2, "0"), String(activity.getDate()).padStart(2, "0")].join("-")
        : "";
      const assignedToMatches = authUser?.role === "Admin"
        ? (leadAssignedToFilter === "all"
          || (leadAssignedToFilter === "admin" && profile.createdByRole === "Admin" && !assignment)
          || (leadAssignedToFilter !== "admin" && ((assignment?.assignedToId === leadAssignedToFilter) || (!assignment && profile.createdById === leadAssignedToFilter && profile.createdByRole === "Sub Admin"))))
        : authUser?.role === "Sub Admin" && leadTab === "own"
          ? (leadAssignedToFilter === "all" || (assignment?.assignedToId === leadAssignedToFilter && assignment?.assignedById === authUser.id))
          : true;
      const assignedByMatches = authUser?.role === "Employee" && leadTab === "own"
        ? (leadAssignedByFilter === "all" || (assignment?.assignedById === leadAssignedByFilter && assignment?.assignedByRole === "Sub Admin"))
        : true;
      return (!term || searchable.includes(term))
        && assignedToMatches
        && assignedByMatches
        && (!leadDateFilter || activityDateValue === leadDateFilter)
        && (!leadTodayOnly || Boolean(isToday))
        && (!filters.name || name.includes(filters.name.toLowerCase()))
        && (!filters.location || location.includes(filters.location.toLowerCase()))
        && (!filters.company || company.includes(filters.company.toLowerCase()))
        && (!filters.title || title.includes(filters.title.toLowerCase()))
        && (!filters.industry || String(profile.industry || "").toLowerCase().includes(filters.industry.toLowerCase()))
        && (filters.revealed === "all" || (filters.revealed === "yes" ? hasContact : !hasContact))
        && (filters.status === "all" || (filters.status === "active" ? active : !active))
        && matchesExperienceFilter(profile, filters.experience)
        && (authUser?.role !== "Admin" || savedByFilter === "all"
          || (savedByFilter === "unknown" ? !profile.createdById : String(profile.createdById || "") === savedByFilter));
    });
  }, [tabProfiles, search, filters, authUser, leadAssignedToFilter, leadAssignedByFilter, leadDateFilter, leadTodayOnly, savedByFilter]);

  const totalPages = Math.ceil(filtered.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;

  const paginatedProfiles = filtered.slice(
    startIndex,
    startIndex + itemsPerPage
  );

  function canSelectProfile(profile) {
    if (authUser?.role === "Sub Admin") {
      const assignment = profile?.assignment;
      if (leadTab === "admin") {
        return assignment?.assignedToId === authUser.id && assignment?.assignedByRole === "Admin";
      }
      return profile?.createdById === authUser.id && !assignment;
    }
    return canManageProfile(profile) && !(authUser?.role === "Admin" && profile?.assignment);
  }

  const filteredAssignedTasks = useMemo(() => assignedTasks.filter((profile) => {
    const assignment = profile.assignment || {};
    const adminAssignment = profile.adminAssignment || profile.assignmentHistory?.find((item) => item.assignedByRole === "Admin") || assignment;
    const displayedAssignment = authUser?.role === "Admin" ? adminAssignment : assignment;
    const assignedAt = displayedAssignment.assignedAt ? new Date(displayedAssignment.assignedAt) : null;
    const today = new Date();
    const isToday = assignedAt && assignedAt.getFullYear() === today.getFullYear() && assignedAt.getMonth() === today.getMonth() && assignedAt.getDate() === today.getDate();
    const assignedByMatches = authUser?.role === "Employee"
      ? (taskAssignedByFilter === "all"
        || (taskAssignedByFilter === "Admin" && assignment.assignedByRole === "Admin")
        || (taskAssignedByFilter !== "Admin" && assignment.assignedById === taskAssignedByFilter))
      : (taskAssignedToFilter === "all" || displayedAssignment.assignedToId === taskAssignedToFilter);
    return assignedByMatches
      && (!taskDateFilter || (assignedAt && [assignedAt.getFullYear(), String(assignedAt.getMonth() + 1).padStart(2, "0"), String(assignedAt.getDate()).padStart(2, "0")].join("-") === taskDateFilter))
      && (!taskTodayOnly || isToday);
  }), [assignedTasks, authUser, taskAssignedToFilter, taskAssignedByFilter, taskDateFilter, taskTodayOnly]);

  const firstItem = filtered.length === 0 ? 0 : startIndex + 1;

  const lastItem = Math.min(
    startIndex + itemsPerPage,
    filtered.length
  );

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(filtered.length / itemsPerPage));

    if (currentPage > maxPage) {
      setCurrentPage(maxPage);
    }
  }, [filtered.length, itemsPerPage, currentPage]);

  async function assignSelectedProfiles() {
    if (!selectedProfiles.length || !assignedToId) { setError("Select profiles and choose an assignee."); return; }
    setAssigning(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${API}/profiles/assign`, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ profileIds: selectedProfiles, assignedToId }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Profile assignment failed.");
      setSelectedProfiles([]); setAssignedToId("");
      await loadProfiles(false); await loadAssignedTasks();
      setNotice(result.message || "Profiles assigned successfully.");
    } catch (err) { setError(err.message || "Unable to assign profiles."); }
    finally { setAssigning(false); }
  }

  const canBulkDelete = authUser?.role === "Admin" || (authUser?.role === "Sub Admin" && leadTab === "own");

  const bulkDeleteIds = useMemo(() => {
    const visible = new Set(filtered.filter(canSelectProfile).map(item => String(item.id)));
    return selectedProfiles.filter(id => visible.has(String(id)));
  }, [filtered, selectedProfiles, authUser, leadTab]);

  async function bulkDeleteSelectedProfiles() {
    if (!bulkDeleteIds.length) return;
    setBulkDeleting(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${API}/profiles/bulk-delete`, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ profileIds: bulkDeleteIds }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || "Bulk delete failed.");
      const removed = new Set((result.deletedIds || []).map(String));
      setProfiles(current => current.filter(item => !removed.has(String(item.id))));
      setSelectedProfiles([]);
      setBulkDeleteOpen(false);
      setNotice(result.message || "Profiles deleted successfully.");
    } catch (err) { setError(err.message || "Unable to delete profiles."); setBulkDeleteOpen(false); }
    finally { setBulkDeleting(false); }
  }

  const canImport = authUser?.role === "Admin" || authUser?.role === "Sub Admin";

  async function handleImportFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) {
      setImportState({ fileName: file.name, profiles: [], error: "Please choose a .csv file (e.g. a SignalHire export)." });
      return;
    }
    try {
      const text = await file.text();
      const parsed = profilesFromCsv(text);
      setImportState({
        fileName: file.name,
        ...parsed,
        error: parsed.profiles.length ? "" : "No profiles with a name were found in this file."
      });
    } catch (err) {
      setImportState({ fileName: file.name, profiles: [], error: err.message || "Could not read this file." });
    }
  }

  async function confirmImport() {
    if (!importState?.profiles?.length) return;
    setImportState(v => ({ ...v, busy: true, error: "" }));
    const totals = { imported: 0, duplicates: 0, invalid: 0, noContact: 0 };
    try {
      const batchSize = 200;
      for (let i = 0; i < importState.profiles.length; i += batchSize) {
        const batch = importState.profiles.slice(i, i + batchSize);
        const response = await fetch(`${API}/profiles/import`, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ profiles: batch }) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || "Import failed.");
        totals.imported += result.imported || 0;
        totals.duplicates += result.duplicates || 0;
        totals.invalid += result.invalid || 0;
        totals.noContact += result.noContact || 0;
      }
      setImportState(v => ({ ...v, busy: false, result: totals }));
      await loadProfiles(false);
    } catch (err) {
      setImportState(v => ({ ...v, busy: false, result: totals.imported ? totals : null, error: err.message || "Import failed." }));
      if (totals.imported) await loadProfiles(false);
    }
  }

  // Pagination bar shown above and below the Lead List table.
  const paginationBar = (position) => (
<div className={`paginationContainer pagination-${position}`}>
          <div className="paginationInfo">
            Showing <strong>{firstItem}-{lastItem}</strong> of{" "}
            <strong>{filtered.length}</strong> profiles
          </div>

          <div className="paginationControls">
            <div className="itemsPerPage">
              <span>Rows per page</span>

              <select
                value={itemsPerPage}
                onChange={(e) => {
                  setItemsPerPage(Number(e.target.value));
                  setCurrentPage(1);
                }}
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
                <option value={200}>200</option>
                <option value={300}>300</option>
                <option value={400}>400</option>
                <option value={500}>500</option>
                <option value={600}>600</option>
                <option value={700}>700</option>
              </select>
            </div>

            <button
              className="pageBtn"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((page) => page - 1)}
            >
              Previous
            </button>

            <span className="currentPage">
              {currentPage} / {Math.max(totalPages, 1)}
            </span>

            <button
              className="pageBtn"
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage((page) => page + 1)}
            >
              Next
            </button>
          </div>
        </div>
  );

  async function runAutomationFetch(event) {
    event.preventDefault();
    const city = automationForm.city.trim();
    const company = automationForm.company.trim();
    if (!city || !company) { setAutomationResult({ ok: false, message: "City and company name both enter pannunga." }); return; }
    setAutomationBusy(true);
    setAutomationResult(null);
    try {
      const response = await fetch(`${API}/automation/fetch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ city, company, title: automationForm.title.trim(), limit: Number(automationForm.limit) || 25 })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || "Automation fetch failed.");
      setAutomationResult({ ok: true, ...result });
      await loadProfiles(false);
    } catch (err) {
      setAutomationResult({ ok: false, message: err.message || "Automation fetch failed." });
    } finally {
      setAutomationBusy(false);
    }
  }

  async function extractProfile(event) {
    event.preventDefault();
    setError(""); setNotice("");
    const url = profileUrl.trim();
    if (!/^https:\/\/(www\.)?linkedin\.com\/in\/[A-Za-z0-9_%.-]+\/?(?:\?.*)?$/i.test(url)) {
      setError("Valid LinkedIn profile URL enter pannunga.");
      return;
    }
    setExtracting(true);
    try {
      const response = await fetch(`${API}/profiles/extract`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileUrl: url })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Profile extraction failed.");
      setProfiles((current) => [result, ...current.filter((item) => item.id !== result.id)]);
      setProfileUrl("");
      setNotice("Profile extracted and saved successfully.");
    } catch (err) {
      setError(err.message || "Unable to extract profile.");
    } finally { setExtracting(false); }
  }

  async function submitPinLogin(event) {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError("");
    try {
      const response = await fetch(API + "/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ...(loginRole !== "Admin" ? { username: loginUsername.trim() } : {}), role: loginRole, pin: loginPin })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Login failed.");
      setAuthUser(result.user);
      setLoginUsername("");
      setLoginPin("");
    } catch (err) {
      setLoginError(err.message || "Unable to log in.");
    } finally { setLoginBusy(false); }
  }

  async function createUserAccount(event) {
    event.preventDefault();
    setAccountBusy(true);
    setAccountMessage("");
    try {
      const isEditing = Boolean(editingAccount);
      const response = await fetch(API + (isEditing ? "/admin/users/" + encodeURIComponent(editingAccount.id) : "/admin/users"), {
        method: isEditing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(newAccount)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || (isEditing ? "Account update failed." : "Account creation failed."));
      setAdminUsers((current) => isEditing
        ? current.map((user) => user.id === result.user.id ? result.user : user)
        : [...current, result.user]);
      setNewAccount({ username: "", name: "", email: "", pin: "", role: "Employee" });
      setEditingAccount(null);
      setAccountMessage(isEditing ? "Account updated successfully." : "Account created successfully.");
    } catch (err) {
      setAccountMessage(err.message || "Unable to save account.");
    } finally { setAccountBusy(false); }
  }

  function startEditAccount(user) {
    setEditingAccount(user);
    setNewAccount({ username: user.username || "", name: user.name || "", email: user.email || "", pin: "", role: user.role || "Employee" });
    setAccountMessage("");
  }

  function cancelEditAccount() {
    setEditingAccount(null);
    setNewAccount({ username: "", name: "", email: "", pin: "", role: "Employee" });
    setAccountMessage("");
  }

  async function confirmDeleteAccount() {
    if (!accountToDelete) return;
    setAccountDeleteBusy(true);
    setAccountMessage("");
    try {
      const response = await fetch(API + "/admin/users/" + encodeURIComponent(accountToDelete.id), {
        method: "DELETE",
        credentials: "include"
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Account deletion failed.");
      setAdminUsers((current) => current.filter((user) => user.id !== accountToDelete.id));
      if (editingAccount?.id === accountToDelete.id) cancelEditAccount();
      setAccountToDelete(null);
      setAccountMessage("Account deleted successfully.");
    } catch (err) {
      setAccountMessage(err.message || "Unable to delete account.");
    } finally { setAccountDeleteBusy(false); }
  }

  async function saveMyProfile() {
    setError(""); setNotice(""); setSavingMyProfile(true);
    try {
      const response = await fetch(`${API}/auth/save-my-profile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ profileUrl: linkedinProfileUrl.trim() })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not save LinkedIn profile.");
      setProfiles((current) => [result, ...current.filter((item) => item.id !== result.id)]);
      setNotice("Your LinkedIn basic profile has been saved or updated.");
    } catch (err) {
      setError(err.message || "Unable to save your profile.");
    } finally { setSavingMyProfile(false); }
  }


function canManageProfile(profile) {
  const assignment = profile?.assignment;
  // Admin can manage only profiles created by Admin (legacy profiles without
  // creator metadata remain manageable); Sub Admin-owned profiles are read-only.
  if (authUser?.role === "Admin") return profile?.createdByRole !== "Sub Admin";
  if (authUser?.role === "Sub Admin") return assignment?.assignedByRole !== "Admin";
  if (authUser?.role === "Employee") return !assignment;
  return false;
}

// The Lead List carries a lighter copy of each profile; View loads the full details.
async function openProfileView(profile) {
  setViewingProfile(profile);
  if (!profile?.detailsTrimmed) return;
  setViewLoading(true);
  try {
    const response = await fetch(`${API}/profiles/${encodeURIComponent(profile.id)}`, { credentials: "include" });
    if (!response.ok) return;
    const full = await response.json();
    setViewingProfile(current => (current && String(current.id) === String(full.id) ? full : current));
  } catch {
    // keep showing the list copy
  } finally {
    setViewLoading(false);
  }
}

function startEdit(profile) {
  if (!canManageProfile(profile)) {
    setError("You do not have permission to edit this assigned task.");
    return;
  }
  setEditingProfile(profile);
  setEditForm({
    name: profile.name || "",
    headline: profile.headline || "",
    company: profile.company || "",
    location: profile.location || "",
    email: profile.email || "",
    phone: profile.phone || ""
  });

  setError("");
  setNotice("");
}

async function saveEdit(event) {
  event.preventDefault();
  if (!editingProfile) return;

  setSavingEdit(true);
  setError("");
  setNotice("");

  try {
    const response = await fetch(
      `${API}/profiles/${encodeURIComponent(editingProfile.id)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(editForm)
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.message || "Profile update failed.");
    }

    const updated = result.profile;

    setProfiles(current =>
      current.map(item =>
        String(item.id) === String(updated.id) ? updated : item
      )
    );

    setEditingProfile(null);
    setNotice("Profile updated successfully.");
  } catch (err) {
    setError(err.message || "Unable to update profile.");
  } finally {
    setSavingEdit(false);
  }
}

function deleteProfile(profile) {
  if (!canManageProfile(profile)) {
    setError("You do not have permission to delete this assigned task.");
    return;
  }
  setDeletingProfile(profile);
}

async function confirmDelete() {
  if (!deletingProfile) return;

  setDeleting(true);
  setError("");
  setNotice("");

  try {
    const response = await fetch(
      `${API}/profiles/${encodeURIComponent(deletingProfile.id)}`,
      { method: "DELETE", credentials: "include" }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.message || "Profile deletion failed.");
    }

    setProfiles(current =>
      current.filter(
        item => String(item.id) !== String(deletingProfile.id)
      )
    );

    setDeletingProfile(null);
    setNotice("Profile deleted successfully.");
  } catch (err) {
    setError(err.message || "Unable to delete profile.");
  } finally {
    setDeleting(false);
  }
}


  // Bulk export scope: selected profiles (visible under the current tab/filters), else all filtered.
  // Sub Admin can export only the leads they saved themselves.
  const exportScopeProfiles = useMemo(() => {
    const selected = new Set(selectedProfiles.map(String));
    const base = selected.size ? filtered.filter(item => selected.has(String(item.id))) : filtered;
    if (authUser?.role === "Sub Admin") return base.filter(item => String(item.createdById || "") === String(authUser.id));
    return base;
  }, [filtered, selectedProfiles, authUser]);
  const canBulkExport = authUser?.role === "Admin" || (authUser?.role === "Sub Admin" && leadTab === "own");

  function getExportProfiles(profile = null) {
    if (profile) return [profile];
    return exportScopeProfiles;
  }

  function exportRows(sourceProfiles) {
    return sourceProfiles.map(profile => ({
      "Name": profile.name || "Not Available",
      "Designation": profile.designation || profile.headline || "Not Available",
      "Company": profile.company || "Not Available",
      "Location": [profile.city, profile.country].filter(value => value && value !== "Not Available").join(", ") || profile.location || "Not Available",
      "Business Email": profile.email || "Not Available",
      "Personal Email": profile.personalEmail || "Not Available",
      "Phone": profile.phone || "Not Available"
    }));
  }

  async function exportProfiles(format, profile = null) {
    const sourceProfiles = getExportProfiles(profile);
    if (!sourceProfiles.length) {
      setNotice("Export panna profiles available illa.");
      setExportMenuFor(null);
      return;
    }

    setExportingFormat(format);
    setError("");
    setNotice("");
    try {
      const rows = exportRows(sourceProfiles);
      const dateStamp = new Date().toISOString().slice(0, 10);

      if (format === "excel") {
        const ExcelJS = (await import("exceljs")).default;
        const workbook = new ExcelJS.Workbook();
        workbook.creator = "LinkedIn Lead List";
        workbook.created = new Date();
        workbook.subject = "LinkedIn profile contact list";
        workbook.title = "LinkedIn Lead List";
        const sheet = workbook.addWorksheet("Lead List", {
          views: [{ state: "frozen", ySplit: 4 }],
          properties: { defaultRowHeight: 22 }
        });

        sheet.mergeCells("A1:G1");
        sheet.getCell("A1").value = "LINKEDIN LEAD LIST";
        sheet.getCell("A1").font = { name: "Aptos Display", size: 18, bold: true, color: { argb: "FFFFFFFF" } };
        sheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1769AA" } };
        sheet.getCell("A1").alignment = { vertical: "middle", horizontal: "left", indent: 1 };
        sheet.getRow(1).height = 38;

        sheet.mergeCells("A2:G2");
        sheet.getCell("A2").value = `Exported on ${new Date().toLocaleString()}  •  ${rows.length} profile(s)`;
        sheet.getCell("A2").font = { name: "Aptos", size: 10, italic: true, color: { argb: "FF526579" } };
        sheet.getCell("A2").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEAF3FB" } };
        sheet.getCell("A2").alignment = { vertical: "middle", indent: 1 };
        sheet.getRow(2).height = 25;
        sheet.addRow([]);

        const headers = Object.keys(rows[0]);
        const headerRow = sheet.addRow(headers);
        headerRow.height = 30;
        headerRow.eachCell(cell => {
          cell.font = { name: "Aptos", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF245B86" } };
          cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
          cell.border = { bottom: { style: "medium", color: { argb: "FF42B7C5" } } };
        });

        rows.forEach((record, index) => {
          const row = sheet.addRow(headers.map(header => record[header]));
          row.height = 28;
          row.eachCell(cell => {
            cell.font = { name: "Aptos", size: 10, color: { argb: "FF26364A" } };
            cell.alignment = { vertical: "middle", wrapText: true };
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: index % 2 === 0 ? "FFF3F8FC" : "FFFFFFFF" } };
            cell.border = { bottom: { style: "hair", color: { argb: "FFDCE6EF" } } };
          });
        });
        [25, 32, 25, 27, 34, 34, 20].forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
        sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + rows.length, column: 7 } };
        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `linkedin-lead-list-${dateStamp}.xlsx`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
      } else {
        const { jsPDF } = await import("jspdf");
        const autoTableModule = await import("jspdf-autotable");
        const autoTable = autoTableModule.default;
        const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
        doc.setFillColor(23, 105, 170);
        doc.rect(0, 0, 297, 29, "F");
        doc.setTextColor(255, 255, 255);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(18);
        doc.text("LINKEDIN LEAD LIST", 14, 13);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.text(`Exported on ${new Date().toLocaleString()}  |  ${rows.length} profile(s)`, 14, 21);
        autoTable(doc, {
          startY: 35,
          head: [Object.keys(rows[0])],
          body: rows.map(row => Object.values(row)),
          theme: "grid",
          margin: { left: 12, right: 12, bottom: 18 },
          styles: { font: "helvetica", fontSize: 7.5, cellPadding: 3, textColor: [38, 54, 74], lineColor: [220, 230, 239], lineWidth: 0.15, overflow: "linebreak" },
          headStyles: { fillColor: [36, 91, 134], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8 },
          alternateRowStyles: { fillColor: [241, 247, 252] },
          didDrawPage: () => {
            const pageCount = doc.internal.getNumberOfPages();
            doc.setFontSize(8);
            doc.setTextColor(120, 132, 146);
            doc.text("Confidential • LinkedIn Lead List", 12, 202);
            doc.text(`Page ${doc.internal.getCurrentPageInfo().pageNumber} of ${pageCount}`, 285, 202, { align: "right" });
          }
        });
        doc.save(`linkedin-lead-list-${dateStamp}.pdf`);
      }

      setNotice(`${format === "excel" ? "Excel" : "PDF"} export downloaded successfully (${rows.length} profile(s)).`);
      setExportMenuFor(null);
    } catch (err) {
      console.error("Export failed:", err);
      setError("Export failed. Please try again.");
    } finally {
      setExportingFormat("");
    }
  }


  async function logout() {
    try {
      await fetch(`${API}/auth/logout`, { method: "POST", credentials: "include" });
    } finally {
      navigateToPage("leads");
      setAuthUser(null);
      setProfiles([]);
      setNotice("");
      setLoginError("");
    }
  }

  if (authLoading) {
    return <main className="authScreen"><div className="authCard"><div className="brandIcon"><Linkedin size={22}/></div><h1>ProfileDesk</h1><p>Checking your session...</p></div></main>;
  }
  if (!authUser) {
    return (
      <main className="authScreen">
        <form className="authCard" onSubmit={submitPinLogin}>
          <div className="brandIcon"><Linkedin size={22}/></div>
          <h1>ProfileDesk</h1><p>Sign in to access the Lead List</p>
          <label>Role<select value={loginRole} onChange={(event) => { setLoginRole(event.target.value); setLoginUsername(""); }}>
            <option value="Admin">Admin</option><option value="Sub Admin">Sub Admin</option><option value="Employee">Employee</option>
          </select></label>
          {loginRole !== "Admin" && <label>User Name<input type="text" autoComplete="username" value={loginUsername} onChange={(event) => setLoginUsername(event.target.value)} placeholder="Enter your user name" required/></label>}
          <label>PIN<input type="password" inputMode="numeric" autoComplete="current-password" maxLength={8} value={loginPin} onChange={(event) => setLoginPin(event.target.value.replace(/[^0-9]/g, ""))} placeholder="Enter your PIN" required/></label>
          {loginError && <div className="errorBox">{loginError}</div>}
          <button className="primaryBtn" type="submit" disabled={loginBusy || (loginRole !== "Admin" && !loginUsername.trim()) || loginPin.length < 4}>{loginBusy ? "Signing in..." : "Login"}</button>
        </form>
      </main>
    );
  }

  return (
    <main className="page">
      <aside className="appSidebar">
        <div className="sidebarBrand">PD</div>
        <nav aria-label="Main navigation">
          <button type="button" className="sidebarNavItem" title="Home"><Home size={20}/></button>
          <button type="button" className="sidebarNavItem" title="Search"><Search size={20}/></button>
          <button type="button" className="sidebarNavItem" title="Companies"><BriefcaseBusiness size={20}/></button>
          <button type="button" onClick={() => navigateToPage("leads")} className={"sidebarNavItem" + (activePage === "leads" ? " active" : "")} title="Lead List"><ContactRound size={20}/></button>
          <button type="button" onClick={() => navigateToPage("assigned-tasks")} className={"sidebarNavItem" + (activePage === "assigned-tasks" ? " active" : "")} title="Assigned Task" aria-label="Assigned Task"><ListTodo size={20}/></button>
          {authUser.role === "Admin" && <button type="button" onClick={() => navigateToPage("employees")} className={"sidebarNavItem" + (activePage === "employees" ? " active" : "")} title="Employee Account" aria-label="Employee Account"><Users size={20}/></button>}
          <button type="button" className="sidebarNavItem" title="Settings"><Settings size={20}/></button>
        </nav>
        <div className="sidebarBottom"><Linkedin size={19}/></div>
      </aside>
      <header className="topbar">
        <div className="brand">
          <span className="brandIcon"><Linkedin size={21} /></span>
          <div><strong>ProfileDesk</strong><small>LinkedIn data viewer</small></div>
        </div>
        <div className="profileMenu" onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setProfileMenuOpen(false);
        }}>
          <button
            type="button"
            className="profileAvatarButton"
            aria-label="Open account menu"
            aria-haspopup="true"
            aria-expanded={profileMenuOpen}
            onClick={() => setProfileMenuOpen((open) => !open)}
          >
            <span className="headerAvatar">{(authUser.name || authUser.email || "U").trim().charAt(0).toUpperCase()}</span>
            <ChevronDown size={15} />
          </button>
          {profileMenuOpen && (
            <div className="profileDropdown" role="menu">
              <div className="profileDropdownName">{authUser.name || "User"}</div>
              <div className="profileDropdownRole">{authUser.role}</div>
              <div className="profileDropdownDivider" />
              <button type="button" className="profileDropdownLogout" role="menuitem" onClick={logout}>
                <LogOut size={15} /> Logout
              </button>
            </div>
          )}
        </div>
      </header>

      {activePage === "leads" ? (
        <>
      <section className="hero heroWithAction">
        <div><p className="eyebrow">LINKEDIN CONTACTS</p><h1>Lead List</h1><p className="subtext">Manage saved LinkedIn profiles and contact details.</p></div>
        {canImport && (
          <>
            <button type="button" className="importBtn" onClick={() => importInputRef.current?.click()}><Upload size={16}/>Import</button>
            <input ref={importInputRef} type="file" accept=".csv,text/csv" hidden onChange={handleImportFile}/>
          </>
        )}
      </section>
      {/* <form className="extractPanel" onSubmit={extractProfile}>
        <div className="extractHeading"><div><h2>Extract LinkedIn Profile</h2><p>Other members' profile extraction requires separate LinkedIn-approved API access.</p></div><span className="extractIcon"><DownloadCloud size={20}/></span></div>
        <div className="extractControls">
          <input aria-label="LinkedIn profile URL" type="url" value={profileUrl} onChange={(event) => setProfileUrl(event.target.value)} placeholder="https://www.linkedin.com/in/profile-name/" required />
          <button className="primaryBtn" type="submit" disabled={extracting || !profileUrl.trim()}>{extracting ? "Checking..." : "Extract Profile"}</button>
        </div>
      </form> */}

      {error && <div className="errorBox"><AlertCircle size={15}/>{error}</div>}
      {notice && <div className="successBox"><CheckCircle2 size={15}/>{notice}</div>}

      <div className="leadWorkspace">
        <aside className="filterPanel">
          <div className="filterPanelHeading"><div><SlidersHorizontal size={16}/><strong>Filters</strong></div><button type="button" onClick={() => { setFilters({ name: "", location: "", company: "", title: "", industry: "", revealed: "all", status: "all", experience: "all" }); setSearch(""); setLeadAssignedToFilter("all"); setSavedByFilter("all"); setLeadAssignedByFilter("all"); setLeadDateFilter(""); setLeadTodayOnly(false); setCurrentPage(1); }}>Clear all</button></div>
          {authUser.role === "Admin" && (
              <div className="filterFields filterSelects savedByFilter savedByTop">
                <label><span>Saved by</span><select value={savedByFilter} onChange={e => { setSavedByFilter(e.target.value); setCurrentPage(1); }}><option value="all">All team members</option>{savedByOptions.map(row => <option key={row.userId} value={row.userId}>{row.name}{row.role ? ` (${row.role})` : ""} · {row.total} saved</option>)}</select></label>
                {selectedSavedBy && (
                  <div className="savedByStats">
                    <div className="savedByTotal"><strong>{selectedSavedBy.total}</strong><span>profiles saved</span></div>
                    <div className="savedByGrid">
                      <span>Today<strong>{selectedSavedBy.today}</strong></span>
                      <span>In Lead List<strong>{selectedSavedBy.inLeadList}</strong></span>
                      <span>Assigned<strong>{selectedSavedBy.assigned}</strong></span>
                      <span>Extension<strong>{selectedSavedBy.extension}</strong></span>
                      <span>Automation<strong>{selectedSavedBy.automation}</strong></span>
                      <span>Import<strong>{selectedSavedBy.imported}</strong></span>
                    </div>
                  </div>
                )}
              </div>
            )}
          <div className="filterFields">
            <label><span>Contact name</span><input value={filters.name} onChange={e => setFilters(v => ({ ...v, name: e.target.value }))} placeholder="Contact name"/></label>
            <label><span>Contact location</span><input value={filters.location} onChange={e => setFilters(v => ({ ...v, location: e.target.value }))} placeholder="Contact location"/></label>
            <label><span>Company</span><input value={filters.company} onChange={e => setFilters(v => ({ ...v, company: e.target.value }))} placeholder="Company"/></label>
            <label><span>Title</span><input value={filters.title} onChange={e => setFilters(v => ({ ...v, title: e.target.value }))} placeholder="Title"/></label>
            <label><span>Industry</span><input value={filters.industry} onChange={e => setFilters(v => ({ ...v, industry: e.target.value }))} placeholder="Industry"/></label>
          </div>
          <div className="filterFields filterSelects">
            {authUser.role === "Admin" && <label><span>Assigned To</span><select value={leadAssignedToFilter} onChange={e => { setLeadAssignedToFilter(e.target.value); setCurrentPage(1); }}><option value="all">All</option><optgroup label="Admin"><option value="admin">Admin</option></optgroup><optgroup label="Sub Admins">{assignableUsers.filter(user => user.role === "Sub Admin").map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</optgroup><optgroup label="Employees">{assignableUsers.filter(user => user.role === "Employee").map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</optgroup></select></label>}
            {authUser.role === "Sub Admin" && leadTab === "own" && <label><span>Assigned To</span><select value={leadAssignedToFilter} onChange={e => { setLeadAssignedToFilter(e.target.value); setCurrentPage(1); }}><option value="all">All Employees</option>{assignableUsers.filter(user => user.role === "Employee").map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>}
            {authUser.role === "Employee" && leadTab === "own" && <label><span>Assigned By</span><select value={leadAssignedByFilter} onChange={e => { setLeadAssignedByFilter(e.target.value); setCurrentPage(1); }}><option value="all">All Sub Admins</option>{assignableUsers.filter(user => user.role === "Sub Admin").map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>}
            <label><span>Date</span><input type="date" value={leadDateFilter} onChange={e => { setLeadDateFilter(e.target.value); setCurrentPage(1); }}/></label>
            <label className="leadTodayFilter"><input type="checkbox" checked={leadTodayOnly} onChange={e => { setLeadTodayOnly(e.target.checked); setCurrentPage(1); }}/>Today</label>
            <label><span>By work experience</span><select value={filters.experience} onChange={e => { setFilters(v => ({ ...v, experience: e.target.value })); setCurrentPage(1); }}><option value="all">All experience</option>{EXPERIENCE_RANGES.map(range => <option key={range.value} value={range.value}>{range.label}</option>)}<option value="unknown">Not available</option></select></label><label><span>By revealed contacts</span><select value={filters.revealed} onChange={e => setFilters(v => ({ ...v, revealed: e.target.value }))}><option value="all">All contacts</option><option value="yes">With contact details</option><option value="no">Without contact details</option></select></label>
            <label><span>By profile status</span><select value={filters.status} onChange={e => setFilters(v => ({ ...v, status: e.target.value }))}><option value="all">All profiles</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
          </div>
          <button className="filterSearchBtn" type="button" onClick={() => setCurrentPage(1)}><Search size={16}/> SEARCH</button>
        </aside>
        <div className="resultsColumn">
          {(authUser.role === "Admin" || authUser.role === "Sub Admin") && (
            <form className="automationPanel" onSubmit={runAutomationFetch}>
              <div className="automationHeading">
                <span className="automationIcon"><Bot size={18}/></span>
                <div><h2>LinkedIn Automation Fetch</h2><p>Enter city and company. Matching profiles with contact details are added to the Lead List automatically.</p></div>
              </div>
              <div className="automationFields">
                <label><span>City *</span><input value={automationForm.city} onChange={e => setAutomationForm(v => ({ ...v, city: e.target.value }))} placeholder="e.g. Chennai" required/></label>
                <label><span>Company name *</span><input value={automationForm.company} onChange={e => setAutomationForm(v => ({ ...v, company: e.target.value }))} placeholder="e.g. Zoho" required/></label>
                <label><span>Job title (optional)</span><input value={automationForm.title} onChange={e => setAutomationForm(v => ({ ...v, title: e.target.value }))} placeholder="e.g. Manager"/></label>
                <label><span>Max profiles</span><select value={automationForm.limit} onChange={e => setAutomationForm(v => ({ ...v, limit: Number(e.target.value) }))}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label>
                <button className="primaryBtn automationBtn" type="submit" disabled={automationBusy}>{automationBusy ? "Fetching..." : "Fetch Profiles"}</button>
              </div>
              <p className="automationHint">Each new profile uses 1 SignalHire credit. Profiles already in the Lead List are skipped.</p>
              {automationResult && (automationResult.ok ? (
                <div className="successBox automationMessage"><CheckCircle2 size={15}/>
                  <span>{automationResult.message} Matches: {automationResult.totalMatches ?? 0} · Checked: {automationResult.searched ?? 0} · Already saved: {automationResult.alreadySaved ?? 0} · No data: {automationResult.notFound ?? 0}{automationResult.noContact ? ` · No email/phone: ${automationResult.noContact}` : ""}{automationResult.credits !== null && automationResult.credits !== undefined ? ` · Credits left: ${automationResult.credits}` : ""}{automationResult.stoppedReason ? ` · ${automationResult.stoppedReason}` : ""}</span>
                </div>
              ) : (
                <div className="errorBox automationMessage"><AlertCircle size={15}/>{automationResult.message}</div>
              ))}
            </form>
          )}
          <section className="stats">
            <div className="statCard"><span className="statIcon"><Users size={19} /></span><div><small>Total profiles</small><strong>{profiles.length}</strong></div></div>
            <div className="statCard"><span className="statIcon blue"><Linkedin size={19} /></span><div><small>Showing results</small><strong>{filtered.length}</strong></div></div>
          </section>

      <section className="tablePanel">
        {(authUser.role === "Sub Admin" || authUser.role === "Employee") && <div className="leadTabs"><button type="button" className={leadTab === "admin" ? "active" : ""} onClick={() => { setLeadTab("admin"); setSelectedProfiles([]); setCurrentPage(1); }}>Assigned by Admin</button><button type="button" className={leadTab === "own" ? "active" : ""} onClick={() => { setLeadTab("own"); setSelectedProfiles([]); setCurrentPage(1); }}>{authUser.role === "Sub Admin" ? "Assigned by Own" : "Assigned by Sub Admin"}</button></div>}
        <div className="tableToolbar leadToolbar"><div className="leadToolbarTitle"><h2>Lead List</h2><p>{filtered.length} profiles</p></div><div className="toolbarActions">{(authUser.role === "Admin" || authUser.role === "Sub Admin") && <div className="assignmentControls"><span>{selectedProfiles.length} selected</span><select value={assignedToId} onChange={(event) => setAssignedToId(event.target.value)}><option value="">Assigned To</option>{assignableUsers.map((user) => <option key={user.id} value={user.id}>{user.name} ({user.role})</option>)}</select><button className="primaryBtn" type="button" onClick={assignSelectedProfiles} disabled={assigning || !selectedProfiles.length || !assignedToId}>{assigning ? "Submitting..." : "Submit"}</button>{canBulkDelete && <button className="bulkDeleteBtn" type="button" onClick={() => setBulkDeleteOpen(true)} disabled={bulkDeleting || !bulkDeleteIds.length} title="Delete selected profiles"><Trash2 size={15}/>Delete{bulkDeleteIds.length ? ` (${bulkDeleteIds.length})` : ""}</button>}{canBulkExport && <div className="rowExportWrap bulkExportWrap"><button className="bulkExportBtn" type="button" disabled={!exportScopeProfiles.length || Boolean(exportingFormat)} onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); const menuWidth = 168; const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth)); setExportMenuPosition({ left, top: rect.bottom + 7 }); setExportMenuFor(current => current === "bulk" ? null : "bulk"); }} aria-expanded={exportMenuFor === "bulk"} title={selectedProfiles.length ? "Export selected profiles" : "Export all profiles in this list"}><DownloadCloud size={15}/>{exportingFormat ? "Exporting..." : `Export (${exportScopeProfiles.length})`}<ChevronDown size={13}/></button>{exportMenuFor === "bulk" && <div className="exportDropdown" style={exportMenuPosition}><button type="button" onClick={() => exportProfiles("excel")} disabled={Boolean(exportingFormat)}><FileSpreadsheet size={15}/>Excel (.xlsx)</button><button type="button" onClick={() => exportProfiles("pdf")} disabled={Boolean(exportingFormat)}><FileText size={15}/>PDF (.pdf)</button></div>}</div>}</div>}<div className="searchBox"><Search size={17}/><input value={search} onChange={(event) =>{ setSearch(event.target.value);setCurrentPage(1);}} placeholder="Search name, designation, company, email, phone..." /></div><button className="iconBtn" onClick={() => loadProfiles()} title="Refresh" type="button"><RefreshCw size={17}/></button></div></div>

{viewingProfile && (
  <div className="modalBackdrop" onClick={() => setViewingProfile(null)}>
    <div
      className="detailsModal"
      onClick={(e) => e.stopPropagation()}
      style={{ maxWidth: "780px", width: "95%" }}
    >
      <div className="modalHeader" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          {viewingProfile.photoUrl && viewingProfile.photoUrl !== "Not Available" ? (
            <img
              src={viewingProfile.photoUrl}
              alt=""
              style={{ width: "64px", height: "64px", borderRadius: "50%", objectFit: "cover" }}
              referrerPolicy="no-referrer"
            />
          ) : (
            <div
              style={{
                width: "64px",
                height: "64px",
                borderRadius: "50%",
                background: "#e2e8f0",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: "bold",
                fontSize: "24px",
                color: "#475569"
              }}
            >
              {(viewingProfile.name || "?").charAt(0)}
            </div>
          )}
          <div>
            <h2 style={{ margin: "0 0 4px", fontSize: "20px" }}>{viewingProfile.name || "Not Available"}</h2>
            <p style={{ margin: "0 0 4px", color: "#475569", fontWeight: 500, fontSize: "14px" }}>
              {viewingProfile.designation || viewingProfile.headline || "Not Available"}
            </p>
            <p style={{ margin: 0, color: "#64748b", fontSize: "13px" }}>
              🏢 {viewingProfile.company || "Not Available"} • 📍 {[viewingProfile.city, viewingProfile.country].filter(c => c && c !== "Not Available").join(", ") || viewingProfile.location || "Not Available"}
            </p>
          </div>
        </div>

        <button
          className="closeBtn"
          type="button"
          onClick={() => setViewingProfile(null)}
          style={{ background: "none", border: "none", fontSize: "24px", cursor: "pointer", color: "#64748b" }}
        >
          ×
        </button>
      </div>

      <div style={{ marginTop: "20px", display: "flex", flexDirection: "column", gap: "16px" }}>
        {/* Contact Information */}
        <div style={{ background: "#f8fafc", padding: "14px 16px", borderRadius: "8px", border: "1px solid #e2e8f0" }}>
          <h3 style={{ fontSize: "13px", margin: "0 0 10px", color: "#0f172a", textTransform: "uppercase", letterSpacing: "0.5px" }}>
            📞 Contact Information
          </h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "12px" }}>
            <div>
              <span style={{ fontSize: "12px", color: "#64748b" }}>Business Email</span>
              <div style={{ fontWeight: 600, color: "#1e293b", fontSize: "14px" }}>{viewingProfile.email || "Not Available"}</div>
            </div>
            <div>
              <span style={{ fontSize: "12px", color: "#64748b" }}>Personal Email</span>
              <div style={{ fontWeight: 600, color: "#1e293b", fontSize: "14px" }}>{viewingProfile.personalEmail || "Not Available"}</div>
            </div>
            <div>
              <span style={{ fontSize: "12px", color: "#64748b" }}>Mobile Phone</span>
              <div style={{ fontWeight: 600, color: "#1e293b", fontSize: "14px" }}>{viewingProfile.phone || "Not Available"}</div>
            </div>
          </div>
        </div>

        {/* Work Experience */}
        <div>
          <h3 style={{ fontSize: "13px", margin: "0 0 10px", color: "#0f172a", textTransform: "uppercase", letterSpacing: "0.5px" }}>
            💼 Work Experience ({viewingProfile.experiences?.length ?? viewingProfile.experienceCount ?? 0})
          </h3>
          {viewingProfile.experiences && viewingProfile.experiences.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {viewingProfile.experiences.map((exp, idx) => (
                <div key={idx} style={{ padding: "10px 14px", background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "8px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                    <strong style={{ color: "#0f172a", fontSize: "14px" }}>{exp.position || "Not Available"}</strong>
                    <span style={{ fontSize: "12px", color: "#64748b" }}>
                      {[exp.started, exp.ended].filter(Boolean).join(" - ") || (exp.current ? "Present" : "")}
                    </span>
                  </div>
                  <div style={{ color: "#2563eb", fontSize: "13px", fontWeight: 500, margin: "2px 0 4px" }}>
                    {exp.company || "Not Available"}
                  </div>
                  {exp.summary && <p style={{ fontSize: "12px", color: "#475569", margin: "4px 0 0" }}>{exp.summary}</p>}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: "#64748b", fontSize: "13px", fontStyle: "italic" }}>{viewLoading ? "Loading..." : "Not Available"}</div>
          )}
        </div>

        {/* Education Details */}
        <div>
          <h3 style={{ fontSize: "13px", margin: "0 0 10px", color: "#0f172a", textTransform: "uppercase", letterSpacing: "0.5px" }}>
            🎓 Education Details ({viewingProfile.educations?.length || 0})
          </h3>
          {viewingProfile.educations && viewingProfile.educations.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {viewingProfile.educations.map((edu, idx) => (
                <div key={idx} style={{ padding: "10px 14px", background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "8px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                    <strong style={{ color: "#0f172a", fontSize: "14px" }}>{edu.university || "Not Available"}</strong>
                    <span style={{ fontSize: "12px", color: "#64748b" }}>
                      {[edu.startedYear, edu.endedYear].filter(Boolean).join(" - ")}
                    </span>
                  </div>
                  <div style={{ color: "#475569", fontSize: "13px", marginTop: "2px" }}>
                    {[edu.degree, edu.faculty].filter(Boolean).join(" • ") || "Not Available"}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: "#64748b", fontSize: "13px", fontStyle: "italic" }}>{viewLoading ? "Loading..." : "Not Available"}</div>
          )}
        </div>

        {/* Skills */}
        <div>
          <h3 style={{ fontSize: "13px", margin: "0 0 10px", color: "#0f172a", textTransform: "uppercase", letterSpacing: "0.5px" }}>
            ⭐ Skills ({viewingProfile.skills?.length || 0})
          </h3>
          {viewingProfile.skills && viewingProfile.skills.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {viewingProfile.skills.map((skill, idx) => (
                <span
                  key={idx}
                  style={{
                    background: "#eff6ff",
                    color: "#1d4ed8",
                    border: "1px solid #bfdbfe",
                    padding: "3px 8px",
                    borderRadius: "12px",
                    fontSize: "12px",
                    fontWeight: 500
                  }}
                >
                  {skill}
                </span>
              ))}
            </div>
          ) : (
            <div style={{ color: "#64748b", fontSize: "13px", fontStyle: "italic" }}>{viewLoading ? "Loading..." : "Not Available"}</div>
          )}
        </div>

        {/* Footer / Social Link */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "14px", borderTop: "1px solid #e2e8f0" }}>
          {viewingProfile.profileUrl && viewingProfile.profileUrl !== "Not Available" ? (
            <a
              href={viewingProfile.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                color: "#0a66c2",
                fontWeight: 600,
                textDecoration: "none",
                fontSize: "13px"
              }}
            >
              <Linkedin size={16} /> Open LinkedIn Profile ↗
            </a>
          ) : (
            <span style={{ fontSize: "12px", color: "#64748b" }}>LinkedIn: Not Available</span>
          )}

          {canManageProfile(viewingProfile) && <button
            type="button"
            className="editBtn"
            onClick={() => {
              const p = viewingProfile;
              setViewingProfile(null);
              startEdit(p);
            }}
          >
            Edit Profile
          </button>}
        </div>
      </div>
    </div>
  </div>
)}

{editingProfile && (
  <div className="modalBackdrop" onClick={() => setEditingProfile(null)}>
    <form
      className="detailsModal editModal"
      onSubmit={saveEdit}
      onClick={e => e.stopPropagation()}
    >
      <div className="modalHeader">
        <div>
          <p className="eyebrow">PROFILE MANAGEMENT</p>
          <h2>Edit Profile</h2>
          <p>Update LinkedIn profile details.</p>
        </div>

        <button
          className="closeBtn"
          type="button"
          onClick={() => setEditingProfile(null)}
        >
          ×
        </button>
      </div>

      <div className="formGrid editFormGrid">
        {[
          ["name", "Name"],
          ["headline", "Designation"],
          ["company", "Company Name"],
          ["location", "Location"],
          ["email", "Email"],
          ["phone", "Phone"]
        ].map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              value={editForm[key]}
              onChange={e =>
                setEditForm(current => ({
                  ...current,
                  [key]: e.target.value
                }))
              }
            />
          </label>
        ))}
      </div>

      <div className="formActions">
        <button
          className="secondaryBtn"
          type="button"
          onClick={() => setEditingProfile(null)}
        >
          Cancel
        </button>

        <button className="primaryBtn" type="submit" disabled={savingEdit}>
          {savingEdit ? "Saving..." : "Save Changes"}
        </button>
      </div>
    </form>
  </div>
)}


{importState && (
  <div className="modalBackdrop" onClick={() => !importState.busy && setImportState(null)}>
    <div className="importModal" onClick={e => e.stopPropagation()}>
      <div className="importModalIcon"><FileSpreadsheet size={24}/></div>
      <h2>Import Profiles</h2>
      <p className="importFileName">{importState.fileName}</p>
      {!importState.result && importState.profiles?.length > 0 && (
        <p><strong>{importState.profiles.length}</strong> profile{importState.profiles.length === 1 ? "" : "s"} found{importState.format === "signalhire" ? " (SignalHire export)" : ""}. Name, title, company, location, emails, phones and work experience will be imported. Profiles already in the Lead List, and rows with no email and no phone, are skipped.{importState.skippedRows ? ` ${importState.skippedRows} row(s) without a name will be ignored.` : ""}</p>
      )}
      {importState.result && (
        <div className="successBox"><CheckCircle2 size={15}/><span>{importState.result.imported} imported · {importState.result.duplicates} duplicate{importState.result.duplicates === 1 ? "" : "s"} skipped{importState.result.noContact ? ` · ${importState.result.noContact} without email/phone skipped` : ""}{importState.result.invalid ? ` · ${importState.result.invalid} invalid` : ""}</span></div>
      )}
      {importState.error && <div className="errorBox"><AlertCircle size={15}/>{importState.error}</div>}
      <div className="deleteModalActions">
        {importState.result ? (
          <button type="button" className="primaryBtn" onClick={() => setImportState(null)}>Done</button>
        ) : (
          <>
            <button type="button" className="cancelDeleteBtn" disabled={importState.busy} onClick={() => setImportState(null)}>Cancel</button>
            {importState.profiles?.length > 0 && <button type="button" className="primaryBtn" disabled={importState.busy} onClick={confirmImport}>{importState.busy ? "Importing..." : `Import ${importState.profiles.length}`}</button>}
          </>
        )}
      </div>
    </div>
  </div>
)}
{bulkDeleteOpen && (
  <div className="modalBackdrop" onClick={() => !bulkDeleting && setBulkDeleteOpen(false)}>
    <div className="deleteConfirmModal" onClick={e => e.stopPropagation()}>
      <div className="deleteIcon"><Trash2 size={26}/></div>
      <h2>Delete {bulkDeleteIds.length} Profile{bulkDeleteIds.length === 1 ? "" : "s"}?</h2>
      <p>Are you sure you want to delete the <strong>{bulkDeleteIds.length} selected profile{bulkDeleteIds.length === 1 ? "" : "s"}</strong>?</p>
      <p className="deleteWarning">This action cannot be undone. The profiles will be permanently removed.</p>
      <div className="deleteModalActions">
        <button type="button" className="cancelDeleteBtn" disabled={bulkDeleting} onClick={() => setBulkDeleteOpen(false)}>Cancel</button>
        <button type="button" className="confirmDeleteBtn" disabled={bulkDeleting} onClick={bulkDeleteSelectedProfiles}>{bulkDeleting ? "Deleting..." : "Yes, Delete All"}</button>
      </div>
    </div>
  </div>
)}
{deletingProfile && (
  <div
    className="modalBackdrop"
    onClick={() => !deleting && setDeletingProfile(null)}
  >
    <div
      className="deleteConfirmModal"
      onClick={e => e.stopPropagation()}
    >
      <div className="deleteIcon">
        <svg
          width="26"
          height="26"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 6h18" />
          <path d="M8 6V4h8v2" />
          <path d="m19 6-1 14H6L5 6" />
          <path d="M10 11v5M14 11v5" />
        </svg>
      </div>

      <h2>Delete Profile?</h2>

      <p>
        Are you sure you want to delete
        <strong> {deletingProfile.name}</strong>?
      </p>

      <p className="deleteWarning">
        This action cannot be undone. The profile will be permanently removed.
      </p>

      <div className="deleteModalActions">
        <button
          type="button"
          className="cancelDeleteBtn"
          disabled={deleting}
          onClick={() => setDeletingProfile(null)}
        >
          Cancel
        </button>

        <button
          type="button"
          className="confirmDeleteBtn"
          disabled={deleting}
          onClick={confirmDelete}
        >
          {deleting ? "Deleting..." : "Yes, Delete"}
        </button>
      </div>
    </div>
  </div>
)}


        {paginationBar("top")}
        <div className="tableWrap"><table className="leadTable"><colgroup><col className="selectCol"/><col className="profileCol"/><col className="companyCol"/><col className="contactCol"/><col className="actionsCol"/></colgroup><thead><tr>
      <th className="checkCell">{paginatedProfiles.some(canSelectProfile) && <input type="checkbox" aria-label="Select all manageable profiles on this page" checked={paginatedProfiles.filter(canSelectProfile).length > 0 && paginatedProfiles.filter(canSelectProfile).every(p => selectedProfiles.includes(String(p.id)))} onChange={e => { const manageableIds = paginatedProfiles.filter(canSelectProfile).map(p => String(p.id)); setSelectedProfiles(e.target.checked ? Array.from(new Set([...selectedProfiles, ...manageableIds])) : selectedProfiles.filter(id => !manageableIds.includes(id))); }} />}</th>
      <th>PROFILE</th><th>COMPANY</th><th>CONTACT DETAILS</th><th className="actionHead">ACTION</th>
    </tr></thead>
    <tbody>{loading ? (
      <tr><td colSpan="5" className="empty">Loading profiles...</td></tr>
    ) : filtered.length === 0 ? (
      <tr><td colSpan="5" className="empty">{authUser.role === "Sub Admin" && leadTab === "own" ? "Your own profiles will appear here once profile ownership tracking is enabled." : "No profiles found. Save profile details from the LinkedIn extension."}</td></tr>
    ) : (
      paginatedProfiles.map((profile) => (
        <tr key={profile.id}>
          <td className="checkCell">{canSelectProfile(profile) && <input type="checkbox" aria-label={`Select ${profile.name || "profile"}`} checked={selectedProfiles.includes(String(profile.id))} onChange={e => setSelectedProfiles(current => e.target.checked ? [...current, String(profile.id)] : current.filter(id => id !== String(profile.id)))}/>}</td>
          <td><div className="profileCell">
            {profile.photoUrl && profile.photoUrl !== "Not Available" ? <img className="profileAvatar" src={profile.photoUrl} alt="" referrerPolicy="no-referrer"/> : <span className="profileAvatarPlaceholder">{(profile.name || "?").charAt(0).toUpperCase()}</span>}
            <div className="profileText"><button type="button" className="profileName" onClick={() => openProfileView(profile)}>{profile.name || "Not Available"}</button><span>{profile.designation || profile.headline || "Not Available"}</span>{authUser.role === "Employee" && leadTab === "own" && profile.assignment?.assignedByRole === "Sub Admin" && profile.assignment?.assignedByName ? <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "5px" }}>{profile.profileUrl && profile.profileUrl !== "Not Available" && <a href={profile.profileUrl} target="_blank" rel="noopener noreferrer" className="profileSocial"><Linkedin size={13}/></a>}{profile.fetchedVia === "automation" && <span className="automationBadge"><Bot size={11}/>By Automation</span>}<span style={{ display: "inline-flex", alignItems: "center", maxWidth: "180px", padding: "3px 8px", borderRadius: "999px", background: "#e0f2fe", border: "1px solid #7dd3fc", color: "#075985", fontSize: "11px", fontWeight: 700, lineHeight: 1.3, whiteSpace: "normal" }}>Assigned by: {profile.assignment.assignedByName}</span></div> : (profile.profileUrl && profile.profileUrl !== "Not Available") || profile.fetchedVia === "automation" ? <div className="profileSocialStack">{profile.profileUrl && profile.profileUrl !== "Not Available" && <a href={profile.profileUrl} target="_blank" rel="noopener noreferrer" className="profileSocial"><Linkedin size={13}/></a>}{profile.fetchedVia === "automation" && <span className="automationBadge"><Bot size={11}/>By Automation</span>}</div> : null}{authUser.role === "Admin" && profile.createdByRole === "Sub Admin" && profile.createdByName && <span className="profileCreatorBadge">{profile.createdByName}</span>}</div>
          </div></td>
          <td><div className="companyCell"><span className="companyMark">{(profile.company || "C").charAt(0).toUpperCase()}</span><div><strong>{profile.company || "Not Available"}</strong><span><MapPin size={12}/>{[profile.city, profile.country].filter(c => c && c !== "Not Available").join(", ") || profile.location || "Not Available"}</span></div></div></td>
          <td><div className="contactCell"><span><Mail size={14}/><span>{profile.email || "Not Available"}</span></span>{profile.personalEmail && profile.personalEmail !== profile.email && <span className="secondaryContact"><Mail size={14}/><span>{profile.personalEmail}</span></span>}<span><Phone size={14}/><span>{profile.phone || "Not Available"}</span></span></div></td>
          <td><div className="actionButtons"><button className="viewBtn" type="button" onClick={() => openProfileView(profile)} title="View full details">View</button>{canManageProfile(profile) && <><button className="editBtn" type="button" onClick={() => startEdit(profile)} title="Edit profile">Edit</button><button className="deleteBtn" type="button" onClick={() => deleteProfile(profile)} title="Delete profile"><MoreHorizontal size={15}/></button></>}<div className="rowExportWrap"><button className="exportBtn" type="button" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); const menuHeight = 85; const menuWidth = 168; const top = rect.bottom + menuHeight + 7 <= window.innerHeight ? rect.bottom + 7 : Math.max(8, rect.top - menuHeight - 7); const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth)); setExportMenuPosition({ left, top }); setExportMenuFor(current => current === String(profile.id) ? null : String(profile.id)); }} aria-expanded={exportMenuFor === String(profile.id)} title="Export profiles"><DownloadCloud size={13}/>Export<ChevronDown size={12}/></button>{exportMenuFor === String(profile.id) && <div className="exportDropdown" style={exportMenuPosition}><button type="button" onClick={() => exportProfiles("excel")} disabled={Boolean(exportingFormat)}><FileSpreadsheet size={15}/>Excel (.xlsx)</button><button type="button" onClick={() => exportProfiles("pdf")} disabled={Boolean(exportingFormat)}><FileText size={15}/>PDF (.pdf)</button></div>}</div></div></td>
        </tr>
      ))
    )}</tbody>
    </table></div>
        {paginationBar("bottom")}
        <div className="tableFooter">Showing {filtered.length} of {profiles.length} profiles <span>Profile details received from LinkedIn Contact Finder</span></div>
      </section>
        </div>
      </div>
      <footer>ProfileDesk <span>•</span> React + Express</footer>
        </>
      ) : activePage === "assigned-tasks" ? (
        <>
          <section className="hero"><div><p className="eyebrow">TASK MANAGEMENT</p><h1>Assigned Task</h1><p className="subtext">Track profiles assigned to your team.</p></div></section>
          {error && <div className="errorBox"><AlertCircle size={15}/>{error}</div>}
          {notice && <div className="successBox"><CheckCircle2 size={15}/>{notice}</div>}
          <section className="tablePanel assignedTasksPanel">
            <div className="tableToolbar"><div><h2>Assigned Task List</h2><p>{filteredAssignedTasks.length} assigned profiles</p></div><div className="taskFilters">{["Admin", "Sub Admin"].includes(authUser.role) && <button type="button" className="primaryBtn" onClick={syncExistingAssignedTasksToTelecaller} disabled={syncingAssignedTasks}>{syncingAssignedTasks ? "Syncing..." : "Sync Existing Tasks"}</button>}{authUser.role === "Employee" ? <label>Assigned By<select value={taskAssignedByFilter} onChange={(e) => setTaskAssignedByFilter(e.target.value)}><option value="all">All</option><option value="Admin">Admin</option>{Array.from(new Map(assignedTasks.filter((task) => task.assignment?.assignedByRole === "Sub Admin" && task.assignment?.assignedById).map((task) => [task.assignment.assignedById, { id: task.assignment.assignedById, name: task.assignment.assignedByName || "Sub Admin" }])).values()).map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label> : <label>Assigned To<select value={taskAssignedToFilter} onChange={(e) => setTaskAssignedToFilter(e.target.value)}><option value="all">All</option>{authUser.role === "Sub Admin" && <option value={authUser.id}>Me</option>}{assignableUsers.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>}<label>Date<input type="date" value={taskDateFilter} onChange={(e) => setTaskDateFilter(e.target.value)} /></label><label className="todayFilter"><input type="checkbox" checked={taskTodayOnly} onChange={(e) => setTaskTodayOnly(e.target.checked)} />Today</label><button type="button" className="iconBtn" onClick={loadAssignedTasks} title="Refresh"><RefreshCw size={17}/></button></div></div>
            <div className="tableWrap">
              <table className={`assignedTaskTable ${authUser.role === "Admin" ? "assignedTaskAdmin" : authUser.role === "Sub Admin" ? "assignedTaskSubAdmin" : "assignedTaskEmployee"}`}>
                <thead>
                  <tr>
                    {authUser.role !== "Employee" && <th>ASSIGNED TO</th>}
                    <th>PROFILE</th>
                    <th>COMPANY</th>
                    <th>CONTACT DETAILS</th>
                    {authUser.role !== "Admin" && <th>ASSIGNED BY</th>}
                    <th>ASSIGNED DATE</th>
                    <th>LINKEDIN</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAssignedTasks.length === 0 ? (
                    <tr><td colSpan={authUser.role === "Admin" ? 6 : authUser.role === "Sub Admin" ? 7 : 6} className="empty">No assigned tasks found.</td></tr>
                  ) : filteredAssignedTasks.map((profile) => (
                    <tr key={profile.id}>
                      {authUser.role !== "Employee" && (() => {
                        const assignment = profile.assignment || {};
                        const adminAssignment = profile.adminAssignment || profile.assignmentHistory?.find((item) => item.assignedByRole === "Admin") || assignment;
                        const displayedAssignment = authUser.role === "Admin" ? adminAssignment : assignment;
                        return (
                          <td className="assignedToCell">
                            <strong>{displayedAssignment.assignedToName || "Not Available"}</strong>
                            <small>{displayedAssignment.assignedToRole || ""}</small>
                          </td>
                        );
                      })()}
                      <td>
                        <div className="profileCell">
                          {profile.photoUrl && profile.photoUrl !== "Not Available" ? <img className="profileAvatar" src={profile.photoUrl} alt="" referrerPolicy="no-referrer"/> : <span className="profileAvatarPlaceholder">{(profile.name || "?").charAt(0).toUpperCase()}</span>}
                          <div className="profileText">
                            <span className="profileNameText">{profile.name || "Not Available"}</span>
                            <span>{profile.designation || profile.headline || "Not Available"}</span>
                            {profile.profileUrl && profile.profileUrl !== "Not Available" && <a href={profile.profileUrl} target="_blank" rel="noopener noreferrer" className="profileSocial"><Linkedin size={13}/></a>}
                            {authUser.role === "Admin" && profile.createdByRole === "Sub Admin" && profile.createdByName && <span className="profileCreatorBadge">{profile.createdByName}</span>}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="companyCell">
                          <span className="companyMark">{(profile.company || "C").charAt(0).toUpperCase()}</span>
                          <div><strong>{profile.company || "Not Available"}</strong><span><MapPin size={12}/>{[profile.city, profile.country].filter(c => c && c !== "Not Available").join(", ") || profile.location || "Not Available"}</span></div>
                        </div>
                      </td>
                      <td>
                        <div className="contactCell">
                          <span><Mail size={14}/><span>{profile.email || "Not Available"}</span></span>
                          {profile.personalEmail && profile.personalEmail !== profile.email && <span className="secondaryContact"><Mail size={14}/><span>{profile.personalEmail}</span></span>}
                          <span><Phone size={14}/><span>{profile.phone || "Not Available"}</span></span>
                        </div>
                      </td>
                      {authUser.role !== "Admin" && (() => {
                        const currentAssignment = profile.assignment || {};
                        const originalAdminAssignment = profile.adminAssignment || profile.assignmentHistory?.find((item) => item.assignedByRole === "Admin");
                        const assignedByAdmin = originalAdminAssignment?.assignedByRole === "Admin";
                        return (
                          <td className="assignedByCell">
                            {authUser.role === "Sub Admin" && !assignedByAdmin ? <strong>Own Lead</strong> : <>
                              <strong>{(authUser.role === "Sub Admin" ? originalAdminAssignment?.assignedByName : currentAssignment.assignedByName) || "Not Available"}</strong>
                              <small>{(authUser.role === "Sub Admin" ? originalAdminAssignment?.assignedByRole : currentAssignment.assignedByRole) || ""}</small>
                            </>}
                          </td>
                        );
                      })()}
                      <td>{profile.assignment?.assignedAt ? new Date(profile.assignment.assignedAt).toLocaleDateString() : "Not Available"}</td>
                      <td>{profile.profileUrl && profile.profileUrl !== "Not Available" ? <a className="profileLink" href={profile.profileUrl} target="_blank" rel="noopener noreferrer">Open Profile ↗</a> : "Not Available"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <footer>ProfileDesk <span>•</span> React + Express</footer>
        </>
      ) : (
        <>
          <section className="hero employeeAccountHero">
            <div><p className="eyebrow">ACCOUNT MANAGEMENT</p><h1>Employee Account</h1><p className="subtext">Create and manage Sub Admin and Employee logins.</p></div>
          </section>
          {error && <div className="errorBox"><AlertCircle size={15}/>{error}</div>}
          {notice && <div className="successBox"><CheckCircle2 size={15}/>{notice}</div>}
          <section className="accountAdminPanel employeeAccountPanel">
            <div className="accountPanelHeading"><div><h2>Create Employee Account</h2><p>Add a Sub Admin or Employee login.</p></div></div>
            <form className="accountCreateForm" onSubmit={createUserAccount}>
              <label>User Name<input value={newAccount.username} onChange={(e) => setNewAccount(v => ({ ...v, username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, "") }))} required minLength={3} maxLength={30} autoComplete="username" placeholder="Login user name"/></label>
              <label>Name<input value={newAccount.name} onChange={(e) => setNewAccount(v => ({ ...v, name: e.target.value }))} required placeholder="Full name"/></label>
              <label>Email<input type="email" value={newAccount.email} onChange={(e) => setNewAccount(v => ({ ...v, email: e.target.value }))} required placeholder="Email address"/></label>
              <label>PIN<input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={newAccount.pin} onChange={(e) => setNewAccount(v => ({ ...v, pin: e.target.value.replace(/[^0-9]/g, "") }))} required minLength={4} placeholder="4-8 digit PIN"/></label>
              <label>Role<select value={newAccount.role} onChange={(e) => setNewAccount(v => ({ ...v, role: e.target.value }))}><option value="Employee">Employee</option><option value="Sub Admin">Sub Admin</option></select></label>
              <div className="accountFormActions"><button className="primaryBtn" type="submit" disabled={accountBusy || newAccount.pin.length < 4}>{accountBusy ? "Saving..." : "Create Account"}</button></div>
            </form>
            {accountMessage && <p className="accountMessage">{accountMessage}</p>}
          </section>
          <section className="accountAdminPanel employeeAccountPanel">
            <div className="accountPanelHeading"><div><h2>Employee List</h2><p>{adminUsers.filter((user) => user.role !== "Admin").length} accounts</p></div></div>
            <div className="tableWrap accountTableWrap">
              <table className="accountTable">
                <thead><tr><th>Name</th><th>User Name</th><th>Email</th><th>PIN</th><th>Role</th><th>Action</th></tr></thead>
                <tbody>
                  {adminUsers.filter((user) => user.role !== "Admin").length === 0 ? <tr><td colSpan="6" className="empty">No employee accounts created yet.</td></tr> : adminUsers.filter((user) => user.role !== "Admin").map((user) => (
                    <tr key={user.id}>
                      <td><strong>{user.name || "Not Available"}</strong></td><td><strong title={user.username || ""} style={{ whiteSpace: "nowrap" }}>{user.username || "Not Available"}</strong></td><td>{user.email}</td><td><span className="maskedPin" aria-label="PIN hidden for security">••••••</span></td><td><span className="accountRole">{user.role}</span></td>
                      <td><div className="accountActions"><button type="button" className="editBtn" onClick={() => startEditAccount(user)}>Edit</button><button type="button" className="deleteBtn" onClick={() => setAccountToDelete(user)}>Delete</button></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {editingAccount && (
            <div className="modalBackdrop" onClick={() => !accountBusy && cancelEditAccount()}>
              <div className="detailsModal accountEditModal" role="dialog" aria-modal="true" aria-labelledby="editAccountTitle" onClick={(e) => e.stopPropagation()}>
                <div className="modalHeader">
                  <div><p className="eyebrow">ACCOUNT MANAGEMENT</p><h2 id="editAccountTitle">Edit Employee Account</h2><p>Update account details. Leave PIN blank to keep the current PIN.</p></div>
                  <button type="button" className="closeBtn" onClick={cancelEditAccount} disabled={accountBusy} aria-label="Close">×</button>
                </div>
                <form className="accountCreateForm accountEditForm" onSubmit={createUserAccount}>
                  <label>User Name<input value={newAccount.username} onChange={(e) => setNewAccount(v => ({ ...v, username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, "") }))} required minLength={3} maxLength={30} autoComplete="username" placeholder="Login user name"/></label>
                  <label>Name<input value={newAccount.name} onChange={(e) => setNewAccount(v => ({ ...v, name: e.target.value }))} required placeholder="Full name"/></label>
                  <label>Email<input type="email" value={newAccount.email} onChange={(e) => setNewAccount(v => ({ ...v, email: e.target.value }))} required placeholder="Email address"/></label>
                  <label>PIN<input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={newAccount.pin} onChange={(e) => setNewAccount(v => ({ ...v, pin: e.target.value.replace(/[^0-9]/g, "") }))} placeholder="Leave blank to keep current PIN"/></label>
                  <label>Role<select value={newAccount.role} onChange={(e) => setNewAccount(v => ({ ...v, role: e.target.value }))}><option value="Employee">Employee</option><option value="Sub Admin">Sub Admin</option></select></label>
                  <div className="accountFormActions"><button className="primaryBtn" type="submit" disabled={accountBusy || (Boolean(newAccount.pin) && newAccount.pin.length < 4)}>{accountBusy ? "Saving..." : "Update Account"}</button><button className="secondaryBtn" type="button" onClick={cancelEditAccount} disabled={accountBusy}>Cancel</button></div>
                </form>
                {accountMessage && <p className="accountMessage">{accountMessage}</p>}
              </div>
            </div>
          )}
          {accountToDelete && (
            <div className="modalBackdrop" onClick={() => !accountDeleteBusy && setAccountToDelete(null)}>
              <div className="detailsModal accountDeleteModal" role="dialog" aria-modal="true" aria-labelledby="deleteAccountTitle" onClick={(e) => e.stopPropagation()}>
                <div className="modalHeader"><div><p className="eyebrow">CONFIRM ACTION</p><h2 id="deleteAccountTitle">Delete Account?</h2><p>Are you sure you want to delete {accountToDelete.name}'s account? This action cannot be undone.</p></div></div>
                <div className="formActions"><button type="button" className="secondaryBtn" onClick={() => setAccountToDelete(null)} disabled={accountDeleteBusy}>Cancel</button><button type="button" className="confirmDeleteBtn" onClick={confirmDeleteAccount} disabled={accountDeleteBusy}>{accountDeleteBusy ? "Deleting..." : "Yes, Delete"}</button></div>
              </div>
            </div>
          )}
        </>
      )}

    </main>
  );
}
