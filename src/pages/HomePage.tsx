import { useEffect, useState, type FormEvent } from 'react'
import { ChevronRightIcon, PlusIcon } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import type { MyRoom, RoomRole } from '@/types/contracts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Logo, StatusPill, rpcErrorMessage } from '@/components/bingo'
import { api, errorCode } from '@/lib/api'
import { isValidCode, normalizeCode } from '@/lib/code'
import { getViewerKey } from '@/lib/hostKeys'
import { THEME_KEYS, THEMES } from '@/themes/themes'
import { ThemeRibbon } from '@/themes/ThemeRibbon'

const ROLE_LABEL: Record<RoomRole, string> = { host: 'Organizador', player: 'Jogador', viewer: 'TV' }

function roomPath(r: MyRoom): string {
  if (r.role === 'host') return `/sala/${r.code}/organizar`
  if (r.role === 'viewer') {
    const k = getViewerKey(r.code)
    return `/sala/${r.code}/tv${k ? `?k=${encodeURIComponent(k)}` : ''}`
  }
  return `/sala/${r.code}`
}

export default function HomePage() {
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [rooms, setRooms] = useState<MyRoom[] | null>(null)
  const [roomsError, setRoomsError] = useState(false)

  useEffect(() => {
    let alive = true
    api.myRooms().then(
      (r) => alive && setRooms(r),
      () => alive && setRoomsError(true),
    )
    return () => {
      alive = false
    }
  }, [])

  async function enter(e: FormEvent) {
    e.preventDefault()
    const c = normalizeCode(code)
    if (!isValidCode(c)) {
      setCodeError('O código tem 6 letras e números.')
      return
    }
    setChecking(true)
    setCodeError(null)
    try {
      await api.getRoomByCode(c)
      navigate(`/sala/${c}`)
    } catch (err) {
      setCodeError(rpcErrorMessage(errorCode(err)))
      setChecking(false)
    }
  }

  return (
    <div className="flex min-h-svh flex-col">
    <ThemeRibbon />
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-8 px-4 pt-[max(2rem,env(safe-area-inset-top))] pb-8">
      <div className="flex flex-col items-center gap-3 text-center">
        <Logo size="lg" />
        <h1 className="sr-only">Bingo</h1>
        <p className="text-lg text-balance text-muted-foreground">
          Bingo em tempo real para jogar junto, cada um no seu celular.
        </p>
        <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span>Com temas para cada ocasião</span>
          <span aria-hidden="true" className="tracking-widest">
            {THEME_KEYS.map((k) => THEMES[k].decor.emoji).join('')}
          </span>
        </p>
      </div>

      <Button asChild size="lg" className="w-full">
        <Link to="/criar">
          <PlusIcon aria-hidden="true" /> Criar uma sala
        </Link>
      </Button>

      <form onSubmit={enter} className="flex flex-col gap-2" noValidate>
        <Label htmlFor="code" className="text-base">
          Tem um código?
        </Label>
        <div className="flex gap-2">
          <Input
            id="code"
            value={code}
            maxLength={8}
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            placeholder="ABC234"
            aria-invalid={Boolean(codeError)}
            aria-describedby={codeError ? 'code-error' : undefined}
            className="font-mono text-xl tracking-widest uppercase"
            onChange={(e) => {
              setCode(e.target.value)
              setCodeError(null)
            }}
          />
          <Button type="submit" variant="outline" size="lg" className="h-12" disabled={checking}>
            {checking ? 'Buscando…' : 'Entrar'}
          </Button>
        </div>
        {codeError && (
          <p id="code-error" className="text-sm font-bold text-destructive">
            {codeError}
          </p>
        )}
      </form>

      {rooms === null && !roomsError && (
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-16 w-full" />
        </div>
      )}
      {rooms && rooms.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="my-rooms">
          <h2 id="my-rooms" className="font-display text-xl font-extrabold">
            Minhas salas
          </h2>
          {rooms.map((r) => (
            <Card key={r.room_id} className="py-0">
              <Link to={roomPath(r)} className="flex min-h-16 items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">
                    {r.name} · <span className="font-mono tracking-wider">{r.code}</span>
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <StatusPill status={r.status} />
                    <span>{ROLE_LABEL[r.role]}</span>
                  </div>
                </div>
                <ChevronRightIcon aria-hidden="true" className="text-muted-foreground" />
              </Link>
            </Card>
          ))}
        </section>
      )}

      <Button asChild variant="link" className="mt-auto h-auto min-h-11 text-center whitespace-normal">
        <Link to="/recuperar">Sou o organizador e perdi o acesso</Link>
      </Button>
    </main>
    </div>
  )
}
