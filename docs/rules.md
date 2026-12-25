# Regras do Bingo de Natal

Este documento descreve as regras do jogo exatamente como o aplicativo as aplica.
Quem decide tudo (cartelas, números sorteados, ganhadores) é o **servidor**; o
aplicativo no celular apenas mostra o resultado.

## 1. Bingo de 75 bolas

- São sorteadas bolas numeradas de **1 a 75**, sem repetição. Uma partida tem no
  máximo 75 sorteios.
- Cada cartela tem **5 colunas** com as letras **B I N G O** e **5 linhas**.
- O quadrado do centro é o **espaço livre (★)**: ele já começa marcado e conta
  para qualquer padrão que passe por ele.
- Cada cartela tem, portanto, **24 números**.

### Distribuição das colunas

| Coluna | Números | Quantidade na cartela |
|---|---|---|
| **B** | 1 a 15  | 5 |
| **I** | 16 a 30 | 5 |
| **N** | 31 a 45 | 4 (+ espaço livre no centro) |
| **G** | 46 a 60 | 5 |
| **O** | 61 a 75 | 5 |

Em cada coluna os números são **diferentes** e aparecem em **ordem crescente de
cima para baixo**. Exemplo de cartela:

```
  B    I    N    G    O
  4   17   33   46   62
  7   21   38   50   66
  9   24   ★    53   68
 12   26   41   57   71
 15   30   44   59   75
```

- As cartelas são geradas no servidor, com gerador aleatório criptográfico.
- **Nenhuma cartela se repete dentro da mesma sala.**
- Cada jogador recebe de 1 a 6 cartelas (definido pelo organizador). Atualizar a
  página ou trocar de aba **não** muda as cartelas: elas ficam guardadas no
  servidor.
- As cartelas são **marcadas automaticamente**: cada número sorteado que está na
  sua cartela fica marcado sozinho.

## 2. Padrões

Um padrão é o desenho que precisa ser completado na cartela. Alguns padrões têm
várias **alternativas** (por exemplo, "uma linha horizontal" pode ser qualquer uma
das 5 linhas): basta completar **uma** delas.

Legenda dos desenhos: `X` = casa que precisa estar marcada, `.` = casa que não
importa, `★` = espaço livre (já marcado) que faz parte do padrão.

### Uma linha horizontal (`line_h`) — 5 alternativas

Qualquer uma das 5 linhas. A linha do meio precisa de só 4 números.

```
X X X X X     . . . . .     . . . . .     . . . . .     . . . . .
. . . . .     X X X X X     . . . . .     . . . . .     . . . . .
. . . . .     . . . . .     X X ★ X X     . . . . .     . . . . .
. . . . .     . . . . .     . . . . .     X X X X X     . . . . .
. . . . .     . . . . .     . . . . .     . . . . .     X X X X X
```

### Duas linhas horizontais (`two_lines_h`) — 10 alternativas

Quaisquer **duas** linhas horizontais diferentes (todas as 10 combinações). Exemplo:

```
X X X X X
. . . . .
X X ★ X X
. . . . .
. . . . .
```

### Uma linha vertical (`line_v`) — 5 alternativas

Qualquer coluna inteira (B, I, N, G ou O). A coluna N precisa de só 4 números.

```
X . . . .     . X . . .     . . X . .     . . . X .     . . . . X
X . . . .     . X . . .     . . X . .     . . . X .     . . . . X
X . . . .     . X . . .     . . ★ . .     . . . X .     . . . . X
X . . . .     . X . . .     . . X . .     . . . X .     . . . . X
X . . . .     . X . . .     . . X . .     . . . X .     . . . . X
```

### Uma linha — horizontal, vertical ou diagonal (`line_any`) — 12 alternativas

Qualquer uma das 5 linhas, das 5 colunas ou das 2 diagonais (desenhos acima e abaixo).

### Quatro cantos (`four_corners`) — 1 alternativa

```
X . . . X
. . . . .
. . ★ . .
. . . . .
X . . . X
```

(O espaço livre **não** faz parte deste padrão; são 4 números.)

### Diagonal principal (`diag_main`) — 1 alternativa

```
X . . . .
. X . . .
. . ★ . .
. . . X .
. . . . X
```

### Diagonal secundária (`diag_anti`) — 1 alternativa

```
. . . . X
. . . X .
. . ★ . .
. X . . .
X . . . .
```

### Letra X (`letter_x`) — 1 alternativa

As duas diagonais (8 números + espaço livre).

```
X . . . X
. X . X .
. . ★ . .
. X . X .
X . . . X
```

### Letra T (`letter_t`) — 1 alternativa

Linha de cima + coluna N (8 números + espaço livre).

```
X X X X X
. . X . .
. . ★ . .
. . X . .
. . X . .
```

### Letra L (`letter_l`) — 1 alternativa

Coluna B + linha de baixo (9 números).

```
X . . . .
X . . . .
X . . . .
X . . . .
X X X X X
```

### Cartela cheia (`full`) — 1 alternativa

Todas as casas: os **24 números** da cartela.

```
X X X X X
X X X X X
X X ★ X X
X X X X X
X X X X X
```

### Personalizado (`custom`)

O organizador desenha o padrão marcando as casas desejadas numa grade 5×5
(pelo menos uma casa). Vale uma única alternativa: exatamente o desenho feito.

## 3. Etapas e premiação

O organizador configura uma **sequência de etapas** (de 1 a 20). Cada etapa tem:
um padrão, um prêmio, uma **quantidade de ganhadores (cota)**, se aceita quem já
ganhou outra etapa e a regra de desempate. As etapas acontecem **uma de cada
vez, na ordem configurada**, sempre com os números já sorteados na partida (as
bolas não voltam para o globo entre etapas).

Depois de **cada** número sorteado, o servidor confere a etapa ativa, na mesma
operação que grava o número (ou tudo é gravado junto, ou nada é):

1. **Candidatos**: cartelas de jogadores ativos que completaram o padrão.
   - **Um prêmio por pessoa por etapa**: se um jogador tem várias cartelas que
     completaram, ele conta **uma vez só** (vale a cartela de menor número).
   - Quem já ganhou esta etapa não concorre de novo nela.
   - Se a etapa **não permite ganhador repetido** (`allow_repeat_winner` desligado),
     quem já ganhou **qualquer** etapa da sala não concorre. **Exceção:** se
     *todos* os jogadores ativos já ganharam alguma etapa, a restrição deixa de
     valer nessa etapa (senão ela nunca teria ganhador).
   - Na **marcação manual**, só contam as casas que o jogador **marcou** (e cujo
     número já saiu); veja a seção 3.1.
2. **Vagas** = cota da etapa − ganhadores que a etapa já tem.
3. **Desempate** (quando há mais candidatos do que vagas no mesmo número):
   - **"Todos ganham"** (`all`): todos os candidatos daquele número ganham,
     mesmo que a cota seja ultrapassada.
   - **"Sorteio entre empatados"** (`random`): o servidor sorteia, com bytes
     aleatórios criptográficos, quem fica com as vagas. Esses ganhadores ficam
     registrados como escolhidos por desempate (`tie_random`) e a lista
     completa dos empatados fica no histórico de auditoria.
   - Se os candidatos cabem nas vagas, todos ganham, qualquer que seja a regra.
   - Cada vitória registra quantas pessoas empataram naquele número.
4. A etapa é **concluída** quando atinge a cota **ou** quando, já tendo pelo
   menos um ganhador, não sobra nenhum jogador que ainda possa ganhá-la (por
   exemplo, cota de 3 ganhadores numa sala com 2 jogadores: quando os dois
   ganham, a etapa termina e a próxima começa).
   - **Com auto-pausa** (`auto_pause_on_win`): o jogo **pausa** sozinho para a
     conferência e entrega dos prêmios (também pausa se houve ganhador mas a cota
     ainda não fechou). Ao **retomar**, se a etapa estiver concluída, a próxima
     começa e é conferida imediatamente com os números já sorteados — pode
     haver ganhador logo de cara.
   - **Sem auto-pausa**: a próxima etapa começa na hora e também é conferida
     imediatamente.
5. Quando a última etapa é concluída, a **partida termina**. O organizador também
   pode encerrar a partida a qualquer momento.

### 3.1 Marcação manual (opcional)

Por padrão as cartelas se marcam sozinhas. Com **Marcação manual** ligada na
configuração da sala, cada jogador toca nos números que saírem para marcá-los:

- Só dá para marcar número que **já saiu**; dá para desmarcar um engano.
- As marcações ficam gravadas **no servidor**: recarregar a página ou trocar de
  aparelho não perde nada.
- Só vale o que foi marcado: quem não marcar não ganha, mesmo que os números
  tenham saído. Pode marcar um número antigo a qualquer momento da partida.
- Quem marcar a última casa do padrão **ganha na hora**, como gritar "Bingo!":
  havendo uma vaga, leva quem completar primeiro.
- Desmarcar uma casa depois de ganhar não tira o prêmio.

O organizador pode **pausar e retomar** o sorteio quando quiser. Ninguém além
do organizador sorteia números.

## 4. Sorteio: aleatoriedade e auditoria

- Cada número é sorteado **no servidor** entre os números que ainda não saíram,
  usando o gerador aleatório criptográfico do PostgreSQL
  (`gen_random_bytes`, extensão pgcrypto).
- A escolha usa **amostragem por rejeição**: valores que causariam viés de
  módulo são descartados, então todos os números restantes têm **exatamente a
  mesma chance**.
- O mesmo método gera as cartelas (cada combinação possível de números de uma
  coluna é igualmente provável) e os desempates por sorteio.
- Nenhum aparelho decide resultado: o celular apenas pede "sortear o próximo",
  e o servidor grava o número, a ordem (1º, 2º, …), o horário e quem pediu.
- Um número **nunca se repete** na sala e a ordem dos sorteios é única
  (garantido por restrições do banco de dados).
- Um toque duplo ou uma falha de rede não sorteia dois números: o pedido
  repetido devolve o mesmo sorteio, e um pedido feito com informação
  desatualizada é recusado.
- Sorteios, ganhadores, desempates e mudanças de estado ficam registrados no
  **histórico de auditoria** da sala, visível para o organizador.
- Todos os jogadores veem o mesmo número e a mesma lista de sorteados; ao
  reconectar, o aplicativo busca o estado completo no servidor.

## 5. Referência técnica

- Cartela: 25 posições linha a linha (`índice = linha × 5 + coluna`), centro
  (índice 12) = 0.
- Padrão: lista de máscaras de 25 bits (bit *i* = casa de índice *i*); a cartela
  ganha se completar alguma máscara.
- Implementação oficial: schema `engine` em
  `supabase/migrations/20261224000100_engine.sql`. Espelho para exibição:
  `src/engine/`. A paridade entre os dois é verificada por testes automáticos
  (`src/engine/sql-parity.test.ts`).
- Detalhes da arquitetura: `docs/architecture.md`.
