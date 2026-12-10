import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import crypto from "crypto";
import { setupAuth } from "./auth.js";
import { supabase } from "./supabase.js";
import {
  searchSignalHire,
  getSignalHireCredits,
  searchSignalHireProfiles,
  enrichSignalHireUids,
  normalizeCandidate,
  parseLocation,
  deduplicateContacts,
  normalizeNamedArray
} from "./services/signalhire.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
const LINKEDIN_REDIRECT_URI = process.env.LINKEDIN_REDIRECT_URI || "http://localhost:5000/auth/linkedin/callback";
const LINKEDIN_CLIENT_ID = process.env.LINKEDIN_CLIENT_ID || "";
const LINKEDIN_CLIENT_SECRET = process.env.LINKEDIN_CLIENT_SECRET || "";
const SESSION_COOKIE = "linkedin_profile_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

const pendingStates = new Map();
const sessions = new Map();

// Restrict credentialed browser requests to explicitly configured frontend/extension origins.
// On Vercel, the deployment, branch-preview and production URLs are allowed automatically.
const vercelHost = (name) => (process.env[name] ? "https://" + process.env[name] : "");
const allowedOrigins = new Set(
  [
    FRONTEND_URL,
    vercelHost("VERCEL_URL"),
    vercelHost("VERCEL_BRANCH_URL"),
    vercelHost("VERCEL_PROJECT_PRODUCTION_URL"),
    ...(process.env.CORS_ORIGINS || "").split(",")
  ]
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean)
);

/** True when the browser page and this API are on the same host (frontend + API in one Vercel project). */
function isSameOrigin(req, origin) {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  if (!host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

const corsBase = {
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"]
};
app.use(
  cors((req, callback) => {
    const origin = req.headers.origin;
    // The extension is installed with "Load unpacked", so every computer gets its own extension ID.
    // Allow any Chrome extension: it signs in with a Bearer token from Admin/Sub Admin PIN login.
    const isChromeExtension = /^chrome-extension:\/\/[a-p]{32}$/.test(String(origin || ""));
    if (!origin || allowedOrigins.has(origin) || isSameOrigin(req, origin) || isChromeExtension) {
      return callback(null, { ...corsBase, origin: true });
    }
    return callback(new Error("Origin is not allowed by CORS."));
  })
);

app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));

// Helper utilities
const asText = (value) => (typeof value === "string" ? value.trim() : "");
const asRecords = (value) => (Array.isArray(value) ? value.filter((i) => i && typeof i === "object") : []);
const auth = setupAuth(app, null, asText);

/**
 * Standardize and normalize profile schema across all sources (SignalHire, Extension, CRM)
 * Guarantee "Not Available" for missing fields, with no guesswork and no duplicates.
 */
export function normalizeProfile(input, id = Date.now()) {
  const source = (input.candidate && typeof input.candidate === "object")
    ? input.candidate
    : (input.userProfile && typeof input.userProfile === "object")
    ? input.userProfile
    : (input.profile && typeof input.profile === "object")
    ? input.profile
    : input;

  // 1. Profile: Name & Photo
  const firstName = asText(source.firstName || source.given_name);
  const lastName = asText(source.lastName || source.family_name);
  const combinedName = [firstName, lastName].filter(Boolean).join(" ");
  const rawName = asText(source.name || source.fullName || combinedName || input.name || input.fullName);
  const name = rawName && rawName !== "Name Not Available" ? rawName : "Not Available";

  const rawPhoto = asText(
    source.photoUrl || source.photo?.url || source.avatar || source.picture || input.photoUrl || input.avatar
  );
  const photoUrl = rawPhoto && rawPhoto !== "Not Available" ? rawPhoto : "Not Available";

  // 2. Professional: Designation & Company
  const rawDesignation = asText(
    source.designation || source.headline || source.headLine || source.title || input.designation || input.headline
  );
  const designation = rawDesignation && rawDesignation !== "Designation Not Available" ? rawDesignation : "Not Available";

  const rawCompany = asText(source.company || source.companyName || input.company || input.companyName);
  const company = rawCompany && rawCompany !== "Company Not Available" ? rawCompany : "Not Available";

  // 3. Location: City, Country, Full Location
  const rawLocation = asText(source.location || source.geoLocation || input.location);
  let city = asText(source.city || input.city);
  let country = asText(source.country || input.country);
  let locationStr = rawLocation && rawLocation !== "City Not Available" ? rawLocation : "";

  if (!locationStr && (city || country)) {
    locationStr = [city, country].filter(Boolean).join(", ");
  }

  if (locationStr && (!city || !country)) {
    const parts = locationStr.split(",").map((p) => p.trim()).filter(Boolean);
    if (!city && parts.length > 0) city = parts[0];
    if (!country && parts.length > 1) country = parts[parts.length - 1];
  }

  // 4. Contact: Email, Mobile, Personal Email, Deduplicated Lists
  const rawEmail = asText(source.email || source.emailAddress || input.email || input.emailAddress);
  const email = rawEmail && rawEmail !== "Not Available" ? rawEmail : "Not Available";

  const personalEmail = asText(source.personalEmail || input.personalEmail || "");

  const rawPhone = asText(source.phone || source.phoneNumber || source.mobile || input.phone || input.phoneNumber || input.mobile);
  const phone = rawPhone && rawPhone !== "Not Available" ? rawPhone : "Not Available";

  const allEmails = deduplicateContacts(
    [
      ...(Array.isArray(source.allEmails) ? source.allEmails : []),
      ...(Array.isArray(input.allEmails) ? input.allEmails : []),
      ...(email !== "Not Available" ? [{ type: "email", value: email, subType: "work" }] : []),
      ...(personalEmail ? [{ type: "email", value: personalEmail, subType: "personal" }] : [])
    ],
    "email"
  );

  const allPhones = deduplicateContacts(
    [
      ...(Array.isArray(source.allPhones) ? source.allPhones : []),
      ...(Array.isArray(input.allPhones) ? input.allPhones : []),
      ...(phone !== "Not Available" ? [{ type: "phone", value: phone, subType: "mobile" }] : [])
    ],
    "phone"
  );

  // 5. Experience: Work Experience
  const rawExperiences = asRecords(source.experiences || input.experiences || source.experience || input.experience);
  const experiences = rawExperiences.map((item) => ({
    position: asText(item.position || item.title || item.role) || "Not Available",
    company: asText(item.company || item.companyName) || "Not Available",
    started: asText(item.started || item.startDate || item.dates?.split("-")[0]),
    ended: asText(item.ended || item.endDate || (item.current ? "Present" : "")),
    current: Boolean(item.current),
    summary: asText(item.summary || item.description),
    location: asText(item.location),
    companyUrl: asText(item.companyUrl),
    companyLogo: asText(item.companyLogo),
    companySize: asText(item.companySize),
    staffCount: item.staffCount ?? null,
    industry: asText(item.industry),
    website: asText(item.website)
  }));

  // 6. Education: Education Details
  const rawEducations = asRecords(source.educations || input.educations || source.education || input.education);
  const educations = rawEducations.map((item) => {
    let degreeStr = "";
    if (Array.isArray(item.degree)) {
      degreeStr = item.degree.filter(Boolean).join(", ");
    } else {
      degreeStr = asText(item.degree || item.degreeName);
    }

    return {
      university: asText(item.university || item.school || item.schoolName || item.institution) || "Not Available",
      degree: degreeStr || "Not Available",
      faculty: asText(item.faculty || item.fieldOfStudy || item.field),
      startedYear: asText(item.startedYear || item.startYear),
      endedYear: asText(item.endedYear || item.endYear),
      url: asText(item.url)
    };
  });

  // 7. Skills: Deduplicated string list
  const rawSkills = Array.isArray(source.skills)
    ? source.skills
    : Array.isArray(input.skills)
    ? input.skills
    : [];
  const skills = [...new Set(rawSkills.map((s) => asText(typeof s === "object" ? s.name : s)).filter(Boolean))];

  // 8. Social: LinkedIn Profile URL
  const rawProfileUrl = asText(source.profileUrl || source.linkedinUrl || input.profileUrl || input.linkedinUrl);
  const profileUrl = rawProfileUrl || "Not Available";

  // 9. Additional Candidate Fields
  const rawCandidate = source.rawCandidate || input.rawCandidate || (source.candidate || null);
  const gender = asText(source.gender || input.gender || rawCandidate?.gender) || "Not Available";
  const rawExpYears = source.experienceYears ?? input.experienceYears ?? rawCandidate?.experienceYears;
  const experienceYears = (rawExpYears !== null && rawExpYears !== undefined && rawExpYears !== "" && rawExpYears !== "Not Available")
    ? rawExpYears
    : "Not Available";
  const headLine = asText(source.headLine || source.headline || input.headLine || input.headline || rawCandidate?.headLine) || "Not Available";

  const language = normalizeNamedArray(source.language || source.languages || input.language || input.languages || rawCandidate?.language || rawCandidate?.languages);
  const course = normalizeNamedArray(source.course || source.courses || input.course || input.courses || rawCandidate?.course || rawCandidate?.courses);
  const project = normalizeNamedArray(source.project || source.projects || input.project || input.projects || rawCandidate?.project || rawCandidate?.projects);
  const certification = normalizeNamedArray(source.certification || source.certifications || input.certification || input.certifications || rawCandidate?.certification || rawCandidate?.certifications);
  const patent = normalizeNamedArray(source.patent || source.patents || input.patent || input.patents || rawCandidate?.patent || rawCandidate?.patents);
  const publication = normalizeNamedArray(source.publication || source.publications || input.publication || input.publications || rawCandidate?.publication || rawCandidate?.publications);
  const honorAward = normalizeNamedArray(source.honorAward || source.honorAwards || input.honorAward || input.honorAwards || rawCandidate?.honorAward || rawCandidate?.honorAwards || rawCandidate?.honors);
  const organization = normalizeNamedArray(source.organization || source.organizations || input.organization || input.organizations || rawCandidate?.organization || rawCandidate?.organizations);

  return {
    id,
    uid: asText(source.uid || input.uid),
    name,
    photoUrl,
    gender,
    experienceYears,
    headLine,
    designation,
    company,
    location: locationStr || "Not Available",
    city: city || "Not Available",
    country: country || "Not Available",
    email,
    personalEmail,
    phone,
    allEmails,
    allPhones,
    experiences,
    educations,
    skills,
    language,
    course,
    project,
    certification,
    patent,
    publication,
    honorAward,
    organization,
    social: Array.isArray(source.social) ? source.social : (Array.isArray(input.social) ? input.social : []),
    profileUrl,
    rawCandidate: rawCandidate || null,
    source: asText(source.source || input.source) || "LinkedIn CRM",
    createdAt: asText(source.createdAt || input.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    assignment: input.assignment || source.assignment || null,
    assignmentHistory: Array.isArray(input.assignmentHistory) ? input.assignmentHistory : (Array.isArray(source.assignmentHistory) ? source.assignmentHistory : [])
  };
}

/**
 * Validate required fields
 */
function validateProfile(profile) {
  if (!profile.name || profile.name === "Not Available") {
    return "Profile name is required.";
  }
  if (!profile.profileUrl || profile.profileUrl === "Not Available") {
    return "Profile URL is required.";
  }
  return null;
}

/**
 * Find index of duplicate profile (matches by LinkedIn URL or by Name + Company)
 */
function duplicateIndex(profiles, candidate) {
  const cleanUrl = (u) => String(u || "").toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "").split("?")[0];
  const targetUrl = cleanUrl(candidate.profileUrl);
  const targetName = String(candidate.name || "").toLowerCase().trim();
  const targetUid = String(candidate.uid || "").trim();

  return profiles.findIndex((item) => {
    if (targetUid && item.uid && targetUid === item.uid) return true;

    const itemUrl = cleanUrl(item.profileUrl);
    if (targetUrl && targetUrl !== "not available" && itemUrl && itemUrl !== "not available") {
      if (itemUrl === targetUrl) return true;
      const targetSlug = targetUrl.match(/\/in\/([^/]+)/)?.[1];
      const itemSlug = itemUrl.match(/\/in\/([^/]+)/)?.[1];
      if (targetSlug && itemSlug && targetSlug === itemSlug) return true;
    }

    const itemName = String(item.name || "").toLowerCase().trim();
    if (targetName && targetName !== "not available" && itemName && itemName !== "not available") {
      if (itemName === targetName && targetName.length > 3) return true;
    }

    return false;
  });
}

/**
 * Merge existing record with fresh incoming data cleanly without duplicates
 */
function mergeExistingProfile(existing, incoming) {
  const isAvailable = (val) => val && val !== "Not Available";

  return {
    ...existing,
    ...incoming,
    id: existing.id,
    name: isAvailable(incoming.name) ? incoming.name : existing.name,
    photoUrl: isAvailable(incoming.photoUrl) ? incoming.photoUrl : existing.photoUrl,
    designation: isAvailable(incoming.designation) ? incoming.designation : existing.designation,
    company: isAvailable(incoming.company) ? incoming.company : existing.company,
    location: isAvailable(incoming.location) ? incoming.location : existing.location,
    city: isAvailable(incoming.city) ? incoming.city : existing.city,
    country: isAvailable(incoming.country) ? incoming.country : existing.country,
    email: isAvailable(incoming.email) ? incoming.email : existing.email,
    personalEmail: incoming.personalEmail || existing.personalEmail || "",
    phone: isAvailable(incoming.phone) ? incoming.phone : existing.phone,
    allEmails: deduplicateContacts([...(existing.allEmails || []), ...(incoming.allEmails || [])], "email"),
    allPhones: deduplicateContacts([...(existing.allPhones || []), ...(incoming.allPhones || [])], "phone"),
    experiences: incoming.experiences && incoming.experiences.length > 0 ? incoming.experiences : (existing.experiences || []),
    educations: incoming.educations && incoming.educations.length > 0 ? incoming.educations : (existing.educations || []),
    skills: [...new Set([...(existing.skills || []), ...(incoming.skills || [])])],
    social: incoming.social && incoming.social.length > 0 ? incoming.social : (existing.social || []),
    gender: isAvailable(incoming.gender) ? incoming.gender : (existing.gender || "Not Available"),
    experienceYears: (incoming.experienceYears !== "Not Available" && incoming.experienceYears !== null && incoming.experienceYears !== undefined)
      ? incoming.experienceYears
      : (existing.experienceYears ?? "Not Available"),
    headLine: isAvailable(incoming.headLine) ? incoming.headLine : (existing.headLine || "Not Available"),
    language: incoming.language && incoming.language.length > 0 ? incoming.language : (existing.language || []),
    course: incoming.course && incoming.course.length > 0 ? incoming.course : (existing.course || []),
    project: incoming.project && incoming.project.length > 0 ? incoming.project : (existing.project || []),
    certification: incoming.certification && incoming.certification.length > 0 ? incoming.certification : (existing.certification || []),
    patent: incoming.patent && incoming.patent.length > 0 ? incoming.patent : (existing.patent || []),
    publication: incoming.publication && incoming.publication.length > 0 ? incoming.publication : (existing.publication || []),
    honorAward: incoming.honorAward && incoming.honorAward.length > 0 ? incoming.honorAward : (existing.honorAward || []),
    organization: incoming.organization && incoming.organization.length > 0 ? incoming.organization : (existing.organization || []),
    uid: incoming.uid || existing.uid || "",
    rawCandidate: incoming.rawCandidate || existing.rawCandidate || null,
    profileUrl: isAvailable(incoming.profileUrl) ? incoming.profileUrl : existing.profileUrl,
    createdAt: existing.createdAt || incoming.createdAt,
    updatedAt: new Date().toISOString(),
    assignment: existing.assignment || incoming.assignment || null,
    assignmentHistory: existing.assignmentHistory || incoming.assignmentHistory || []
  };
}

/**
 * Supabase persistence for profile records.
 * Profile payloads remain JSONB so the existing API shape is unchanged.
 */
const PROFILE_PAGE_SIZE = 250; // small pages keep each query far below the 8 s statement timeout (max 1000)
const PROFILE_WRITE_CHUNK = 100; // small batches stay well under Supabase's 8 s statement timeout

/** Read ALL profiles, page by page. (A single select stops at 1000 rows.) */
async function readProfiles() {
  const all = [];
  for (let from = 0; ; from += PROFILE_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("profiles")
      .select("data")
      .order("id", { ascending: false })
      .range(from, from + PROFILE_PAGE_SIZE - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < PROFILE_PAGE_SIZE) break;
  }
  return all.map((row) => row.data).filter((item) => item && typeof item === "object");
}

/** Read only the small fields needed for counting (no profile bodies). */
async function readProfileSummaries() {
  const all = [];
  const columns = "id,createdById:data->>createdById,createdByName:data->>createdByName,createdByRole:data->>createdByRole,createdAt:data->>createdAt,fetchedVia:data->>fetchedVia,assignment:data->assignment";
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("profiles").select(columns).order("id", { ascending: false }).range(from, from + 999);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < 1000) break;
  }
  return all;
}

/**
 * Save the given profiles (insert or update) - pass only new or changed ones.
 * Never deletes anything implicitly.
 * Rows are removed only when their IDs are passed in `removedIds`.
 */
async function writeProfiles(profiles, { removedIds = [] } = {}) {
  const rows = profiles.map((profile) => ({
    id: Number(profile.id),
    data: profile,
    created_at: profile.createdAt || new Date().toISOString(),
    updated_at: new Date().toISOString()
  }));
  if (rows.some((row) => !Number.isSafeInteger(row.id))) {
    throw new Error("Profile ID must be a safe integer before saving to Supabase.");
  }

  for (let i = 0; i < rows.length; i += PROFILE_WRITE_CHUNK) {
    const { error } = await supabase.from("profiles").upsert(rows.slice(i, i + PROFILE_WRITE_CHUNK), { onConflict: "id" });
    if (error) throw error;
  }

  const ids = [...new Set(removedIds.map(Number).filter(Number.isSafeInteger))];
  for (let i = 0; i < ids.length; i += PROFILE_WRITE_CHUNK) {
    const { error } = await supabase.from("profiles").delete().in("id", ids.slice(i, i + PROFILE_WRITE_CHUNK));
    if (error) throw error;
  }
}

// ----------------------------------------------------
// Health Route
// ----------------------------------------------------
app.get("/api/health", (_req, res) => {
  res.json({ status: "healthy", timestamp: new Date().toISOString() });
});

// ----------------------------------------------------
// SignalHire Integration Routes
// ----------------------------------------------------

/**
 * POST /api/profiles/signalhire
 * Look up full candidate details from SignalHire Person API
 */
app.post("/api/profiles/signalhire", auth.requireAuth, async (req, res) => {
  try {
    const { profileUrl } = req.body || {};
    if (!profileUrl) {
      return res.status(400).json({
        success: false,
        message: "LinkedIn profileUrl is required."
      });
    }

    const result = await searchSignalHire(profileUrl);
    const credits = await getSignalHireCredits();

    if (!result.success || !result.found) {
      return res.status(200).json({
        success: true,
        found: false,
        credits,
        message: result.message || "Candidate not found in SignalHire."
      });
    }

    // Auto-update an existing profile in Supabase when SignalHire returns a match
    try {
      const profiles = await readProfiles();
      const normalized = normalizeProfile(result.profile);
      const dupIdx = duplicateIndex(profiles, normalized);
      if (dupIdx !== -1) {
        profiles[dupIdx] = mergeExistingProfile(profiles[dupIdx], normalized);
        await writeProfiles([profiles[dupIdx]]);
      }
    } catch (saveErr) {
      console.warn("[SignalHire Auto-Update] Warning:", saveErr.message);
    }

    return res.status(200).json({
      success: true,
      found: true,
      profile: result.profile,
      credits
    });
  } catch (err) {
    console.error("[SignalHire Route] Error:", err.message);
    return res.status(500).json({
      success: false,
      message: err.message || "SignalHire enrichment failed."
    });
  }
});

/**
 * GET /api/signalhire/credits
 * Get real-time SignalHire credit balance
 */
app.get(["/api/signalhire/credits", "/api/profiles/signalhire-credits"], auth.requireAuth, async (_req, res) => {
  try {
    const credits = await getSignalHireCredits();
    return res.json({ success: true, credits });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});


// ----------------------------------------------------
// LinkedIn Automation (SignalHire Search API)
// ----------------------------------------------------

const AUTOMATION_SOURCE = "LinkedIn Automation";
const AUTOMATION_MAX_PROFILES = 50;

/**
 * POST /api/automation/fetch
 * Body: { city, company, title?, country?, limit? }
 * Admin / Sub Admin only. Searches SignalHire for people at `company` in `city`,
 * fetches their full profiles and saves them to the Lead List as "By Automation".
 */
app.post("/api/automation/fetch", auth.requireAuth, async (req, res, next) => {
  try {
    if (!["Admin", "Sub Admin"].includes(req.authUser.role)) {
      return res.status(403).json({ message: "Only Admin and Sub Admin can run automation." });
    }

    const city = asText(req.body?.city);
    const company = asText(req.body?.company);
    const title = asText(req.body?.title);
    const country = asText(req.body?.country) || "India";
    const limit = Math.max(1, Math.min(Number(req.body?.limit) || 25, AUTOMATION_MAX_PROFILES));

    if (!city || !company) {
      return res.status(400).json({ message: "City and company name are both required." });
    }

    // 1. Search (no credits used, counts against SignalHire daily search quota)
    let search;
    try {
      search = await searchSignalHireProfiles({ city, company, title, country, limit });
    } catch (err) {
      return res.status(502).json({ message: err.message });
    }

    const profiles = await readProfiles();
    const knownUids = new Set(profiles.map((p) => String(p.uid || "")).filter(Boolean));
    const foundUids = search.profiles.map((p) => String(p.uid || "")).filter(Boolean);
    const newUids = foundUids.filter((uid) => !knownUids.has(uid));
    const alreadySaved = foundUids.length - newUids.length;

    if (!newUids.length) {
      return res.json({
        success: true,
        totalMatches: search.total,
        searched: foundUids.length,
        created: 0,
        alreadySaved,
        notFound: 0,
        credits: await getSignalHireCredits(),
        message: foundUids.length
          ? "All matching profiles are already in the Lead List."
          : "No profiles found for this city and company."
      });
    }

    // 2. Enrich (1 SignalHire credit per matched profile; already-saved UIDs are skipped above)
    const { items, stoppedReason } = await enrichSignalHireUids(newUids);

    const now = new Date().toISOString();
    const automationQuery = { city, company, title, country, location: search.location, ranAt: now, ranById: req.authUser.id, ranByName: req.authUser.name };
    const usedIds = new Set(profiles.map((p) => Number(p.id)));
    let nextId = Date.now();
    const freshId = () => { while (usedIds.has(nextId)) nextId += 1; usedIds.add(nextId); return nextId; };

    let created = 0;
    const createdProfiles = [];
    let skippedDuplicate = 0;
    let notFound = 0;
    let noContact = 0;

    for (const item of items) {
      if (item?.status !== "success" || !item.candidate) { notFound += 1; continue; }
      const candidate = { ...item.candidate, uid: item.candidate.uid || item.item };
      const profile = normalizeProfile(normalizeCandidate(candidate), freshId());
      profile.uid = profile.uid || String(item.item || "");
      if (!profile.name || profile.name === "Not Available") { notFound += 1; continue; }
      // Automation saves only leads we can contact: skip when there is no email and no phone.
      if (!hasContactDetails(profile)) { noContact += 1; continue; }

      // Duplicate rule: never save or modify an existing profile (match by UID, LinkedIn URL or name).
      if (duplicateIndex(profiles, profile) !== -1) { skippedDuplicate += 1; continue; }

      profile.source = AUTOMATION_SOURCE;
      profile.fetchedVia = "automation";
      profile.automationQuery = automationQuery;
      profile.createdById = req.authUser.id;
      profile.createdByName = req.authUser.name;
      profile.createdByRole = req.authUser.role;
      profiles.unshift(profile);
      createdProfiles.push(profile);
      created += 1;
    }

    // UIDs with no Person API result: skipped if enrichment stopped early, otherwise not found.
    const missing = Math.max(0, newUids.length - items.length);
    const notFetched = stoppedReason ? missing : 0;
    if (!stoppedReason) notFound += missing;

    if (created) await writeProfiles(createdProfiles);

    return res.json({
      success: true,
      totalMatches: search.total,
      searched: foundUids.length,
      created,
      alreadySaved: alreadySaved + skippedDuplicate,
      notFound,
      noContact,
      notFetched,
      stoppedReason,
      credits: await getSignalHireCredits(),
      message: `${created} new profile(s) added.${noContact ? ` ${noContact} skipped (no email or phone).` : ""}`
    });
  } catch (error) {
    next(error);
  }
});

// ----------------------------------------------------
// Profile Assignment Routes
// ----------------------------------------------------

app.get("/api/assignable-users", auth.requireAuth, async (req, res, next) => {
  try {
    if (!["Admin", "Sub Admin", "Employee"].includes(req.authUser.role)) return res.status(403).json({ message: "Only authenticated team members can view the user filter list." });
    const allowedRoles = req.authUser.role === "Admin" ? ["Sub Admin", "Employee"] : req.authUser.role === "Sub Admin" ? ["Employee"] : ["Sub Admin"];
    const { data, error } = await supabase.from("users").select("id,username,name,email,role").in("role", allowedRoles).order("name", { ascending: true });
    if (error) throw error;
    res.json(data || []);
  } catch (error) { next(error); }
});

app.post("/api/profiles/assign", auth.requireAuth, async (req, res, next) => {
  try {
    const ids = [...new Set((Array.isArray(req.body?.profileIds) ? req.body.profileIds : []).map((id) => Number(id)).filter((id) => Number.isSafeInteger(id)))];
    const assignedToId = asText(req.body?.assignedToId);
    if (!ids.length || !assignedToId) return res.status(400).json({ message: "Select profiles and an assignee." });
    if (!["Admin", "Sub Admin"].includes(req.authUser.role)) return res.status(403).json({ message: "Employees cannot assign profiles." });
    const { data: target, error: targetError } = await supabase.from("users").select("id,name,email,role").eq("id", assignedToId).maybeSingle();
    if (targetError) throw targetError;
    const allowedRoles = req.authUser.role === "Admin" ? ["Sub Admin", "Employee"] : ["Employee"];
    if (!target || !allowedRoles.includes(target.role)) return res.status(403).json({ message: "You cannot assign profiles to this user." });
    const { data: rows, error: readError } = await supabase.from("profiles").select("id,data,created_at").in("id", ids);
    if (readError) throw readError;
    if (!rows || rows.length !== ids.length) return res.status(404).json({ message: "One or more selected profiles could not be found. Refresh the Lead List and try again." });
    const now = new Date().toISOString();
    const updatedRows = [];
    for (const row of rows) {
      const profile = row.data || {};
      const current = profile.assignment || null;
      if (req.authUser.role === "Admin" && current) return res.status(409).json({ message: "One or more selected profiles are already assigned. Refresh the Lead List." });
      if (req.authUser.role === "Sub Admin") {
        const assignedByAdminToThisUser = current?.assignedToId === req.authUser.id && current?.assignedByRole === "Admin";
        const ownUnassignedProfile = !current && profile.createdById === req.authUser.id && profile.createdByRole === "Sub Admin";
        if (!assignedByAdminToThisUser && !ownUnassignedProfile) {
          return res.status(403).json({ message: "Sub Admin can assign only profiles assigned to them by Admin or profiles they created." });
        }
      }
      const assignment = { assignedToId: target.id, assignedToName: target.name, assignedToRole: target.role, assignedById: req.authUser.id, assignedByName: req.authUser.name, assignedByRole: req.authUser.role, assignedAt: now };
      const history = Array.isArray(profile.assignmentHistory) ? profile.assignmentHistory : [];
      const adminAssignment = profile.adminAssignment || (req.authUser.role === "Admin"
        ? assignment
        : history.find((item) => item.assignedByRole === "Admin") || null);
      updatedRows.push({ id: row.id, data: { ...profile, assignment, adminAssignment, assignmentHistory: [...history, assignment], updatedAt: now }, created_at: row.created_at || now, updated_at: now });
    }
    const { error: saveError } = await supabase.from("profiles").upsert(updatedRows, { onConflict: "id" });
    if (saveError) throw saveError;

    // Sync Employee assignments to the separate Telecaller CRM database.
    // A sync failure never rolls back the LinkedIn assignment.
    const syncUrl = asText(process.env.TELECALLER_LEAD_SYNC_URL);
    const syncSecret = asText(process.env.TELECALLER_LEAD_SYNC_SECRET);
    const syncResults = [];
    if (target.role === "Employee" && target.email && syncUrl && syncSecret) {
      for (const item of updatedRows) {
        const profile = item.data || {};
        const assignment = profile.assignment || {};
        try {
          const response = await fetch(syncUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-linkedin-sync-secret": syncSecret },
            body: JSON.stringify({
              sourceLeadId: String(item.id),
              employeeEmail: target.email,
              profileName: profile.name,
              photoUrl: profile.photoUrl,
              designation: profile.designation,
              company: profile.company,
              phone: profile.phone,
              contactEmail: profile.email,
              linkedinUrl: profile.profileUrl,
              assignedByName: assignment.assignedByName,
              assignedByRole: assignment.assignedByRole,
              assignedAt: assignment.assignedAt,
              project: profile.telecallerProject || profile.projectName || null,
              followUpDate: profile.followUpDate || null,
              siteVisitDate: profile.siteVisitDate || null
            })
          });
          const result = await response.json().catch(() => ({}));
          syncResults.push({ sourceLeadId: String(item.id), synced: response.ok, message: result.error || null });
        } catch (syncError) {
          syncResults.push({ sourceLeadId: String(item.id), synced: false, message: syncError.message });
        }
      }
    } else if (target.role === "Employee") {
      syncResults.push({ synced: false, message: "Telecaller sync environment is not configured or Employee email is missing." });
    }
    const failedSyncs = syncResults.filter((item) => !item.synced).length;
    res.json({
      success: true,
      assignedCount: updatedRows.length,
      syncResults,
      message: updatedRows.length + " profile(s) assigned to " + target.name + "." +
        (failedSyncs ? " " + failedSyncs + " lead(s) could not sync to Telecaller." : "")
    });
  } catch (error) { next(error); }
});

app.get("/api/assigned-tasks", auth.requireAuth, async (req, res, next) => {
  try {
    const profiles = await readProfiles();
    const tasks = profiles.filter((profile) => {
      const assignment = profile.assignment;
      if (!assignment) return false;
      if (req.authUser.role === "Admin") return true;
      if (req.authUser.role === "Sub Admin") return assignment.assignedById === req.authUser.id && assignment.assignedByRole === "Sub Admin" && assignment.assignedToRole === "Employee";
      return assignment.assignedToId === req.authUser.id;
    });
    res.json(tasks);
  } catch (error) { next(error); }
});

// Idempotent backfill for existing Employee-assigned tasks.
// Admin syncs all Employee assignments; Sub Admin syncs only tasks they assigned.
app.post("/api/assigned-tasks/sync-telecaller", auth.requireAuth, async (req, res, next) => {
  try {
    const role = req.authUser.role;
    if (role !== "Admin" && role !== "Sub Admin") {
      return res.status(403).json({ message: "Only Admin or Sub Admin can sync existing assigned tasks to Telecaller." });
    }

    const syncUrl = asText(process.env.TELECALLER_LEAD_SYNC_URL);
    const syncSecret = asText(process.env.TELECALLER_LEAD_SYNC_SECRET);
    if (!syncUrl || !syncSecret) {
      return res.status(503).json({ message: "Telecaller sync environment is not configured." });
    }

    const profiles = await readProfiles();
    const assignedProfiles = profiles.filter((profile) => {
      const assignment = profile.assignment || {};
      if (assignment.assignedToRole !== "Employee" || !assignment.assignedToId) return false;
      if (role === "Sub Admin") {
        return assignment.assignedById === req.authUser.id && assignment.assignedByRole === "Sub Admin";
      }
      return assignment.assignedByRole === "Admin";
    });
    const employeeIds = [...new Set(assignedProfiles.map((profile) => String(profile.assignment.assignedToId)))];
    if (!employeeIds.length) {
      return res.json({ success: true, total: 0, synced: 0, failed: 0, skipped: 0, message: "No Employee-assigned tasks found to sync." });
    }

    const { data: employees, error: employeesError } = await supabase
      .from("users").select("id,email").in("id", employeeIds);
    if (employeesError) throw employeesError;
    const employeeById = new Map((employees || []).map((employee) => [String(employee.id), employee]));

    let synced = 0;
    let failed = 0;
    let skipped = 0;
    const results = [];

    for (const profile of assignedProfiles) {
      const assignment = profile.assignment || {};
      const employee = employeeById.get(String(assignment.assignedToId));
      const assignedAt = asText(assignment.assignedAt);
      if (!employee?.email || !assignedAt || !Number.isFinite(Date.parse(assignedAt))) {
        skipped++;
        results.push({ sourceLeadId: String(profile.id), synced: false, skipped: true, message: "Employee email or valid assignment date is missing." });
        continue;
      }

      try {
        const response = await fetch(syncUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-linkedin-sync-secret": syncSecret },
          body: JSON.stringify({
            sourceLeadId: String(profile.id),
            employeeEmail: employee.email,
            profileName: profile.name || "Not Available",
            photoUrl: profile.photoUrl,
            designation: profile.designation,
            company: profile.company,
            phone: profile.phone,
            contactEmail: profile.email,
            linkedinUrl: profile.profileUrl,
            assignedByName: assignment.assignedByName,
            assignedByRole: assignment.assignedByRole,
            assignedAt,
            project: profile.telecallerProject || profile.projectName || null,
            followUpDate: profile.followUpDate || null,
            siteVisitDate: profile.siteVisitDate || null
          })
        });
        const result = await response.json().catch(() => ({}));
        if (response.ok) {
          synced++;
          results.push({ sourceLeadId: String(profile.id), synced: true });
        } else {
          failed++;
          results.push({ sourceLeadId: String(profile.id), synced: false, message: result.error || result.message || "Telecaller sync failed." });
        }
      } catch (syncError) {
        failed++;
        results.push({ sourceLeadId: String(profile.id), synced: false, message: syncError.message || "Telecaller sync failed." });
      }
    }

    res.json({
      success: failed === 0,
      total: assignedProfiles.length,
      synced,
      failed,
      skipped,
      results,
      message: `Existing assigned tasks sync completed: ${synced} synced, ${failed} failed, ${skipped} skipped.`
    });
  } catch (error) { next(error); }
});

// ----------------------------------------------------
// Profile CRUD Routes
// ----------------------------------------------------

/**
 * GET /api/profiles
 * Retrieve profiles with search and sorting
 */
/**
 * Lighter profile for the Lead List response. Drops fields the list never shows
 * (raw SignalHire payload, full work history, education, automation search details);
 * the full profile is loaded with GET /api/profiles/:id when "View" is opened.
 * Nothing is removed from the database.
 */
const LIST_OMIT_FIELDS = ["rawCandidate", "experiences", "educations", "automationQuery"];
/** True when the profile has at least one email or phone number. */
function hasContactDetails(profile) {
  const real = (value) => {
    const text = String(value ?? "").trim();
    return Boolean(text) && text.toLowerCase() !== "not available";
  };
  const listHas = (list) => Array.isArray(list) && list.some((item) => real(typeof item === "string" ? item : item?.value));
  return real(profile.email) || real(profile.personalEmail) || real(profile.phone) || listHas(profile.allEmails) || listHas(profile.allPhones);
}

function toListProfile(profile) {
  const light = { ...profile };
  for (const key of LIST_OMIT_FIELDS) delete light[key];
  // Work experience filter only needs each job's start date.
  light.experienceStarts = (Array.isArray(profile.experiences) ? profile.experiences : [])
    .map((item) => String(item?.started || ""))
    .filter(Boolean);
  light.experienceCount = Array.isArray(profile.experiences) ? profile.experiences.length : 0;
  light.detailsTrimmed = true;
  return light;
}

app.get("/api/profiles", auth.requireAuth, async (req, res, next) => {
  try {
    const profiles = await readProfiles();
    const query = asText(req.query.search).toLowerCase();

    let results = profiles.filter((profile) => {
      const assignment = profile.assignment;
      if (req.authUser.role === "Admin") return !assignment;
      if (req.authUser.role === "Sub Admin") return !assignment || (assignment.assignedToId === req.authUser.id && assignment.assignedByRole === "Admin");
      return assignment?.assignedToId === req.authUser.id;
    });
    if (query) {
      results = results.filter((p) => {
        const textToSearch = [
          p.name,
          p.designation,
          p.company,
          p.city,
          p.country,
          p.location,
          p.email,
          p.personalEmail,
          p.phone,
          ...(p.skills || [])
        ].join(" ").toLowerCase();
        return textToSearch.includes(query);
      });
    }

    res.json(req.query.full === "1" ? results : results.map(toListProfile));
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/profiles/version
 * Tiny change check for auto refresh: profile count and last update time.
 * The browser reloads the Lead List only when this changes.
 */
app.get("/api/profiles/version", auth.requireAuth, async (req, res, next) => {
  try {
    const [{ count, error: countError }, { data, error: lastError }] = await Promise.all([
      supabase.from("profiles").select("id", { count: "exact", head: true }),
      supabase.from("profiles").select("updated_at").order("updated_at", { ascending: false }).limit(1)
    ]);
    if (countError) throw countError;
    if (lastError) throw lastError;
    res.set("Cache-Control", "no-store");
    res.json({ version: `${count || 0}:${data?.[0]?.updated_at || ""}` });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/profiles/saved-by-stats
 * Admin only. How many profiles each person saved (all profiles, assigned or not),
 * split by how they were saved and how many are still in the Admin Lead List.
 */
app.get("/api/profiles/saved-by-stats", auth.requireAuth, async (req, res, next) => {
  try {
    if (req.authUser.role !== "Admin") {
      return res.status(403).json({ message: "Only Admin can view saved-by statistics." });
    }
    const profiles = await readProfileSummaries();
    const now = new Date();
    const isToday = (value) => {
      const d = value ? new Date(value) : null;
      return Boolean(d && !Number.isNaN(d.getTime()) && d.toDateString() === now.toDateString());
    };

    const byUser = new Map();
    for (const profile of profiles) {
      const key = profile.createdById ? String(profile.createdById) : "unknown";
      if (!byUser.has(key)) {
        byUser.set(key, {
          userId: key,
          name: profile.createdById ? (profile.createdByName || "Unknown user") : "Older profiles (no owner)",
          role: profile.createdById ? (profile.createdByRole || "") : "",
          total: 0, inLeadList: 0, assigned: 0, today: 0, automation: 0, imported: 0, extension: 0
        });
      }
      const row = byUser.get(key);
      row.total += 1;
      if (profile.assignment) row.assigned += 1; else row.inLeadList += 1;
      if (isToday(profile.createdAt)) row.today += 1;
      if (profile.fetchedVia === "automation") row.automation += 1;
      else if (profile.fetchedVia === "import") row.imported += 1;
      else row.extension += 1;
      if (profile.createdByName) row.name = profile.createdByName;
    }

    res.json({ stats: [...byUser.values()].sort((a, b) => b.total - a.total), totalProfiles: profiles.length });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/profiles/:id
 */
app.get("/api/profiles/:id", auth.requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(404).json({ message: "Profile not found." });
    // Read just this one row instead of the whole table.
    const { data, error } = await supabase.from("profiles").select("data").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data?.data) {
      return res.status(404).json({ message: "Profile not found." });
    }
    res.json(data.data);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/profiles
 * Create or merge profile
 */
app.post("/api/profiles", auth.requireAuth, async (req, res, next) => {
  try {
    if (!["Admin", "Sub Admin"].includes(req.authUser.role)) {
      return res.status(403).json({ message: "Only Admin and Sub Admin can save LinkedIn profiles." });
    }
    const profile = normalizeProfile(req.body);
    profile.createdById = req.authUser.id;
    profile.createdByName = req.authUser.name;
    profile.createdByRole = req.authUser.role;
    const validationError = validateProfile(profile);

    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    const profiles = await readProfiles();
    const dupIdx = duplicateIndex(profiles, profile);

    if (dupIdx !== -1) {
      const existing = profiles[dupIdx];
      if (existing.createdById && String(existing.createdById) !== String(req.authUser.id)) {
        return res.status(409).json({ message: "This LinkedIn profile is already saved by another user." });
      }
      const merged = mergeExistingProfile(existing, profile);
      merged.createdById = req.authUser.id;
      merged.createdByName = req.authUser.name;
      merged.createdByRole = req.authUser.role;
      profiles[dupIdx] = merged;
      await writeProfiles([merged]);

      return res.status(200).json({
        success: true,
        action: "updated",
        message: "Existing profile updated successfully.",
        profile: merged
      });
    }

    profiles.unshift(profile);
    await writeProfiles([profile]);

    return res.status(201).json({
      success: true,
      action: "created",
      message: "Profile saved successfully.",
      profile
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /api/profiles/:id
 */
app.put("/api/profiles/:id", auth.requireAuth, async (req, res, next) => {
  try {
    const profiles = await readProfiles();
    const index = profiles.findIndex((item) => String(item.id) === req.params.id);

    if (index === -1) {
      return res.status(404).json({ message: "Profile not found." });
    }

    const currentProfile = profiles[index];
    const assignment = currentProfile.assignment || null;
    if (req.authUser.role === "Admin" && currentProfile.createdByRole === "Sub Admin") {
      return res.status(403).json({ message: "Admin cannot edit profiles saved by Sub Admin." });
    }
    if (req.authUser.role === "Employee" && assignment) {
      return res.status(403).json({ message: "Employees cannot edit assigned tasks." });
    }
    if (req.authUser.role === "Sub Admin" && assignment?.assignedByRole === "Admin") {
      return res.status(403).json({ message: "Sub Admin cannot edit tasks assigned by Admin." });
    }

    const updated = normalizeProfile({ ...currentProfile, ...req.body, assignment: currentProfile.assignment || null, assignmentHistory: currentProfile.assignmentHistory || [] }, currentProfile.id);
    const validationError = validateProfile(updated);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    profiles[index] = updated;
    await writeProfiles([updated]);

    res.json({
      success: true,
      message: "Profile updated successfully.",
      profile: updated
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/profiles/bulk-delete
 * Body: { profileIds: [] }
 * Admin: profiles not saved by a Sub Admin and not assigned (Admin Lead List).
 * Sub Admin: only their own unassigned profiles ("Assigned by Own" tab), including automation fetches.
 * Employees cannot bulk delete. Profiles outside these rules are skipped, never deleted.
 */
app.post("/api/profiles/bulk-delete", auth.requireAuth, async (req, res, next) => {
  try {
    const role = req.authUser.role;
    if (role !== "Admin" && role !== "Sub Admin") {
      return res.status(403).json({ message: "Only Admin and Sub Admin can bulk delete profiles." });
    }

    const ids = Array.isArray(req.body?.profileIds)
      ? [...new Set(req.body.profileIds.map((id) => String(id)).filter(Boolean))]
      : [];
    if (!ids.length) return res.status(400).json({ message: "Select at least one profile to delete." });
    if (ids.length > 1000) return res.status(400).json({ message: "You can delete up to 1000 profiles at a time." });

    const profiles = await readProfiles();
    const wanted = new Set(ids);
    const canDelete = (profile) => {
      if (profile.assignment) return false;
      if (role === "Admin") return profile.createdByRole !== "Sub Admin";
      return profile.createdById === req.authUser.id;
    };

    const deleteIds = new Set(
      profiles.filter((profile) => wanted.has(String(profile.id)) && canDelete(profile)).map((profile) => String(profile.id))
    );
    if (!deleteIds.size) {
      return res.status(403).json({ message: "None of the selected profiles can be deleted by you." });
    }

    await writeProfiles([], { removedIds: [...deleteIds] });
    const skipped = ids.length - deleteIds.size;
    res.json({
      success: true,
      deleted: deleteIds.size,
      deletedIds: [...deleteIds],
      skipped,
      message: `${deleteIds.size} profile(s) deleted.${skipped ? ` ${skipped} skipped (no permission or not found).` : ""}`
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/profiles/:id
 */
app.delete("/api/profiles/:id", auth.requireAuth, async (req, res, next) => {
  try {
    const profiles = await readProfiles();
    const profileToDelete = profiles.find((item) => String(item.id) === req.params.id);
    if (!profileToDelete) {
      return res.status(404).json({ message: "Profile not found." });
    }

    const assignment = profileToDelete.assignment || null;
    if (req.authUser.role === "Admin" && profileToDelete.createdByRole === "Sub Admin") {
      return res.status(403).json({ message: "Admin cannot delete profiles saved by Sub Admin." });
    }
    if (req.authUser.role === "Employee" && assignment) {
      return res.status(403).json({ message: "Employees cannot delete assigned tasks." });
    }
    if (req.authUser.role === "Sub Admin" && assignment?.assignedByRole === "Admin") {
      return res.status(403).json({ message: "Sub Admin cannot delete tasks assigned by Admin." });
    }

    const filtered = profiles.filter((item) => String(item.id) !== req.params.id);

    if (filtered.length === profiles.length) {
      return res.status(404).json({ message: "Profile not found." });
    }

    await writeProfiles([], { removedIds: [req.params.id] });
    res.json({ success: true, message: "Profile deleted successfully." });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/profiles/import
 * Body: { profiles: [] } (or a bare array). Admin and Sub Admin.
 * Imports profiles from a file (e.g. SignalHire CSV export, parsed in the browser).
 * Duplicates are skipped, never merged: SignalHire UID, LinkedIn URL or name match an
 * existing profile or an earlier row of the same file. A LinkedIn URL is optional here.
 */
app.post("/api/profiles/import", auth.requireAuth, async (req, res, next) => {
  try {
    const role = req.authUser.role;
    if (role !== "Admin" && role !== "Sub Admin") {
      return res.status(403).json({ message: "Only Admin and Sub Admin can import profiles." });
    }

    const incomingList = Array.isArray(req.body)
      ? req.body
      : Array.isArray(req.body?.profiles)
      ? req.body.profiles
      : [];

    if (incomingList.length === 0) {
      return res.status(400).json({ message: "An array of profiles is required for import." });
    }
    if (incomingList.length > 2000) {
      return res.status(400).json({ message: "Import up to 2000 profiles at a time." });
    }

    const existingProfiles = await readProfiles();
    const usedIds = new Set(existingProfiles.map((p) => Number(p.id)));
    let nextId = Date.now();
    const freshId = () => { while (usedIds.has(nextId)) nextId += 1; usedIds.add(nextId); return nextId; };
    const now = new Date().toISOString();

    let importedCount = 0;
    const importedProfiles = [];
    let duplicateCount = 0;
    let invalidCount = 0;
    let noContactCount = 0;
    const duplicates = [];

    for (const raw of incomingList) {
      if (!raw || typeof raw !== "object") { invalidCount++; continue; }
      const normalized = normalizeProfile(raw, freshId());
      if (!normalized.name || normalized.name === "Not Available") { invalidCount++; continue; }
      // Same rule as Automation Fetch: only leads with an email or a phone number are saved.
      if (!hasContactDetails(normalized)) { noContactCount++; continue; }

      if (duplicateIndex(existingProfiles, normalized) !== -1) {
        duplicateCount++;
        if (duplicates.length < 50) duplicates.push(normalized.name);
        continue;
      }

      normalized.source = asText(raw.source) || "File Import";
      normalized.fetchedVia = "import";
      normalized.createdAt = now;
      normalized.assignment = null;
      normalized.assignmentHistory = [];
      normalized.createdById = req.authUser.id;
      normalized.createdByName = req.authUser.name;
      normalized.createdByRole = role;
      existingProfiles.unshift(normalized);
      importedProfiles.push(normalized);
      importedCount++;
    }

    if (importedCount) await writeProfiles(importedProfiles);

    res.json({
      success: true,
      imported: importedCount,
      duplicates: duplicateCount,
      duplicateNames: duplicates,
      invalid: invalidCount,
      noContact: noContactCount,
      total: existingProfiles.length,
      message: `${importedCount} profile(s) imported. ${duplicateCount} duplicate(s) skipped.${noContactCount ? ` ${noContactCount} skipped (no email or phone).` : ""}${invalidCount ? ` ${invalidCount} row(s) without a name skipped.` : ""}`
    });
  } catch (error) {
    next(error);
  }
});

// Error handling middleware
app.use((err, _req, res, _next) => {
  console.error("[Server Error]:", err);
  res.status(500).json({
    message: err.message || "Internal server error occurred."
  });
});

export const ready = auth.provisionInitialAdmin();
export { app };
export default app;

// Keep the existing local development command working; Vercel imports the app
// through api/index.js and awaits the same initialization promise per instance.
if (process.env.VERCEL !== "1") {
  ready
    .then(() => app.listen(PORT, () => console.log("API running at http://localhost:" + PORT)))
    .catch((error) => {
      console.error("[Startup] Supabase connection or Admin provisioning failed:", error.message);
      process.exitCode = 1;
    });
}