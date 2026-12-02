import React, { useEffect, useMemo, useRef, useState } from "react";
import { CARDS, JORNADA_MINUTOS } from "../cards.js";
import { interpretarMensagem } from "../parser.js";
import { ApontamentoService, Lancamento, enviarAoJira } from "../service.js";

const PERFIS = {
  funcionario: "Funcionário",
  rh: "RH",
  coordenador: "Coordenador"
};

const DEMOS = [
  { colab: "Ana", msg: "Hoje passei 2 horas na reunião do Pix, depois fiquei 4 horas desenvolvendo a tela do aplicativo e no final do dia gastei 2 horas resolvendo o erro do suporte." },
  { colab: "Bruno", msg: "Fiz reunião do Pix por 1h30, desenvolvi o app por 5 horas e atendi chamado de suporte por uma hora e meia." },
  { colab: "Carla", msg: "Fiquei 3 horas no suporte, 2h testando uma coisa e meia hora na reunião do Pix." }
];

function dataLocalISO() {
  const hoje = new Date();
  const ajusteFuso = hoje.getTimezoneOffset() * 60000;
  return new Date(hoje.getTime() - ajusteFuso).toISOString().slice(0, 10);
}

function fmtHoras(minutos) {
  return `${(minutos / 60).toFixed(1)}h`;
}

function fmtMesAno(mesAno) {
  if (!mesAno) return "";
  const [ano, mes] = mesAno.split("-");
  const meses = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  return `${meses[parseInt(mes, 10) - 1] || mes}/${ano}`;
}

function obterUsuarios() {
  const salvo = localStorage.getItem("usuarios_sistema");
  if (salvo) {
    try {
      return JSON.parse(salvo);
    } catch (error) {
      console.error("Erro ao carregar usuários cadastrados:", error);
    }
  }
  const inicial = {
    admin: { senha: "123", perfil: "coordenador", nome: "Administrador" }
  };
  localStorage.setItem("usuarios_sistema", JSON.stringify(inicial));
  return inicial;
}

function Ic({ nome, ...props }) {
  return <i className={`fa-solid ${nome}`} aria-hidden="true" {...props} />;
}

function App() {
  const serviceRef = useRef(null);
  if (!serviceRef.current) serviceRef.current = new ApontamentoService();
  const service = serviceRef.current;

  const [usuarios, setUsuarios] = useState(obterUsuarios);
  const [usuario, setUsuario] = useState(() => localStorage.getItem("sessao_usuario") || "");
  const [modoCadastro, setModoCadastro] = useState(false);
  const [aba, setAba] = useState("tab-novo");
  const [colaborador, setColaborador] = useState("");
  const [dia, setDia] = useState(dataLocalISO);
  const [mensagem, setMensagem] = useState("");
  const [registroAtual, setRegistroAtual] = useState(null);
  const [filtroMes, setFiltroMes] = useState("");
  const [versao, setVersao] = useState(0);
  const [modalJira, setModalJira] = useState(false);
  const [configJira, setConfigJira] = useState({ url: "", email: "", token: "" });
  const [gravando, setGravando] = useState(false);
  const recognitionRef = useRef(null);
  const mensagemRef = useRef(mensagem);

  useEffect(() => {
    mensagemRef.current = mensagem;
  }, [mensagem]);

  const perfil = usuario && usuarios[usuario] ? usuarios[usuario].perfil : "";
  const abasPermitidas = perfil === "rh"
    ? ["tab-relatorio"]
    : perfil === "coordenador"
      ? ["tab-novo", "tab-validacao", "tab-relatorio"]
      : ["tab-novo", "tab-validacao"];

  useEffect(() => {
    if (usuario && !usuarios[usuario]) {
      localStorage.removeItem("sessao_usuario");
      setUsuario("");
    }
  }, [usuario, usuarios]);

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

  function atualizarRegistro(registro) {
    service.salvarNoLocalStorage();
    setRegistroAtual(registro);
    setVersao((atual) => atual + 1);
  }

  function trocarAba(idAba) {
    if (abasPermitidas.includes(idAba)) setAba(idAba);
  }

  function processarMensagem(nome, texto, data) {
    let registro = service.obterRegistro(nome, data);
    if (!registro) {
      registro = service.receberMensagem(nome, texto, data);
    } else {
      interpretarMensagem(texto).forEach((lancamento) => {
        registro.lancamentos.push(new Lancamento(lancamento.minutos, lancamento.trecho, lancamento.card));
      });
      service.salvarNoLocalStorage();
    }
    setRegistroAtual(registro);
    setVersao((atual) => atual + 1);
    trocarAba("tab-validacao");
  }

  function handleAuth(event) {
    event.preventDefault();
    const dados = new FormData(event.currentTarget);
    const nomeUsuario = String(dados.get("usuario") || "").trim().toLowerCase();
    const senha = String(dados.get("senha") || "").trim();

    if (modoCadastro) {
      if (usuarios[nomeUsuario]) {
        window.alert("Este nome de usuário já existe. Escolha outro.");
        return;
      }
      const novoUsuario = {
        senha,
        perfil: String(dados.get("perfil") || "funcionario"),
        nome: nomeUsuario.charAt(0).toUpperCase() + nomeUsuario.slice(1)
      };
      const atualizados = { ...usuarios, [nomeUsuario]: novoUsuario };
      localStorage.setItem("usuarios_sistema", JSON.stringify(atualizados));
      setUsuarios(atualizados);
      window.alert("Conta criada com sucesso! Faça login para continuar.");
      setModoCadastro(false);
      event.currentTarget.reset();
      return;
    }

    if (usuarios[nomeUsuario] && usuarios[nomeUsuario].senha === senha) {
      localStorage.setItem("sessao_usuario", nomeUsuario);
      setUsuario(nomeUsuario);
      const perfilAtual = usuarios[nomeUsuario].perfil;
      setAba(perfilAtual === "rh" ? "tab-relatorio" : "tab-novo");
      event.currentTarget.reset();
    } else {
      window.alert("Usuário ou senha incorretos.");
    }
  }

  function confirmarJira() {
    if (!registroAtual) return;
    const config = {
      url: localStorage.getItem("jira_url") || "",
      email: localStorage.getItem("jira_email") || "",
      token: localStorage.getItem("jira_token") || ""
    };
    enviarAoJira(registroAtual, config)
      .then((logs) => window.alert(`Operação realizada com sucesso:\n\n${logs.join("\n")}`))
      .catch((error) => window.alert(`Erro ao enviar: ${error.message}`));
  }

  function salvarConfiguracaoJira(event) {
    event.preventDefault();
    localStorage.setItem("jira_url", configJira.url.trim());
    localStorage.setItem("jira_email", configJira.email.trim());
    localStorage.setItem("jira_token", configJira.token.trim());
    setModalJira(false);
    window.alert("Configurações salvas com sucesso!");
  }

  function abrirConfiguracaoJira() {
    setConfigJira({
      url: localStorage.getItem("jira_url") || "",
      email: localStorage.getItem("jira_email") || "",
      token: localStorage.getItem("jira_token") || ""
    });
    setModalJira(true);
  }

  function statusJornada(total) {
    if (total === JORNADA_MINUTOS) return { texto: "JORNADA COMPLETA OK", classe: "badge-success" };
    if (total < JORNADA_MINUTOS) return { texto: `ATENÇÃO: FALTAM ${fmtHoras(JORNADA_MINUTOS - total)}`, classe: "badge-warning" };
    return { texto: `ATENÇÃO: EXCEDE EM ${fmtHoras(total - JORNADA_MINUTOS)}`, classe: "badge-danger" };
  }

  const dadosMensais = useMemo(() => service.consolidadoMensal(filtroMes), [service, filtroMes, versao]);
  const totalMinutos = registroAtual ? registroAtual.totalMinutos : 0;
  const status = statusJornada(totalMinutos);
  const semIdentificados = Boolean(registroAtual && registroAtual.naoIdentificados.length);

  return (
    <>
      {!usuario || !usuarios[usuario] ? (
        <div id="modal-login" className="modal">
          <div className="modal-content" style={{ maxWidth: 400 }}>
            <h3><Ic nome={modoCadastro ? "fa-user-plus" : "fa-lock"} /> {modoCadastro ? "Criar Nova Conta" : "Entrar no Sistema"}</h3>
            <p className="modal-desc">{modoCadastro ? "Preencha os dados abaixo para registrar sua conta." : "Informe suas credenciais para acessar o painel."}</p>
            <form onSubmit={handleAuth}>
              <div className="form-group">
                <label htmlFor="auth-usuario">Nome de Usuário</label>
                <input id="auth-usuario" name="usuario" type="text" placeholder="Ex: ana.silva" required />
              </div>
              <div className="form-group">
                <label htmlFor="auth-senha">Senha</label>
                <input id="auth-senha" name="senha" type="password" placeholder="******" required />
              </div>
              {modoCadastro && (
                <div className="form-group">
                  <label htmlFor="auth-perfil">Perfil de Acesso</label>
                  <select id="auth-perfil" name="perfil" defaultValue="funcionario">
                    <option value="funcionario">Funcionário</option>
                    <option value="rh">RH</option>
                    <option value="coordenador">Coordenador</option>
                  </select>
                </div>
              )}
              <div className="button-group" style={{ marginTop: 16, flexDirection: "column", gap: 8 }}>
                <button type="submit" className="btn btn-primary" style={{ width: "100%" }}>{modoCadastro ? "Cadastrar" : "Entrar"}</button>
                <button type="button" className="btn btn-secondary" style={{ width: "100%" }} onClick={() => setModoCadastro(!modoCadastro)}>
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
              <p>Usuário: <strong style={{ color: "var(--primary-color)" }}>{usuarios[usuario].nome} ({PERFIS[perfil] || perfil.toUpperCase()})</strong></p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {perfil === "coordenador" && <button className="btn btn-secondary" onClick={abrirConfiguracaoJira}><Ic nome="fa-gear" /> Jira</button>}
              <button className="btn btn-secondary" onClick={() => { localStorage.removeItem("sessao_usuario"); setUsuario(""); }}>
                <Ic nome="fa-right-from-bracket" /> Sair
              </button>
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
                  if (colaborador.trim() && mensagem.trim() && dia) processarMensagem(colaborador.trim(), mensagem.trim(), dia);
                }}>
                  <div className="form-row">
                    <div className="form-group">
                      <label htmlFor="colaborador">Colaborador</label>
                      <input id="colaborador" type="text" placeholder="Ex: Ana, Bruno, Carla..." value={colaborador} onChange={(event) => setColaborador(event.target.value)} required />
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
                    <textarea id="mensagem" rows="6" placeholder="Ex: Hoje passei 2 horas na reunião do Pix, depois fiquei 4 horas desenvolvendo a tela do aplicativo e no final do dia gastei 2 horas resolvendo o erro do suporte." value={mensagem} onChange={(event) => setMensagem(event.target.value)} required />
                  </div>
                  <div className="button-group">
                    <button type="submit" className="btn btn-primary"><Ic nome="fa-calculator" /> Interpretar e Processar</button>
                    <button type="button" className="btn btn-secondary" onClick={() => {
                      const demo = DEMOS[Math.floor(Math.random() * DEMOS.length)];
                      setColaborador(demo.colab);
                      setMensagem(demo.msg);
                      processarMensagem(demo.colab, demo.msg, dia || dataLocalISO());
                    }}><Ic nome="fa-flask" /> Carregar Demonstração</button>
                  </div>
                </form>
              </div>
            </section>
          )}

          {aba === "tab-validacao" && (
            <section id="tab-validacao" className="tab-content active">
              <div className="card">
                <h2><Ic nome="fa-list-check" /> Validação Diária e Ajustes</h2>
                {!registroAtual || registroAtual.lancamentos.length === 0 ? (
                  <div className="placeholder"><Ic nome="fa-file-invoice fa-3x" /><p>Nenhum relato processado ainda. Vá na aba "Novo Relato" para começar.</p></div>
                ) : (
                  <div id="validacao-conteudo">
                    <div className="info-header">
                      <p><strong>Colaborador:</strong> {registroAtual.colaborador}</p>
                      <p><strong>Data:</strong> {registroAtual.dia.split("-").reverse().join("/")}</p>
                    </div>
                    <div className="table-container">
                      <table className="table-apontamentos">
                        <thead><tr><th>Trecho Identificado</th><th>Card Jira Associado</th><th>Duração (Minutos / Horas)</th><th>Ações</th></tr></thead>
                        <tbody>
                          {registroAtual.lancamentos.map((lancamento, index) => (
                            <tr key={`${index}-${lancamento.trecho}`}>
                              <td><input aria-label="Trecho identificado" type="text" value={lancamento.trecho} style={{ width: "100%" }} onChange={(event) => {
                                registroAtual.lancamentos[index].trecho = event.target.value;
                                atualizarRegistro(registroAtual);
                              }} /></td>
                              <td><select aria-label="Card Jira associado" value={lancamento.card ? lancamento.card.chave : ""} onChange={(event) => {
                                registroAtual.lancamentos[index].card = CARDS.find((card) => card.chave === event.target.value) || null;
                                atualizarRegistro(registroAtual);
                              }}>
                                <option value="">-- Não Identificado --</option>
                                {CARDS.map((card) => <option key={card.chave} value={card.chave}>Card {card.chave} - {card.nome}</option>)}
                              </select></td>
                              <td><input aria-label="Duração em minutos" type="number" min="5" step="5" value={lancamento.minutos} style={{ width: 90 }} onChange={(event) => {
                                registroAtual.lancamentos[index].minutos = parseInt(event.target.value || 0, 10);
                                atualizarRegistro(registroAtual);
                              }} /> min</td>
                              <td><button type="button" className="btn-danger-icon" aria-label="Remover lançamento" onClick={() => {
                                registroAtual.lancamentos.splice(index, 1);
                                atualizarRegistro(registroAtual);
                              }}><Ic nome="fa-trash" /></button></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <button type="button" className="btn btn-secondary" style={{ marginBottom: 16 }} onClick={() => {
                      registroAtual.lancamentos.push(new Lancamento(60, "Atividade extra", CARDS[0]));
                      atualizarRegistro(registroAtual);
                    }}><Ic nome="fa-plus" /> Adicionar Lançamento Manual</button>
                    <div className="status-box">
                      <span>TOTAL DO DIA: <strong>{fmtHoras(totalMinutos)}</strong> / 8.0h</span>
                      <div className={`badge ${status.classe}`}>{status.texto}</div>
                    </div>
                    {semIdentificados && <div className="alert alert-warning"><Ic nome="fa-triangle-exclamation" /> <span>Existem lançamentos não identificados. Atribua um card válido para prosseguir.</span></div>}
                    <div className="button-group right-align">
                      <button type="button" className="btn btn-success" disabled={semIdentificados} style={{ opacity: semIdentificados ? 0.6 : 1 }} onClick={confirmarJira}>
                        <i className="fa-brands fa-jira" aria-hidden="true" /> Confirmar e Enviar ao Jira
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

          {modalJira && (
            <div className="modal">
              <form className="modal-content" onSubmit={salvarConfiguracaoJira}>
                <h3><Ic nome="fa-gear" /> Configurações da API do Jira</h3>
                <p className="modal-desc">Configure sua instância corporativa ou deixe em branco para operar em modo de simulação segura.</p>
                <div className="form-group">
                  <label htmlFor="jira-url">URL Base do Jira</label>
                  <input id="jira-url" type="url" placeholder="https://sua-empresa.atlassian.net" value={configJira.url} onChange={(event) => setConfigJira({ ...configJira, url: event.target.value })} />
                </div>
                <div className="form-group">
                  <label htmlFor="jira-email">E-mail de Acesso</label>
                  <input id="jira-email" type="email" placeholder="seu-email@empresa.com" value={configJira.email} onChange={(event) => setConfigJira({ ...configJira, email: event.target.value })} />
                </div>
                <div className="form-group">
                  <label htmlFor="jira-token">Token de API</label>
                  <input id="jira-token" type="password" placeholder="Token gerado na Atlassian" value={configJira.token} onChange={(event) => setConfigJira({ ...configJira, token: event.target.value })} />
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
