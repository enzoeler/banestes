# Sistema de Apontamento de Horas

Aplicação React com Supabase Auth e PostgreSQL para registrar relatos, validar lançamentos, consolidar relatórios e enviar worklogs ao Jira por uma Edge Function.

## Conectar ao projeto Supabase

1. No painel Supabase, abra **Project Settings → API** e copie o Project URL e a chave pública `publishable` (ou `anon`).
2. Crie o arquivo local de variáveis:

   ```powershell
   Copy-Item .env.example .env.local
   ```

3. Preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` em `.env.local`.
4. Instale e execute:

   ```bash
   npm install
   npm run dev
   ```

Nunca coloque a chave `service_role` no frontend, em variáveis `VITE_*` ou no Git.

## Configurar banco e Edge Function

Com o Supabase CLI instalado ou via `npx`:

```bash
npx supabase login
npx supabase link --project-ref SEU_PROJECT_REF
npx supabase db push
npx supabase functions deploy jira
```

O `project-ref` é o identificador do projeto no painel Supabase. A migração cria perfis, apontamentos, lançamentos, políticas RLS e a tabela privada das configurações Jira. A Edge Function recebe credenciais do usuário autenticado e mantém o token Jira somente no servidor.

Configure também **Authentication → URL Configuration** com a URL da aplicação na Vercel e `http://localhost:5173` para desenvolvimento. Para o cadastro sem e-mail, desative a confirmação por e-mail conforme a seção abaixo.

## Cadastro sem e-mail

O cadastro público usa nome de usuário e senha. O nome é normalizado (sem acentos, espaços convertidos em pontos) e deve ser único; o Supabase Auth recebe um endereço interno `nome@users.banestes.invalid`, que não recebe mensagens. Desative a confirmação de e-mail em **Authentication → Sign In / Providers → Email** para que as contas possam entrar sem confirmação. Não há recuperação automática de senha; quem esquecê-la deve pedir ajuda ao administrador para redefini-la pela Supabase Auth Admin API. Nunca exponha a chave `service_role` no frontend. Contas antigas ainda podem entrar usando o e-mail original no campo **Nome**.

No cadastro, a pessoa pode escolher Funcionário, RH ou Coordenador. RH e Coordenador exigem um convite de uso único, válido por 7 dias, gerado por um coordenador autenticado no botão **Convites**. O banco valida e consome o convite ao criar o perfil; não confia apenas no cargo enviado pelo navegador. O cargo mostrado após o login vem do perfil salvo.

Para ativar os convites em um Supabase que já tem as tabelas iniciais, aplique somente a migração aditiva `supabase/migrations/20261202180000_role_signup_invites.sql` pelo SQL Editor. Não execute novamente a migração inicial. A função de criação de convites só pode ser chamada por coordenadores.

### Criar o primeiro coordenador

Para uma conta antiga criada com e-mail, execute no **SQL Editor** do Supabase, substituindo o e-mail:

```sql
update public.profiles
set role = 'coordenador'
where id = (
  select id from auth.users where email = 'seu-email@empresa.com'
);
```

Para conceder o perfil RH, use `rh` no lugar de `coordenador`.

## Publicar na Vercel

Em **Settings → Environment Variables**, defina `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` para Production (e Preview, se necessário) e faça um novo deploy. Use somente a URL do projeto e a chave pública; as políticas RLS protegem os dados.

## Dados existentes

Os registros que estavam no `localStorage` do navegador não são migrados automaticamente. Os novos apontamentos são salvos no Supabase, e cada funcionário vê os próprios registros; RH e coordenadores podem consultar todos.
