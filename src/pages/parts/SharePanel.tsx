import { useState } from 'react'
import { CopyIcon, ExternalLinkIcon, MonitorIcon, Share2Icon } from 'lucide-react'
import { toast } from 'sonner'
import type { SnapshotRoom } from '@/types/contracts'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { QrCode, rpcErrorMessage } from '@/components/bingo'
import { api, errorCode } from '@/lib/api'
import { inviteLink, tvLink } from '@/lib/code'
import { getViewerKey, setViewerKey } from '@/lib/hostKeys'
import { canShare, copyText, shareLink } from '@/lib/share'

/** Compartilhar: convite (link + QR + código) e link da TV. */
export function SharePanel({ room, disabled, compact = false }: { room: SnapshotRoom; disabled: boolean; compact?: boolean }) {
  const link = inviteLink(room.code)
  const [viewerKey, setKey] = useState<string | null>(() => getViewerKey(room.code))
  const [creating, setCreating] = useState(false)
  const tv = viewerKey ? tvLink(room.code, viewerKey) : null

  async function createTvLink() {
    setCreating(true)
    try {
      const res = await api.rotateViewerKey(room.id)
      setViewerKey(room.code, res.viewer_key)
      setKey(res.viewer_key)
      toast.success('Link da TV pronto!')
    } catch (err) {
      toast.error(rpcErrorMessage(errorCode(err)))
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Compartilhe com a família</CardTitle>
          <CardDescription>Aponte a câmera para o QR ou envie o link.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-3">
          <QrCode value={link} size={compact ? 160 : 200} alt="QR code do convite" />
          <p className="text-sm text-muted-foreground">Código da sala</p>
          <p className="font-mono text-4xl font-black tracking-[0.2em]" data-testid="room-code">
            {room.code}
          </p>
          <p className="w-full truncate rounded-lg bg-muted px-3 py-2 text-center font-mono text-sm" data-testid="invite-link">
            {link}
          </p>
          <div className="flex w-full flex-wrap gap-2">
            <Button variant="outline" className="flex-1" onClick={() => void copyText(link, 'Link copiado!')}>
              <CopyIcon aria-hidden="true" /> Copiar link
            </Button>
            {canShare() && (
              <Button
                variant="outline"
                className="flex-1"
                onClick={() =>
                  void shareLink({ title: room.name, text: `Venha jogar o ${room.name}! Código ${room.code}`, url: link })
                }
              >
                <Share2Icon aria-hidden="true" /> Compartilhar
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MonitorIcon aria-hidden="true" className="size-5" /> Abrir na TV
          </CardTitle>
          <CardDescription>A TV só mostra o jogo; ela não sorteia.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-3">
          {tv ? (
            <>
              <QrCode value={tv} size={compact ? 140 : 160} alt="QR code do link da TV" />
              <div className="flex w-full flex-wrap gap-2">
                <Button variant="outline" className="flex-1" onClick={() => void copyText(tv, 'Link da TV copiado!')}>
                  <CopyIcon aria-hidden="true" /> Copiar link da TV
                </Button>
                <Button asChild variant="outline" className="flex-1">
                  <a href={tv} target="_blank" rel="noreferrer" data-testid="tv-link">
                    <ExternalLinkIcon aria-hidden="true" /> Abrir aqui
                  </a>
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-center text-sm text-muted-foreground">
                Este aparelho ainda não tem o link da TV. Gerar um novo link invalida o anterior (TVs já abertas
                continuam funcionando).
              </p>
              <Button variant="outline" className="w-full" disabled={disabled || creating} onClick={createTvLink}>
                <MonitorIcon aria-hidden="true" /> {creating ? 'Gerando…' : 'Gerar link da TV'}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
