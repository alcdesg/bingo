import { Fragment, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { HashRouter, Navigate, Route, Routes, useParams } from 'react-router-dom'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ErrorScreen, LoadingScreen } from '@/components/bingo'
import { configError, ensureSession, SessionError, SESSION_ERROR_MESSAGES } from '@/lib/supabase'
import { installAudioUnlock } from '@/lib/sound'
import HomePage from '@/pages/HomePage'
import HostKeyPage from '@/pages/HostKeyPage'
import RecoverPage from '@/pages/RecoverPage'
import PlayerPage from '@/pages/PlayerPage'
import NotFoundPage from '@/pages/NotFoundPage'

// Telas do organizador e da TV em pedaços separados (o celular do jogador baixa menos).
const CreateRoomPage = lazy(() => import('@/pages/CreateRoomPage'))
const HostPage = lazy(() => import('@/pages/HostPage'))
const TvPage = lazy(() => import('@/pages/TvPage'))

const Showcase = import.meta.env.DEV ? lazy(() => import('@/components/bingo/Showcase')) : null

/** Garante uma sessão anônima antes de qualquer tela (todas as RPCs exigem). */
function SessionGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'loading' | 'ready' | SessionError>('loading')
  const start = useCallback(() => {
    setState('loading')
    ensureSession().then(
      () => setState('ready'),
      (err: unknown) =>
        setState(err instanceof SessionError ? err : new SessionError('unknown', SESSION_ERROR_MESSAGES.unknown)),
    )
  }, [])
  useEffect(() => {
    let alive = true
    ensureSession().then(
      () => alive && setState('ready'),
      (err: unknown) =>
        alive &&
        setState(err instanceof SessionError ? err : new SessionError('unknown', SESSION_ERROR_MESSAGES.unknown)),
    )
    return () => {
      alive = false
    }
  }, [])

  if (state === 'loading') return <LoadingScreen message="Preparando o bingo…" />
  if (state instanceof SessionError) {
    return (
      <ErrorScreen
        title={state.kind === 'rate_limited' ? 'Muitas entradas agora' : 'Não foi possível entrar'}
        message={state.message}
        onRetry={start}
      />
    )
  }
  return <>{children}</>
}

export default function App() {
  // O primeiro toque em qualquer tela (ex.: "Entrar no bingo") já libera o som.
  useEffect(() => installAudioUnlock(), [])
  if (configError) {
    return (
      <ErrorScreen
        title="App sem configuração"
        message={
          <>
            <p>{configError}</p>
            <p className="mt-2 text-sm">Quem publicou o app precisa definir essas variáveis e publicar de novo.</p>
          </>
        }
      />
    )
  }
  return (
    <TooltipProvider>
      <HashRouter>
        <Routes>
          {Showcase && (
            <Route
              path="/ui"
              element={
                <Suspense fallback={<LoadingScreen />}>
                  <Showcase />
                </Suspense>
              }
            />
          )}
          <Route
            path="*"
            element={
              <SessionGate>
                <Suspense fallback={<LoadingScreen message="Carregando…" />}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/criar" element={<CreateRoomPage />} />
                  <Route path="/recuperar" element={<RecoverPage />} />
                  <Route path="/sala/:code" element={<ByRoom render={() => <PlayerPage />} />} />
                  <Route path="/sala/:code/chave" element={<ByRoom render={() => <HostKeyPage />} />} />
                  <Route path="/sala/:code/organizar" element={<ByRoom render={() => <HostPage />} />} />
                  <Route path="/sala/:code/tv" element={<ByRoom render={() => <TvPage />} />} />
                  <Route path="/inicio" element={<Navigate to="/" replace />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
                </Suspense>
              </SessionGate>
            }
          />
        </Routes>
      </HashRouter>
      <Toaster />
    </TooltipProvider>
  )
}

/**
 * Remonta a tela quando só o código da sala muda na URL (ex.: abrir o convite da
 * sala B estando na sala A, na mesma aba) — nenhum estado da sala A sobrevive.
 */
function ByRoom({ render }: { render: () => ReactNode }) {
  const { code = '' } = useParams()
  return <Fragment key={code.toUpperCase()}>{render()}</Fragment>
}
