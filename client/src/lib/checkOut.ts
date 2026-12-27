import { ApiError, reservationApi } from '../services/api';
import { confirm } from './confirm';
import { formatMoney } from './money';

/**
 * Checks a guest out. If the stay still has an unpaid balance the server refuses, and the desk is asked
 * whether to go ahead anyway. Resolves to false when staff decline, so callers can skip their success message.
 */
export async function checkOutGuest(reservationId: string, guestName: string): Promise<boolean> {
  try {
    await reservationApi.checkOut(reservationId);
    return true;
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'UNPAID_BALANCE') throw err;
    const proceed = await confirm(
      `${guestName} still owes ${formatMoney(Number(err.details.balance ?? 0))}. Check out anyway and leave the balance open on the invoice?`,
      { title: 'Unpaid balance', confirmLabel: 'Check out anyway', danger: true },
    );
    if (!proceed) return false;
    await reservationApi.checkOut(reservationId, true);
    return true;
  }
}
