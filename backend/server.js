// Load environment variables first, before anything else uses them
import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import morgan from 'morgan';

import {
  registerUser,
  loginUser,
  googleAuth,
  getMe,
  updateProfile,
} from './controllers/authController.js';
import {
  createExpense,
  getExpenses,
  getExpenseById,
  updateExpense,
  delExpense,
  searchExpense,
} from './controllers/expenseController.js';
import {
  getCleanupStatus,
  sendStatementEmail,
  executeBatchCleanup,
} from './controllers/statementCleanupController.js';
import {
  getSummary,
  getByCategory,
  getMonthlyTrend,
} from './controllers/analyticsController.js';
import {
  getSplitVaultSummary,
  getGroups,
  createGroup,
  joinGroupByInviteCode,
  deleteGroup,
  addMemberToGroup,
  removeMemberFromGroup,
  getGroupDetails,
  createSplitExpense,
  deleteSplitExpense,
  submitPaymentProof,
  verifyPaymentProof,
  createSettlement,
  verifySettlement,
  getSettlements,
  sendNudgeReminder,
  scanReceiptAI,
} from './controllers/splitVaultController.js';
import {
  createNotification,
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  deleteNotification,
  clearAllNotifications,
  registerDeviceToken,
  unregisterDeviceToken,
  updateNotificationPreferences,
} from './controllers/notificationController.js';
import { protect } from './middleware/authMiddleware.js';

const app = express();
const PORT = process.env.PORT || 5000;
let databaseConnection;

const connectToDatabase = () => {
  if (mongoose.connection.readyState === 1) {
    return Promise.resolve();
  }

  if (!databaseConnection) {
    databaseConnection = mongoose.connect(process.env.MONGO_URI, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 10000,
      family: 4,
    }).catch((error) => {
      databaseConnection = null;
      throw error;
    });
  }

  return databaseConnection;
};

// Middleware
app.use(morgan('dev'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
// Dynamic CORS configuration allowing localhost on all development ports (Vite 5173, Flutter Web 3050, etc.)
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, postman, curl)
    if (!origin) return callback(null, true);
    if (
      origin.startsWith('http://localhost') ||
      origin.startsWith('http://127.0.0.1') ||
      origin === process.env.CLIENT_URL
    ) {
      return callback(null, true);
    }
    return callback(null, true);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
}));

// Health check route
app.get(['/', '/api'], (req, res) => {
  res.json({
    status: 'Raqmify Backend API is running on Vercel',
    timestamp: new Date().toISOString(),
    version: '1.0.0'
  });
});
app.get(['/health', '/api/health'], (req, res) => {
  res.json({ status: 'Backend is running' });
});

app.get(['/warmup', '/api/warmup'], async (req, res) => {
  try {
    await connectToDatabase();
    res.json({ ok: true });
  } catch (e) {
    res.status(503).json({ ok: false });
  }
});

// Wait for MongoDB before handling database-backed requests.
app.use(['/auth', '/api/auth', '/expenses', '/api/expenses', '/analytics', '/api/analytics', '/splitvault', '/api/splitvault', '/notifications', '/api/notifications'], async (req, res, next) => {
  try {
    await connectToDatabase();
    next();
  } catch (error) {
    console.error('MongoDB connection error:', error);
    next(error);
  }
});

// Authentication Routes (supports both /auth and /api/auth prefixes)
app.post(['/auth/register', '/api/auth/register'], registerUser);
app.post(['/auth/login', '/api/auth/login'], loginUser);
app.post(['/auth/google', '/api/auth/google'], googleAuth);
app.get(['/auth/me', '/api/auth/me'], protect, getMe);
app.put(['/auth/profile', '/api/auth/profile'], protect, updateProfile);

// Expense CRUD Routes (Protected)
app.post(['/expenses', '/api/expenses'], protect, createExpense);
app.get(['/expenses', '/api/expenses'], protect, getExpenses);
app.get(['/expenses/search', '/api/expenses/search'], protect, searchExpense);
app.get(['/expenses/:id', '/api/expenses/:id'], protect, getExpenseById);
app.put(['/expenses/:id', '/api/expenses/:id'], protect, updateExpense);
app.delete(['/expenses/:id', '/api/expenses/:id'], protect, delExpense);

// Bi-Monthly Statement & Data Retention Routes (Protected)
app.get(['/expenses/cleanup-status', '/api/expenses/cleanup-status'], protect, getCleanupStatus);
app.post(['/expenses/send-statement-email', '/api/expenses/send-statement-email'], protect, sendStatementEmail);
app.post(['/expenses/execute-cleanup', '/api/expenses/execute-cleanup'], protect, executeBatchCleanup);

// Analytics Routes (Protected)
app.get(['/analytics/summary', '/api/analytics/summary'], protect, getSummary);
app.get(['/analytics/by-category', '/api/analytics/by-category'], protect, getByCategory);
app.get(['/analytics/monthly-trend', '/api/analytics/monthly-trend'], protect, getMonthlyTrend);

// SplitVault Routes (Protected)
app.get(['/splitvault/summary', '/api/splitvault/summary'], protect, getSplitVaultSummary);
app.get(['/splitvault/groups', '/api/splitvault/groups'], protect, getGroups);
app.post(['/splitvault/groups', '/api/splitvault/groups'], protect, createGroup);
app.post(['/splitvault/groups/join', '/api/splitvault/groups/join'], protect, joinGroupByInviteCode);
app.delete(['/splitvault/groups/:groupId', '/api/splitvault/groups/:groupId'], protect, deleteGroup);
app.post(['/splitvault/groups/:groupId/members', '/api/splitvault/groups/:groupId/members'], protect, addMemberToGroup);
app.delete(['/splitvault/groups/:groupId/members/:memberId', '/api/splitvault/groups/:groupId/members/:memberId'], protect, removeMemberFromGroup);
app.get(['/splitvault/groups/:groupId', '/api/splitvault/groups/:groupId'], protect, getGroupDetails);
app.post(['/splitvault/expenses', '/api/splitvault/expenses'], protect, createSplitExpense);
app.delete(['/splitvault/expenses/:id', '/api/splitvault/expenses/:id'], protect, deleteSplitExpense);
app.post(['/splitvault/expenses/:expenseId/splits/:splitUserId/proof', '/api/splitvault/expenses/:expenseId/splits/:splitUserId/proof'], protect, submitPaymentProof);
app.post(['/splitvault/expenses/:expenseId/splits/:splitUserId/verify', '/api/splitvault/expenses/:expenseId/splits/:splitUserId/verify'], protect, verifyPaymentProof);
app.post(['/splitvault/settlements', '/api/splitvault/settlements'], protect, createSettlement);
app.post(['/splitvault/settlements/:settlementId/verify', '/api/splitvault/settlements/:settlementId/verify'], protect, verifySettlement);
app.get(['/splitvault/settlements', '/api/splitvault/settlements'], protect, getSettlements);
app.post(['/splitvault/nudge', '/api/splitvault/nudge'], protect, sendNudgeReminder);
app.post(['/splitvault/scan-receipt', '/api/splitvault/scan-receipt'], protect, scanReceiptAI);

// Notification Routes (Protected)
app.post(['/notifications', '/api/notifications'], protect, createNotification);
app.get(['/notifications', '/api/notifications'], protect, getNotifications);
app.post(['/notifications/device-token', '/api/notifications/device-token'], protect, registerDeviceToken);
app.delete(['/notifications/device-token', '/api/notifications/device-token'], protect, unregisterDeviceToken);
app.put(['/notifications/preferences', '/api/notifications/preferences'], protect, updateNotificationPreferences);
app.put(['/notifications/read-all', '/api/notifications/read-all'], protect, markAllNotificationsAsRead);
app.put(['/notifications/:id/read', '/api/notifications/:id/read'], protect, markNotificationAsRead);
app.delete(['/notifications/:id', '/api/notifications/:id'], protect, deleteNotification);
app.delete(['/notifications', '/api/notifications'], protect, clearAllNotifications);

// Error handling fallback
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message });
});

if (process.env.NODE_ENV !== 'production' || (!process.env.VERCEL && process.env.PORT)) {
  const port = process.env.PORT || 5000;
  app.listen(port, () => {
    console.log(`Server running on port ${port}`);
  });
}

export default app;
