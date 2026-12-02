import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Método não permitido." }, 405);
  }

  try {
    const authorization = request.headers.get("Authorization");
    if (!authorization) return jsonResponse({ error: "Autenticação necessária." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      throw new Error("Configuração interna do Supabase incompleta.");
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false }
    });
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false }
    });

    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) {
      return jsonResponse({ error: "Sessão inválida ou expirada." }, 401);
    }

    const { data: role, error: roleError } = await userClient.rpc("current_user_role");
    if (roleError || !role) {
      return jsonResponse({ error: "Não foi possível validar o perfil de acesso." }, 403);
    }

    const body = await request.json();

    if (body.action === "settings.get" || body.action === "settings.save") {
      if (role !== "coordenador") {
        return jsonResponse({ error: "Apenas coordenadores podem configurar a integração Jira." }, 403);
      }

      if (body.action === "settings.get") {
        const { data, error } = await adminClient
          .from("jira_settings")
          .select("jira_url, jira_email, jira_token")
          .eq("id", 1)
          .maybeSingle();
        if (error) throw error;
        return jsonResponse({
          url: data?.jira_url || "",
          email: data?.jira_email || "",
          tokenConfigured: Boolean(data?.jira_token)
        });
      }

      const url = String(body.url || "").trim();
      const email = String(body.email || "").trim();
      const tokenInput = String(body.token || "").trim();
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(url);
      } catch {
        return jsonResponse({ error: "Informe uma URL válida do Jira." }, 400);
      }
      if (parsedUrl.protocol !== "https:" || !email) {
        return jsonResponse({ error: "Informe a URL HTTPS e o e-mail de acesso do Jira." }, 400);
      }

      const { data: previous, error: previousError } = await adminClient
        .from("jira_settings")
        .select("jira_token")
        .eq("id", 1)
        .maybeSingle();
      if (previousError) throw previousError;
      const token = tokenInput || previous?.jira_token;
      if (!token) {
        return jsonResponse({ error: "Informe o token da API do Jira." }, 400);
      }

      const { error } = await adminClient.from("jira_settings").upsert({
        id: 1,
        jira_url: url.replace(/\/+$/, ""),
        jira_email: email,
        jira_token: token,
        updated_at: new Date().toISOString()
      });
      if (error) throw error;
      return jsonResponse({ saved: true });
    }

    if (body.action !== "worklogs.send" || typeof body.reportId !== "string") {
      return jsonResponse({ error: "Ação ou identificador de apontamento inválido." }, 400);
    }

    const { data: report, error: reportError } = await adminClient
      .from("workday_reports")
      .select("id, owner_id, employee_name, work_date")
      .eq("id", body.reportId)
      .maybeSingle();
    if (reportError) throw reportError;
    if (!report) return jsonResponse({ error: "Apontamento não encontrado." }, 404);
    if (report.owner_id !== userData.user.id && role !== "rh" && role !== "coordenador") {
      return jsonResponse({ error: "Sem permissão para enviar este apontamento." }, 403);
    }

    const { data: entries, error: entriesError } = await adminClient
      .from("work_entries")
      .select("minutes, jira_issue_key")
      .eq("report_id", report.id);
    if (entriesError) throw entriesError;
    if (!entries?.length) return jsonResponse({ error: "O apontamento não possui lançamentos." }, 400);
    if (entries.some((entry) => !entry.jira_issue_key)) {
      return jsonResponse({ error: "Atribua um card Jira a todos os lançamentos antes de enviar." }, 400);
    }

    const { data: settings, error: settingsError } = await adminClient
      .from("jira_settings")
      .select("jira_url, jira_email, jira_token")
      .eq("id", 1)
      .maybeSingle();
    if (settingsError) throw settingsError;
    if (!settings?.jira_url || !settings.jira_email || !settings.jira_token) {
      return jsonResponse({ error: "A integração Jira ainda não foi configurada." }, 400);
    }

    const totals = new Map<string, number>();
    for (const entry of entries) {
      const key = String(entry.jira_issue_key);
      totals.set(key, (totals.get(key) || 0) + Number(entry.minutes));
    }

    const logs: string[] = [];
    const started = `${report.work_date}T09:00:00.000-0300`;
    for (const [issueKey, minutes] of totals) {
      const response = await fetch(
        `${settings.jira_url}/rest/api/3/issue/${encodeURIComponent(issueKey)}/worklog`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${btoa(`${settings.jira_email}:${settings.jira_token}`)}`,
            Accept: "application/json",
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            timeSpentSeconds: minutes * 60,
            started,
            comment: {
              type: "doc",
              version: 1,
              content: [{
                type: "paragraph",
                content: [{ type: "text", text: `Apontamento de ${report.employee_name}` }]
              }]
            }
          })
        }
      );

      if (!response.ok) {
        const details = await response.text();
        return jsonResponse({
          error: `Erro Jira (${issueKey}): status ${response.status}${details ? ` — ${details.slice(0, 300)}` : ""}`,
          completed: logs
        }, 502);
      }
      logs.push(`${issueKey}: ${(minutes / 60).toFixed(1)}h registradas para ${report.employee_name} em ${report.work_date}`);
    }

    return jsonResponse({ logs });
  } catch (error) {
    console.error("Erro na Edge Function Jira:", error);
    return jsonResponse({ error: error instanceof Error ? error.message : "Erro interno do servidor." }, 500);
  }
});
