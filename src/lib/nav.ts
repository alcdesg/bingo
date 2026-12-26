/**
 * Navegação dentro do app (docs/ux.md §12): para cada tela, o destino do
 * "voltar" do cabeçalho e a confirmação ao sair. Destinos sempre explícitos
 * pelo roteador — nunca `history.back()` para um lugar desconhecido.
 */
import type { RoomStatus } from '@/types/contracts'

export interface NavTarget {
  to: string
  /** Texto visível do botão (curto). */
  label: string
}

export const paths = {
  home: '/',
  create: '/criar',
  recover: '/recuperar',
  join: (code: string) => `/sala/${code}`,
  hostKey: (code: string) => `/sala/${code}/chave`,
  host: (code: string) => `/sala/${code}/organizar`,
  /** "Editar etapas" é um estado do painel com entrada no histórico (voltar do navegador = painel). */
  hostEdit: (code: string) => `/sala/${code}/organizar?etapas`,
} as const

export const HOME_TARGET: NavTarget = { to: paths.home, label: 'Início' }

export type Screen =
  | 'create'
  | 'recover'
  | 'host-key'
  | 'join'
  | 'player'
  | 'host'
  | 'host-edit'
  | 'claim-host'
  | 'tv'

export interface NavContext {
  code?: string
  /** Este aparelho é o organizador da sala. */
  isHost?: boolean
  /** A chave foi aberta a partir do painel (e não logo depois de criar a sala). */
  fromPanel?: boolean
}

/** Destino do "voltar" do cabeçalho de cada tela. */
export function backTarget(screen: Screen, ctx: NavContext = {}): NavTarget {
  const panel: NavTarget | null = ctx.code ? { to: paths.host(ctx.code), label: 'Painel' } : null
  switch (screen) {
    case 'create':
    case 'recover':
    case 'claim-host':
    case 'host':
      return HOME_TARGET
    case 'host-key':
      return ctx.fromPanel && panel ? panel : HOME_TARGET
    case 'join':
      return ctx.isHost && panel ? panel : HOME_TARGET
    case 'player':
      return ctx.isHost && panel ? panel : { to: paths.home, label: 'Sair da sala' }
    case 'host-edit':
      return panel ?? HOME_TARGET
    case 'tv':
      return ctx.isHost && panel ? panel : { to: paths.home, label: 'Sair da TV' }
  }
}

export interface LeaveConfirm {
  title: string
  description: string
  confirmLabel: string
  cancelLabel: string
  destructive: boolean
}

export interface LeaveContext {
  /** Formulário com mudanças não salvas. */
  dirty?: boolean
  /** Chave do organizador copiada, compartilhada ou marcada como guardada. */
  keySaved?: boolean
  status?: RoomStatus
  isHost?: boolean
}

/** Confirmação antes de sair da tela (null = sai direto). */
export function leaveConfirm(screen: Screen, ctx: LeaveContext = {}): LeaveConfirm | null {
  switch (screen) {
    case 'create':
      return ctx.dirty
        ? {
            title: 'Descartar a nova partida?',
            description: 'As escolhas feitas nesta tela serão perdidas. Nenhuma sala foi criada ainda.',
            confirmLabel: 'Descartar',
            cancelLabel: 'Voltar a editar',
            destructive: true,
          }
        : null
    case 'host-edit':
      return ctx.dirty
        ? {
            title: 'Descartar as alterações?',
            description: 'As mudanças nas etapas e no tema não serão salvas.',
            confirmLabel: 'Descartar',
            cancelLabel: 'Voltar a editar',
            destructive: true,
          }
        : null
    case 'host-key':
      return ctx.keySaved
        ? null
        : {
            title: 'Você guardou a chave?',
            description:
              'Sem a chave, só este aparelho controla a sala. Copie ou compartilhe a chave antes de sair — ela serve para continuar a partida em outro aparelho.',
            confirmLabel: 'Sair sem guardar',
            cancelLabel: 'Voltar e guardar',
            destructive: true,
          }
    case 'player':
      return ctx.isHost || ctx.status === 'finished'
        ? null
        : {
            title: 'Sair da sala?',
            description:
              'Você continua na partida, com as mesmas cartelas. Para voltar, abra o link do convite ou toque na sala em “Minhas salas”, na tela inicial.',
            confirmLabel: 'Sair da sala',
            cancelLabel: 'Ficar',
            destructive: false,
          }
    case 'host':
      return ctx.status === 'running' || ctx.status === 'paused'
        ? {
            title: 'Voltar ao início?',
            description:
              'A partida continua aberta para os jogadores e a TV. Para voltar ao painel, toque na sala em “Minhas salas”, na tela inicial.',
            confirmLabel: 'Ir para o início',
            cancelLabel: 'Ficar no painel',
            destructive: false,
          }
        : null
    default:
      return null
  }
}
