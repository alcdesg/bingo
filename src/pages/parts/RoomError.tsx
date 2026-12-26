import type { ReactNode } from 'react'
import { FlagIcon, LockIcon, SearchXIcon, UserXIcon, WifiOffIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { ErrorScreen, rpcErrorMessage } from '@/components/bingo'
import type { ApiErrorCode } from '@/lib/api'

export function HomeButton({ label = 'Voltar ao início' }: { label?: string }) {
  return (
    <Button asChild size="lg" variant="outline">
      <Link to="/">{label}</Link>
    </Button>
  )
}

const TITLES: Partial<Record<ApiErrorCode, string>> = {
  room_not_found: 'Sala não encontrada',
  room_locked: 'A partida já começou',
  player_removed: 'Você saiu da sala',
  room_finished: 'Esta partida já acabou',
  not_authenticated: 'Aparelho não identificado',
  network: 'Não foi possível carregar',
  unknown: 'Não foi possível carregar',
  not_member: 'Você não está nesta sala',
  not_host: 'Só o organizador abre o painel',
  invalid_key: 'Chave inválida',
}

/** Tela inteira para erros que impedem abrir a sala (docs/ux.md §6). */
export function RoomError({
  code,
  onRetry,
  extra,
}: {
  code: ApiErrorCode
  onRetry?: () => void
  extra?: ReactNode
}) {
  const icon =
    code === 'room_not_found' ? (
      <SearchXIcon />
    ) : code === 'room_locked' ? (
      <LockIcon />
    ) : code === 'player_removed' ? (
      <UserXIcon />
    ) : code === 'room_finished' ? (
      <FlagIcon />
    ) : code === 'network' ? (
      <WifiOffIcon />
    ) : undefined
  const retryable = code === 'network' || code === 'unknown'
  const message =
    code === 'room_locked' ? (
      <>
        <p>{rpcErrorMessage(code)}</p>
        <p className="mt-2">Peça para acompanhar pela TV.</p>
      </>
    ) : (
      rpcErrorMessage(code)
    )
  return (
    <ErrorScreen
      title={TITLES[code] ?? 'Algo deu errado'}
      message={message}
      icon={icon}
      onRetry={retryable ? onRetry : code === 'not_authenticated' ? () => window.location.reload() : undefined}
      retryLabel={code === 'not_authenticated' ? 'Recarregar' : 'Tentar novamente'}
      action={
        <>
          {extra}
          <HomeButton />
        </>
      }
    />
  )
}
