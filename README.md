# Bingo

Bingo multiplayer em tempo real para jogar com a família (ou com quem você
quiser) — cada pessoa no seu celular, todos vendo o mesmo número ao mesmo tempo.
Visual neutro por padrão, com **temas por ocasião** (Natal, Ano Novo, Páscoa,
Festa Junina, Verão, Inverno, Aniversário) escolhidos pelo organizador.
O organizador cria a sala, compartilha um link e sorteia; as cartelas se
marcam sozinhas e o servidor valida os ganhadores.

## Links

- Repositório: <https://github.com/alcdesg/bingo>
- Aplicativo: <https://alcdesg.github.io/bingo/>

## Funcionalidades

- Salas independentes com código de 6 caracteres, link e QR code de convite.
- Entrada sem cadastro (login anônimo): o jogador só digita o nome.
- Cartelas 75 bolas (B-I-N-G-O) geradas no servidor, únicas por sala; 1 a 6 por jogador.
- Sorteio feito no banco de dados, auditável (sequência, horário, quem sorteou).
- Etapas com padrões: linha, duas linhas, coluna, diagonais, quatro cantos,
  letras X/T/L, cartela cheia ou padrão personalizado; prêmio e número de
  ganhadores por etapa; regra de empate (todos ganham ou sorteio).
- Detecção e validação de ganhadores no servidor, na mesma transação do sorteio.
- Pausar/retomar (manual ou automático quando alguém ganha).
- Recarregar a página ou perder a conexão não perde nada: o estado é
  recuperado do servidor.
- Modo TV/apresentação para mostrar o sorteio numa tela grande.
- Chave do organizador para continuar a partida em outro aparelho.
- Temas por sala (cores, enfeites discretos e mensagens da ocasião), iguais em
  todos os aparelhos e na TV; contraste WCAG AA verificado em todos.
- Navegação dentro do app: "voltar"/"cancelar" em todas as telas, com
  confirmação quando há algo a perder (sem depender do botão do navegador).

## Stack

| Camada | Tecnologia |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, componentes Radix (padrão shadcn/ui), React Router (`HashRouter`) |
| Backend | Supabase: PostgreSQL (RLS + funções `SECURITY DEFINER`), Auth anônima, Realtime |
| Testes | Vitest (unitário e integração), Playwright (ponta a ponta) |
| CI/CD | GitHub Actions → GitHub Pages |

Detalhes e motivos das decisões em [docs/architecture.md](docs/architecture.md).

## Rodando localmente

Pré-requisitos: **Docker** (rodando) e **Node.js 22**.

```bash
npm ci
npm run db:start            # sobe o Supabase local e aplica as migrações
npx supabase status         # mostra API_URL e ANON_KEY (ou PUBLISHABLE_KEY)
cp .env.example .env.local  # preencha VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY com os valores locais
npm run dev                 # http://localhost:5173/bingo/
```

Para testar com o celular na mesma rede, rode `npm run dev -- --host` e use o
IP do computador (o `VITE_SUPABASE_URL` também precisa apontar para esse IP).

## Scripts

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento (Vite) |
| `npm run build` | Checagem de tipos + build de produção em `dist/` |
| `npm run preview` | Serve o build de `dist/` localmente |
| `npm run typecheck` | Checagem de tipos (TypeScript) |
| `npm run lint` | Lint (oxlint) |
| `npm test` | Testes unitários (Vitest) |
| `npm run test:integration` | Testes de integração contra o Supabase local (RPCs, RLS, concorrência) |
| `npm run test:e2e` | Testes ponta a ponta no navegador (Playwright) |
| `npm run db:start` | Sobe o Supabase local (sem serviços pesados não usados) |
| `npm run db:reset` | Recria o banco local do zero e reaplica as migrações |
| `npm run db:stop` | Para o Supabase local |

## Documentação

| Documento | Conteúdo |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Arquitetura, modelo de dados, contratos (RPCs, snapshot), sincronização |
| [docs/rules.md](docs/rules.md) | Regras do jogo: cartelas, padrões, etapas, empates |
| [docs/ux.md](docs/ux.md) | Fluxos e identidade visual |
| [docs/supabase.md](docs/supabase.md) | Banco de dados, segurança (RLS) e Realtime |
| [docs/deploy.md](docs/deploy.md) | Passo a passo de publicação (Supabase + GitHub Pages) |
| [docs/test-report.md](docs/test-report.md) | Relatório dos testes |

## Como jogar (resumo)

1. **Organizador:** abra o app → **Criar uma sala** → escolha o nome, as cartelas
   por jogador e as etapas (padrão + prêmio) → **Criar sala**. Copie e guarde a
   **chave do organizador** (**Copiar chave**) → **Ir para o painel**.
2. **Convidar:** no painel, use **Compartilhar** / **Copiar link**, o **QR code**
   ou o código de 6 letras. Cada pessoa abre no celular, digita o nome e toca em
   **Entrar no bingo**.
3. **TV (opcional):** **Copiar link da TV** ou **Abrir na TV** para mostrar o
   sorteio numa tela grande.
4. **Sortear:** quando todos entrarem, toque em **Começar partida** e depois em
   **Sortear próximo número** a cada bola. As cartelas se marcam sozinhas.
5. **Ganhadores:** o servidor confere as cartelas e anuncia o ganhador; o jogo
   pausa para a entrega do prêmio. **Continuar** passa para a próxima etapa e
   **Encerrar partida** termina.
6. **Outro aparelho:** em **Recuperar acesso**, cole o código da sala e a chave
   do organizador.

Regras completas em [docs/rules.md](docs/rules.md).

## Segurança

- O frontend usa apenas a **chave pública** do Supabase (publishable/anon),
  que é pública por definição. A proteção vem da **RLS** (cada um só lê o que
  é da sua sala) e de funções no servidor, que são a única forma de escrever
  no banco.
- O sorteio, a geração de cartelas e a verificação de ganhadores acontecem
  no servidor — o navegador não decide resultados.
- O link de convite não dá poder de organizador; só a chave do organizador
  (guardada como hash no banco).
- **Nunca** coloque a chave `service_role` / `sb_secret_…` em `.env*`, em
  variáveis `VITE_*` ou no repositório. Veja [.env.example](.env.example).
