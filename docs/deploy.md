# Publicação (deploy) — Bingo de Natal

Guia passo a passo para colocar o bingo no ar. Não precisa ser especialista:
siga na ordem. Tempo estimado: 20–30 minutos na primeira vez.

**Como funciona:** o site (React) é estático e fica no **GitHub Pages**
(`https://alcdesg.github.io/bingo/`). O banco de dados, o login anônimo e o
tempo real ficam no **Supabase** (plano gratuito serve). A cada `push` na
branch `main`, o GitHub Actions:

```
ci (tipos, lint, testes unitários, integração, e2e, build)
 └─► migrate (aplica supabase/migrations no Supabase — se configurado)
      └─► build (gera o site com a URL/chave pública do Supabase)
           └─► deploy (publica no GitHub Pages)
                └─► smoke (abre o site publicado e confere que ele carrega)
```

Nada é publicado se algum teste falhar.

---

## 1. Criar o projeto no Supabase

1. Acesse <https://supabase.com/dashboard> e entre (pode usar a conta do GitHub).
2. **New project**.
3. Preencha:
   - **Name:** `bingo` (qualquer nome).
   - **Database Password:** clique em *Generate a password* e **guarde essa
     senha** (num gerenciador de senhas). Ela será o segredo
     `SUPABASE_DB_PASSWORD`.
   - **Region:** **South America (São Paulo)** — menor atraso para quem joga no Brasil.
   - **Plan:** Free.
4. **Create new project** e aguarde ~2 minutos até ficar pronto.

## 2. Habilitar login anônimo

Os jogadores entram sem cadastro, usando sessões anônimas do Supabase.

1. Menu lateral **Authentication** → **Sign In / Providers**.
2. Ative **Allow anonymous sign-ins**.
3. **Save changes**.

> Sem isso, o app mostra o erro *"Anonymous sign-ins are disabled"* e ninguém
> consegue entrar.

## 3. Aumentar o limite de logins anônimos por IP

Cada aparelho que abre o bingo faz um login anônimo. O padrão do Supabase é
**30 logins anônimos por hora por IP**. Numa festa, toda a família usa o
mesmo Wi-Fi, ou seja, **o mesmo IP**: 30 pode acabar rápido (reaberturas,
abas anônimas, troca de aparelho…).

1. **Authentication** → **Rate Limits**.
2. Em **Rate limit for anonymous users** (*anonymous sign-ins per hour per IP*),
   coloque **200** ou mais.
3. **Save changes**.

## 4. Coletar os dados do projeto

Anote estes valores (você vai colá-los no GitHub no passo 5):

| O quê | Onde encontrar | Vai para |
|---|---|---|
| **Project URL** (`https://<ref>.supabase.co`) | **Project Settings → Data API** (ou o botão **Connect** no topo) | variável `VITE_SUPABASE_URL` |
| **Publishable key** (`sb_publishable_…`) — ou a *anon key* legada (`eyJ…`) | **Project Settings → API Keys** | variável `VITE_SUPABASE_ANON_KEY` |
| **Project ref** (20 letras, o trecho `<ref>` da URL) | **Project Settings → General → Project ID** | variável `SUPABASE_PROJECT_REF` |
| **Personal Access Token** | Avatar (canto superior) → **Account → Access Tokens → Generate new token** (nome: `github-actions-bingo`) | segredo `SUPABASE_ACCESS_TOKEN` |
| **Senha do banco** | a que você guardou no passo 1 (se perdeu: **Project Settings → Database → Reset database password**) | segredo `SUPABASE_DB_PASSWORD` |

> **Atenção:** a página *API Keys* também mostra a **secret key**
> (`sb_secret_…`) / **service_role**. **Não copie essa.** Ela dá acesso total
> ao banco e nunca pode ir para o site nem para o GitHub. O workflow recusa o
> build se detectar uma `sb_secret_` no lugar da chave pública.

## 5. Configurar o GitHub (variáveis e segredos)

No repositório <https://github.com/alcdesg/bingo>:
**Settings → Secrets and variables → Actions**.

**Aba _Variables_ → New repository variable** (valores públicos):

| Nome | Valor |
|---|---|
| `VITE_SUPABASE_URL` | Project URL, ex.: `https://abcdefghijklmnopqrst.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | publishable key (`sb_publishable_…`) ou anon key |
| `SUPABASE_PROJECT_REF` | o project ref, ex.: `abcdefghijklmnopqrst` |

**Aba _Secrets_ → New repository secret** (valores privados):

| Nome | Valor |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | o Personal Access Token |
| `SUPABASE_DB_PASSWORD` | a senha do banco |

Por que *variables* e não *secrets* para a URL/chave? Elas são públicas por
natureza: vão dentro do JavaScript que qualquer navegador baixa. A segurança
vem da RLS e das funções no banco, não de esconder a chave.

Se os dois segredos ou o `SUPABASE_PROJECT_REF` faltarem, o deploy **não
falha**: o job `migrate` apenas avisa ("Migrations skipped") e você aplica as
migrações manualmente (passo 8). Já `VITE_SUPABASE_URL` e
`VITE_SUPABASE_ANON_KEY` são obrigatórias: sem elas o job `build` falha com
mensagem clara.

## 6. Ativar o GitHub Pages

1. **Settings → Pages**.
2. Em **Build and deployment → Source**, escolha **GitHub Actions**.

(Não precisa escolher branch nem pasta; o workflow `Deploy` publica a pasta
`dist` gerada pelo build.)

## 7. Publicar

1. Faça merge (ou push) na branch **`main`**.
2. Vá em **Actions → Deploy** e acompanhe. Leva ~10 minutos (os testes de
   integração sobem um Supabase local dentro do runner).
3. Quando ficar verde, o link aparece no job **deploy** e também em
   **Settings → Pages**: <https://alcdesg.github.io/bingo/>.

Para publicar de novo sem commit: **Actions → Deploy → Run workflow** (na
branch `main`; o ambiente `github-pages` só aceita deploy da branch padrão).

## 8. Alternativa: aplicar as migrações manualmente

Use se preferir não guardar token/senha no GitHub, ou se o job `migrate`
foi pulado. No seu computador, dentro da pasta do projeto (Node 22 instalado):

```bash
npm ci
npx supabase login                              # abre o navegador para autorizar
npx supabase link --project-ref <SEU_PROJECT_REF>
npx supabase db push --remote --include-all     # pede a senha do banco
```

`--remote` é necessário: nesta versão do CLI, `db push` sem ele aplica no
banco **local**. Migrações já aplicadas são ignoradas, então pode repetir o
comando sem medo.

### 8.1 Como a produção atual foi migrada (24/12/2026)

O projeto de produção (`lbaotlkcmjnqunstxbvr`, região us-west-2) recebeu as
migrações pelo **conector Supabase do Claude** (`apply_migration`), não pelo
`supabase db push`. Por isso os segredos `SUPABASE_ACCESS_TOKEN` e
`SUPABASE_DB_PASSWORD` **não** estão configurados e o job `migrate` do workflow
é pulado (com aviso).

Integridade verificada: checksums de todas as 49 funções, colunas, constraints,
políticas RLS, grants e publicação Realtime são **idênticos** entre produção e o
banco local onde a suíte de testes passou.

O histórico remoto registrou as versões com o horário da aplicação
(`20261224224054_…` etc.), diferentes dos nomes dos arquivos. Antes de passar a
usar `supabase db push` (ou de cadastrar os segredos acima), alinhe o histórico:

```bash
npx supabase link --project-ref lbaotlkcmjnqunstxbvr
npx supabase migration list            # compare local × remoto
npx supabase migration repair --status reverted 20261224224054 20261224224529 20261224225144 <demais versões remotas>
npx supabase migration repair --status applied 20261224000100 20261224000200 20261224000300 20261224000400 20261224000500
```

Novas mudanças de banco devem vir sempre como **novos** arquivos de migração.

Aplicadas depois, pelo mesmo conector e com checksums idênticos ao banco local:
`20261225000100_marking_stage_fix`, `20261225000200_manual_last_ball` (25/12) e
`20261226000100_room_theme` (26/12 — 52 funções; functions `0a369127…`,
columns `17e8f017…`, constraints `472b9d32…`, policies `3f79e4f7…`). Inclua
essas versões no `migration repair --status applied` acima.

## 9. Configurar a URL do site no Supabase

1. **Authentication → URL Configuration**.
2. **Site URL:** `https://alcdesg.github.io/bingo/`
3. (Opcional) em **Redirect URLs**, adicione `http://localhost:5173/bingo/`
   para desenvolvimento.
4. **Save**.

O app usa só login anônimo (sem e-mail), mas manter a Site URL correta evita
redirecionamentos para `localhost` caso algum fluxo de autenticação seja
adicionado no futuro.

## 10. Verificação pós-deploy

Checklist (faça com 2 aparelhos, ex.: computador + celular em 4G):

- [ ] <https://alcdesg.github.io/bingo/> abre e mostra "Bingo de Natal".
- [ ] Job **smoke** do workflow ficou verde.
- [ ] Criar uma sala funciona e aparece o código da sala e a chave do organizador.
- [ ] O link/QR de convite abre a sala no outro aparelho.
- [ ] O jogador digita o nome e recebe a(s) cartela(s).
- [ ] O organizador inicia e sorteia: o número aparece nos dois aparelhos em ~1 s.
- [ ] Recarregar a página (F5) no celular mantém a cartela e os números sorteados.
- [ ] Pausar e retomar funciona.
- [ ] No Supabase: **Table Editor → rooms** mostra a sala criada.

### Solução de problemas

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| Erro "Anonymous sign-ins are disabled" | Passo 2 não feito | Authentication → Sign In / Providers → Allow anonymous sign-ins |
| Erro 429 / "Request rate limit reached" ao entrar | Limite de logins anônimos por IP (todos no mesmo Wi-Fi) | Passo 3: aumente para 200+; ou alguns jogadores usam 4G |
| Erros "permission denied" / "row-level security" / RPC não encontrada (404 em `/rpc/...`) | Migrações não aplicadas (ou aplicadas pela metade) | Veja o log do job `migrate`; ou rode o passo 8. Confira em **Database → Migrations** |
| Números não atualizam sozinhos (só ao recarregar) | Realtime sem a tabela `rooms` | A migração adiciona `rooms` à publicação `supabase_realtime`. Confira no **SQL Editor**: `select * from pg_publication_tables where pubname = 'supabase_realtime';` — deve listar `public.rooms`. Se não, reaplique as migrações (passo 8). O app também ressincroniza a cada 20 s como rede de segurança |
| Site em branco / erro de configuração do Supabase no console do navegador | Variáveis `VITE_*` ausentes no build | Passo 5 (aba *Variables*, não *Secrets*) e rode o Deploy de novo |
| Site abre mas arquivos JS dão 404 | `base` do Vite diferente do caminho do Pages | O padrão é `/bingo/`. Se o repositório mudar de nome, ajuste `VITE_BASE_PATH` |
| Job `build` falha: "Missing variable" | Variáveis do passo 5 não cadastradas | Cadastre e rode novamente |
| Job `deploy` falha: "Pages not enabled" / 404 | Passo 6 não feito | Settings → Pages → Source: GitHub Actions |
| Job `migrate` falha na autenticação | Token expirado ou senha errada | Gere novo token / redefina a senha do banco e atualize os segredos |
| Tudo parou de funcionar depois de dias sem uso | Plano gratuito **pausa o projeto após ~7 dias sem atividade** | Supabase dashboard → projeto → **Restore project**. Dica: abra o app um dia antes da festa |

## 11. Ambientes

| | Desenvolvimento local | Produção |
|---|---|---|
| Banco | Supabase local em Docker (`npm run db:start`) | Projeto Supabase (São Paulo) |
| Migrações | aplicadas automaticamente no `db:start` (e `npm run db:reset` recria do zero) | job `migrate` do Deploy, ou passo 8 |
| Configuração do frontend | arquivo `.env.local` (copiado de `.env.example`) com os valores de `npx supabase status` | variáveis do repositório no GitHub |
| Site | `npm run dev` → <http://localhost:5173/bingo/> | <https://alcdesg.github.io/bingo/> |
| Login anônimo / limites | já habilitados em `supabase/config.jsonc` | passos 2 e 3 no painel (o `config.jsonc` **não** é enviado para produção) |

Desenvolvimento local, resumido:

```bash
npm ci
npm run db:start            # precisa do Docker rodando
npx supabase status         # mostra API_URL e ANON_KEY/PUBLISHABLE_KEY
cp .env.example .env.local  # cole os valores locais
npm run dev                 # http://localhost:5173/bingo/
```

## Segurança — resumo

- No site e no GitHub (*variables*) vão **somente** a URL e a chave pública
  (publishable/anon).
- `service_role` / `sb_secret_…` **nunca** em `.env*`, variáveis `VITE_*`
  ou no repositório. Os workflows não usam essa chave em produção.
- `SUPABASE_ACCESS_TOKEN` e `SUPABASE_DB_PASSWORD` ficam só nos *Secrets*
  do GitHub e são usados apenas no job `migrate`.
- Toda escrita no banco passa por funções validadas no servidor; as tabelas
  só permitem leitura para membros da sala (RLS).
