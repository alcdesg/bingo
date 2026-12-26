import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { rpcErrorMessage } from '@/components/bingo'
import { api, errorCode } from '@/lib/api'
import {
  defaultForm,
  hasErrors,
  isFormDirty,
  toRpcConfig,
  validateForm,
  type FormErrors,
  type RoomForm,
} from '@/lib/config'
import { setHostKey, setViewerKey } from '@/lib/hostKeys'
import { backTarget, leaveConfirm, paths } from '@/lib/nav'
import { useOnline } from '@/hooks/useOnline'
import { useLeave } from '@/hooks/useLeave'
import { PageShell } from './parts/PageShell'
import { RoomConfigEditor } from './parts/RoomConfigEditor'

export default function CreateRoomPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const online = useOnline()
  const [initial] = useState<RoomForm>(() => (location.state as { form?: RoomForm } | null)?.form ?? defaultForm())
  const [form, setForm] = useState<RoomForm>(initial)
  const [errors, setErrors] = useState<FormErrors | null>(null)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState(false)

  const back = backTarget('create')
  const confirm = created ? null : leaveConfirm('create', { dirty: isFormDirty(initial, form) })
  const { leave, dialog } = useLeave(back.to, confirm)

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
      setCreated(true)
      navigate(paths.hostKey(res.code), { replace: true, state: { hostKey: res.host_key } })
    } catch (err) {
      toast.error(rpcErrorMessage(errorCode(err)))
      setBusy(false)
    }
  }

  return (
    <PageShell
      title="Criar sala"
      back={{ label: back.label, onClick: leave }}
      footer={
        <>
          {!online && <p className="text-center text-sm font-bold text-destructive">Sem conexão — aguarde para criar.</p>}
          <div className="flex gap-2">
            <Button variant="outline" size="lg" className="flex-1 px-4" disabled={busy} onClick={leave}>
              Cancelar
            </Button>
            <Button size="lg" className="flex-[2] px-4" disabled={busy || !online} onClick={submit}>
              {busy ? 'Criando…' : 'Criar sala'}
            </Button>
          </div>
        </>
      }
    >
      <RoomConfigEditor value={form} onChange={setForm} errors={errors} disabled={busy} showPreview />
      {dialog}
    </PageShell>
  )
}
