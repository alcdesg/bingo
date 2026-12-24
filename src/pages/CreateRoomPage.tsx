import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { rpcErrorMessage } from '@/components/bingo'
import { api, errorCode } from '@/lib/api'
import { defaultForm, hasErrors, toRpcConfig, validateForm, type FormErrors, type RoomForm } from '@/lib/config'
import { setHostKey, setViewerKey } from '@/lib/hostKeys'
import { useOnline } from '@/hooks/useOnline'
import { PageShell } from './parts/PageShell'
import { RoomConfigEditor } from './parts/RoomConfigEditor'

export default function CreateRoomPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const online = useOnline()
  const initial = (location.state as { form?: RoomForm } | null)?.form
  const [form, setForm] = useState<RoomForm>(() => initial ?? defaultForm())
  const [errors, setErrors] = useState<FormErrors | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    const e = validateForm(form)
    setErrors(e)
    if (hasErrors(e)) {
      toast.error('Confira os campos destacados.')
      return
    }
    setBusy(true)
    try {
      const res = await api.createRoom(form.name.trim(), toRpcConfig(form.config))
      setHostKey(res.code, res.host_key)
      setViewerKey(res.code, res.viewer_key)
      navigate(`/sala/${res.code}/chave`, { replace: true, state: { hostKey: res.host_key } })
    } catch (err) {
      toast.error(rpcErrorMessage(errorCode(err)))
      setBusy(false)
    }
  }

  return (
    <PageShell
      title="Criar sala"
      footer={
        <>
          {!online && <p className="text-center text-sm font-bold text-destructive">Sem conexão — aguarde para criar.</p>}
          <Button size="lg" className="w-full" disabled={busy || !online} onClick={submit}>
            {busy ? 'Criando…' : 'Criar sala'}
          </Button>
        </>
      }
    >
      <RoomConfigEditor value={form} onChange={setForm} errors={errors} disabled={busy} />
    </PageShell>
  )
}
