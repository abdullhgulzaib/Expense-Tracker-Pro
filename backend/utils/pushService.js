import admin from 'firebase-admin';
import { Notification, User } from '../models.js';

let firebaseReady = false;
let firebaseInitAttempted = false;

function getMessaging() {
  if (firebaseReady) {
    return admin.messaging();
  }
  if (firebaseInitAttempted) {
    return null;
  }
  firebaseInitAttempted = true;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw || !raw.trim()) {
    console.warn('[pushService] FIREBASE_SERVICE_ACCOUNT is not set; push notifications disabled.');
    return null;
  }

  try {
    if (!admin.apps.length) {
      const serviceAccount = JSON.parse(raw);
      if (typeof serviceAccount.private_key === 'string') {
        serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
      }
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
    }
    firebaseReady = true;
    return admin.messaging();
  } catch (err) {
    console.error('[pushService] Failed to initialize Firebase Admin:', err.message);
    return null;
  }
}

function stringifyData(data = {}) {
  const result = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined && value !== null) {
      result[key] = String(value);
    }
  }
  return result;
}

const STALE_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

/**
 * Send a Firebase Cloud Messaging push notification to all registered devices of a user.
 * Automatically removes dead/unregistered tokens from MongoDB.
 */
export async function sendPushToUser(userId, { title, body, data = {} }) {
  try {
    const messaging = getMessaging();
    if (!messaging || !userId) return;

    const user = await User.findById(userId)
      .select('fcmTokens pushNotificationsEnabled')
      .lean();

    if (!user || user.pushNotificationsEnabled === false) return;
    const tokens = Array.isArray(user.fcmTokens)
      ? user.fcmTokens.filter((t) => typeof t === 'string' && t.trim().length > 0)
      : [];
    if (!tokens.length) return;

    const response = await messaging.sendEachForMulticast({
      tokens,
      notification: {
        title: String(title || 'Raqmify'),
        body: String(body || ''),
      },
      data: stringifyData(data),
      android: {
        priority: 'high',
        notification: {
          channelId: 'raqmify_alerts',
          color: '#00C896',
          sound: 'default',
        },
      },
    });

    if (response.failureCount > 0) {
      const staleTokens = [];
      response.responses.forEach((res, idx) => {
        if (!res.success && res.error && STALE_TOKEN_CODES.has(res.error.code)) {
          staleTokens.push(tokens[idx]);
        }
      });
      if (staleTokens.length > 0) {
        await User.updateOne(
          { _id: userId },
          { $pull: { fcmTokens: { $in: staleTokens } } }
        ).catch((e) => console.error('[pushService] Failed to prune stale tokens:', e.message));
      }
    }
  } catch (err) {
    console.error('[pushService] sendPushToUser error:', err.message);
  }
}

/**
 * Save an in-app Notification in MongoDB and optionally deliver an FCM mobile push.
 * Never throws so notification/push failures cannot break the primary API operation.
 */
export async function notifyUser({
  userId,
  title,
  message,
  type = 'info',
  metadata = {},
  push = false,
}) {
  let notification = null;
  try {
    notification = await Notification.create({
      userId,
      title,
      message,
      type,
      metadata,
    });
  } catch (err) {
    console.error('[pushService] Notification.create error:', err.message);
  }

  if (push) {
    await sendPushToUser(userId, {
      title,
      body: message,
      data: {
        type,
        notificationId: notification?._id ? String(notification._id) : '',
        ...metadata,
      },
    });
  }

  return notification;
}
