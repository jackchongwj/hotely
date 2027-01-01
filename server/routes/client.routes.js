import express from 'express';
import { requireAuth, requireAdminAuth } from '../middleware/auth.middleware.js';
import { validate, createReservationSchema, createGuestSchema, createInventorySchema, createUserSchema } from '../middleware/validate.middleware.js';
import { upload } from '../middleware/upload.middleware.js';
import { heavyLimiter, publicLimiter } from '../middleware/rateLimit.middleware.js';
import { receiveBooking, getChannels } from '../controllers/channels.controller.js';
import { addTemplate, deleteTemplate, editTemplate, getEmailSettings, getSendableTemplates, getTemplates, previewEmailTemplate, sendReservationEmail, sendTestMessage, updateEmailSender } from '../controllers/emailSettings.controller.js';
import { getPayouts, receivePayout } from '../controllers/payouts.controller.js';
import { uploadReceipt, downloadReceipt, deleteReceipt } from '../controllers/receipts.controller.js';
import { listHolds, createHold, releaseCardHold, captureCardHold, getDeposit } from '../controllers/holds.controller.js';
import {
  getProviders, getAvailableGateways, payInvoiceNow, createPaymentLink, listPaymentLinks, cancelPaymentLink,
  publicPayPage, publicCheckout, publicSandboxComplete, billplzWebhook, stripeWebhook,
} from '../controllers/payments.controller.js';
import { dashboard, getOccupancy, getExpectedArrivals, getCurrentGuests, getExpectedDepartures, getDailyRevenue, getWeeklyRevenue } from '../controllers/dashboard.controller.js';
import { createReservation, getAllReservations, getReservationSummary, getArrivalsToday, cancelReservation, editReservation, extendReservation, checkOutReservation, checkInReservation, setReservationFlags, markNoShow, scanReservation } from '../controllers/reservation.controller.js';
import { getCalendar } from '../controllers/calendar.controller.js';
import { getAvailableRooms, createRoom, updateRoom, getAllRooms, deleteRoom } from '../controllers/room.controller.js';
import { createGuest, deleteGuest, updateGuest, getAllGuests, getGuestReservations, checkDuplicates, uploadDocument, deleteDocument } from '../controllers/guest.controller.js';
import { listCompanies, createCompany, updateCompany, deleteCompany, getCompanyAccount, recordCompanyPayment, getArAging, getCompanyStatement, getCompanyStatementPdf, sendCompanyStatement } from '../controllers/companies.controller.js';
import { listCards, addCard, makeCardDefault, removeCard } from '../controllers/guestCards.controller.js';
import { listPlans, createPlan, updatePlan, deletePlan, listRates, createRate, updateRate, deleteRate, quote, listPackages, createPackage, updatePackage, deletePackage, setPlanPackages } from '../controllers/rates.controller.js';
import { getStaffList, getAllUsers, createUser, getUser, updateUser, deleteUser } from '../controllers/user.controller.js';
import { createTask, getAllTasks, getTasksByRoomId, updateTask, deleteTask } from '../controllers/housekeeping.controller.js';
import { createRoomDetail, getAllRoomDetails, updateRoomDetail, deleteRoomDetail } from '../controllers/roomdetail.controller.js';
import { getAllInventoryItems, getInventorySummary, createInventoryItem, updateInventoryItem, deleteInventoryItem, recordMovement, getItemMovements, createStockCount, getStockCounts, getStockCount, applyStockCount } from '../controllers/inventory.controller.js';
import { getNotifications, markRead, markAllRead } from '../controllers/notification.controller.js';
import { getActivityLogs } from '../controllers/activityLog.controller.js';
import { getAuditHistory, getAuditPreview, postAuditRun } from '../controllers/nightAudit.controller.js';
import { getHotelSettings, updateHotelSettings } from '../controllers/hotelSettings.controller.js';
import { getAnnouncements, createAnnouncement, updateAnnouncement, deleteAnnouncement } from '../controllers/announcement.controller.js';
import { getShifts, createShift, updateShift, deleteShift } from '../controllers/shift.controller.js';
import { getOccupancyTrend, getRevenueByType, getKPIs, getRevenueTrend, getBookingChannels, getMonthlySummary } from '../controllers/analytics.controller.js';
import { getFolioCharges, addFolioCharge, deleteFolioCharge } from '../controllers/folio.controller.js';
import { listWindows, createCompanyWindow, deleteWindow, moveCharge, splitCharge, moveRoomBlock, transferToCompany } from '../controllers/folioWindow.controller.js';
import { exportReservations, exportGuests, exportHousekeeping } from '../controllers/export.controller.js';
import { getOrCreateInvoice, getOrCreateWindowInvoice, recordPayment, refundPayment, voidInvoice, sendInvoice, getInvoicePDF } from '../controllers/invoice.controller.js';
import { approvable } from '../middleware/approval.middleware.js';
import { getApprovals, getPendingCount, approveRequest, rejectRequest } from '../controllers/approval.controller.js';
import { describeGuest, describeReservation, describePayment, describeRefund, describeHoldCapture, describeMoveCharge, describeSplitCharge, describeRoomWindow, describeRemoveWindow, describeTransfer, describeCompanyPayment } from '../utils/approvalSummaries.js';
import { getAllTickets, createTicket, updateTicket, deleteTicket, getTicketStats } from '../controllers/maintenance.controller.js';

const router = express.Router();

// Dashboard routes
router.get('/dashboard', requireAuth, dashboard);
router.get('/dashboard/getOccupancy', requireAuth, getOccupancy);
router.get('/dashboard/getCurrentGuests', requireAuth, getCurrentGuests);
router.get('/dashboard/getArrivals', requireAuth, getExpectedArrivals);
router.get('/dashboard/getDepartures', requireAuth, getExpectedDepartures);
router.get('/dashboard/getDailyRevenue', requireAuth, getDailyRevenue);
router.get('/dashboard/getWeeklyRevenue', requireAuth, getWeeklyRevenue);

// Reservation routes
router.get('/reservation-list', requireAuth, getAllReservations);
router.get('/reservation-list/summary', requireAuth, getReservationSummary);
router.get('/reservation-list/arrivals-today', requireAuth, getArrivalsToday);
router.post('/reservation-list', requireAuth, validate(createReservationSchema), createReservation);
router.put('/reservation-list/:id', requireAuth, approvable('reservation.cancel', 'Cancel a reservation', cancelReservation, describeReservation('Cancel')));
router.patch('/reservation-list/:id', requireAuth, approvable('reservation.edit', 'Edit a reservation', editReservation, describeReservation('Edit')));
router.patch('/reservation-list/:id/flags', requireAuth, setReservationFlags);
router.put('/reservation-list/:id/extend', requireAuth, approvable('reservation.extend', 'Extend a stay', extendReservation, describeReservation('Extend')));
router.get('/calendar', requireAuth, getCalendar);
router.put('/reservation-list/:id/check-in', requireAuth, checkInReservation);
router.put('/reservation-list/:id/check-out', requireAuth, checkOutReservation);
router.patch('/reservation-list/:id/no-show', requireAuth, approvable('reservation.no-show', 'Mark a no-show', markNoShow, describeReservation('Mark no-show')));
router.get('/reservation-list/scan/:code',   requireAuth, scanReservation);

// Room routes
router.get('/rooms/available', requireAuth, getAvailableRooms);
router.get('/room-rack', requireAuth, getAllRooms);
router.post('/room-rack', requireAuth, createRoom);
router.put('/room-rack/:id', requireAuth, updateRoom);
router.delete('/room-rack/:id', requireAuth, approvable('room.delete', 'Delete a room', deleteRoom));

// Room types — non-admin read access for booking forms
router.get('/room-types', requireAuth, getAllRoomDetails);

// Room settings routes (admin only)
router.get('/rate-plans', requireAuth, listPlans);
router.get('/companies', requireAuth, listCompanies);
router.post('/companies', requireAdminAuth, createCompany);
router.put('/companies/:id', requireAdminAuth, updateCompany);
router.delete('/companies/:id', requireAdminAuth, deleteCompany);
router.get('/companies/:id/account', requireAuth, getCompanyAccount);
router.get('/companies/:id/statement', requireAuth, getCompanyStatement);
router.get('/companies/:id/statement.pdf', requireAuth, getCompanyStatementPdf);
router.post('/companies/:id/statement/send', requireAuth, sendCompanyStatement);
router.get('/ar-aging', requireAuth, getArAging);
router.post('/companies/:id/payments', requireAuth, approvable('company.payment', 'Record a company payment', recordCompanyPayment, describeCompanyPayment));
router.get('/night-audit', requireAdminAuth, getAuditHistory);
router.get('/night-audit/preview', requireAdminAuth, getAuditPreview);
router.post('/night-audit', requireAdminAuth, postAuditRun);
router.post('/rate-plans', requireAdminAuth, createPlan);
router.put('/rate-plans/:id', requireAdminAuth, updatePlan);
router.delete('/rate-plans/:id', requireAdminAuth, deletePlan);
router.get('/rate-plans/:id/rates', requireAuth, listRates);
router.post('/rate-plans/:id/rates', requireAdminAuth, createRate);
router.get('/rates/quote', requireAuth, quote);
router.get('/packages', requireAuth, listPackages);
router.post('/packages', requireAdminAuth, createPackage);
router.put('/packages/:id', requireAdminAuth, updatePackage);
router.delete('/packages/:id', requireAdminAuth, deletePackage);
router.put('/rate-plans/:id/packages', requireAdminAuth, setPlanPackages);
router.put('/rates/:id', requireAdminAuth, updateRate);
router.delete('/rates/:id', requireAdminAuth, deleteRate);
router.get('/room-detail', requireAdminAuth, getAllRoomDetails);
router.post('/room-detail', requireAdminAuth, createRoomDetail);
router.put('/room-detail/:id', requireAdminAuth, updateRoomDetail);
router.delete('/room-detail/:id', requireAdminAuth, deleteRoomDetail);

// Housekeeping routes
router.get('/housekeeping', requireAuth, getAllTasks);
router.get('/housekeeping/:roomId', requireAuth, getTasksByRoomId);
router.post('/housekeeping', requireAuth, createTask);
router.put('/housekeeping/:id', requireAuth, updateTask);
router.delete('/housekeeping/:id', requireAuth, approvable('housekeeping.delete', 'Delete a housekeeping task', deleteTask));

// Guests routes — static sub-paths before /:id param routes
router.get('/guests/check-duplicates', requireAuth, checkDuplicates);
router.get('/guests', requireAuth, getAllGuests);
router.get('/guests/:id/reservations', requireAuth, getGuestReservations);
router.post('/guests', requireAuth, validate(createGuestSchema), createGuest);
router.put('/guests/:id', requireAuth, updateGuest);
router.delete('/guests/:id', requireAuth, approvable('guest.delete', 'Delete a guest', deleteGuest, describeGuest('Delete guest')));
router.post('/guests/:id/documents', requireAuth, heavyLimiter, upload.single('document'), uploadDocument);
router.get('/guests/:id/cards', requireAuth, listCards);
router.post('/guests/:id/cards', requireAuth, addCard);
router.put('/guests/:id/cards/:cardId/default', requireAuth, makeCardDefault);
router.delete('/guests/:id/cards/:cardId', requireAuth, approvable('guest.delete-card', 'Remove a saved card', removeCard, describeGuest('Remove a saved card of guest')));
router.delete('/guests/:id/documents/:docId', requireAuth, approvable('guest.delete-document', 'Delete a guest document', deleteDocument, describeGuest('Delete a document of guest')));

// Staff list (all authenticated users)
router.get('/staff', requireAuth, getStaffList);

// User management routes (admin only)
router.get('/users', requireAdminAuth, getAllUsers);
router.post('/users', requireAdminAuth, validate(createUserSchema), createUser);
router.get('/users/:id', requireAdminAuth, getUser);
router.put('/users/:id', requireAdminAuth, updateUser);
router.delete('/users/:id', requireAdminAuth, deleteUser);

// Inventory routes
router.get('/inventory', requireAuth, getAllInventoryItems);
router.get('/inventory/summary', requireAuth, getInventorySummary);
router.get('/inventory/counts', requireAuth, getStockCounts);
router.post('/inventory/counts', requireAuth, createStockCount);
router.get('/inventory/counts/:id', requireAuth, getStockCount);
router.post('/inventory/counts/:id/apply', requireAdminAuth, applyStockCount);
router.post('/inventory/:id/movement', requireAuth, recordMovement);
router.get('/inventory/:id/movements', requireAuth, getItemMovements);
router.post('/inventory', requireAuth, validate(createInventorySchema), createInventoryItem);
router.put('/inventory/:id', requireAuth, updateInventoryItem);
router.delete('/inventory/:id', requireAuth, approvable('inventory.delete', 'Delete an inventory item', deleteInventoryItem));

// Notification routes
router.get('/notifications', requireAuth, getNotifications);
router.put('/notifications/read-all', requireAuth, markAllRead);
router.put('/notifications/:id/read', requireAuth, markRead);

// Activity log
router.get('/activity-log', requireAdminAuth, getActivityLogs);

// Folio / in-stay charges
router.get('/folio', requireAuth, getFolioCharges);
router.post('/folio', requireAuth, approvable('folio.add', 'Add a folio charge', addFolioCharge));
router.delete('/folio/:id', requireAuth, approvable('folio.delete', 'Remove a folio charge', deleteFolioCharge));
router.post('/folio/:id/move', requireAuth, approvable('folio.move', 'Move a folio charge to another window', moveCharge, describeMoveCharge));
router.post('/folio/:id/split', requireAuth, approvable('folio.split', 'Split a folio charge between windows', splitCharge, describeSplitCharge));
router.get('/folio-windows', requireAuth, listWindows);
router.post('/folio-windows', requireAuth, createCompanyWindow);
router.delete('/folio-windows/:id', requireAuth, approvable('folio.window.delete', 'Remove a billing window', deleteWindow, describeRemoveWindow));
router.post('/reservation-list/:id/transfer-to-company', requireAuth, approvable('folio.transfer', 'Transfer the guest\'s bill to the company', transferToCompany, describeTransfer));
router.put('/reservation-list/:id/room-window', requireAuth, approvable('folio.room.move', 'Bill the room charges to another window', moveRoomBlock, describeRoomWindow));

// Hotel settings (admin only for write)
router.get('/settings/hotel', requireAuth, getHotelSettings);
router.put('/settings/hotel', requireAdminAuth, updateHotelSettings);
router.get('/settings/email', requireAdminAuth, getEmailSettings);
router.post('/settings/email/test', requireAdminAuth, sendTestMessage);
router.put('/settings/email-sender', requireAdminAuth, updateEmailSender);
router.get('/email-templates', requireAdminAuth, getTemplates);
router.get('/email-templates/sendable', requireAuth, getSendableTemplates);
router.post('/email-templates', requireAdminAuth, addTemplate);
router.put('/email-templates/:key', requireAdminAuth, editTemplate);
router.delete('/email-templates/:key', requireAdminAuth, deleteTemplate);
router.post('/email-templates/:key/preview', requireAdminAuth, previewEmailTemplate);
router.post('/reservation-list/:id/send-email', requireAuth, sendReservationEmail);

// Announcements
router.get('/announcements', requireAuth, getAnnouncements);
router.post('/announcements', requireAuth, createAnnouncement);
router.put('/announcements/:id', requireAuth, updateAnnouncement);
router.delete('/announcements/:id', requireAuth, approvable('announcement.delete', 'Delete an announcement', deleteAnnouncement));

// Shifts
router.get('/shifts', requireAuth, getShifts);
router.post('/shifts', requireAdminAuth, createShift);
router.put('/shifts/:id', requireAdminAuth, updateShift);
router.delete('/shifts/:id', requireAdminAuth, deleteShift);

// Analytics
router.get('/analytics/occupancy-trend',  requireAuth, getOccupancyTrend);
router.get('/analytics/revenue-by-type',  requireAuth, getRevenueByType);
router.get('/analytics/kpis',             requireAuth, getKPIs);
router.get('/analytics/revenue-trend',    requireAuth, getRevenueTrend);
router.get('/analytics/booking-channels', requireAuth, getBookingChannels);
router.get('/analytics/monthly',          requireAuth, getMonthlySummary);

// Data export
router.get('/export/reservations', requireAuth, heavyLimiter, exportReservations);
router.get('/export/guests', requireAuth, heavyLimiter, exportGuests);
router.get('/export/housekeeping', requireAuth, heavyLimiter, exportHousekeeping);

// Invoice management
router.get( '/invoices/reservation/:reservationId', requireAuth,      getOrCreateInvoice);
router.get( '/invoices/window/:windowId',           requireAuth,      getOrCreateWindowInvoice);
router.post('/invoices/:id/payment',                requireAuth,      approvable('invoice.payment', 'Record a payment', recordPayment, describePayment));
router.post('/invoices/:id/refund',                 requireAuth,      approvable('invoice.refund', 'Refund a payment', refundPayment, describeRefund));
router.get( '/invoices/:id/payment-links',          requireAuth,      listPaymentLinks);
router.post('/invoices/:id/payment-links',          requireAuth,      createPaymentLink);
router.post('/payment-links/:id/cancel',            requireAuth,      cancelPaymentLink);
router.get( '/reservation-list/:id/holds',          requireAuth,      listHolds);
router.post('/reservation-list/:id/holds',          requireAuth,      createHold);
router.get( '/reservation-list/:id/deposit',        requireAuth,      getDeposit);
router.put( '/holds/:id/release',                   requireAuth,      releaseCardHold);
router.put( '/holds/:id/capture',                   requireAuth,      approvable('hold.capture', 'Capture a card hold', captureCardHold, describeHoldCapture));
router.get( '/payments/providers',                  requireAdminAuth, getProviders);
router.get( '/payments/ota-payouts',               requireAdminAuth, getPayouts);
router.put( '/invoices/:id/payments/:paymentId/payout', requireAdminAuth, receivePayout);
router.get( '/payments/available',                  requireAuth,      getAvailableGateways);
router.post('/invoices/:id/pay-now',                requireAuth,      payInvoiceNow);
router.post('/invoices/:id/payments/:paymentId/receipt',   requireAuth,      uploadReceipt);
router.get( '/invoices/:id/payments/:paymentId/receipt',   requireAuth,      downloadReceipt);
router.delete('/invoices/:id/payments/:paymentId/receipt', requireAdminAuth, deleteReceipt);

// Open to the public on purpose: the guest's pay page, and the gateways' webhooks (which prove themselves by signature).
router.get( '/public/pay/:token',                   publicLimiter, publicPayPage);
router.post('/public/pay/:token/checkout',          publicLimiter, publicCheckout);
router.post('/public/pay/:token/sandbox-complete',  publicLimiter, publicSandboxComplete);
router.post('/channels/:platform/bookings',  publicLimiter, receiveBooking);
router.get( '/channels',                    requireAdminAuth, getChannels);
router.post('/webhooks/billplz',                    billplzWebhook);
router.post('/webhooks/stripe',                     stripeWebhook);

router.post('/invoices/:id/send',                   requireAuth,      sendInvoice);
router.put( '/invoices/:id/void',                   requireAdminAuth, voidInvoice);
router.get( '/invoices/:id/pdf',                    requireAuth,      heavyLimiter, getInvoicePDF);

// Maintenance tickets
router.get('/maintenance',          requireAuth,      getAllTickets);
router.get('/maintenance/stats',    requireAuth,      getTicketStats);
router.post('/maintenance',         requireAuth,      createTicket);
router.put('/maintenance/:id',      requireAuth,      updateTicket);
router.delete('/maintenance/:id',   requireAdminAuth, deleteTicket);

// Approvals: staff see their own requests, administrators see and decide all
router.get('/approvals', requireAuth, getApprovals);
router.get('/approvals/pending-count', requireAuth, getPendingCount);
router.post('/approvals/:id/approve', requireAdminAuth, approveRequest);
router.post('/approvals/:id/reject', requireAdminAuth, rejectRequest);

export default router;
