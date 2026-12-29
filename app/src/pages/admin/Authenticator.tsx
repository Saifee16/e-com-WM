import { useRef, useState } from 'react';
import { adminAuthAPI } from '../../services/api';
import { getApiErrorMessage } from '../../utils/api-error';

export default function Authenticator() {
  const popup = useRef<HTMLDialogElement>(null);
  const [password, setPassword] = useState('');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function close() {
    if (busy) return;
    if (backup.length) {
      window.location.replace('/admin/login');
      return;
    }
    setSecret(''); setPassword(''); setCode(''); setError('');
    popup.current?.close();
  }
  async function submit() {
    setBusy(true);
    try {
      const { data } = await adminAuthAPI.enroll({ password, ...(secret ? { secret, code } : {}) });
      setError('');
      if (data.data.recovery) {
        setBackup(data.data.recovery);
        setPassword(''); setSecret(''); setCode('');
      } else setSecret(data.data.secret);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to set up the authenticator.'));
    } finally { setBusy(false); }
  }
  return <>
    <button className="text-sm text-white underline" onClick={() => popup.current?.showModal()}>Authenticator</button>
    <dialog ref={popup} aria-label="Authenticator setup" className="m-auto w-[94%] max-w-md rounded-2xl p-6 text-slate-900 backdrop:bg-slate-950/70" onCancel={(e) => { e.preventDefault(); if (!backup.length) close(); }}>
      {backup.length ? <div className="space-y-4">
        <h2 className="text-xl font-bold">Save your recovery codes</h2>
        <p>Keep these offline. Each works once. All sessions were signed out. Use the next authenticator code to sign in.</p>
        <pre className="overflow-auto rounded-lg bg-slate-100 p-3 text-xs">{backup.join('\n')}</pre>
        <button onClick={close} className="rounded-lg bg-blue-700 px-4 py-3 text-white">I saved my codes · Sign in</button>
      </div> : <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <h2 className="text-xl font-bold">Set up two-step sign-in</h2>
        {secret ? <>
          <p>Add this setup key in your authenticator app as a time-based account for Wahab Mobiles. Keep it private.</p>
          <code className="block select-all break-all bg-slate-100 p-3">{secret}</code>
          <label className="block">Six-digit code<input className="block w-full rounded-lg border p-3" required pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)}/></label>
          <p className="text-sm">Enabling this signs out all sessions. Save the recovery codes on the next screen.</p>
        </> : <label className="block">Current password<input required className="block w-full rounded-lg border p-3" value={password} type="password" autoComplete="current-password" onChange={e=>setPassword(e.target.value)}/></label>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button disabled={busy} className="rounded-lg bg-blue-700 px-4 py-3 text-white">{secret ? 'Enable authenticator' : 'Continue'}</button>
        <button className="ml-4" type="button" disabled={busy} onClick={close}>Cancel</button>
      </form>}
    </dialog>
  </>;
}
