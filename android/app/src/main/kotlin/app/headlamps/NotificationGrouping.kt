package app.headlamps

/** Metadata extracted from an active notification for grouping decisions. */
data class ActiveNotificationItem(
    val id: Int,
    val tag: String?,
    val groupKey: String?,
    val isGroupSummary: Boolean,
    val title: String?,
    val text: String?,
    val postTime: Long,
    val channelId: String? = null,
)

/** Action to apply to the group summary notification. */
sealed class GroupSummaryAction {
    data object Cancel : GroupSummaryAction()

    data class Post(
        val title: String,
        val lines: List<String>,
        val count: Int,
    ) : GroupSummaryAction()
}

/** Pure grouping rules for delegated Headlamp push notifications. */
object NotificationGrouping {
    const val GROUP_KEY = "headlamp_push"
    const val SUMMARY_TAG = "headlamp_push_summary"
    const val SUMMARY_ID = 10001
    const val MIN_CHILDREN_FOR_SUMMARY = 2
    const val MAX_INBOX_LINES = 5

    fun isSummary(item: ActiveNotificationItem): Boolean =
        item.isGroupSummary || (item.tag == SUMMARY_TAG && item.id == SUMMARY_ID)

    fun upsert(
        active: List<ActiveNotificationItem>,
        item: ActiveNotificationItem,
    ): List<ActiveNotificationItem> =
        active.filterNot { it.tag == item.tag && it.id == item.id } + item

    fun remove(
        active: List<ActiveNotificationItem>,
        tag: String?,
        id: Int,
    ): List<ActiveNotificationItem> =
        active.filterNot { it.tag == tag && it.id == id }

    fun planSummary(active: List<ActiveNotificationItem>): GroupSummaryAction {
        val children = active
            .filter { item ->
                item.groupKey == GROUP_KEY && !isSummary(item)
            }
            .sortedByDescending { it.postTime }

        if (children.size < MIN_CHILDREN_FOR_SUMMARY) {
            return GroupSummaryAction.Cancel
        }

        val lines = children
            .take(MAX_INBOX_LINES)
            .mapNotNull { formatLine(it) }

        return GroupSummaryAction.Post(
            title = "${children.size} Headlamp notifications",
            lines = lines,
            count = children.size,
        )
    }

    internal fun formatLine(item: ActiveNotificationItem): String? {
        val title = item.title?.trim().orEmpty()
        val text = item.text?.trim().orEmpty()
        return when {
            title.isNotEmpty() && text.isNotEmpty() -> "$title: $text"
            title.isNotEmpty() -> title
            text.isNotEmpty() -> text
            else -> null
        }
    }
}
