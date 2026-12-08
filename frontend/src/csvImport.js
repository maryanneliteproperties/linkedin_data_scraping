// CSV import helpers for the Lead List "Import" button.
// Parses CSV text (quoted fields, commas and line breaks inside quotes, "" escapes)
// and maps SignalHire exports, or simple CSV files with common headers, to profile objects.

/** Parse CSV text into an array of rows (arrays of strings). RFC 4180 style. */
export function parseCsv(text) {
  const input = String(text || "").replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') { field += '"'; i += 1; }
        else inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') { inQuotes = true; continue; }
    if (char === ",") { row.push(field); field = ""; continue; }
    if (char === "\r") continue;
    if (char === "\n") { row.push(field); rows.push(row); row = []; field = ""; continue; }
    field += char;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ""));
}

const clean = (value) => {
  const text = String(value ?? "").replace(/&amp;/g, "&").trim();
  return text && text.toLowerCase() !== "not available" ? text : "";
};

function uniqueBy(items, key) {
  const seen = new Set();
  return items.filter((item) => {
    const k = key(item);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const normaliseEmail = (value) => clean(value).toLowerCase();
const phoneKey = (value) => String(value || "").replace(/[^\d+]/g, "");

/** SignalHire export row (object keyed by header) -> profile. */
function mapSignalHireRow(r) {
  const name = [clean(r["First Name"]), clean(r["Last Name"])].filter(Boolean).join(" ");

  const businessEmails = [r["Business Email1"], r["Business Email2"]].map(normaliseEmail).filter(Boolean);
  const personalEmails = [r["Personal Email1"], r["Personal Email2"]].map(normaliseEmail).filter(Boolean);
  const allEmails = uniqueBy([
    ...businessEmails.map((value) => ({ type: "email", value, subType: "work" })),
    ...personalEmails.map((value) => ({ type: "email", value, subType: "personal" }))
  ], (item) => item.value);

  const phoneSources = [
    ["Mobile Phone1", "mobile"], ["Mobile Phone2", "mobile"], ["Work Phone", "work"],
    ["Unknown Phone", "other"], ["Home Phone", "home"]
  ];
  const allPhones = uniqueBy(
    phoneSources.map(([col, subType]) => ({ type: "phone", value: clean(r[col]), subType })).filter((p) => p.value),
    (item) => phoneKey(item.value)
  );

  const experiences = [];
  for (let n = 1; n <= 30; n += 1) {
    if (!(`Experience Title${n}` in r) && !(`Experience Company${n}` in r)) break;
    const position = clean(r[`Experience Title${n}`]);
    const company = clean(r[`Experience Company${n}`]);
    if (!position && !company) continue;
    const ended = clean(r[`Experience Ended${n}`]);
    experiences.push({
      position: position || "Not Available",
      company: company || "Not Available",
      started: clean(r[`Experience Started${n}`]),
      ended: ended || "Present",
      current: !ended,
      summary: clean(r[`Experience Summary${n}`])
    });
  }

  const email = businessEmails[0] || personalEmails[0] || "";
  const personalEmail = businessEmails[0] ? (personalEmails[0] || "") : (personalEmails[1] || "");
  const years = clean(r["Years of Experience"]);

  return {
    uid: clean(r.Id),
    name,
    designation: clean(r.Position),
    company: clean(r.Company),
    location: clean(r.Location),
    email: email || "Not Available",
    personalEmail,
    phone: allPhones[0]?.value || "Not Available",
    allEmails,
    allPhones,
    experiences,
    experienceYears: years !== "" && Number.isFinite(Number(years)) ? Number(years) : "Not Available",
    profileUrl: clean(r["LinkedIn URL"] || r["Linkedin URL"] || r["Profile URL"]) || "Not Available",
    source: "SignalHire Import"
  };
}

// Simple CSV files: first matching header wins (case-insensitive).
const GENERIC_HEADERS = {
  name: ["name", "full name", "contact name"],
  firstName: ["first name", "firstname"],
  lastName: ["last name", "lastname"],
  designation: ["designation", "title", "job title", "position", "headline"],
  company: ["company", "company name", "organization"],
  location: ["location", "city"],
  email: ["email", "business email", "work email", "email address"],
  personalEmail: ["personal email"],
  phone: ["phone", "mobile", "mobile phone", "phone number", "contact number"],
  profileUrl: ["linkedin url", "linkedin", "profile url", "linkedin profile"],
  experienceYears: ["years of experience", "experience years", "experience"]
};

function mapGenericRow(r) {
  const lower = Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toLowerCase(), v]));
  const pick = (key) => {
    for (const header of GENERIC_HEADERS[key]) {
      const value = clean(lower[header]);
      if (value) return value;
    }
    return "";
  };
  const name = pick("name") || [pick("firstName"), pick("lastName")].filter(Boolean).join(" ");
  const years = pick("experienceYears");
  return {
    name,
    designation: pick("designation"),
    company: pick("company"),
    location: pick("location"),
    email: normaliseEmail(pick("email")) || "Not Available",
    personalEmail: normaliseEmail(pick("personalEmail")),
    phone: pick("phone") || "Not Available",
    profileUrl: pick("profileUrl") || "Not Available",
    experienceYears: years !== "" && Number.isFinite(Number(years)) ? Number(years) : "Not Available",
    source: "File Import"
  };
}

/**
 * CSV text -> { format, profiles, skippedRows }.
 * Rows without a name are left out and counted in skippedRows.
 */
export function profilesFromCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { format: "empty", profiles: [], skippedRows: 0 };

  const headers = rows[0].map((h) => String(h).trim());
  const isSignalHire = headers.includes("First Name") && headers.includes("Last Name")
    && headers.some((h) => /^(Business|Personal) Email1$/.test(h));
  const mapRow = isSignalHire ? mapSignalHireRow : mapGenericRow;

  const profiles = [];
  let skippedRows = 0;
  for (const cells of rows.slice(1)) {
    const record = Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ""]));
    const profile = mapRow(record);
    if (!profile.name) { skippedRows += 1; continue; }
    profiles.push(profile);
  }
  return { format: isSignalHire ? "signalhire" : "generic", profiles, skippedRows };
}
