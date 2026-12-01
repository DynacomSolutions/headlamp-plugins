package app.headlamps

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import com.google.androidbrowserhelper.trusted.DelegationService
import java.util.Locale

/**
 * Trusted Web Activity delegation service for Headlamp web push notifications.
 *
 * Replaces the bitmap small icon with the native vector icon, assigns all delegated
 * notifications to a single group, and manages a group summary with a stacked icon
 * when two or more notifications are active.
 */
class HeadlampDelegationService : DelegationService() {
    override fun onGetSmallIconId(): Int = R.drawable.ic_stat_headlamp

    override fun onNotifyNotificationWithChannel(
        platformTag: String,
        platformId: Int,
        notification: Notification,
        channelName: String,
    ): Boolean {
        val manager = notificationManager() ?: return false
        if (!manager.areNotificationsEnabled()) return false

        val channelId = ensureChannel(manager, notification.channelId, channelName)
        val channel = manager.getNotificationChannel(channelId)
        if (channel != null && channel.importance == NotificationManager.IMPORTANCE_NONE) {
            return false
        }

        val rebuilt = Notification.Builder.recoverBuilder(this, notification)
            .setChannelId(channelId)
            .setSmallIcon(R.drawable.ic_stat_headlamp)
            .setGroup(NotificationGrouping.GROUP_KEY)
            .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
            .build()

        manager.notify(platformTag, platformId, rebuilt)
        updateGroupSummary(manager, channelId)
        return true
    }

    override fun onCancelNotification(platformTag: String, platformId: Int) {
        super.onCancelNotification(platformTag, platformId)
        val manager = notificationManager() ?: return
        val fallbackChannelId = ensureChannel(manager, null, DEFAULT_CHANNEL_NAME)
        updateGroupSummary(manager, fallbackChannelId)
    }

    private fun notificationManager(): NotificationManager? =
        getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager

    private fun ensureChannel(
        manager: NotificationManager,
        existingChannelId: String?,
        channelName: String,
    ): String {
        val displayName = channelName.ifBlank { DEFAULT_CHANNEL_NAME }
        val channelId = existingChannelId?.takeIf { it.isNotBlank() } ?: channelNameToId(displayName)
        if (manager.getNotificationChannel(channelId) == null) {
            val channel = NotificationChannel(
                channelId,
                displayName,
                NotificationManager.IMPORTANCE_DEFAULT,
            )
            manager.createNotificationChannel(channel)
        }
        return channelId
    }

    private fun updateGroupSummary(manager: NotificationManager, channelId: String) {
        val items = manager.activeNotifications.map { sbn ->
            val extras = sbn.notification.extras
            ActiveNotificationItem(
                id = sbn.id,
                tag = sbn.tag,
                groupKey = sbn.notification.group,
                isGroupSummary = (sbn.notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0,
                title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
                text = extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
                postTime = sbn.postTime,
            )
        }

        when (val action = NotificationGrouping.planSummary(items)) {
            is GroupSummaryAction.Cancel -> {
                manager.cancel(NotificationGrouping.SUMMARY_ID)
            }
            is GroupSummaryAction.Post -> {
                val style = Notification.InboxStyle().setBigContentTitle(action.title)
                for (line in action.lines) {
                    style.addLine(line)
                }
                val summary = Notification.Builder(this, channelId)
                    .setSmallIcon(R.drawable.ic_stat_headlamp_stacked)
                    .setContentTitle(action.title)
                    .setContentText(action.lines.firstOrNull().orEmpty())
                    .setStyle(style)
                    .setGroup(NotificationGrouping.GROUP_KEY)
                    .setGroupSummary(true)
                    .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
                    .setAutoCancel(true)
                    .build()
                manager.notify(NotificationGrouping.SUMMARY_ID, summary)
            }
        }
    }

    private fun channelNameToId(name: String): String =
        name.lowercase(Locale.ROOT).replace(' ', '_') + "_channel_id"

    private companion object {
        const val DEFAULT_CHANNEL_NAME = "Notifications"
    }
}
