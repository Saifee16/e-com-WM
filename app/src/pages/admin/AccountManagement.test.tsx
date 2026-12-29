import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import AccountManagement from './AccountManagement';

const api = vi.hoisted(() => ({
  getAdminAccounts: vi.fn(), createAdminAccount: vi.fn(), updateAdminAccount: vi.fn(),
}));
vi.mock('../../services/api', () => ({ adminAPI: api }));
vi.mock('../../contexts/AdminAuthContext', () => ({
  useAdminAuth: () => ({ adminUser: { id: 'owner', role: 'SUPER_ADMIN' } }),
}));
vi.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

const account = {
  id: 'owner', email: 'owner@example.com', firstName: 'Store', lastName: 'Owner',
  role: 'SUPER_ADMIN', status: 'ACTIVE', createdAt: '2026-01-01',
};
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

async function submit() {
  api.getAdminAccounts.mockResolvedValueOnce({ data: { data: [] } });
  render(<AccountManagement />);
  await screen.findByText('No administrator accounts found.');
  fireEvent.click(screen.getByText('Create Admin account'));
  fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'New' } });
  fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Admin' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'ExamplePass123!' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'Owner@example.com' } });
  fireEvent.click(screen.getByText('Create account'));
}

it('checks an ambiguous write by email without replaying the POST', async () => {
  api.createAdminAccount.mockRejectedValueOnce(new Error('timeout'));
  await submit();
  const check = await screen.findByText(/Check account for/);
  api.getAdminAccounts.mockResolvedValue({ data: { data: [account] } });
  fireEvent.click(check);
  await screen.findByText(/Account found/);
  expect(api.getAdminAccounts).toHaveBeenCalledWith({ search: account.email });
  expect(api.createAdminAccount).toHaveBeenCalledTimes(1);
});

it('shows the returned account without requiring a second successful read', async () => {
  api.createAdminAccount.mockResolvedValueOnce({ data: { data: account } });
  await submit();
  await screen.findByText(/Created owner@example.com/);
  expect(api.getAdminAccounts).toHaveBeenCalledTimes(1);
  expect(api.createAdminAccount).toHaveBeenCalledWith(expect.objectContaining({ requirePasswordChange: true }));
});

it('omits protected fields on a self edit', async () => {
  api.getAdminAccounts.mockResolvedValue({ data: { data: [account] } });
  render(<AccountManagement />);
  fireEvent.click(await screen.findByText('Edit'));
  fireEvent.click(screen.getByText('Save changes'));
  expect(api.updateAdminAccount).toHaveBeenCalledWith('owner', {
    firstName: 'Store', lastName: 'Owner', email: account.email, phone: null,
  });
});
