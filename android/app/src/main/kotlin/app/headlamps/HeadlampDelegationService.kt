package app.headlamps

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Bundle
import androidx.browser.trusted.TrustedWebActivityService
import androidx.core.content.ContextCompat
import com.google.androidbrowserhelper.trusted.DelegationService
import com.google.androidbrowserhelper.trusted.LauncherActivity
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

    override fun onGetSmallIconBitmap(): Bundle {
        val drawable = ContextCompat.getDrawable(this, R.drawable.ic_stat_headlamp) ?: return Bundle()
        val width = drawable.intrinsicWidth.takeIf { it > 0 } ?: SMALL_ICON_FALLBACK_PX
        val height = drawable.intrinsicHeight.takeIf { it > 0 } ?: SMALL_ICON_FALLBACK_PX
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        drawable.setBounds(0, 0, canvas.width, canvas.height)
        drawable.draw(canvas)
        return Bundle().apply {
            putParcelable(TrustedWebActivityService.KEY_SMALL_ICON_BITMAP, bitmap)
        }
    }

    override fun onNotifyNotificationWithChannel(
        platformTag: String,
        platformId: Int,
        notification: Notification,
        channelName: String,
    ): Boolean {
        val manager = notificationManager() ?: return false
        if (!manager.areNotificationsEnabled()) return false

        val channelId = ensureChannel(manager, channelName)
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
        val posted = ActiveNotificationItem(
            id = platformId,
            tag = platformTag,
            groupKey = rebuilt.group,
            isGroupSummary = (rebuilt.flags and Notification.FLAG_GROUP_SUMMARY) != 0,
            title = rebuilt.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
            text = rebuilt.extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
            postTime = System.currentTimeMillis(),
            channelId = channelId,
        )
        val items = NotificationGrouping.upsert(readActiveItems(manager), posted)
        updateGroupSummary(manager, items, preferredChannelId = channelId)
        return true
    }

    override fun onCancelNotification(platformTag: String, platformId: Int) {
        super.onCancelNotification(platformTag, platformId)
        val manager = notificationManager() ?: return
        val items = NotificationGrouping.remove(readActiveItems(manager), platformTag, platformId)
        updateGroupSummary(manager, items, preferredChannelId = null)
    }

    private fun notificationManager(): NotificationManager? =
        getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager

    private fun ensureChannel(
        manager: NotificationManager,
        channelName: String,
    ): String {
        val displayName = channelName.ifBlank { DEFAULT_CHANNEL_NAME }
        val channelId = channelNameToId(displayName)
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

    private fun readActiveItems(manager: NotificationManager): List<ActiveNotificationItem> =
        manager.activeNotifications.map { sbn ->
            val extras = sbn.notification.extras
            ActiveNotificationItem(
                id = sbn.id,
                tag = sbn.tag,
                groupKey = sbn.notification.group,
                isGroupSummary = (sbn.notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0,
                title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
                text = extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
                postTime = sbn.postTime,
                channelId = sbn.notification.channelId,
            )
        }

    private fun updateGroupSummary(
        manager: NotificationManager,
        items: List<ActiveNotificationItem>,
        preferredChannelId: String?,
    ) {
        when (val action = NotificationGrouping.planSummary(items)) {
            is GroupSummaryAction.Cancel -> {
                manager.cancel(NotificationGrouping.SUMMARY_TAG, NotificationGrouping.SUMMARY_ID)
            }
            is GroupSummaryAction.Post -> {
                val summaryChannelId = preferredChannelId?.takeIf { it.isNotBlank() }
                    ?: items.firstOrNull { item ->
                        item.groupKey == NotificationGrouping.GROUP_KEY &&
                            !NotificationGrouping.isSummary(item) &&
                            !item.channelId.isNullOrBlank()
                    }?.channelId
                    ?: ensureChannel(manager, DEFAULT_CHANNEL_NAME)

                val style = Notification.InboxStyle().setBigContentTitle(action.title)
                for (line in action.lines) {
                    style.addLine(line)
                }
                val summary = Notification.Builder(this, summaryChannelId)
                    .setSmallIcon(R.drawable.ic_stat_headlamp_stacked)
                    .setContentTitle(action.title)
                    .setContentText(action.lines.firstOrNull().orEmpty())
                    .setContentIntent(summaryContentIntent())
                    .setStyle(style)
                    .setGroup(NotificationGrouping.GROUP_KEY)
                    .setGroupSummary(true)
                    .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
                    .setAutoCancel(true)
                    .build()
                manager.notify(NotificationGrouping.SUMMARY_TAG, NotificationGrouping.SUMMARY_ID, summary)
            }
        }
    }

    private fun summaryContentIntent(): PendingIntent {
        val twaHost = getString(R.string.twa_host).trim()
        val intent = if (twaHost.isNotEmpty()) {
            Intent(Intent.ACTION_VIEW, Uri.parse("https://$twaHost")).apply {
                setClass(this@HeadlampDelegationService, LauncherActivity::class.java)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
        } else {
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
        }
        return PendingIntent.getActivity(
            this,
            NotificationGrouping.SUMMARY_ID,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun channelNameToId(name: String): String =
        name.lowercase(Locale.ROOT).replace(' ', '_') + "_channel_id"

    private companion object {
        const val DEFAULT_CHANNEL_NAME = "Notifications"
        const val SMALL_ICON_FALLBACK_PX = 96
    }
}
