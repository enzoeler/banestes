import React, { useEffect, useMemo, useRef, useState } from "react";
import { CARDS, JORNADA_MINUTOS } from "../cards.js";
import { interpretarMensagem } from "../parser.js";
import {
  addManualEntry,
  createRoleInvite,
  deleteEntry,
  fetchProfile,
  fetchReports,
  getJiraSettings,
  saveDailyReport,
  saveJiraSettings,
  sendReportToJira,
  updateEntry
} from "./lib/api.js";
import { supabase, supabaseConfigured } from "./lib/supabase.js";

const PERFIS = {
  funcionario: "Funcionário",
  rh: "RH",
  coordenador: "Coordenador"
};

const AUTH_ALIAS_DOMAIN = "users.banestes.invalid";

function emailInternoDoNome(nome) {
  const usuario = nome.trim()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, ".")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+|\.+$/g, "");

  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(usuario)) {
    throw new Error("Use um nome único com 3 a 32 caracteres: letras, números, ponto, hífen ou sublinhado.");
  }

  return `${usuario}@${AUTH_ALIAS_DOMAIN}`;
}

function dataLocalISO() {
  const hoje = new Date();
  const ajusteFuso = hoje.getTimezoneOffset() * 60000;
  return new Date(hoje.getTime() - ajusteFuso).toISOString().slice(0, 10);
}

function fmtHoras(minutos) {
  return `${(minutos / 60).toFixed(1)}h`;
}

function fmtMesAno(mesAno) {
  const [ano, mes] = mesAno.split("-");
  const meses = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  return `${meses[parseInt(mes, 10) - 1] || mes}/${ano}`;
}

function Ic({ nome, ...props }) {
  return <i className={`fa-solid ${nome}`} aria-hidden="true" {...props} />;
}

function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [modoCadastro, setModoCadastro] = useState(false);
  const [cargoCadastro, setCargoCadastro] = useState("funcionario");
  const [codigoConviteCadastro, setCodigoConviteCadastro] = useState("");
  const [aba, setAba] = useState("tab-novo");
  const [dia, setDia] = useState(dataLocalISO);
  const [mensagem, setMensagem] = useState("");
  const [reports, setReports] = useState([]);
  const [selectedReportId, setSelectedReportId] = useState("");
  const [reportLoading, setReportLoading] = useState(false);
  const [filtroMes, setFiltroMes] = useState("");
  const [modalJira, setModalJira] = useState(false);
  const [modalConvites, setModalConvites] = useState(false);
  const [cargoConvite, setCargoConvite] = useState("rh");
  const [codigoConviteGerado, setCodigoConviteGerado] = useState("");
  const [gerandoConvite, setGerandoConvite] = useState(false);
  const [configJira, setConfigJira] = useState({ url: "", email: "", token: "" });
  const [tokenConfigurado, setTokenConfigurado] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [enviandoJira, setEnviandoJira] = useState(false);
  const recognitionRef = useRef(null);
  const mensagemRef = useRef(mensagem);

  useEffect(() => {
    mensagemRef.current = mensagem;
  }, [mensagem]);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return undefined;
    }

    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession);
        setAuthError("");
      }
    });

    supabase.auth.getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setAuthError(error.message);
        setSession(data.session);
        setAuthLoading(false);
      })
      .catch((error) => {
        if (!active) return;
        setAuthError(error.message);
        setAuthLoading(false);
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!session?.user) {
      setProfile(null);
      setProfileLoading(false);
      setReports([]);
      setSelectedReportId("");
      return undefined;
    }

    let active = true;
    setProfileLoading(true);
    fetchProfile(session.user.id)
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch((error) => {
        if (active) {
          setProfile(null);
          setAuthError(`Não foi possível carregar seu perfil: ${error.message}`);
        }
      })
      .finally(() => {
        if (active) setProfileLoading(false);
      });

    return () => {
      active = false;
    };
  }, [session?.user?.id]);

  useEffect(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return undefined;

    const reconhecimento = new SpeechRecognition();
    reconhecimento.lang = "pt-BR";
    reconhecimento.interimResults = false;
    reconhecimento.maxAlternatives = 1;
    reconhecimento.onstart = () => setGravando(true);
    reconhecimento.onend = () => setGravando(false);
    reconhecimento.onresult = (event) => {
      const texto = event.results[0][0].transcript;
      setMensagem(`${mensagemRef.current.trim()}${mensagemRef.current.trim() ? " " : ""}${texto}`);
    };
    reconhecimento.onerror = (event) => {
      console.error("Erro no reconhecimento de voz:", event.error);
      if (event.error === "not-allowed") {
        window.alert("Acesso ao microfone negado. Permita o uso do microfone nas configurações do navegador.");
      } else if (event.error !== "no-speech") {
        window.alert(`Erro na captação de áudio: ${event.error}`);
      }
    };
    recognitionRef.current = reconhecimento;

    return () => {
      reconhecimento.onresult = null;
      reconhecimento.onerror = null;
      reconhecimento.onend = null;
    };
  }, []);

  const perfil = profile?.role || "";
  const abasPermitidas = perfil === "rh"
    ? ["tab-relatorio"]
    : perfil === "coordenador"
      ? ["tab-novo", "tab-validacao", "tab-relatorio"]
      : ["tab-novo", "tab-validacao"];

  useEffect(() => {
    if (!profile) return undefined;
    setAba(profile.role === "rh" ? "tab-relatorio" : "tab-novo");
    let active = true;
    setReportLoading(true);
    fetchReports()
      .then((data) => {
        if (!active) return;
        setReports(data);
        setSelectedReportId(data[0]?.id || "");
      })
      .catch((error) => {
        if (active) window.alert(`Erro ao carregar apontamentos: ${error.message}`);
      })
      .finally(() => {
        if (active) setReportLoading(false);
      });
    return () => {
      active = false;
    };
  }, [profile?.id]);

  const registroAtual = reports.find((report) => report.id === selectedReportId) || null;
  const entries = registroAtual?.entries || [];
  const totalMinutos = entries.reduce((total, entry) => total + Number(entry.minutes || 0), 0);
  const semIdentificados = entries.some((entry) => !entry.jira_issue_key);

  const dadosMensais = useMemo(() => {
    const agrupado = new Map();
    for (const report of reports) {
      const mesAno = report.work_date.slice(0, 7);
      if (filtroMes && mesAno !== filtroMes) continue;
      const key = `${mesAno}_${report.employee_name}`;
      if (!agrupado.has(key)) {
        agrupado.set(key, {
          mesAno,
          colaborador: report.employee_name,
          dias: 0,
          totalMinutos: 0
        });
      }
      const item = agrupado.get(key);
      item.dias += 1;
      item.totalMinutos += (report.entries || []).reduce((total, entry) => total + Number(entry.minutes || 0), 0);
    }
    return [...agrupado.values()].sort((a, b) => {
      if (a.mesAno !== b.mesAno) return b.mesAno.localeCompare(a.mesAno);
      return a.colaborador.localeCompare(b.colaborador);
    });
  }, [reports, filtroMes]);

  async function recarregarRelatorios(preferredId = selectedReportId) {
    const data = await fetchReports();
    setReports(data);
    setSelectedReportId(data.some((report) => report.id === preferredId)
      ? preferredId
      : data[0]?.id || "");
    return data;
  }

  function trocarAba(idAba) {
    if (abasPermitidas.includes(idAba)) setAba(idAba);
  }

  async function handleAuth(event) {
    event.preventDefault();
    setAuthError("");
    setAuthNotice("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const nome = String(form.get("username") || "").trim();
    const password = String(form.get("password") || "");
    const cargo = String(form.get("role") || "funcionario");
    const codigoConvite = String(form.get("role_invite_code") || "").trim();

    try {
      if (modoCadastro) {
        if (!Object.prototype.hasOwnProperty.call(PERFIS, cargo)) {
          throw new Error("Selecione um cargo válido.");
        }
        if (cargo !== "funcionario" && !codigoConvite) {
          throw new Error("Informe o código de convite fornecido por um coordenador.");
        }

        const email = emailInternoDoNome(nome);
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: nome,
              requested_role: cargo,
              role_invite_code: codigoConvite
            }
          }
        });
        if (error) throw error;
        formElement.reset();
        setModoCadastro(false);
        setCargoCadastro("funcionario");
        setCodigoConviteCadastro("");
        if (!data.session) {
          setAuthNotice("A conta foi criada, mas a confirmação por e-mail ainda está ativa no Supabase. Desative-a para entrar sem e-mail.");
        } else {
          setAuthNotice("Conta criada com sucesso.");
        }
        return;
      }

      const email = nome.includes("@") ? nome : emailInternoDoNome(nome);
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      formElement.reset();
    } catch (error) {
      setAuthError(error.message);
    }
  }

  async function sair() {
    const { error } = await supabase.auth.signOut();
    if (error) {
      window.alert(`Não foi possível sair: ${error.message}`);
      return;
    }
    setProfile(null);
  }

  async function processarMensagem(texto, data) {
    const lancamentos = interpretarMensagem(texto);
    if (!lancamentos.length) {
      window.alert("Não encontrei durações no relato. Inclua o tempo gasto em cada atividade e tente novamente.");
      return;
    }
    try {
      const reportId = await saveDailyReport(data, lancamentos);
      await recarregarRelatorios(reportId);
      setAba("tab-validacao");
    } catch (error) {
      window.alert(`Erro ao salvar o apontamento: ${error.message}`);
    }
  }

  function atualizarEntradaLocal(entryId, patch) {
    setReports((current) => current.map((report) => report.id !== selectedReportId
      ? report
      : {
        ...report,
        entries: report.entries.map((entry) => entry.id === entryId ? { ...entry, ...patch } : entry)
      }));
  }

  async function persistirEntrada(entryId, patch) {
    try {
      await updateEntry(entryId, patch);
    } catch (error) {
      window.alert(`Erro ao salvar o lançamento: ${error.message}`);
      try {
        await recarregarRelatorios(selectedReportId);
      } catch (reloadError) {
        window.alert(`Erro ao recarregar os apontamentos: ${reloadError.message}`);
      }
    }
  }

  async function adicionarLancamento() {
    if (!registroAtual) return;
    try {
      await addManualEntry(registroAtual.id, CARDS[0].chave);
      await recarregarRelatorios(registroAtual.id);
    } catch (error) {
      window.alert(`Erro ao adicionar lançamento: ${error.message}`);
    }
  }

  async function removerLancamento(entryId) {
    try {
      await deleteEntry(entryId);
      await recarregarRelatorios(registroAtual.id);
    } catch (error) {
      window.alert(`Erro ao remover lançamento: ${error.message}`);
    }
  }

  async function confirmarJira() {
    if (!registroAtual) return;
    setEnviandoJira(true);
    try {
      const result = await sendReportToJira(registroAtual.id);
      window.alert(`Apontamentos enviados ao Jira:\n\n${result.logs.join("\n")}`);
    } catch (error) {
      window.alert(`Erro ao enviar ao Jira: ${error.message}`);
    } finally {
      setEnviandoJira(false);
    }
  }

  async function abrirConfiguracaoJira() {
    try {
      const settings = await getJiraSettings();
      setConfigJira({ url: settings.url, email: settings.email, token: "" });
      setTokenConfigurado(settings.tokenConfigured);
      setModalJira(true);
    } catch (error) {
      window.alert(`Erro ao carregar configurações Jira: ${error.message}`);
    }
  }

  async function salvarConfiguracaoJira(event) {
    event.preventDefault();
    try {
      await saveJiraSettings({
        url: configJira.url.trim(),
        email: configJira.email.trim(),
        token: configJira.token.trim()
      });
      setModalJira(false);
      window.alert("Configurações do Jira salvas no servidor.");
    } catch (error) {
      window.alert(`Erro ao salvar configurações: ${error.message}`);
    }
  }

  async function gerarConviteCargo(event) {
    event.preventDefault();
    setGerandoConvite(true);
    setCodigoConviteGerado("");
    try {
      const code = await createRoleInvite(cargoConvite);
      setCodigoConviteGerado(code);
    } catch (error) {
      window.alert(`Erro ao criar convite: ${error.message}`);
    } finally {
      setGerandoConvite(false);
    }
  }

  function statusJornada(total) {
    if (total === JORNADA_MINUTOS) return { texto: "JORNADA COMPLETA OK", classe: "badge-success" };
    if (total < JORNADA_MINUTOS) return { texto: `ATENÇÃO: FALTAM ${fmtHoras(JORNADA_MINUTOS - total)}`, classe: "badge-warning" };
    return { texto: `ATENÇÃO: EXCEDE EM ${fmtHoras(total - JORNADA_MINUTOS)}`, classe: "badge-danger" };
  }

  if (!supabaseConfigured) {
    return (
      <div className="app-container">
        <div className="card">
          <h2><Ic nome="fa-triangle-exclamation" /> Supabase não configurado</h2>
          <p>Configure <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> no arquivo local <code>.env.local</code> e nas variáveis de ambiente da Vercel.</p>
        </div>
      </div>
    );
  }

  if (authLoading || profileLoading) {
    return <div className="app-container"><div className="card">Conectando ao Supabase...</div></div>;
  }

  if (session && !profile) {
    return (
      <div className="app-container">
        <div className="card">
          <h2>Não foi possível carregar seu perfil</h2>
          <p>{authError || "O perfil ainda não foi criado. Verifique a migração do banco de dados."}</p>
          <button type="button" className="btn btn-secondary" onClick={sair}>Sair</button>
        </div>
      </div>
    );
  }

  return (
    <>
      {!session ? (
        <div id="modal-login" className="modal">
          <div className="modal-content" style={{ maxWidth: 400 }}>
            <h3><Ic nome={modoCadastro ? "fa-user-plus" : "fa-lock"} /> {modoCadastro ? "Criar Nova Conta" : "Entrar no Sistema"}</h3>
            <p className="modal-desc">{modoCadastro
              ? "Crie um nome único e uma senha. RH e Coordenador exigem convite de um coordenador. Sem e-mail, a recuperação de senha depende do administrador."
              : "Entre com seu nome e senha. Contas antigas também podem usar o e-mail cadastrado."}</p>
            <form onSubmit={handleAuth}>
              <div className="form-group">
                <label htmlFor="auth-username">Nome de usuário</label>
                <input id="auth-username" name="username" type="text" autoComplete="username" minLength="3" maxLength="32" required />
              </div>
              {modoCadastro && (
                <div className="form-group">
                  <label htmlFor="auth-role">Cargo</label>
                  <select
                    id="auth-role"
                    name="role"
                    value={cargoCadastro}
                    onChange={(event) => {
                      setCargoCadastro(event.target.value);
                      setCodigoConviteCadastro("");
                      setAuthError("");
                    }}
                  >
                    <option value="funcionario">Funcionário</option>
                    <option value="rh">RH</option>
                    <option value="coordenador">Coordenador</option>
                  </select>
                </div>
              )}
              {modoCadastro && cargoCadastro !== "funcionario" && (
                <div className="form-group">
                  <label htmlFor="auth-role-invite">Código de convite</label>
                  <input
                    id="auth-role-invite"
                    name="role_invite_code"
                    type="text"
                    value={codigoConviteCadastro}
                    onChange={(event) => setCodigoConviteCadastro(event.target.value)}
                    autoComplete="off"
                    required
                  />
                </div>
              )}
              <div className="form-group">
                <label htmlFor="auth-senha">Senha</label>
                <input id="auth-senha" name="password" type="password" autoComplete={modoCadastro ? "new-password" : "current-password"} minLength="6" required />
              </div>
              {authError && <div className="alert alert-warning" role="alert">{authError}</div>}
              {authNotice && <div className="alert alert-warning" role="status">{authNotice}</div>}
              <div className="button-group" style={{ marginTop: 16, flexDirection: "column", gap: 8 }}>
                <button type="submit" className="btn btn-primary" style={{ width: "100%" }}>{modoCadastro ? "Cadastrar" : "Entrar"}</button>
                <button type="button" className="btn btn-secondary" style={{ width: "100%" }} onClick={() => {
                  setModoCadastro(!modoCadastro);
                  setCargoCadastro("funcionario");
                  setCodigoConviteCadastro("");
                  setAuthError("");
                  setAuthNotice("");
                }}>
                  {modoCadastro ? "Já tem conta? Faça login" : "Não tem conta? Cadastre-se"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        <div className="app-container">
          <header className="app-header">
            <div className="header-title">
              <h1><Ic nome="fa-clock-rotate-left" /> Sistema de Apontamento de Horas</h1>
              <p>Usuário: <strong style={{ color: "var(--primary-color)" }}>{profile.full_name} ({PERFIS[perfil] || perfil})</strong></p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {perfil === "coordenador" && (
                <>
                  <button className="btn btn-secondary" onClick={() => {
                    setCargoConvite("rh");
                    setCodigoConviteGerado("");
                    setModalConvites(true);
                  }}><Ic nome="fa-user-plus" /> Convites</button>
                  <button className="btn btn-secondary" onClick={abrirConfiguracaoJira}><Ic nome="fa-gear" /> Jira</button>
                </>
              )}
              <button className="btn btn-secondary" onClick={sair}><Ic nome="fa-right-from-bracket" /> Sair</button>
            </div>
          </header>

          <nav className="nav-tabs" id="nav-abas">
            {[
              ["tab-novo", "fa-pen-to-square", "Novo Relato"],
              ["tab-validacao", "fa-list-check", "Validação Diária"],
              ["tab-relatorio", "fa-chart-bar", "Relatório Mensal / Geral"]
            ].filter(([id]) => abasPermitidas.includes(id)).map(([id, icon, label]) => (
              <button key={id} className={`tab-btn${aba === id ? " active" : ""}`} onClick={() => trocarAba(id)}>
                <Ic nome={icon} /> {label}
              </button>
            ))}
          </nav>

          {aba === "tab-novo" && (
            <section id="tab-novo" className="tab-content active">
              <div className="card">
                <h2><Ic nome="fa-comment-dots" /> Inserir Relato do Colaborador</h2>
                <form onSubmit={(event) => {
                  event.preventDefault();
                  if (mensagem.trim() && dia) processarMensagem(mensagem.trim(), dia);
                }}>
                  <div className="form-row">
                    <div className="form-group">
                      <label>Colaborador</label>
                      <input type="text" value={profile.full_name} readOnly />
                    </div>
                    <div className="form-group">
                      <label htmlFor="dia">Data do Apontamento</label>
                      <input id="dia" type="date" value={dia} onChange={(event) => setDia(event.target.value)} required />
                    </div>
                  </div>
                  <div className="form-group">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                      <label htmlFor="mensagem">Relato Livre do Dia</label>
                      {("SpeechRecognition" in window || "webkitSpeechRecognition" in window) && (
                        <button type="button" className={`btn ${gravando ? "btn-primary" : "btn-secondary"}`} style={{ padding: "4px 8px", fontSize: "0.8rem" }} onClick={() => {
                          try {
                            if (gravando) recognitionRef.current.stop();
                            else recognitionRef.current.start();
                          } catch (error) {
                            console.error("Erro ao iniciar reconhecimento:", error);
                            window.alert("Não foi possível iniciar a captação de áudio. Tente novamente.");
                          }
                        }}>
                          <Ic nome={gravando ? "fa-microphone-lines" : "fa-microphone"} /> {gravando ? "Ouvindo..." : "Falar Relato"}
                        </button>
                      )}
                    </div>
                    <textarea id="mensagem" rows="6" placeholder="Ex: Hoje passei 2 horas na reunião do Pix e depois fiquei 4 horas desenvolvendo o aplicativo." value={mensagem} onChange={(event) => setMensagem(event.target.value)} required />
                  </div>
                  <div className="button-group">
                    <button type="submit" className="btn btn-primary"><Ic nome="fa-calculator" /> Interpretar e Processar</button>
                  </div>
                </form>
              </div>
            </section>
          )}

          {aba === "tab-validacao" && (
            <section id="tab-validacao" className="tab-content active">
              <div className="card">
                <h2><Ic nome="fa-list-check" /> Validação Diária e Ajustes</h2>
                {reports.length > 1 && (
                  <div className="form-group">
                    <label htmlFor="registro-validacao">Selecionar apontamento</label>
                    <select id="registro-validacao" value={selectedReportId} onChange={(event) => setSelectedReportId(event.target.value)}>
                      {reports.map((report) => (
                        <option key={report.id} value={report.id}>
                          {report.work_date.split("-").reverse().join("/")} — {report.employee_name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {reportLoading ? (
                  <div className="placeholder">Carregando apontamentos...</div>
                ) : !registroAtual || entries.length === 0 ? (
                  <div className="placeholder"><Ic nome="fa-file-invoice fa-3x" /><p>Nenhum relato processado ainda. Vá na aba "Novo Relato" para começar.</p></div>
                ) : (
                  <div id="validacao-conteudo">
                    <div className="info-header">
                      <p><strong>Colaborador:</strong> {registroAtual.employee_name}</p>
                      <p><strong>Data:</strong> {registroAtual.work_date.split("-").reverse().join("/")}</p>
                    </div>
                    <div className="table-container">
                      <table className="table-apontamentos">
                        <thead><tr><th>Trecho Identificado</th><th>Card Jira Associado</th><th>Duração (Minutos / Horas)</th><th>Ações</th></tr></thead>
                        <tbody>
                          {entries.map((entry) => (
                            <tr key={entry.id}>
                              <td><input aria-label="Trecho identificado" type="text" value={entry.description} style={{ width: "100%" }} onChange={(event) => atualizarEntradaLocal(entry.id, { description: event.target.value })} onBlur={(event) => persistirEntrada(entry.id, { description: event.target.value })} /></td>
                              <td><select aria-label="Card Jira associado" value={entry.jira_issue_key || ""} onChange={(event) => {
                                const key = event.target.value || null;
                                atualizarEntradaLocal(entry.id, { jira_issue_key: key });
                                persistirEntrada(entry.id, { jira_issue_key: key });
                              }}>
                                <option value="">-- Não Identificado --</option>
                                {CARDS.map((card) => <option key={card.chave} value={card.chave}>Card {card.chave} - {card.nome}</option>)}
                              </select></td>
                              <td><input aria-label="Duração em minutos" type="number" min="5" step="5" value={entry.minutes} style={{ width: 90 }} onChange={(event) => atualizarEntradaLocal(entry.id, { minutes: Number(event.target.value) || 0 })} onBlur={(event) => {
                                const minutes = parseInt(event.target.value || "0", 10);
                                if (minutes < 1) {
                                  window.alert("A duração deve ser maior que zero.");
                                  recarregarRelatorios(registroAtual.id).catch((error) => window.alert(error.message));
                                  return;
                                }
                                persistirEntrada(entry.id, { minutes });
                              }} /> min</td>
                              <td><button type="button" className="btn-danger-icon" aria-label="Remover lançamento" onClick={() => removerLancamento(entry.id)}><Ic nome="fa-trash" /></button></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <button type="button" className="btn btn-secondary" style={{ marginBottom: 16 }} onClick={adicionarLancamento}><Ic nome="fa-plus" /> Adicionar Lançamento Manual</button>
                    <div className="status-box">
                      <span>TOTAL DO DIA: <strong>{fmtHoras(totalMinutos)}</strong> / 8.0h</span>
                      <div className={`badge ${statusJornada(totalMinutos).classe}`}>{statusJornada(totalMinutos).texto}</div>
                    </div>
                    {semIdentificados && <div className="alert alert-warning"><Ic nome="fa-triangle-exclamation" /> <span>Existem lançamentos não identificados. Atribua um card válido para prosseguir.</span></div>}
                    <div className="button-group right-align">
                      <button type="button" className="btn btn-success" disabled={semIdentificados || enviandoJira} style={{ opacity: semIdentificados || enviandoJira ? 0.6 : 1 }} onClick={confirmarJira}>
                        <i className="fa-brands fa-jira" aria-hidden="true" /> {enviandoJira ? "Enviando..." : "Confirmar e Enviar ao Jira"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {aba === "tab-relatorio" && (
            <section id="tab-relatorio" className="tab-content active">
              <div className="card">
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 16 }}>
                  <h2 style={{ marginBottom: 0 }}><Ic nome="fa-calendar-check" /> Relatório Consolidado Mês a Mês</h2>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <label htmlFor="filtro-mes" style={{ fontSize: "0.85rem", fontWeight: 600, color: "var(--secondary-color)" }}>Filtrar Mês:</label>
                    <input type="month" id="filtro-mes" value={filtroMes} onChange={(event) => setFiltroMes(event.target.value)} style={{ width: "auto", padding: "6px 10px" }} />
                    <button type="button" className="btn btn-secondary" style={{ padding: "6px 10px", fontSize: "0.8rem" }} onClick={() => setFiltroMes("")}>Todos</button>
                  </div>
                </div>
                <div className="table-container">
                  <table className="table-totais">
                    <thead><tr><th>Mês / Ano</th><th>Colaborador</th><th>Dias Apontados</th><th>Horas Consolidadas</th><th>Média Diária</th></tr></thead>
                    <tbody>
                      {dadosMensais.length === 0
                        ? <tr><td colSpan="5" className="text-center">Nenhum dado registrado para o período selecionado.</td></tr>
                        : dadosMensais.map((item) => <tr key={`${item.mesAno}-${item.colaborador}`}>
                          <td><span className="badge badge-success" style={{ fontSize: "0.8rem" }}>{fmtMesAno(item.mesAno)}</span></td>
                          <td><strong>{item.colaborador}</strong></td>
                          <td>{item.dias} dia(s)</td>
                          <td><strong>{fmtHoras(item.totalMinutos)}</strong></td>
                          <td>{fmtHoras(item.totalMinutos / item.dias)} / dia</td>
                        </tr>)}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {modalConvites && (
            <div className="modal">
              <form className="modal-content" onSubmit={gerarConviteCargo}>
                <h3><Ic nome="fa-user-plus" /> Criar convite de cargo</h3>
                <p className="modal-desc">O código vale para um cadastro, expira em 7 dias e só concede o cargo selecionado.</p>
                <div className="form-group">
                  <label htmlFor="invite-role">Cargo do convite</label>
                  <select
                    id="invite-role"
                    value={cargoConvite}
                    onChange={(event) => {
                      setCargoConvite(event.target.value);
                      setCodigoConviteGerado("");
                    }}
                  >
                    <option value="rh">RH</option>
                    <option value="coordenador">Coordenador</option>
                  </select>
                </div>
                {codigoConviteGerado && (
                  <div className="form-group">
                    <label htmlFor="generated-role-invite">Código para compartilhar</label>
                    <input id="generated-role-invite" type="text" value={codigoConviteGerado} readOnly />
                  </div>
                )}
                <div className="modal-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => setModalConvites(false)}>Fechar</button>
                  <button type="submit" className="btn btn-primary" disabled={gerandoConvite}>
                    {gerandoConvite ? "Gerando..." : "Gerar convite"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {modalJira && (
            <div className="modal">
              <form className="modal-content" onSubmit={salvarConfiguracaoJira}>
                <h3><Ic nome="fa-gear" /> Configurações da API do Jira</h3>
                <p className="modal-desc">As credenciais ficam no servidor Supabase e não são retornadas ao navegador.</p>
                <div className="form-group">
                  <label htmlFor="jira-url">URL Base do Jira</label>
                  <input id="jira-url" type="url" placeholder="https://sua-empresa.atlassian.net" value={configJira.url} onChange={(event) => setConfigJira({ ...configJira, url: event.target.value })} required />
                </div>
                <div className="form-group">
                  <label htmlFor="jira-email">E-mail de Acesso</label>
                  <input id="jira-email" type="email" placeholder="seu-email@empresa.com" value={configJira.email} onChange={(event) => setConfigJira({ ...configJira, email: event.target.value })} required />
                </div>
                <div className="form-group">
                  <label htmlFor="jira-token">Token de API</label>
                  <input id="jira-token" type="password" placeholder={tokenConfigurado ? "Já configurado; em branco para manter" : "Token gerado na Atlassian"} value={configJira.token} onChange={(event) => setConfigJira({ ...configJira, token: event.target.value })} required={!tokenConfigurado} />
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => setModalJira(false)}>Cancelar</button>
                  <button type="submit" className="btn btn-primary">Salvar Configurações</button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export default App;
