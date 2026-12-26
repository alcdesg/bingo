# UX/UI — Bingo

Documento do **Agente 01 (UX/UI)**. É a especificação que o Agente 04 (Frontend)
implementa. Contratos técnicos: `docs/architecture.md` e `src/types/contracts.ts`.
Regras do jogo: `docs/rules.md`. Componentes: `src/components/ui/**` (base, padrão
shadcn/ui) e `src/components/bingo/**` (componentes do bingo). Vitrine visual de
todos os componentes: `src/components/bingo/Showcase.tsx` (montar em `/#/ui` só em dev).

---

## 1. Princípios

1. **Um toque, uma ação clara.** Cada tela tem **uma** ação principal, grande
   (`Button size="lg"` ou `"xl"`), na parte de baixo da tela no celular (zona do polegar).
2. **Nada é otimista** (regra do dono do produto, arquitetura §7.1). Número, entrada,
   pausa e ganhador só aparecem depois que o banco confirma. Enquanto a RPC está em
   voo o botão mostra o verbo no gerúndio ("Sorteando…", "Entrando…") e fica desabilitado.
3. **Sempre dizer o estado da conexão** (`ConnectionBadge`) e da partida (`StatusPill`).
   Sem conexão → ações desabilitadas e dados marcados como desatualizados.
4. **Nunca só cor.** Toda marcação tem forma/ícone/texto além da cor (ver §8).
5. **Legível para avós e crianças.** Texto base 16px, números da cartela ≥ 22px no
   celular, alvos de toque ≥ 44px, frases curtas e sem jargão ("cartela", "número",
   "etapa", "prêmio" — nunca "seq", "stage", "quota").
6. **Neutro por padrão, festivo por escolha.** A identidade do app é neutra ("Bingo",
   tema Clássico). A ocasião vem do **tema da sala** (Natal, Páscoa, Festa Junina…, §11):
   cores, enfeites discretos (padrão de fundo + faixa) e mensagens. Sem neve animada,
   sem música. Animações curtas (≤ 650 ms) e desligadas com "reduzir movimento".
7. **Sempre há um caminho de volta dentro do app** (§12): todo cabeçalho fora do
   início tem "‹ Início"/"‹ Painel"/"‹ Sair da sala" com destino explícito; sair com
   algo a perder pede confirmação. Ninguém depende do botão do navegador.

---

## 2. Personas

| Persona | Contexto | Precisa de | Cuidados |
|---|---|---|---|
| **Organizador** (ex.: tio que organiza a ceia) | Celular na mão ou notebook ligado na TV; de pé, falando com todo mundo | Criar a sala rápido, compartilhar o link, sortear com um toque, saber na hora quem ganhou, pausar para entregar prêmio | Não pode sortear duas vezes sem querer; não pode perder a sala se o celular travar (chave do organizador) |
| **Jogador adulto** | Celular próprio, sentado à mesa | Entrar só com o nome, ver a cartela grande, saber quanto falta | Rede da casa instável; tela bloqueia e volta |
| **Jogador idoso** | Celular emprestado ou próprio, fonte grande, pouca intimidade com apps | Números enormes, alto contraste, nada para "marcar" à mão (a cartela se marca sozinha), "Falta 1!" bem visível | Não depender de gestos (arrastar, pinçar); nada de texto pequeno cinza claro; nenhuma ação destrutiva por engano |
| **Criança** | Celular dos pais, às vezes ainda aprendendo a ler | Cores e ícones claros (estrela = ganhou, ✓ = saiu), animação da bola | Nome curto ("Juju"); a cartela não pode ser alterada por toques |
| **TV da sala** | Navegador da smart TV ou notebook no HDMI, a 3–5 m de distância | Bola gigante, últimos números, painel 1–75, etapa e prêmio atuais, ganhador em destaque | Sem interação; sem barra de rolagem; contraste alto; tela não pode "dormir" (Wake Lock opcional) |

---

## 3. Mapa de telas e rotas (sugestão; rotas finais são do Frontend, `HashRouter`)

| Rota | Tela | Quem |
|---|---|---|
| `/#/` | Home | todos |
| `/#/criar` | Criar sala (configuração de etapas) | organizador |
| `/#/sala/:code/chave` | Chave do organizador (logo após criar) | organizador |
| `/#/sala/:code` | Entrar na sala → Lobby → Jogo (mesma rota, muda por estado) | jogador |
| `/#/sala/:code/organizar` | Painel do organizador | organizador |
| `/#/sala/:code/organizar?etapas` | Editar etapas e tema (só no lobby; entrada própria no histórico) | organizador |
| `/#/sala/:code/tv?k=<viewer_key>` | Modo TV | TV |
| `/#/recuperar` | Recuperar sala com a chave do organizador | organizador |
| `/#/ui` | Vitrine de componentes (somente dev) | equipe |

---

## 4. Fluxos

### 4.1 Organizador — do zero ao fim

```
Home ──[Criar uma sala]──► Criar sala
  nome da sala, cartelas por jogador, opções, etapas (presets/personalizado,
  reordenar, prêmio, quantidade de ganhadores, repetir ganhador, desempate)
        │ [Criar sala]  (RPC create_room; botão "Criando…")
        ▼
Chave do organizador (mostrada UMA vez: Copiar / Compartilhar / "Já guardei")
        │ [Continuar para a sala]
        ▼
Painel do organizador — estado lobby
  Compartilhar: link + QR + código (ABC234) + link da TV
  Jogadores entrando (lista ao vivo), remover jogador
  [Editar etapas] (só no lobby)          [Começar partida]
        │ (RPC start_game)
        ▼
Painel — running:  [Sortear próximo número] (botão xl)   [Pausar]
        │ cada toque → draw_next (request_id novo por toque; mesmo id nas tentativas)
        │ ganhador detectado no servidor + auto-pausa
        ▼
Painel — paused/stage_won: banner "Temos ganhador!" com nome, cartela, prêmio
  [Ver cartela vencedora]  → entrega o prêmio →  [Retomar sorteio]
        │ (resume_game: próxima etapa começa e é conferida na hora)
        ▼
  ... repete por etapa ... última etapa concluída → finished (automático)
  ou [Encerrar partida] (confirmação em Dialog)
        ▼
Painel — finished: resumo dos ganhadores por etapa, [Nova partida com a mesma configuração]
```

### 4.2 Jogador

```
Link/QR (/#/sala/ABC234)  ou  Home → [Entrar com código]
        ▼
Entrar na sala: nome da sala + campo "Seu nome" + [Entrar]
  (já é jogador neste aparelho? → pula direto para lobby/jogo: join_room é idempotente)
        ▼
Lobby: "Você está dentro!", sua(s) cartela(s), etapas e prêmios, "Aguardando o organizador começar"
        ▼ (status running chega pelo realtime)
Jogo: bola atual + últimos números + cartela(s) que se marcam sozinhas + "Faltam N"
        ▼ (paused/stage_won)
Banner de ganhador (todos veem) — se for você: "Você ganhou!" com prêmio
        ▼
Fim: "Partida encerrada" + lista de ganhadores
```

### 4.3 Recuperação do organizador (outro aparelho ou celular trocado)

```
Home → [Sou o organizador e perdi o acesso]  ou  link "Recuperar" no rodapé
  ▼
Recuperar: Código da sala (6 letras) + Chave do organizador → [Recuperar acesso]
  (RPC claim_host)  ok → Painel do organizador       erro → invalid_key / room_not_found
```

### 4.4 TV

```
Painel → Compartilhar → "Abrir na TV": link de exibição /#/sala/ABC234/tv?k=...
  (QR grande para abrir no navegador da TV ou "Abrir aqui em tela cheia")
  ▼
Modo TV (join_as_viewer) — só leitura. Link da TV não permite sortear.
```

---

## 5. Telas — especificação

Convenções dos wireframes: `[ Botão ]` = Button, `( )` = Switch, `▾` = Select,
`═` = área fixa (sticky), `░` = skeleton.

Layout geral: `max-w-md mx-auto px-4` no celular; painel do organizador usa
2 colunas a partir de `lg`. Cabeçalho de toda tela de sala:
`Logo size="sm"` + nome da sala + `StatusPill` + `ConnectionBadge` (sticky no topo,
`bg-background/95 backdrop-blur border-b`). Respeitar `env(safe-area-inset-*)`.

### 5.1 Home (`/#/`)

```
┌──────────────────────────────┐
│        [Logo size="lg"]      │
│  Bingo para a família jogar  │
│  junto, cada um no celular.  │
│                              │
│  [ Criar uma sala         ]  │  Button size="lg" (default/verde)
│                              │
│  Tem um código?              │
│  ┌────────────┐ [ Entrar ]   │  Input maxLength 6, uppercase, inputMode="text",
│  │ ABC234     │              │  autoCapitalize="characters"; Button outline
│  └────────────┘              │
│                              │
│  Minhas salas (my_rooms)     │  Card por sala: nome, código, StatusPill, papel
│  ┌ Natal 2026 · ABC234 ────┐ │  ("Organizador"/"Jogador"/"TV"), toque → rota certa
│  │ Em andamento · Jogador  │ │  Vazio → não mostrar a seção
│  └─────────────────────────┘ │
│  Sou o organizador e perdi   │  Button variant="link"
│  o acesso                    │
└──────────────────────────────┘
```

- Código: aceitar minúsculas e espaços (normalizar), validar 6 caracteres do alfabeto
  `ABCDEFGHJKMNPQRSTUVWXYZ23456789`; inválido → "O código tem 6 letras e números."

### 5.2 Criar sala (`/#/criar`)

Formulário em uma página, seções em `Card`. Barra inferior **sticky** com o botão
principal. Cada etapa é um `Card` compacto e expansível.

```
┌──────────────────────────────┐
│ ‹ Início     Criar sala      │
├──────────────────────────────┤
│ Nome da sala                 │
│ [ Nosso bingo              ] │  Input, máx. 60; padrão = nome sugerido do tema
│ Tema                         │  ThemePicker (rádios, cartões pintados com o
│ [Clássico✓][🎄 Natal] …      │  próprio tema) + ThemePreview ao vivo (§11)
│                              │
│ Cartelas por jogador   [-] 1 [+]  stepper 1..6 (botões icon 44px)
│ Entrar depois do início   ( )│  allow_late_join (padrão desligado)
│   "Quem chegar atrasado ainda pode entrar e receber cartela."
│ Pausar quando alguém ganhar (●)│ auto_pause_on_win (padrão ligado, recomendado)
│                              │
│ Etapas (na ordem do jogo)    │
│ Modelos rápidos:             │  chips (Button variant="outline" size="sm"):
│ [Clássico] [Rápido] [Só cheia]  substituem a lista (confirmar se já editada)
│                              │
│ ┌ 1 ─────────────── ↑ ↓ 🗑 ┐ │  Card da etapa; ↑ ↓ = Button icon "Mover para cima/
│ │ [▦] Uma linha horizontal ▾│ │  baixo" (sem arrastar); 🗑 = "Remover etapa"
│ │ Prêmio [ Lembrancinha   ] │ │  PatternPreview size="sm" à esquerda do Select
│ │ Ganhadores  [-] 1 [+]     │ │  winners_quota 1..50
│ │ Quem já ganhou pode    ( )│ │  allow_repeat_winner (padrão desligado)
│ │ ganhar de novo            │ │
│ │ Se empatar: ▾ Todos ganham│ │  tie_rule: "Todos ganham" | "Sorteio entre
│ │             Sorteio entre │ │  empatados" (+ texto de ajuda, ver abaixo)
│ │             empatados     │ │
│ └───────────────────────────┘ │
│ ┌ 2 ── Quatro cantos · Chocolate · 1 ganhador ─ ▸ ┐  (recolhida = resumo)
│ ┌ 3 ── Cartela cheia · Prêmio principal · 1 ───── ▸ ┐
│ [ + Adicionar etapa ]        │  Button outline, máx. 20 etapas
│                              │
═══════════════════════════════
│ [Cancelar] [ Criar sala    ] │  sticky bottom, size="lg"; Cancelar = ‹ Início
└──────────────────────────────┘
```

- **Select de padrão**: lista do catálogo (`src/engine/patterns.ts`, nomes em
  português) com `PatternPreview size="xs"` ao lado de cada item, mais
  "Personalizado…". Ao escolher Personalizado, abre o `PatternEditor` dentro da
  etapa; botão principal desabilitado enquanto a máscara for 0 ("Selecione pelo
  menos 1 casa.").
- Nome da etapa: opcional, `Input` "Nome (opcional)" com placeholder = nome do padrão.
- **Marcação manual** (`manual_marking`, padrão desligado): `Switch` "Marcação
  manual" — "Cada jogador toca nos números que saírem para marcar. Só vale o que
  for marcado." (§5.7.1).
- **Modelos rápidos**: o modelo cujas etapas são iguais às atuais aparece
  selecionado (`variant="default"` + ✓ + `aria-pressed="true"`), com a linha
  "Vai ser jogado: <modelo> (N etapas)" ou "Etapas personalizadas (N etapas)".
  Só edições nas **etapas** pedem confirmação ("Trocar as etapas?"); mexer em
  cartelas, entrada tardia, pausa ou marcação nunca bloqueia o modelo.
- **Cancelar / ‹ Início**: sem mudanças sai direto; com mudanças pergunta
  "Descartar a nova partida?" (Voltar a editar | Descartar). Recarregar/fechar a aba
  com mudanças mostra o aviso nativo do navegador.
- **Presets** (sugestão de conteúdo; prêmios neutros — o tema não muda as etapas):
  - *Padrão* (id `natal`, mantido por compatibilidade): Uma linha (3) → Quatro cantos (1)
    → Letra X (1, "Prêmio surpresa") → Cartela cheia (1, "Prêmio principal").
  - *Clássico*: Uma linha (1) → Quatro cantos (1) → Letra X (1) → Cartela cheia (1).
  - *Rápido*: Uma linha (3 ganhadores) → Cartela cheia (1).
  - *Só cartela cheia*: Cartela cheia (1).
- Ajuda do desempate (texto abaixo do Select, `text-sm text-muted-foreground`):
  - Todos ganham: "Se mais pessoas completarem no mesmo número, todas ganham."
  - Sorteio entre empatados: "Se mais pessoas completarem no mesmo número do que há
    prêmios, o sistema sorteia quem leva."
- Validação local antes de enviar (o servidor valida de novo → `invalid_config`):
  prêmio obrigatório na interface — "Escreva o prêmio (pode ser 'Surpresa')."
  (o `WinnerBanner` ainda trata prêmio vazio: "venceu esta etapa!").
- Enviar: botão "Criando…" + spinner; erro → toast com a microcopy (§9).
- A mesma tela, com dados preenchidos, serve para **Editar etapas** (só no lobby,
  `update_room_config`) e para "Nova partida com a mesma configuração".

### 5.3 Chave do organizador (mostrada uma vez)

```
┌──────────────────────────────┐
│  🔑 Guarde sua chave de       │  título h1
│     organizador              │
│ Alert variant="warning":     │
│ "Com ela você controla a     │
│  sala em outro aparelho.     │
│  Ela não será mostrada de    │
│  novo."                      │
│ ┌──────────────────────────┐ │
│ │ K7Q2-....-....-....      │ │  font-mono text-lg, select-all, quebra em grupos
│ └──────────────────────────┘ │
│ [ Copiar chave ]  [Compartilhar] Button outline; navigator.share se existir
│ Código da sala: ABC234       │
│ [✓] Guardei a chave em lugar │  checkbox (Switch) obrigatório
│     seguro                   │
═══════════════════════════════
│ [ Continuar para a sala ]    │  desabilitado até marcar
└──────────────────────────────┘
```

- Copiar → `toast.success('Chave copiada!')`. Falha de clipboard → selecionar o texto
  e `toast('Selecione e copie a chave manualmente.')`.
- Cabeçalho "‹ Início" (logo após criar) ou "‹ Painel" (aberta pelo painel). Sair sem
  ter copiado, compartilhado ou marcado "Guardei" → `Dialog` "Você guardou a chave?"
  (Voltar e guardar | Sair sem guardar) e aviso nativo ao recarregar/fechar a aba.
  O voltar do navegador não pode ser interceptado com `HashRouter`; por isso a chave
  continua acessível **neste aparelho** pelo painel: "Ver chave do organizador".
- A chave é quebrada só entre os grupos (`abcd-<wbr>…`), nunca no meio de um grupo.

### 5.4 Painel do organizador (`/#/sala/:code/organizar`)

**Celular** — uma coluna, `Tabs` logo abaixo do cabeçalho: **Sorteio | Jogadores |
Etapas | Compartilhar**. Barra de ações sticky embaixo.

```
┌──────────────────────────────┐
═ [Logo] Natal 2026 ABC234     ═  sticky top
═ (Em andamento) (● Ao vivo)   ═
├──────────────────────────────┤
│ [Sorteio][Jogadores][Etapas][Compartilhar]
│                              │
│ Etapa 2 de 4 · Quatro cantos │  PatternPreview size="sm" + prêmio
│ Prêmio: Chocolate · 0/1      │  ganhadores/cota
│                              │
│      ( BallDisplay lg )      │  número atual, B 9
│    Bola 23 de 75             │  seq
│ Anteriores: (18)(60)(45)(2)  │  RecentDraws drawn.slice(0,-1) max=5
│ NumberBoard size="sm"        │
│                              │
═══════════════════════════════
═ [ 🔀 Sortear próximo número ]═  Button size="xl" w-full (verde)
═ [ ⏸ Pausar ]   [ Encerrar ]  ═  outline / ghost destructive
└──────────────────────────────┘
```

**Desktop (≥ lg)** — 3 áreas, sem abas:

```
┌──────────────────────────────────────────────────────────────────────┐
│ [Logo] Natal 2026 · ABC234          (Em andamento) (● Ao vivo) [TV ↗]│
├──────────────────────┬──────────────────────────┬────────────────────┤
│ Etapa atual          │   ( BallDisplay lg )     │ Jogadores (12)     │
│ PatternPreview md    │   Bola 23 de 75          │  Vó Maria  · 1 cart│
│ Prêmio · 0/1         │ [ Sortear próximo número]│  Juju      · 1 cart│
│ Próximas etapas...   │ [Pausar]  [Encerrar]     │ ...                │
│                      │ RecentDraws              │ Ganhadores         │
│                      │ NumberBoard md           │  Etapa 1: Tia Ana  │
│ Compartilhar (QR)    │                          │                    │
└──────────────────────┴──────────────────────────┴────────────────────┘
```

Estados do painel:

| Estado | Área principal | Ações |
|---|---|---|
| `lobby` | Card "Compartilhe com a família" (QR + link + código grande + botões Copiar link / Compartilhar / Abrir na TV) e lista de jogadores ao vivo (`EmptyState` "Ninguém entrou ainda") | `[Começar partida]` (desabilitado com 0 jogadores, texto: "Espere pelo menos 1 jogador entrar."), `[Editar etapas]` |
| `running` | Bola, etapa atual, painel | `[Sortear próximo número]`, `[Pausar]`, `[Encerrar]` |
| `paused` + `manual` | Alert info "Partida pausada. Os jogadores estão vendo que o jogo parou." | `[▶ Retomar sorteio]` (xl), `[Encerrar]` |
| `paused` + `stage_won` | `WinnerBanner` para cada ganhador novo da etapa (nome, prêmio, padrão, cartela, empate) + `[Ver cartela]` → Dialog com `BingoCard` (winner_cards, `winningMask`) | `[▶ Retomar sorteio]` com texto de apoio "A próxima etapa começa: Letra X" (ou "Última etapa concluída" → `[Encerrar partida]`) |
| `finished` | Resumo: ganhadores por etapa; nº de bolas sorteadas | `[Nova partida com a mesma configuração]`, `[Voltar ao início]` |

Regras do botão **Sortear**:
- Ao tocar: desabilita, texto "Sorteando…", gera `request_id` (UUID) **uma vez por
  toque**; tentativas automáticas reutilizam o mesmo `request_id` e `p_expected_seq`.
- O número só aparece quando a RPC responde ou o snapshot chega (sem otimismo).
- `stale_seq` → refazer snapshot + toast (§9); `no_numbers_left` → botão some, Alert.
- Proteção contra toque duplo: o botão só reabilita após resposta + 600 ms.
- `offline`/`reconnecting` → todos os botões desabilitados com legenda
  "Sem conexão — aguarde para sortear."

Jogadores (aba/coluna): lista com nome, nº de cartelas, hora de entrada; no lobby
cada linha tem `Button variant="ghost" size="icon"` "Remover {nome}" → Dialog de
confirmação ("Remover Juju? As cartelas dela serão apagadas."). Removidos aparecem
riscados com Badge "Removido" (host vê todos).

Cabeçalho do painel: "‹ Início" (em jogo/pausa pede confirmação: a partida continua).
"Ver chave do organizador" (lobby: abaixo de "Jogar também neste aparelho"; em jogo:
aba Convite) abre a chave deste aparelho com "‹ Painel".

Encerrar: `Dialog` "Encerrar a partida?" / "Ninguém mais poderá ganhar. Isso não pode
ser desfeito." / `[Cancelar]` `[Encerrar partida]` (destructive).

### 5.5 Entrar na sala (`/#/sala/:code`, sem jogador)

```
┌──────────────────────────────┐
│        [Logo size="md"]      │
│  Você foi convidado para     │
│  ┌──────────────────────────┐│
│  │ Bingo de Natal 2026      ││  Card: nome da sala (get_room_by_code), StatusPill
│  │ (Aguardando início)      ││
│  └──────────────────────────┘│
│ Seu nome                     │  Label
│ [ Ex.: Vó Maria           ]  │  Input autoFocus, maxLength 30, autoComplete="nickname",
│ "É assim que a família vai   │  enterKeyHint="go"
│  ver você se ganhar."        │
═══════════════════════════════
│ [ Entrar no bingo ]          │  size="lg", "Entrando…"
└──────────────────────────────┘
```

- Cabeçalho com "‹ Início" (organizador: "‹ Painel"). Cartão com o emoji do tema.
- Se `is_player` → pula direto. Se `is_host` → mostrar também `[Ir para o painel]`.
- `accepting_players=false` → tela "Sala bloqueada" (§6) em vez do formulário.
- Nome com só espaços → `invalid_name` local antes de enviar.

### 5.6 Lobby do jogador

```
┌──────────────────────────────┐
═ [Logo] Natal 2026 (Aguardando início) (● Ao vivo) ═
│ 🎄 Você está dentro, Juju!   │  h1 = texto do tema (neutro sem emoji)
│ Aguardando o organizador     │
│ começar…                     │  texto + spinner discreto
│                              │
│ Sua cartela                  │  BingoCard size="md" (drawn vazio), cardNo
│ [ BingoCard ]                │  com várias: lista vertical, todas visíveis
│                              │
│ Etapas e prêmios             │  lista: PatternPreview xs + nome + prêmio + cota
│ 1 ▦ Uma linha — Panetone     │
│ 2 ▦ Quatro cantos — Chocolate│
│ 12 jogadores na sala         │
└──────────────────────────────┘
```

### 5.7 Tela do jogador em jogo

```
┌──────────────────────────────┐
═ Natal 2026 (Em andamento)(● Ao vivo) ═ sticky top
═ ┌────┐ Etapa 2: Quatro cantos ═ sticky: BallDisplay md à esquerda,
═ │ B9 │ Prêmio: Chocolate      ═ etapa + PatternPreview xs + RecentDraws max=4
═ └────┘ (18)(60)(45)(2)        ═ (anteriores, drawn.slice(0,-1))
├──────────────────────────────┤
│ [ BingoCard md               │  cartela(s) rolam por baixo da barra
│   cardNo, drawn, lastNumber, │  hintMask = alternativa mais próxima
│   hintMask, missing ]        │  (engine.closestAlternative), missing = faltam
│                              │
│ [ BingoCard md  (2ª cartela)]│  várias cartelas: ordenar pela que falta menos
│                              │
│ ▸ Ver todos os números (23/75)  Dialog/acordeão com NumberBoard sm
└──────────────────────────────┘
```

- Modo automático (padrão): a cartela **se marca sozinha**; não há toque para
  marcar (o servidor é quem decide). Toque numa célula não faz nada. Com
  marcação manual ligada, ver §5.7.1.
- `missing === 1` → "Falta 1!" pulsando (cranberry) — também anunciado por
  `aria-live`. `missing === 0` em etapa ainda ativa = aguardando conferência do
  servidor (aparece no próximo snapshot como ganhador).
- Pausa manual: faixa `Alert variant="info"` sticky "Jogo pausado pelo organizador."
- `stage_won`: `WinnerBanner` no topo do conteúdo para cada ganhador; se for o
  próprio jogador → título "Você ganhou!" e a cartela vencedora recebe `winningMask`.
- Quem já ganhou e a próxima etapa não aceita repetidos: Badge "Você já ganhou — boa
  sorte para os outros!" (a cartela continua marcando).

### 5.7.1 Marcação manual (sala com `manual_marking`)

- A cartela **não** se marca sozinha: cada casa é um botão grande
  (`aria-pressed`, rótulo "B 7, marcado/não marcado"); tocar marca, tocar de novo
  desmarca. Linha de ajuda acima da cartela: "Toque nos números sorteados para
  marcar." (no lobby: "Nesta partida você marca: …").
- Sem UI otimista: a casa tocada mostra um anel tracejado girando ("aguardando
  confirmação") até o banco responder; só então o carimbo aparece. Toques na
  mesma casa enquanto aguarda são ignorados.
- Número que ainda não saiu: toast curto "Esse número ainda não saiu." e nada muda.
- Sem anel/selo "último" na cartela (o jogador procura o número; a bola grande
  continua mostrando). "Falta N" e a dica contam só as casas marcadas.
- Só vale o que foi marcado: o primeiro a completar o padrão marcando leva
  (como gritar "Bingo!"). Desmarcar depois não tira prêmio.
- Lobby e partida encerrada: cartela só de leitura. Sem conexão: casas desabilitadas.
- Painel e TV mostram a cartela vencedora com as casas que o jogador marcou.

### 5.7.2 Sons

Sintetizados no aparelho (Web Audio, sem arquivos): "plim" a cada bola nova,
jingle curto quando alguém ganha, **fanfarra maior** no aparelho de quem ganhou
("Você ganhou!") e um toque curtinho ao marcar. No máximo um som por atualização
(reconectar não dispara uma rajada) e nenhum ao abrir a tela. Botão
`Volume2`/`VolumeX` ("Desligar som"/"Ligar som") no cabeçalho do jogador e do
painel e no rodapé da TV — só em memória (não é salvo). Na TV, enquanto o
navegador não liberar o áudio, aparece o botão "Ativar som".

### 5.8 Modo TV (`/#/sala/:code/tv?k=`)

Tela fixa 16:9, sem rolagem (`h-svh overflow-hidden`), fundo `bg-background`,
cursor oculto após 3 s, Wake Lock quando disponível. Botão discreto "Tela cheia"
no canto (some após 5 s).

```
┌────────────────────────────────────────────────────────────────────────┐
│ [Logo md]  Bingo de Natal 2026          Entre: ABC234   [QR 120px]     │
├──────────────────────────────────┬─────────────────────────────────────┤
│                                  │ Etapa 2 de 4 · Quatro cantos        │
│                                  │ [PatternPreview md]  Prêmio: Chocolate│
│        ( BallDisplay xl )        │                                     │
│              B 9                 │ Últimos: (18)(60)(45)(2)(33)        │
│                                  │                                     │
│      Bola 23 de 75               │ NumberBoard size="lg"               │
│                                  │                                     │
├──────────────────────────────────┴─────────────────────────────────────┤
│ (Em andamento)  12 jogadores                              (● Ao vivo)  │
└────────────────────────────────────────────────────────────────────────┘
```

- `lobby`: no lugar da bola, QR grande (`QrCode size={320}`) + "Aponte a câmera para
  entrar" + código em `text-7xl` + lista de nomes entrando (até 30, colunas).
- `stage_won`: overlay `WinnerBanner size="lg"` centralizado + `BingoCard size="lg"`
  da cartela vencedora com `winningMask` (alternar entre ganhadores a cada 6 s).
- `finished`: "Fim de jogo! <saudação do tema>" (Natal: "Feliz Natal!"; Clássico:
  "Obrigado por jogar!") + ganhadores por etapa.
- Botões "‹ Sair da TV" (organizador: "‹ Painel") e "Tela cheia" no canto; somem com o
  cursor (TV limpa) e voltam ao mexer o mouse/teclado.
- Desconectado: faixa no rodapé "Reconectando…" — nunca cobrir a bola.

---

## 6. Estados globais

| Estado | Componente | Texto | Ação |
|---|---|---|---|
| Carregando snapshot inicial | `LoadingScreen` | "Carregando a sala…" (entrar: "Entrando na sala…") | — |
| Carregando parcial | `Skeleton` no lugar de cartela/bola | — | — |
| Erro genérico/rede | `ErrorScreen` | "Não foi possível carregar" / microcopy genérica | `onRetry` "Tentar novamente" |
| Sala não encontrada | `ErrorScreen` ícone `SearchX` | "Sala não encontrada" / `room_not_found` | "Voltar ao início" |
| Sala bloqueada | `ErrorScreen` ícone `Lock` | "A partida já começou" / `room_locked` | "Voltar ao início"; se a sala tem TV, sugerir "Peça para acompanhar pela TV." |
| Removido | `ErrorScreen` ícone `UserX` | "Você saiu da sala" / `player_removed` | "Voltar ao início" |
| Partida encerrada (ao tentar entrar) | `ErrorScreen` ícone `Flag` | "Esta partida já acabou" / `room_finished` | "Voltar ao início" |
| Conectando | `ConnectionBadge state="connecting"` | "Conectando…" | — |
| Reconectando | `ConnectionBadge state="reconnecting"` + faixa amarela fina sob o cabeçalho | "Reconectando… Os números aparecem assim que voltar." | ações desabilitadas |
| Offline | `ConnectionBadge state="offline"` + `Alert variant="destructive"` sticky | "Sem conexão. Os dados podem estar desatualizados." | ações desabilitadas; conteúdo com `opacity-60` + `aria-busy` |
| Partida encerrada (em jogo) | `StatusPill finished` + Card resumo | "Partida encerrada. Obrigado por jogar!" | "Voltar ao início" |

Ao reconectar com sucesso: `toast.success('Conectado de novo!')` somente se ficou
offline mais de 5 s (evitar spam).

---

## 7. Componentes (referência para o Frontend)

Base (`@/components/ui/*`): `Button` (variants `default` verde, `festive` cranberry,
`gold`, `outline`, `secondary`, `ghost`, `destructive`, `link`; sizes `sm` 40px,
`default` 44px, `lg` 56px, `xl` 64px, `icon` 44px), `Card*`, `Input` (48px, 16px de
fonte — evita zoom do iOS), `Label`, `Switch`, `Badge`, `Dialog*`, `Tabs*`,
`Select*`, `Tooltip*` (já inclui Provider), `Separator`, `Skeleton`, `Alert*`
(`info`, `warning`, `destructive`, `success`), `Toaster` (sonner).

Bingo (`@/components/bingo`):

| Componente | Props | Uso |
|---|---|---|
| `BingoCard` | contrato `BingoCardProps` | cartela; `size` sm (miniaturas/listas), md (celular), lg (TV/diálogo) |
| `BallDisplay` | `BallDisplayProps` | bola atual; passar `seq={room.last_draw_seq}` para animar |
| `NumberBoard` | `NumberBoardProps` | painel 1–75 com contagem "23/75" |
| `RecentDraws` | `RecentDrawsProps` | últimos números, mais recente primeiro |
| `PatternPreview` | `PatternPreviewProps` | miniatura do padrão (`masks` da etapa) |
| `PatternEditor` | `{ value, onChange, disabled?, className? }` | padrão personalizado |
| `ConnectionBadge` | `ConnectionBadgeProps` | estado do `useRoomSync` |
| `StatusPill` | `StatusPillProps` | estado da sala |
| `WinnerBanner` | `{ playerName, prize, patternName, cardNo?, tieSize?, size? }` | anúncio do ganhador |
| `QrCode` | `{ value, size?, alt?, className? }` | QR do convite/TV (gerado localmente) |
| `EmptyState` | `{ icon?, title, description?, action?, className? }` | listas vazias |
| `LoadingScreen` | `{ message?, fullScreen?, className? }` | carregamento |
| `ErrorScreen` | `{ title, message, onRetry?, retryLabel?, action?, icon?, fullScreen? }` | erros |
| `Logo` | `{ size?, showText?, className? }` | marca |

Utilitários exportados: `letterOf`, `ballLabel` ("B 7"), `columnOf`, `hasBit`,
`bitCount`, `statusLabel`, `RPC_ERROR_MESSAGES`, `rpcErrorMessage(code)`,
`useReducedMotion`.

`Toaster`: montar **uma vez** na raiz (`App.tsx`), fora das rotas. Usar `toast` de
`sonner` direto. Erros de RPC → `toast.error(rpcErrorMessage(code))`, exceto os que
viram tela inteira (§6).

---

## 8. Identidade visual

Marca neutra: **"Bingo"** + bola de bingo nas cores do tema (`Logo`). `<title>Bingo</title>`.
Tokens em `src/index.css` (CSS variables + `@theme inline` do Tailwind v4); o `:root`
guarda o tema **Clássico** (neutro) e cada tema redefine os mesmos tokens (§11).

| Token | Clássico | Uso |
|---|---|---|
| `background` | `#f6f7f9` | fundo (+ `--theme-pattern`) |
| `foreground` | `#161a23` | texto (16:1) |
| `primary` | `#4338ca` índigo | ação principal, padrão ligado |
| `festive` | `#c0265e` rosa-framboesa | "Falta 1!", BINGO!, destaques |
| `gold` / `gold-soft` | `#f0b429` / `#fdf3d0` | vitória, último número, LIVRE |
| `muted` / `muted-foreground` | `#eef0f4` / `#545b69` | superfícies e texto secundário (6,4:1) |
| `destructive` / `success` / `warning` | `#b42318` / `#17734a` / `#a35400` | estados — iguais em todos os temas |
| `col-b/i/n/g/o` | `#1d5fb4` `#b4233c` `#17734a` `#a35400` `#6d3fa6` | colunas B I N G O (texto branco ≥ 5,4:1) |
| `--theme-pattern` / `--theme-ribbon` | — / faixa B-I-N-G-O | decoração do tema (`theme-surface`, `ThemeRibbon`) |

Tipografia: pilha arredondada do sistema (`ui-rounded`, SF Pro Rounded, Nunito
se instalada, system-ui) — sem webfont (carrega instantâneo). Números com
`tabular` (tabular-nums) e peso 800–900.

Marcações da cartela (nunca só cor):

| Estado | Visual | Leitor de tela |
|---|---|---|
| Não sorteado | número escuro em fundo branco | "B 7, não sorteado" |
| Sorteado | **carimbo** circular na cor da coluna + número branco + **✓** | "B 7, sorteado" |
| Último | **moldura dourada pulsante** + etiqueta **"ÚLTIMO"** | "…, último número" |
| Dica (padrão ativo) | **contorno tracejado** verde | "…, falta para o padrão" |
| Vencedor | **fundo dourado** + **★** | "…, padrão vencedor" |
| Centro | ★ + "LIVRE" | "Espaço livre, marcado" |

Animações: `animate-ball-pop` (bola nova), `animate-stamp` (carimbo), `animate-last-pulse`,
`animate-banner-in`. Todas desligadas por `prefers-reduced-motion` (regra global em
`index.css`); `PatternPreview` também para de alternar.

---

## 9. Microcopy dos erros de RPC

Fonte única no código: `RPC_ERROR_MESSAGES` em `src/components/bingo/messages.ts`.

| Código | Mensagem | Onde aparece |
|---|---|---|
| `not_authenticated` | Não conseguimos identificar este aparelho. Recarregue a página e tente de novo. | `ErrorScreen` com "Recarregar" |
| `room_not_found` | Sala não encontrada. Confira o código ou peça um novo link ao organizador. | `ErrorScreen` / erro no campo de código |
| `not_host` | Só o organizador pode fazer isso. | toast |
| `not_member` | Você ainda não entrou nesta sala. Entre com seu nome para participar. | redirecionar para Entrar na sala |
| `invalid_config` | Configuração inválida. Revise as etapas: cada uma precisa de padrão, prêmio e ao menos 1 ganhador. | toast + destacar a etapa |
| `invalid_name` | Digite um nome de 1 a 30 caracteres. | erro abaixo do Input (`aria-invalid`) |
| `room_locked` | A partida já começou e esta sala não aceita novos jogadores. | `ErrorScreen` "Sala bloqueada" |
| `room_finished` | Esta partida já foi encerrada. | `ErrorScreen` / toast no painel |
| `player_removed` | Você foi removido desta sala pelo organizador. | `ErrorScreen` |
| `invalid_state` | Essa ação não está disponível agora. A tela foi atualizada. | toast + refazer snapshot |
| `stale_seq` | Outro número acabou de ser sorteado. A tela foi atualizada; confira antes de sortear de novo. | toast (warning) + refazer snapshot |
| `no_numbers_left` | Todos os 75 números já foram sorteados. | Alert no painel; esconder "Sortear" |
| `invalid_key` | Chave inválida. Confira se copiou a chave completa. | erro abaixo do Input (Recuperar / TV) |
| `player_not_found` | Jogador não encontrado. Ele pode ter saído ou sido removido. | toast + refazer snapshot |
| `limit_reached` | Limite atingido (muitas salas criadas ou sala lotada). Tente mais tarde. | toast |
| `number_not_drawn` | Esse número ainda não saiu. | toast curto (marcação manual); a casa continua desmarcada |
| (rede/desconhecido) | Algo deu errado. Verifique sua internet e tente novamente. | toast / `ErrorScreen` |

Outros textos-padrão: "Link copiado!", "Código copiado!", "Chave copiada!",
"Conectado de novo!", "Sorteando…", "Entrando…", "Criando…", "Começando…",
"Pausando…", "Retomando…", "Encerrando…".

---

## 10. Acessibilidade

- **Contraste** WCAG AA em todo texto, em **todos os temas** (verificado por
  `src/themes/themes.test.ts`, §11.4).
- **Toque**: alvos ≥ 44×44 px (`Button` default 44, `Input` 48, `Switch` com área
  expandida, células do `PatternEditor` ≥ 44). Espaço ≥ 8 px entre ações perigosas
  (Encerrar) e a principal (Sortear); Encerrar sempre pede confirmação.
- **Semântica**: `BingoCard` e `NumberBoard` usam `role="table"` com cabeçalhos
  (`columnheader`/`rowheader`) e `aria-label` em cada célula; `BallDisplay`,
  `ConnectionBadge`, `WinnerBanner` são `role="status"` (aria-live polite);
  `ErrorScreen` é `role="alert"`. Uma `h1` por tela.
- **Anúncios**: novo número anunciado uma vez pelo `BallDisplay` (não anunciar pelo
  painel); "Falta 1!" anunciado pela cartela; ganhador pelo `WinnerBanner`.
- **Foco**: visível (anel de 3 px verde); diálogos prendem o foco (Radix) e
  devolvem ao gatilho; após entrar na sala, foco no título.
- **Movimento**: `prefers-reduced-motion` desliga animações e rotação de padrões.
- **Zoom**: não bloquear zoom (`user-scalable` permitido); layout funciona com
  fonte do sistema a 200% (cartela usa unidades relativas).
- **Idioma**: `<html lang="pt-BR">`.
- **Sem dependência de gesto** (sem arrastar para reordenar: botões ↑ ↓).
- **Sem som obrigatório**; nenhuma informação só por áudio.

---

## 11. Temas da sala (26/12/2026)

O organizador escolhe o tema ao criar a sala (ou em "Editar etapas e tema", só no
lobby). O tema é **dado da sala no banco** (`rooms.theme`, `RoomConfig.theme`,
`snapshot.room.theme`, `RoomLookup.theme`) — nunca guardado no navegador (§7.1 da
arquitetura). Telas fora de uma sala (início, criar, recuperar, 404) usam o
Clássico; na criação, a **prévia** mostra o tema escolhido. Regras, sons e dados
não mudam com o tema.

### 11.1 Implementação

- Fonte única: `src/themes/themes.ts` (`THEMES`: paleta, decoração, textos;
  `resolveTheme` → desconhecido/ausente = `classico`).
- `src/themes/css.ts` gera `[data-theme="<tema>"] { --primary: …; … }` para todos os
  tokens de `src/index.css` (injetado uma vez em `main.tsx`). Vale em `<html>` (tela
  toda, incluindo diálogos e toasts em portal) e em qualquer elemento (prévia e
  cartões do seletor).
- `useDocumentTheme(theme, prioridade)` põe o tema em `<html data-theme>` enquanto a
  tela está montada (convite = 1 < snapshot = 2 < prévia ao editar = 3; ao sair volta
  ao Clássico) e ajusta `<meta name="theme-color">`. Só DOM.
- Decoração: `--theme-pattern` (SVG/CSS de baixa opacidade no fundo — `body` e
  `theme-surface`), `--theme-ribbon` (faixa no topo dos cabeçalhos, `ThemeRibbon`) e
  emoji da ocasião (sempre `aria-hidden`). Cartões, cartelas e diálogos são opacos:
  o padrão nunca fica atrás de texto pequeno.
- Componentes: `ThemePicker` (rádios nativos — setas trocam a opção; nome acessível =
  rótulo do tema; descrição via `aria-describedby`; `data-theme-option=<key>`),
  `ThemePreview` (`data-testid="theme-preview"`, `data-preview-theme`).
- Trocar o tema troca o **nome sugerido** da sala só se o organizador ainda não deu
  um nome próprio.

### 11.2 Temas

| Tema (`key`) | Paleta (primária · festiva · dourado · fundo) | Colunas B I N G O | Decoração | Emoji |
|---|---|---|---|---|
| Clássico (`classico`, padrão) | `#4338ca` · `#c0265e` · `#f0b429` · `#f6f7f9` | `#1d5fb4 #b4233c #17734a #a35400 #6d3fa6` | sem padrão; faixa B-I-N-G-O | — |
| Natal (`natal`) | `#1b5e3b` · `#b3263e` · `#e3b23c` · `#fbf7ef` (a paleta original) | iguais ao Clássico | flocos e brilhos; faixa listrada vermelho/branco/verde | 🎄 |
| Ano Novo (`ano_novo`) | `#1f2a5c` · `#9d2a6f` · `#e0b13a` · `#f7f6fb` | `#1f5fae #a3246b #0f6e6a #9a5a00 #7a3aa8` | brilhos dourados; faixa degradê azul-noite/dourado | 🥂 |
| Páscoa (`pascoa`) | `#6a3d9a` · `#b2346d` · `#f2c94c` · `#fbf8fd` | `#3c66b8 #b2336a #257a50 #a0520a #7a45b0` | ovinhos pastel; faixa em listras pastel | 🐣 |
| Festa Junina (`festa_junina`) | `#a63d12` · `#1d5fa8` · `#f2b632` · `#fdf7ec` | `#1d5fa8 #c0263a #2e7d32 #ad4f06 #7b3fa0` | xadrez bem leve; faixa de bandeirinhas | 🌽 |
| Verão (`verao`) | `#0b7285` · `#c2410c` · `#fcc419` · `#f3fbfb` | `#1967b3 #c2255c #087f5b #a65000 #6741d9` | sóis e ondinhas; faixa de ondas | ☀️ |
| Inverno (`inverno`) | `#1d4e89` · `#a3264b` · `#e2b746` · `#f2f6fb` | `#1d5fb4 #a3245d #0f6d68 #93560a #5b45b0` | flocos de neve; faixa de tricô | ❄️ |
| Aniversário (`aniversario`) | `#c2185b` · `#6d28d9` · `#f6c244` · `#fff8fb` | `#1f63c2 #c2185b #13795b #ad4f06 #7c3aed` | confete; faixa colorida | 🎂 |

Estados (`destructive #b42318`, `success #17734a`, `warning #a35400`) são iguais em
todos os temas: "Sem conexão" e "Encerrar" significam sempre a mesma coisa.

### 11.3 Textos da ocasião

| Tema | Nome sugerido | Lobby do jogador | Comemoração (banner) | Fim (TV) |
|---|---|---|---|---|
| Clássico | Nosso bingo | Você está dentro, Juju! | Que sorte! | Fim de jogo! Obrigado por jogar! |
| Natal | Bingo de Natal | 🎄 Você está dentro, Juju! | Que presente! | Fim de jogo! Feliz Natal! |
| Ano Novo | Bingo de Ano Novo | 🥂 Você está dentro, Juju! | Começou o ano com sorte! | Fim de jogo! Feliz Ano Novo! |
| Páscoa | Bingo de Páscoa | 🐣 Você está dentro, Juju! | Achou o ovo de ouro! | Fim de jogo! Feliz Páscoa! |
| Festa Junina | Bingo do Arraiá | 🌽 Você está no arraiá, Juju! | Arrasou no arraiá! | Fim de jogo! Viva São João! |
| Verão | Bingo de Verão | ☀️ Você está dentro, Juju! | Que onda! | Fim de jogo! Bom verão! |
| Inverno | Bingo de Inverno | ❄️ Você está dentro, Juju! | Esquentou! | Fim de jogo! Fique quentinho! |
| Aniversário | Bingo de Aniversário | 🎂 Você está dentro, Juju! | Que festa! | Fim de jogo! Parabéns pra você! |

Também por tema: TV no lobby vazio ("Esperando a família entrar…", "…o povo chegar no
arraiá…", "…os convidados…"), marcador da lista de nomes na TV (emoji ou •), fim no
jogador ("Obrigado por jogar, Juju! Feliz Natal!") e no painel ("23 bolas sorteadas.
Feliz Páscoa!"). O texto "Você ganhou!" é o mesmo em todos (seletor de teste).

### 11.4 Contraste (WCAG AA) — resultados

Verificado por `src/themes/themes.test.ts` para 28+ pares por tema (texto/fundo,
texto/cartão, texto secundário/fundo e `muted`, links/prêmio, BINGO!/banner, LIVRE,
badges, estados, foco ≥ 3:1) + branco sobre as 5 colunas (≥ 4,5:1, acima do 3:1
pedido para texto grande) + colunas distinguíveis entre si (ΔE CIE76 ≥ 20 entre
todas as duplas). O teste também confere que o `:root` de `index.css` = Clássico.

| Tema | Menor razão (par) | texto/fundo | secundário/fundo | branco/primária | branco/festiva | branco/colunas (mín.) | ΔE colunas (mín.) |
|---|---|---|---|---|---|---|---|
| Clássico | 4,94 (warning/gold-soft) | 16,2 | 6,37 | 7,90 | 5,71 | 5,49 | 30 |
| Natal | 4,77 (warning/gold-soft) | 14,6 | 5,67 | 7,75 | 6,43 | 5,49 | 30 |
| Ano Novo | 4,78 (warning/gold-soft) | 16,3 | 6,32 | 13,60 | 7,01 | 5,47 | 38 |
| Páscoa | 4,98 (warning/gold-soft) | 15,7 | 6,31 | 7,64 | 5,83 | 5,28 | 31 |
| Festa Junina | 4,79 (warning/gold-soft) | 15,4 | 6,21 | 6,37 | 6,45 | 5,13 | 35 |
| Verão | 4,65 (festiva/gold-soft) | 14,4 | 6,04 | 5,59 | 5,18 | 5,00 | 54 |
| Inverno | 4,77 (warning/gold-soft) | 14,8 | 5,97 | 8,39 | 7,15 | 5,87 | 26 |
| Aniversário | 4,88 (warning/gold-soft) | 16,4 | 6,46 | 5,87 | 7,10 | 5,37 | 55 |

Fora do teste (pendente, igual ao que já existia): a borda dos campos (`--input`)
fica abaixo de 3:1 contra o fundo em todos os temas; os campos têm rótulo visível e
fundo branco, mas vale escurecer a borda numa próxima rodada.

---

## 12. Navegação e revisão de CX (26/12/2026)

Regras: toda tela fora do início tem um controle de voltar **no cabeçalho**
(`BackButton`: "‹" + destino escrito), com destino **explícito** pelo roteador
(`src/lib/nav.ts`: `backTarget`, `leaveConfirm`). Nunca `history.back()` para um
lugar desconhecido — a única volta no histórico é fechar "Editar etapas e tema", que
o próprio painel abriu (destino conhecido). Sair com algo a perder pede confirmação
e liga o aviso nativo ao recarregar/fechar a aba (`useLeave`/`useBeforeUnload`).
O `HashRouter` não permite bloquear o voltar do navegador; por isso os fluxos com
perda (chave) têm uma rede de segurança (a chave pode ser vista de novo no painel).

### 12.1 Destinos

| Tela | Controle | Destino | Confirmação |
|---|---|---|---|
| Início | — | — | — |
| Criar sala | "‹ Início" + "Cancelar" (rodapé) | `/` | se o formulário mudou: "Descartar a nova partida?" |
| Chave do organizador (após criar) | "‹ Início"; "Continuar para a sala" | `/` ; painel (replace) | se não copiou/compartilhou/marcou "Guardei": "Você guardou a chave?" |
| Chave do organizador (pelo painel) | "‹ Painel" | painel | — (já guardada) |
| Recuperar acesso | "‹ Início" | `/` | — |
| Pedir a chave (painel sem acesso) | "‹ Início"; "Sou jogador" | `/` ; `/sala/:code` | — |
| Convite (entrar) | "‹ Início" (organizador: "‹ Painel") | `/` ou painel | — |
| Jogador (lobby/jogo/pausa) | "‹ Sair da sala" | `/` | "Sair da sala?" (continua inscrito; volta pelo link ou "Minhas salas") |
| Jogador (encerrada) | "‹ Sair da sala" + "Voltar ao início" | `/` | — |
| Jogador que é o organizador | "‹ Painel" | painel | — |
| Painel (lobby/encerrada) | "‹ Início" | `/` | — |
| Painel (em jogo/pausa) | "‹ Início" | `/` | "Voltar ao início?" (a partida continua; volta por "Minhas salas") |
| Editar etapas e tema | "‹ Painel" + "Cancelar" | painel | se mudou: "Descartar as alterações?" |
| TV | "‹ Sair da TV" (organizador: "‹ Painel"), some com o cursor | `/` ou painel | — |
| 404 / erros de sala | "Voltar ao início" (+ "Tentar novamente" quando faz sentido) | `/` | — |
| Carregando (> 8 s) | "Voltar ao início" aparece | `/` | — |

### 12.2 Auditoria de CX

| Tela | Problema encontrado | Correção / status |
|---|---|---|
| Criar sala | Sem cancelar; só a seta do topo, sem confirmação (perdia tudo) | **Corrigido**: "Cancelar" no rodapé + "‹ Início"; confirma se mudou; aviso ao recarregar |
| Criar sala | Identidade de Natal fixa (nome "Bingo de Natal", prêmios Panetone/Cesta de Natal) | **Corrigido**: nome/prêmios neutros, tema escolhido na própria tela com prévia |
| Todas as telas | Seta "←" sem texto: não diz para onde vai | **Corrigido**: "‹ Início", "‹ Painel", "‹ Sair da sala", "‹ Sair da TV" |
| Chave do organizador | Sem voltar nem aviso; perder a chave era fácil | **Corrigido**: confirmação "Você guardou a chave?" até copiar/compartilhar/marcar; aviso ao recarregar; "Ver chave do organizador" no painel (este aparelho) |
| Chave do organizador | Chave quebrava no meio de um grupo (`8e2` / `8-c875`) | **Corrigido**: quebra só entre grupos |
| Convite (entrar) | Sem saída além do navegador | **Corrigido**: "‹ Início" (organizador: "‹ Painel") |
| Jogador | Única saída era o logo (escondido, sem aviso) | **Corrigido**: "‹ Sair da sala" com confirmação explicando que continua inscrito |
| Painel | Única saída era o logo; nada dizia que a partida continua | **Corrigido**: "‹ Início" com confirmação em jogo/pausa |
| Editar etapas | Sem voltar no topo; "Cancelar" descartava sem perguntar; o voltar do navegador saía do painel | **Corrigido**: "‹ Painel", confirmação se mudou, `?etapas` no histórico (voltar do navegador = painel) |
| TV | Sem saída (só fechar a aba) | **Corrigido**: "‹ Sair da TV"/"‹ Painel" junto de "Tela cheia" |
| Carregando | Tela de carregamento sem saída se a rede trava | **Corrigido**: "Voltar ao início" depois de 8 s |
| Erro "não é organizador" | Título genérico "Algo deu errado" | **Corrigido**: "Só o organizador abre o painel" |
| Ações destrutivas | Encerrar e remover jogador já confirmavam | OK (mantido) |
| Voltar do navegador na chave | Não dá para bloquear com `HashRouter` | **Mitigado** (aviso ao recarregar + chave visível no painel). Pendente: migrar para data router (`useBlocker`) se quiser bloquear |
| Jogador "sair de verdade" | Não existe RPC para sair da sala | **Pendente (backend)**: hoje "Sair da sala" só sai da tela; o jogador continua inscrito |
| Painel → "Nova partida com a mesma configuração" | Leva o tema junto | OK |

### 12.3 Celular estreito (360 / 390 / 320 px e paisagem 740×360)

Medido com Playwright (`scrollWidth <= innerWidth` em todas as telas abaixo, antes e
depois: sem rolagem horizontal). Problemas de leitura encontrados e corrigidos:

| Tela / parte | Antes | Depois |
|---|---|---|
| Etapas (cartão recolhido) | Nome cortado em 1 letra ("U…", "Q…") a 360 px e sumindo a 320 px: setas e lixeira espremiam o texto | Nome e resumo inteiros (quebram linha); ↑ ↓ 🗑 numa linha própria abaixo, no celular; numa linha só a partir de `sm` |
| Opções com chave (Entrar depois, Pausar, Marcação manual) | Ajuda espremida ao lado da chave (2–3 palavras por linha) | Rótulo + chave na mesma linha; ajuda em largura total embaixo; chave alinhada ao rótulo |
| Padrão (etapa aberta) | Miniatura do padrão achatada a 320 px; nome do padrão cortado no seletor | No celular a miniatura grande some (o seletor e o cabeçalho da etapa já mostram o desenho); seletor em largura total |
| Seletor de tema (novo) | 1ª versão quebrava "Aniversário" no meio a 320/360 px | Emoji e ✓ foram para a linha das cores; bolinhas B-I-N-G-O encolhem com o cartão; nomes inteiros em 2 colunas até 320 px |
| Cabeçalho das salas (jogador/painel) | Botão de som sozinho numa 3ª linha | 1ª linha: voltar · nome · som; 2ª linha: estado e conexão |
| Etapas e prêmios (lobby do jogador, painel) | Nome e prêmio truncados ("Uma linha horiz…") | Texto quebra linha; selo "Agora/Concluída" abaixo |
| Chave do organizador | Título sem margem; chave quebrada no meio | Cabeçalho com "‹ Início"; quebra entre grupos; "Guardei" num cartão com alvo grande |
| Início | Link "perdi o acesso" podia estourar | Quebra linha, alvo ≥ 44 px |

Capturas (fora do repositório): `mobile/before` e `mobile/after` da sessão de UX, a
360 e 320 px, com `overflow.txt` (36/36 medições sem rolagem horizontal).
