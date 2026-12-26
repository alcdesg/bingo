import { Fragment, useState } from 'react'
import { CheckIcon, CopyIcon, KeyRoundIcon, Share2Icon } from 'lucide-react'
import { useLocation, useParams } from 'react-router-dom'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { ErrorScreen } from '@/components/bingo'
import { groupKey, normalizeCode } from '@/lib/code'
import { getHostKey } from '@/lib/hostKeys'
import { backTarget, leaveConfirm, paths } from '@/lib/nav'
import { canShare, copyText, shareLink } from '@/lib/share'
import { useLeave } from '@/hooks/useLeave'
import { PageShell } from './parts/PageShell'
import { HomeButton } from './parts/RoomError'

/**
 * Chave do organizador (docs/ux.md §5.3): logo depois de criar a sala, ou
 * aberta de novo pelo painel ("Ver chave do organizador", só neste aparelho).
 * Sair sem copiar/compartilhar/marcar "Guardei" pede confirmação.
 */
export default function HostKeyPage() {
  const code = normalizeCode(useParams().code ?? '')
  const location = useLocation()
  const state = location.state as { hostKey?: string; from?: 'panel' } | null
  const fromPanel = state?.from === 'panel'
  const [hostKey] = useState(() => state?.hostKey ?? getHostKey(code))
  const [saved, setSaved] = useState(fromPanel)
  const [copied, setCopied] = useState(false)
  const keySaved = saved || copied

  const back = backTarget('host-key', { code, fromPanel })
  const { leave, dialog } = useLeave(back.to, leaveConfirm('host-key', { keySaved }))
  const toPanel = useLeave(paths.host(code), null, { replace: true })

  if (!hostKey) {
    return (
      <ErrorScreen
        title="Chave não encontrada neste aparelho"
        message="A chave do organizador só fica guardada no aparelho que criou a sala."
        action={<HomeButton />}
      />
    )
  }
  const groups = groupKey(hostKey).split('-')

  return (
    <PageShell
      title="Chave do organizador"
      back={{ label: back.label, onClick: leave }}
      footer={
        <Button size="lg" className="w-full" disabled={!saved} onClick={toPanel.leave}>
          Continuar para a sala
        </Button>
      }
      className="flex flex-col gap-5"
    >
      <h2 className="flex items-start gap-2 font-display text-2xl leading-tight font-black">
        <KeyRoundIcon aria-hidden="true" className="mt-0.5 size-7 shrink-0 text-warning" />
        <span className="min-w-0">Guarde sua chave de organizador</span>
      </h2>
      <Alert variant="warning">
        <AlertDescription className="text-base">
          Com ela você continua controlando a sala em outro aparelho (se este travar ou ficar sem bateria). Copie e
          guarde fora deste aparelho — por exemplo, mande para você mesmo.
        </AlertDescription>
      </Alert>
      <p
        data-testid="host-key"
        className="rounded-xl border-2 bg-card px-4 py-4 text-center font-mono text-lg leading-relaxed font-bold select-all"
      >
        {groups.map((g, i) => (
          <Fragment key={i}>
            {g}
            {i < groups.length - 1 && (
              <>
                -<wbr />
              </>
            )}
          </Fragment>
        ))}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="min-w-[9rem] flex-1"
          onClick={() =>
            void copyText(hostKey, 'Chave copiada!', 'Selecione e copie a chave manualmente.').then((ok) => ok && setCopied(true))
          }
        >
          {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />} Copiar chave
        </Button>
        {canShare() && (
          <Button
            variant="outline"
            className="min-w-[9rem] flex-1"
            onClick={() =>
              void shareLink({ title: 'Chave do organizador', text: `Sala ${code} — chave do organizador: ${hostKey}` }).then(
                (ok) => ok && setCopied(true),
              )
            }
          >
            <Share2Icon aria-hidden="true" /> Compartilhar
          </Button>
        )}
      </div>
      <p className="text-base">
        Código da sala: <span className="font-mono text-xl font-black tracking-widest">{code}</span>
      </p>
      <div className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3">
        <Switch id="saved" checked={saved} onCheckedChange={setSaved} />
        <Label htmlFor="saved" className="min-w-0 flex-1 text-base leading-snug">
          Guardei a chave em lugar seguro
        </Label>
      </div>
      {dialog}
    </PageShell>
  )
}
