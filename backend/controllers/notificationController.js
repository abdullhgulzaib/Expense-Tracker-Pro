import { Notification, User } from '../models.js';

/**
 * @desc Create a new notification
 * @route POST /api/notifications
 */
export const createNotification = async (req, res) => {
  try {
    const { title, message, type = 'info', metadata = {} } = req.body;
    if (!title || !message) {
      return res.status(400).json({ error: 'Title and message are required' });
    }
    const notification = await Notification.create({
      userId: req.user._id,
      title: String(title).trim(),
      message: String(message).trim(),
      type: type || 'info',
      metadata: metadata || {},
      unread: true,
    });
    res.status(201).json(notification);
  } catch (error) {
    console.error('createNotification error:', error);
    res.status(500).json({ error: error.message });
  }
};

/**
 * @desc Get user notifications
 * @route GET /api/notifications
 */
export const getNotifications = async (req, res) => {
  try {
    const notifications = await Notification.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(50);
    res.json(notifications);
  } catch (error) {
    console.error('getNotifications error:', error);
    res.status(500).json({ error: error.message });
  }
};

/**
 * @desc Mark single notification as read
 * @route PUT /api/notifications/:id/read
 */
export const markNotificationAsRead = async (req, res) => {
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { unread: false },
      { new: true }
    );
    if (!notification) {
      return res.status(404).json({ error: 'Notification not found' });
    }
    res.json(notification);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

/**
 * @desc Mark all notifications as read
 * @route PUT /api/notifications/read-all
 */
export const markAllNotificationsAsRead = async (req, res) => {
  try {
    await Notification.updateMany({ userId: req.user._id }, { unread: false });
    res.json({ message: 'All notifications marked as read' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

/**
 * @desc Delete single notification
 * @route DELETE /api/notifications/:id
 */
export const deleteNotification = async (req, res) => {
  try {
    await Notification.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    res.json({ message: 'Notification deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

/**
 * @desc Clear all notifications for current user
 * @route DELETE /api/notifications
 */
export const clearAllNotifications = async (req, res) => {
  try {
    await Notification.deleteMany({ userId: req.user._id });
    res.json({ message: 'All notifications cleared' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

/**
 * @desc Register an FCM device token for the current user
 * @route POST /api/notifications/device-token
 */
export const registerDeviceToken = async (req, res) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token) {
      return res.status(400).json({ error: 'Device token is required' });
    }

    // Ensure this device token is not attached to another user account on the same phone
    await User.updateMany(
      { _id: { $ne: req.user._id }, fcmTokens: token },
      { $pull: { fcmTokens: token } }
    );

    await User.updateOne(
      { _id: req.user._id },
      { $addToSet: { fcmTokens: token } }
    );

    res.json({ ok: true });
  } catch (error) {
    console.error('registerDeviceToken error:', error);
    res.status(500).json({ error: error.message });
  }
};

/**
 * @desc Unregister an FCM device token for the current user (e.g. on logout or opt-out)
 * @route DELETE /api/notifications/device-token
 */
export const unregisterDeviceToken = async (req, res) => {
  try {
    const raw = req.body?.token ?? req.query?.token;
    const token = typeof raw === 'string' ? raw.trim() : '';
    if (!token) {
      return res.status(400).json({ error: 'Device token is required' });
    }

    await User.updateOne(
      { _id: req.user._id },
      { $pull: { fcmTokens: token } }
    );

    res.json({ ok: true });
  } catch (error) {
    console.error('unregisterDeviceToken error:', error);
    res.status(500).json({ error: error.message });
  }
};

/**
 * @desc Update push notification preference for the current user
 * @route PUT /api/notifications/preferences
 */
export const updateNotificationPreferences = async (req, res) => {
  try {
    const { pushEnabled } = req.body;
    if (typeof pushEnabled !== 'boolean') {
      return res.status(400).json({ error: 'pushEnabled boolean is required' });
    }

    await User.updateOne(
      { _id: req.user._id },
      { $set: { pushNotificationsEnabled: pushEnabled } }
    );

    res.json({ pushEnabled });
  } catch (error) {
    console.error('updateNotificationPreferences error:', error);
    res.status(500).json({ error: error.message });
  }
};
