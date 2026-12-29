import { PageNav } from './PageNav';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { Ban, Check, KeyRound, LoaderCircle, Plus, RefreshCw, ShieldCheck, UserRound, X } from 'lucide-react';
import { useAdminAuth } from '../../contexts/AdminAuthContext';
import { useToast } from '../../contexts/ToastContext';
import { adminAPI, type AdminAccount } from '../../services/api';
import { getApiErrorMessage } from '../../utils/api-error';
import { formatDate } from '../../utils/format';

type AccountForm = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  role: AdminAccount['role'];
  status: AdminAccount['status'];
  password: string;
  requirePasswordChange: boolean;
};

const emptyForm: AccountForm = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  role: 'ADMIN',
  status: 'ACTIVE',
  password: '',
  requirePasswordChange: true,
};

const formFor = (account: AdminAccount): AccountForm => ({
  ...emptyForm,
  firstName: account.firstName,
  lastName: account.lastName,
  email: account.email,
  phone: account.phone ?? '',
  role: account.role,
  status: account.status,
});

const AccountManagement = () => {
  const { adminUser } = useAdminAuth();
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const { showToast } = useToast();
  const [accounts, setAccounts] = useState<AdminAccount[]>([]);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<AccountForm>(emptyForm);
  const [editing, setEditing] = useState<AdminAccount | null>(null);
  const [resetting, setResetting] = useState<AdminAccount | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const dialog = useRef<HTMLDialogElement>(null);
  const modalOpen = !!(editing || resetting || isCreating);
  useEffect(() => {
    const element = dialog.current;
    if (!modalOpen || !element) return;
    element.showModal();
    return () => element.close();
  }, [modalOpen]);

  const latestLoad = useRef(0);
  const [inviting, setInviting] = useState(false);
  const [inviteUrl, setInviteUrl] = useState('');
  const [formError, setFormError] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');

  const loadAccounts = useCallback(async () => {
    const version = ++latestLoad.current;
    try {
      setLoadError('');
      setIsLoading(true);
      const response = await adminAPI.getAdminAccounts({ page, search: search.trim() || undefined });
      if (version === latestLoad.current) {
        setAccounts(response.data.data);
        setHasMore(!!response.data.meta?.hasMore);
      }
    } catch (error) {
      if (version === latestLoad.current) setLoadError(getApiErrorMessage(error, 'Unable to load administrator accounts.'));
    } finally {
      if (version === latestLoad.current) setIsLoading(false);
    }
  }, [search, page]);

  useEffect(() => {
    if (adminUser?.role !== 'SUPER_ADMIN') return;
    const timer = window.setTimeout(() => void loadAccounts(), search ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      latestLoad.current += 1;
    };
  }, [adminUser?.role, loadAccounts, search]);

  if (adminUser?.role !== 'SUPER_ADMIN') {
    return <div className="rounded-2xl border border-red-200 bg-red-50 p-8 text-red-800">Super Admin access is required for account management.</div>;
  }

  const closeModal = (force = false) => {
    if (!isSaving || force) {
      setFormError('');
      setEditing(null);
      setResetting(null);
      setInviting(false);
      setIsCreating(false);
      setForm(emptyForm);
    }
  };

  const checkAccount = async () => {
    setIsSaving(true);
    try {
      const response = await adminAPI.getAdminAccounts({ search: pendingEmail });
      const found = response.data.data.find((item) => item.email.toLowerCase() === pendingEmail);
      if (found) {
        setNotice('Account found. Verify the role and status before sharing access.');
        setPage(1);
        setSearch(found.email);
        setAccounts([found]);
        setPendingEmail('');
      } else {
        setNotice('No matching administrator yet. Check again before retrying creation.');
      }
    } catch {
      setNotice('Account check failed. Check again before retrying creation.');
    } finally {
      setIsSaving(false);
    }
  };

  const createAccount = async () => {
    const email = form.email.trim().toLowerCase();
    try {
      setIsSaving(true);
      if (inviting) {
        const response = await adminAPI.invite({
          firstName: form.firstName, lastName: form.lastName, email, phone: form.phone.trim() || null,
        });
        setInviteUrl(window.location.origin + '/admin/login#invite=' + response.data.data.token);
        setNotice('Invitation created for ' + email + '. Share this single-use link privately. It expires in 30 minutes.');
        closeModal(true);
        await loadAccounts();
        return;
      }
      const response = await adminAPI.createAdminAccount({
        firstName: form.firstName,
        lastName: form.lastName,
        email,
        phone: form.phone.trim() || null,
        role: form.role,
        password: form.password,
        requirePasswordChange: form.requirePasswordChange,
      });
      const created = response.data.data;
      ++latestLoad.current;
      setIsLoading(false);
      setLoadError('');
      setPage(1);
      setSearch('');
      setAccounts((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setNotice(`Created ${created.email} (${created.role}).`);
      closeModal(true);
    } catch (error) {
      const status = isAxiosError(error) ? error.response?.status : undefined;
      if (!status || status === 408 || status >= 500) {
        closeModal(true);
        setPendingEmail(email);
        setNotice('Creation could not be confirmed. Check the account before trying again.');
        return;
      }
      setFormError(getApiErrorMessage(error, 'Administrator account could not be created.'));
    } finally {
      setIsSaving(false);
    }
  };

  const saveAccount = async () => {
    if (!editing) return;
    if ((editing.role !== form.role || editing.status !== form.status)
      && !window.confirm(`Change ${editing.email} to ${form.role} · ${form.status}?`)) return;
    try {
      setIsSaving(true);
      await adminAPI.updateAdminAccount(editing.id, {
        firstName: form.firstName,
        lastName: form.lastName,
        email: form.email,
        phone: form.phone.trim() || null,
        ...(editing.id !== adminUser.id && editing.role !== form.role ? { role: form.role } : {}),
        ...(editing.id !== adminUser.id && editing.status !== form.status ? { status: form.status } : {}),
      });
      showToast('Administrator account updated', 'success');
      closeModal(true);
      await loadAccounts();
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Administrator account could not be updated.'));
    } finally {
      setIsSaving(false);
    }
  };

  const resetPassword = async () => {
    if (!resetting || !window.confirm(`Replace the password and sign out all sessions for ${resetting.email}?`)) return;
    try {
      setIsSaving(true);
      await adminAPI.resetAdminAccountPassword(resetting.id, {
        password: form.password,
        requirePasswordChange: form.requirePasswordChange,
      });
      showToast('Password replaced and existing sessions revoked', 'success');
      closeModal(true);
      await loadAccounts();
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Password could not be reset.'));
    } finally {
      setIsSaving(false);
    }
  };

  const revokeSessions = async (account: AdminAccount) => {
    try {
      if (!window.confirm(`Sign out all sessions for ${account.email}?`)) return;
      await adminAPI.revokeAdminAccountSessions(account.id);
      showToast('Sessions revoked', 'success');
    } catch (error) {
      showToast(getApiErrorMessage(error, 'Sessions could not be revoked.'), 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-slate-950">Admin account management</h2>
          <p className="text-sm text-slate-500">Manage Admin and Super Admin access. Passwords are never viewable.</p>
        </div>
        <button type="button" disabled={isSaving || !!pendingEmail} onClick={() => { setNotice(''); setInviteUrl(''); setForm({ ...emptyForm }); setEditing(null); setResetting(null); setIsCreating(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 font-bold text-white hover:bg-blue-800">
          <Plus className="h-4 w-4" aria-hidden="true" /> Create Admin account
        </button>
      </div>

      {inviteUrl && <label className="block text-sm font-medium">Private invitation link
        <input readOnly onFocus={e => e.target.select()} className="mt-1 block w-full rounded-lg border p-3" value={inviteUrl}/>
      </label>}
      {notice && <div role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
        {notice} {pendingEmail && <button type="button" disabled={isSaving} onClick={() => void checkAccount()} className="font-semibold underline">Check account for {pendingEmail}</button>}
        <button type="button" disabled={isSaving} onClick={() => { setPendingEmail(''); setNotice(''); setInviteUrl(''); }} className="ml-3 underline">Dismiss</button>
      </div>}
      {loadError && <p role="alert">Account list refresh failed. {loadError}</p>}
      <div className="flex gap-3">
        <input value={search} onChange={(event) => { setPage(1); setSearch(event.target.value); }} placeholder="Search name or email" className="w-full max-w-md rounded-xl border border-slate-200 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-blue-600" />
        <button type="button" onClick={() => void loadAccounts()} className="rounded-xl border border-slate-200 px-4 text-slate-600 hover:bg-slate-50" aria-label="Refresh accounts"><RefreshCw className="h-5 w-5" /></button>
      </div>

      <PageNav page={page} hasMore={hasMore} onChange={setPage} />
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        {isLoading ? <div className="p-12 text-center text-slate-500"><LoaderCircle className="mx-auto mb-3 h-8 w-8 animate-spin text-blue-700" />Loading accountsâ€¦</div> : (
          <table className="block w-full lg:table">
            <thead className="hidden lg:table-header-group bg-slate-50"><tr>{['Account', 'Role', 'Status', 'Last login', 'Created', 'Actions'].map((heading) => <th key={heading} className="px-5 py-4 text-left text-sm font-medium text-slate-500">{heading}</th>)}</tr></thead>
            <tbody className="block lg:table-row-group divide-y divide-slate-100">
              {accounts.map((account) => (
                <tr key={account.id} className="block p-3 hover:bg-slate-50 lg:table-row max-lg:[&>td]:block max-lg:[&>td]:px-1 max-lg:[&>td]:py-1">
                  <td className="px-5 py-4"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-100 text-blue-700"><UserRound className="h-5 w-5" /></div><div><p className="font-semibold text-slate-900">{account.firstName} {account.lastName}</p><p className="break-all text-sm text-slate-500">{account.email}</p></div></div></td>
                  <td className="px-5 py-4"><span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700"><ShieldCheck className="h-4 w-4 text-purple-600" />{account.role.replace('_', ' ')}</span>{account.mustChangePassword && <p className="mt-1 text-xs text-amber-700">Password change required</p>}</td>
                  <td className="px-5 py-4"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${account.status === 'ACTIVE' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{account.status === 'BLOCKED' ? 'Suspended' : 'Active'}</span></td>
                  <td className="px-5 py-4 text-sm text-slate-600"><span className="lg:hidden">Last login </span>{account.lastLoginAt ? formatDate(account.lastLoginAt) : 'Never'}</td>
                  <td className="px-5 py-4 text-sm text-slate-600"><span className="lg:hidden">Created </span>{formatDate(account.createdAt)}</td>
                  <td className="px-5 py-4"><div className="flex gap-2"><button type="button" onClick={() => { setEditing(account); setResetting(null); setIsCreating(false); setForm(formFor(account)); }} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Edit</button><button type="button" onClick={() => { setResetting(account); setEditing(null); setIsCreating(false); setForm({ ...emptyForm, password: '' }); }} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50" aria-label={`Reset password for ${account.email}`}><KeyRound className="h-4 w-4" /></button><button type="button" onClick={() => void revokeSessions(account)} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50" aria-label={`Revoke sessions for ${account.email}`}><Ban className="h-4 w-4" /></button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!loadError && !isLoading && accounts.length === 0 && <p className="p-8 text-center text-slate-500">No administrator accounts found.</p>}
      </div>

      {modalOpen && <dialog ref={dialog} aria-labelledby="account-title" className="m-auto max-h-[90dvh] w-[95%] max-w-lg overflow-y-auto rounded-2xl bg-white shadow-xl backdrop:bg-black/50" onCancel={(event) => { event.preventDefault(); closeModal(); }}>
        <form onSubmit={(event) => { event.preventDefault(); if (!isSaving) void (resetting ? resetPassword() : editing ? saveAccount() : createAccount()); }}>
        <div className="flex items-center justify-between border-b border-slate-200 p-6"><div><h3 id="account-title" className="text-xl font-bold text-slate-950">{resetting ? 'Reset password' : editing ? 'Edit admin account' : 'Create admin account'}</h3><p className="mt-1 text-xs text-slate-500">Passwords are hashed immediately and never returned.</p></div><button type="button" aria-label="Close" onClick={() => closeModal()} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
        <div className="space-y-4 p-6">
          {!resetting && <><div className="grid gap-4 sm:grid-cols-2"><Field label="First name" required value={form.firstName} onChange={(value) => setForm({ ...form, firstName: value })} /><Field label="Last name" required value={form.lastName} onChange={(value) => setForm({ ...form, lastName: value })} /></div><Field label="Email" type="email" required value={form.email} onChange={(value) => setForm({ ...form, email: value })} /><Field label="Phone" value={form.phone} onChange={(value) => setForm({ ...form, phone: value })} /><div className="grid gap-4 sm:grid-cols-2"><SelectField label="Role" value={form.role} options={['ADMIN', 'SUPER_ADMIN']} onChange={(value) => setForm({ ...form, role: value as AccountForm['role'] })} disabled={inviting || editing?.id === adminUser.id} />{editing ? <SelectField label="Status" value={form.status} options={['ACTIVE', 'BLOCKED']} onChange={(value) => setForm({ ...form, status: value as AccountForm['status'] })} disabled={editing.id === adminUser.id} /> : <div />}</div></>}
          {isCreating && form.role === 'ADMIN' && <label className="flex gap-2 text-sm"><input type="checkbox" checked={inviting} onChange={e => setInviting(e.target.checked)} />Create a private 30-minute invitation instead of setting a password</label>}
          {!editing && !inviting && <><Field label={resetting ? 'New strong password' : 'Password'} type="password" value={form.password} onChange={(value) => setForm({ ...form, password: value })} required /><label className="flex items-center gap-3 text-sm font-medium text-slate-700"><input type="checkbox" checked={form.requirePasswordChange} onChange={(event) => setForm({ ...form, requirePasswordChange: event.target.checked })} className="h-4 w-4 rounded border-slate-300 text-blue-700" />Require password change on next login</label><p className="text-xs text-slate-500">Use at least 12 characters with upper/lowercase letters, a number, and a special character.</p></>}
        </div>
        {formError && <p role="alert" className="px-6 pb-4 text-red-700">{formError}</p>}
        <div className="flex justify-end gap-3 border-t border-slate-200 p-6"><button type="button" onClick={() => closeModal()} className="px-4 py-2 text-slate-600" disabled={isSaving}>Cancel</button><button type="submit" disabled={isSaving} className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{isSaving && <LoaderCircle className="h-4 w-4 animate-spin" />}{resetting ? 'Replace password' : editing ? 'Save changes' : inviting ? 'Create invitation' : 'Create account'}<Check className="h-4 w-4" /></button></div>
      </form></dialog>}
    </div>
  );
};

const Field = ({ label, value, onChange, type = 'text', required = false }: { label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean }) => <label className="block text-sm font-medium text-slate-700">{label}<input type={type} required={required} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600" /></label>;
const SelectField = ({ label, value, options, onChange, disabled = false }: { label: string; value: string; options: string[]; onChange: (value: string) => void; disabled?: boolean }) => <label className="block text-sm font-medium text-slate-700">{label}<select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-100">{options.map((option) => <option key={option} value={option}>{option.replace('_', ' ')}</option>)}</select></label>;

export default AccountManagement;
