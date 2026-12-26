/**
 * Vitrine de componentes para QA visual (montada em /#/ui apenas em dev).
 * ÚNICO lugar onde dados falsos são aceitáveis.
 */
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { CopyIcon, InboxIcon, PlayIcon, ShuffleIcon } from 'lucide-react'
import type { ConnectionState, RoomStatus } from '@/types/contracts'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import { BingoCard } from './BingoCard'
import { BallDisplay } from './BallDisplay'
import { NumberBoard } from './NumberBoard'
import { RecentDraws } from './RecentDraws'
import { PatternPreview } from './PatternPreview'
import { PatternEditor } from './PatternEditor'
import { ConnectionBadge } from './ConnectionBadge'
import { StatusPill } from './StatusPill'
import { QrCode } from './QrCode'
import { EmptyState } from './EmptyState'
import { LoadingScreen } from './LoadingScreen'
import { ErrorScreen } from './ErrorScreen'
import { WinnerBanner } from './WinnerBanner'
import { Logo } from './Logo'

// ---- Dados falsos (somente vitrine) ----
const CARD = [
  3, 18, 33, 49, 62,
  7, 21, 36, 51, 66,
  9, 24, 0, 55, 68,
  12, 27, 41, 57, 71,
  14, 30, 44, 60, 75,
]
const DRAWS = [7, 21, 51, 66, 36, 2, 45, 60, 18, 9]
const ROW1 = 0b11111 << 5 // linha 2 (índices 5..9)
const ROW0 = 0b11111
const DIAG = (1 << 0) | (1 << 6) | (1 << 12) | (1 << 18) | (1 << 24)
const ANTI = (1 << 4) | (1 << 8) | (1 << 12) | (1 << 16) | (1 << 20)
const CORNERS = (1 << 0) | (1 << 4) | (1 << 20) | (1 << 24)
const LINES_H = [0, 1, 2, 3, 4].map((r) => 0b11111 << (r * 5))

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-display text-xl font-black text-primary">{title}</h2>
      <div className="flex flex-wrap items-start gap-6">{children}</div>
    </section>
  )
}

export default function Showcase() {
  const [drawn, setDrawn] = useState<number[]>(DRAWS)
  const [mask, setMask] = useState<number>(CORNERS | (1 << 12))
  const [conn, setConn] = useState<ConnectionState>('live')
  const last = drawn.at(-1) ?? null
  const set = new Set(drawn)

  function drawOne() {
    const rest = Array.from({ length: 75 }, (_, i) => i + 1).filter((n) => !set.has(n))
    if (!rest.length) return
    setDrawn([...drawn, rest[Math.floor(Math.random() * rest.length)]])
  }

  const statuses: { s: RoomStatus; r?: 'manual' | 'stage_won' }[] = [
    { s: 'lobby' },
    { s: 'running' },
    { s: 'paused', r: 'manual' },
    { s: 'paused', r: 'stage_won' },
    { s: 'finished' },
  ]

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-6">
      <Toaster />
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Logo />
        <div className="flex items-center gap-2">
          <ConnectionBadge state={conn} />
          <StatusPill status="running" />
        </div>
      </header>

      <Section title="Bola atual">
        <BallDisplay number={null} />
        <BallDisplay number={last} seq={drawn.length} />
        <BallDisplay number={last} seq={drawn.length} size="lg" />
        <div className="flex flex-col gap-3">
          <Button size="xl" onClick={drawOne}>
            <ShuffleIcon /> Sortear próximo número
          </Button>
          <Button variant="outline" onClick={() => setDrawn(DRAWS)}>
            Reiniciar demonstração
          </Button>
          <RecentDraws drawn={drawn} />
          <RecentDraws drawn={[]} />
        </div>
      </Section>

      <Section title="Cartelas">
        <BingoCard numbers={CARD} drawn={set} lastNumber={last} cardNo={1} missing={3} hintMask={ROW1} />
        <BingoCard numbers={CARD} drawn={new Set([...DRAWS, 24, 55, 68])} lastNumber={68} cardNo={2} missing={1} hintMask={(0b11111 << 10)} />
        <BingoCard numbers={CARD} drawn={new Set([...DRAWS, 3, 33, 49, 62])} cardNo={3} missing={0} winningMask={ROW0} />
        <BingoCard numbers={CARD} drawn={set} size="sm" cardNo={4} />
        <BingoCard numbers={CARD} drawn={new Set<number>()} size="sm" />
      </Section>

      <Section title="Cartela grande (TV)">
        <BingoCard numbers={CARD} drawn={new Set([...DRAWS, 3, 33, 49, 62])} size="lg" cardNo={3} winningMask={ROW0} missing={0} />
      </Section>

      <Section title="Painel de números">
        <NumberBoard drawn={drawn} last={last} size="sm" className="max-w-sm" />
        <NumberBoard drawn={drawn} last={last} className="max-w-xl" />
        <NumberBoard drawn={[]} size="sm" className="max-w-sm" />
      </Section>

      <Section title="Padrões">
        <PatternPreview masks={LINES_H} label="Uma linha horizontal" />
        <PatternPreview masks={[CORNERS]} label="Quatro cantos" size="md" />
        <PatternPreview masks={[DIAG | ANTI]} label="Letra X" size="md" />
        <PatternPreview masks={[(1 << 25) - 1]} label="Cartela cheia" />
        <PatternPreview masks={[DIAG]} size="xs" label="Diagonal" />
        <PatternPreview masks={LINES_H} animate={false} label="Sem animação" />
        <PatternEditor value={mask} onChange={setMask} />
        <PatternPreview masks={[mask]} size="md" label="Personalizado (ao vivo)" />
      </Section>

      <Section title="Estados">
        <div className="flex flex-wrap gap-2">
          {(['connecting', 'live', 'reconnecting', 'offline'] as const).map((s) => (
            <button key={s} type="button" onClick={() => setConn(s)}>
              <ConnectionBadge state={s} />
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {statuses.map(({ s, r }) => (
            <StatusPill key={`${s}-${r ?? ''}`} status={s} pauseReason={r ?? null} />
          ))}
        </div>
      </Section>

      <Section title="Ganhadores">
        <WinnerBanner playerName="Vó Maria" prize="Caixa de bombons" patternName="Uma linha" cardNo={12} className="max-w-md" />
        <WinnerBanner playerName="Joãozinho" prize="Chocolate" patternName="Quatro cantos" cardNo={3} tieSize={2} className="max-w-md" />
        <WinnerBanner playerName="Tia Ana" prize="" patternName="Cartela cheia" className="max-w-md" />
      </Section>

      <Section title="QR code">
        <QrCode value="https://exemplo.github.io/bingo/#/sala/ABC234" />
        <QrCode value="https://exemplo.github.io/bingo/#/sala/ABC234" size={120} />
      </Section>

      <Section title="Formulários e base (shadcn)">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle>Entrar na sala</CardTitle>
            <CardDescription>Digite seu nome como a família te conhece.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="sc-name">Seu nome</Label>
              <Input id="sc-name" placeholder="Ex.: Vó Maria" maxLength={30} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="sc-invalid">Com erro</Label>
              <Input id="sc-invalid" aria-invalid defaultValue="" />
              <p className="text-sm text-destructive">Digite um nome de 1 a 30 caracteres.</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="sc-sw">Pausar ao ter ganhador</Label>
              <Switch id="sc-sw" defaultChecked />
            </div>
            <Select defaultValue="line_h">
              <SelectTrigger aria-label="Padrão">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="line_h">Uma linha horizontal</SelectItem>
                <SelectItem value="four_corners">Quatro cantos</SelectItem>
                <SelectItem value="full">Cartela cheia</SelectItem>
              </SelectContent>
            </Select>
            <Button size="lg">
              <PlayIcon /> Entrar
            </Button>
          </CardContent>
        </Card>

        <div className="flex max-w-sm flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Button>Padrão</Button>
            <Button variant="festive">Festivo</Button>
            <Button variant="gold">Dourado</Button>
            <Button variant="outline">Contorno</Button>
            <Button variant="secondary">Secundário</Button>
            <Button variant="ghost">Fantasma</Button>
            <Button variant="destructive">Encerrar</Button>
            <Button variant="link">Link</Button>
            <Button disabled>Desabilitado</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge>Padrão</Badge>
            <Badge variant="festive">Festivo</Badge>
            <Badge variant="gold">Ouro</Badge>
            <Badge variant="outline">Contorno</Badge>
            <Badge variant="secondary">3 cartelas</Badge>
          </div>
          <Alert variant="warning">
            <AlertTitle>Guarde a chave do organizador</AlertTitle>
            <AlertDescription>Ela não será mostrada de novo.</AlertDescription>
          </Alert>
          <Alert variant="destructive">
            <AlertTitle>Sem conexão</AlertTitle>
            <AlertDescription>Tentando reconectar…</AlertDescription>
          </Alert>
          <Separator />
          <div className="flex gap-2">
            <Skeleton className="h-11 w-24" />
            <Skeleton className="h-11 flex-1" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="outline">Abrir diálogo</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Encerrar partida?</DialogTitle>
                  <DialogDescription>Ninguém poderá mais ganhar. Esta ação não pode ser desfeita.</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="outline">Cancelar</Button>
                  <Button variant="destructive">Encerrar partida</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Copiar link" onClick={() => toast.success('Link copiado!')}>
                  <CopyIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Copiar link</TooltipContent>
            </Tooltip>
            <Button variant="secondary" onClick={() => toast.error('Sala não encontrada.')}>
              Toast de erro
            </Button>
          </div>
          <Tabs defaultValue="a">
            <TabsList className="w-full">
              <TabsTrigger value="a">Sorteio</TabsTrigger>
              <TabsTrigger value="b">Jogadores</TabsTrigger>
              <TabsTrigger value="c">Etapas</TabsTrigger>
            </TabsList>
            <TabsContent value="a">Conteúdo do sorteio</TabsContent>
            <TabsContent value="b">Lista de jogadores</TabsContent>
            <TabsContent value="c">Lista de etapas</TabsContent>
          </Tabs>
        </div>
      </Section>

      <Section title="Vazio, carregando, erro">
        <EmptyState
          icon={<InboxIcon />}
          title="Ninguém entrou ainda"
          description="Compartilhe o link ou o QR code com a família."
          action={<Button variant="outline">Copiar link</Button>}
          className="w-full max-w-sm"
        />
        <div className="w-full max-w-sm rounded-xl border">
          <LoadingScreen fullScreen={false} message="Entrando na sala…" />
        </div>
        <div className="w-full max-w-sm rounded-xl border">
          <ErrorScreen
            fullScreen={false}
            title="Sala não encontrada"
            message="Confira o código ou peça um novo link ao organizador."
            onRetry={() => toast('Tentando de novo…')}
          />
        </div>
      </Section>
    </div>
  )
}
