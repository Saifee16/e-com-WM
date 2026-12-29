import { adminAuthAPI } from '../../services/api';
import { getApiErrorMessage } from '../../utils/api-error';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { useAdminAuth } from '../../contexts/AdminAuthContext';
import { useToast } from '../../contexts/ToastContext';

const AdminLogin = () => {
  const navigate = useNavigate();
  const { isAdminAuthenticated, adminLogin } = useAdminAuth();
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('invite') || '');
  const [recovering, setRecovering] = useState(false);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState('');
  const [visible, setVisible] = useState(false);
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (isAdminAuthenticated) {
    return <Navigate to="/admin/dashboard" replace />;
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsSubmitting(true);
    try {
      if (invite || recovering) {
        if (invite) await adminAuthAPI.accept(invite, password);
        else await adminAuthAPI.recover({ email, recovery, code, newPassword: password });
        window.history.replaceState(null, '', '/admin/login');
        setRecovering(false); setInvite(''); setPassword(''); setCode(''); setRecovery('');
        showToast('Password saved. Sign in with your new password.', 'success');
        return;
      }
      await adminLogin({ email, password, code });
      navigate('/admin/dashboard', { replace: true });
    } catch (error) {
      showToast(getApiErrorMessage(error, 'Admin login failed'), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-950 flex items-center justify-center px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden"
      >
        <div className="bg-gray-900 text-white p-8 text-center">
          <div className="w-16 h-16 bg-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-bold">Admin Portal</h1>
          <p className="text-gray-300 mt-2">Password-protected store management</p>
        </div>

        <form onSubmit={handleSubmit} className="p-8 space-y-5">
          {!invite && <div>
            <label htmlFor="admin-email" className="block text-sm font-medium text-gray-700 mb-2">Admin Email</label>
            <div className="relative">
              <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <input
                id="admin-email"
                name="email"
                type="email" autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full pl-12 pr-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>}

          <div>
            <label htmlFor="admin-password" className="block text-sm font-medium text-gray-700 mb-2">{invite || recovering ? 'New password' : 'Password'}</label>
            <div className="relative">
              <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <input
                id="admin-password"
                name="password"
                type={visible ? 'text' : 'password'}
                autoComplete={invite || recovering ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full pl-12 pr-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {(invite || recovering) && <p className="text-sm">Use 12 or more characters with uppercase, lowercase, a digit and a symbol.</p>}
          {!invite && <label className="block text-sm">{recovering ? 'Authenticator code' : 'Authenticator or recovery code (if enabled)'}
            <input autoComplete="one-time-code" required={recovering} maxLength={32} className="mt-2 block w-full rounded-xl border p-3" value={code} onChange={e => setCode(e.target.value.trim())} />
          </label>}
          {recovering && <label className="block text-sm">Unused recovery code
            <input type="password" autoComplete="off" required className="mt-2 block w-full rounded-xl border p-3" value={recovery} onChange={e => setRecovery(e.target.value.trim())} />
          </label>}
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700 disabled:bg-gray-300"
          >
            {isSubmitting ? 'Please wait...' : invite ? 'Accept staff invitation' : recovering ? 'Reset password' : 'Sign in to Admin'}
          </button>
          <button type="button" className="text-sm font-medium text-blue-700" onClick={() => setVisible(!visible)}>{visible ? 'Hide password' : 'Show password'}</button>
          {!invite && <button type="button" className="block text-sm text-blue-700" onClick={() => { setPassword(''); setCode(''); setRecovery(''); setRecovering(!recovering); }}>{recovering ? 'Back to sign-in' : 'Recover with authenticator and recovery code'}</button>}
          <p className="text-sm text-slate-600">Locked out? Contact the store owner for an account reset.</p>
        </form>
      </motion.div>
    </div>
  );
};

export default AdminLogin;
