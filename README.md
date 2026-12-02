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

Novas contas recebem sempre o cargo `funcionario`. O cargo mostrado após o login vem do perfil salvo e não é escolhido na tela de login. Para promover uma conta nova a coordenador, substitua `nome.usuario` pelo nome normalizado:

```sql
update public.profiles p
set role = 'coordenador'
from auth.users u
where p.id = u.id
  and u.email = 'nome.usuario@users.banestes.invalid';
```

Use `rh` no lugar de `coordenador` para conceder o perfil RH.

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
