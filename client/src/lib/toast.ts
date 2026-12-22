import toast from 'react-hot-toast';
import { PendingApprovalError } from '../services/api';

export const toastSuccess = (msg: string) => toast.success(msg, { duration: 3000 });
export const toastError   = (msg: string) => toast.error(msg,   { duration: 4000 });
// The id keeps one toast on screen when several requests fail the same way.
export const reportError = (err: unknown) => {
  if (err instanceof PendingApprovalError) {
    toast(err.message, { duration: 5000, icon: '🕒', id: 'pending-approval' });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Something went wrong';
  toast.error(msg, { duration: 4000, id: msg });
};
export const toastLoading = (msg: string) => toast.loading(msg);
export const toastDismiss = (id: string)  => toast.dismiss(id);

export default toast;
