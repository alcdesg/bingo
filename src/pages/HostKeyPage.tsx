import { useState } from 'react'
import { CopyIcon, KeyRoundIcon, Share2Icon } from 'lucide-react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { ErrorScreen } from '@/components/bingo'
import { groupKey, normalizeCode } from '@/lib/code'
import { getHostKey } from '@/lib/hostKeys'
import { canShare, copyText, shareLink } from '@/lib/share'
import { PageShell } from './parts/PageShell'
import { HomeButton } from './parts/RoomError'

/** Chave do organizador, logo depois de criar a sala (docs/ux.md §5.3). */
export default function HostKeyPage() {
  const code = normalizeCode(useParams().code ?? '')
  const location = useLocation()
  const navigate = useNavigate()
  const fromState = (location.state as { hostKey?: string } | null)?.hostKey
  const [hostKey] = useState(() => fromState ?? getHostKey(code))
  const [saved, setSaved] = useState(false)

  if (!hostKey) {
    return (
      <ErrorScreen
        title="Chave não encontrada neste aparelho"
        message="A chave do organizador só fica guardada no aparelho que criou a sala."
        action={<HomeButton />}
      />
    )
  }
  const pretty = groupKey(hostKey)

  return (
    <PageShell
      title="Chave do organizador"
      back={null}
      footer={
        <Button size="lg" className="w-full" disabled={!saved} onClick={() => navigate(`/sala/${code}/organizar`, { replace: true })}>
          Continuar para a sala
        </Button>
      }
      className="flex flex-col gap-5"
    >
      <h2 className="flex items-center gap-2 font-display text-2xl font-black">
        <KeyRoundIcon aria-hidden="true" className="size-7 text-warning" /> Guarde sua chave de organizador
      </h2>
      <Alert variant="warning">
        <AlertDescription className="text-base">
          Com ela você controla a sala em outro aparelho. Ela não será mostrada de novo fora deste aparelho.
        </AlertDescription>
      </Alert>
      <p
        data-testid="host-key"
        className="rounded-xl border-2 bg-card px-4 py-4 text-center font-mono text-lg font-bold break-all select-all"
      >
        {pretty}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="flex-1"
          onClick={() => void copyText(hostKey, 'Chave copiada!', 'Selecione e copie a chave manualmente.')}
        >
          <CopyIcon aria-hidden="true" /> Copiar chave
        </Button>
        {canShare() && (
          <Button
            variant="outline"
            className="flex-1"
            onClick={() =>
              void shareLink({ title: 'Chave do organizador', text: `Sala ${code} — chave do organizador: ${hostKey}` })
            }
          >
            <Share2Icon aria-hidden="true" /> Compartilhar
          </Button>
        )}
      </div>
      <p className="text-base">
        Código da sala: <span className="font-mono text-xl font-black tracking-widest">{code}</span>
      </p>
      <div className="flex items-center gap-3">
        <Switch id="saved" checked={saved} onCheckedChange={setSaved} />
        <Label htmlFor="saved" className="text-base">
          Guardei a chave em lugar seguro
        </Label>
      </div>
    </PageShell>
  )
}
