import { useState, type FormEvent } from 'react'
import { KeyRoundIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { rpcErrorMessage } from '@/components/bingo'
import { api, errorCode } from '@/lib/api'
import { isValidCode, normalizeCode, normalizeKey } from '@/lib/code'
import { setHostKey } from '@/lib/hostKeys'

/** "Recuperar acesso de organizador": código + chave → claim_host. */
export function ClaimHostForm({ code: fixedCode, onClaimed }: { code?: string; onClaimed: (code: string) => void }) {
  const [code, setCode] = useState(fixedCode ?? '')
  const [key, setKey] = useState('')
  const [error, setError] = useState<{ field: 'code' | 'key' | 'form'; message: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const c = normalizeCode(code)
    const k = normalizeKey(key)
    if (!isValidCode(c)) return setError({ field: 'code', message: 'O código tem 6 letras e números.' })
    if (!k) return setError({ field: 'key', message: 'Cole a chave do organizador.' })
    setBusy(true)
    setError(null)
    try {
      await api.claimHost(c, k)
      setHostKey(c, k)
      onClaimed(c)
    } catch (err) {
      const ec = errorCode(err)
      setError({ field: ec === 'room_not_found' ? 'code' : ec === 'invalid_key' ? 'key' : 'form', message: rpcErrorMessage(ec) })
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {!fixedCode && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="claim-code">Código da sala</Label>
          <Input
            id="claim-code"
            value={code}
            maxLength={8}
            autoCapitalize="characters"
            autoComplete="off"
            className="font-mono text-xl tracking-widest uppercase"
            aria-invalid={error?.field === 'code'}
            onChange={(e) => setCode(e.target.value)}
          />
          {error?.field === 'code' && <p className="text-sm font-bold text-destructive">{error.message}</p>}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="claim-key">Chave do organizador</Label>
        <Input
          id="claim-key"
          value={key}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          placeholder="abcd-1234-…"
          aria-invalid={error?.field === 'key'}
          onChange={(e) => setKey(e.target.value)}
        />
        {error?.field === 'key' && <p className="text-sm font-bold text-destructive">{error.message}</p>}
      </div>
      {error?.field === 'form' && <p className="text-sm font-bold text-destructive">{error.message}</p>}
      <Button type="submit" size="lg" disabled={busy}>
        <KeyRoundIcon aria-hidden="true" /> {busy ? 'Recuperando…' : 'Recuperar acesso'}
      </Button>
    </form>
  )
}
