import { supabase } from "./supabase.js";

function ensureConfigured() {
  if (!supabase) {
    throw new Error("Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY para conectar ao Supabase.");
  }
}

export async function fetchProfile(userId) {
  ensureConfigured();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name, role")
    .eq("id", userId)
    .single();
  if (error) throw error;
  return data;
}

export async function createRoleInvite(role) {
  ensureConfigured();
  const { data, error } = await supabase.rpc("create_role_invite", {
    p_role: role
  });
  if (error) throw error;
  return data;
}

export async function fetchReports() {
  ensureConfigured();
  const { data, error } = await supabase
    .from("workday_reports")
    .select("id, owner_id, employee_name, work_date, entries:work_entries(id, minutes, description, jira_issue_key)")
    .order("work_date", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function saveDailyReport(workDate, entries) {
  ensureConfigured();
  const { data, error } = await supabase.rpc("save_daily_report", {
    p_work_date: workDate,
    p_entries: entries.map((entry) => ({
      minutes: entry.minutos,
      description: entry.trecho,
      jira_issue_key: entry.card?.chave || null
    }))
  });
  if (error) throw error;
  return data;
}

export async function updateEntry(entryId, values) {
  ensureConfigured();
  const { error } = await supabase.from("work_entries").update(values).eq("id", entryId);
  if (error) throw error;
}

export async function addManualEntry(reportId, cardKey) {
  ensureConfigured();
  const { error } = await supabase.from("work_entries").insert({
    report_id: reportId,
    minutes: 60,
    description: "Atividade extra",
    jira_issue_key: cardKey
  });
  if (error) throw error;
}

export async function deleteEntry(entryId) {
  ensureConfigured();
  const { error } = await supabase.from("work_entries").delete().eq("id", entryId);
  if (error) throw error;
}

async function invokeJira(body) {
  ensureConfigured();
  const { data, error } = await supabase.functions.invoke("jira", { body });
  if (error) {
    let message = error.message;
    if (error.context && typeof error.context.json === "function") {
      try {
        const details = await error.context.json();
        if (details.error) message = details.error;
      } catch {
        // Use the Functions client message when the server response is not JSON.
      }
    }
    throw new Error(message);
  }
  return data;
}

export function getJiraSettings() {
  return invokeJira({ action: "settings.get" });
}

export function saveJiraSettings(settings) {
  return invokeJira({ action: "settings.save", ...settings });
}

export function sendReportToJira(reportId) {
  return invokeJira({ action: "worklogs.send", reportId });
}
